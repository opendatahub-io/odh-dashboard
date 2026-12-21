import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from '@jest/globals';
import YAML from 'yaml';
import type { SharedE2EModel } from '../cypress/types';

const script = path.join(__dirname, 'shared-e2e-model.ts');
const server = 'https://api.shared-model.example.test:6443';
const variables = `# Keep the existing test configuration.
OCP_API_URL: ${server}
OCP_ADMIN_USER:
  USERNAME: test-admin
SHARED_E2E_MODEL_FIXTURE: qwen35-08b
`;
const unrelatedNamespace = {
  metadata: { name: 'another-run', labels: { 'opendatahub.io/e2e-run': 'another-run' } },
};

const fakeOc = String.raw`#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const [verb, kind, name] = args[0].startsWith('--server=') ? args.slice(1) : args;
const records = JSON.parse(fs.readFileSync(process.env.FAKE_OC_RESOURCES, 'utf8'));
const nsIndex = args.indexOf('-n');
const ns = nsIndex < 0 ? '' : args[nsIndex + 1];
const key = [kind, ns, name].join('/');
const resource = verb === 'apply' ? JSON.parse(fs.readFileSync(0, 'utf8')) : null;
fs.appendFileSync(process.env.FAKE_OC_CALLS, JSON.stringify({ args, resourceKind: resource?.kind }) + '\n');

switch (verb) {
  case 'whoami':
    console.log(process.env.FAKE_OC_SERVER);
    break;
  case 'get':
    if (args.includes('jsonpath={.status.resolvedModelAlias}')) {
      console.log('test-model-alias');
    } else if (kind === 'service') {
      console.log('8000');
    } else if (records[key]) {
      console.log(JSON.stringify(records[key]));
    }
    break;
  case 'apply': {
    const resourceGroup = resource.apiVersion.split('/')[0];
    const resourceType = resource.kind.toLowerCase() + (resourceGroup === 'v1' ? '' : '.' + resourceGroup);
    records[[resourceType, resource.metadata.namespace ?? '', resource.metadata.name].join('/')] = resource;
    break;
  }
  case 'delete':
    if (process.env.FAKE_OC_FAIL_DELETE === '1' || kind === process.env.FAKE_OC_FAIL_DELETE_KIND) {
      console.error('Deletion failed');
      process.exit(1);
    }
    delete records[key];
    if (kind === 'namespace') {
      for (const deployed of Object.keys(records)) {
        if (records[deployed].metadata.namespace === name) {
          delete records[deployed];
        }
      }
    }
    break;
  case 'wait':
    break;
  case 'exec':
    if (!args.some((arg) => arg.includes('/v1/chat/completions')) || process.env.FAKE_OC_FAIL_PROBE === '1') {
      console.error('Completion probe failed');
      process.exit(1);
    }
    break;
  default:
    throw new Error('Unexpected fake oc command: ' + verb);
}
fs.writeFileSync(process.env.FAKE_OC_RESOURCES, JSON.stringify(records));
`;

const failConfigRename = `
const fs = require('node:fs');
const configPath = fs.realpathSync(process.env.CY_TEST_CONFIG);
const renameSync = fs.renameSync;
fs.renameSync = (source, destination) => {
  if (destination === configPath) {
    throw new Error('Simulated descriptor rewrite failure');
  }
  renameSync(source, destination);
};
`;

describe('shared E2E model setup and cleanup', () => {
  let directory: string;
  let configPath: string;
  let callsPath: string;
  let resourcesPath: string;

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'shared-e2e-model-test-'));
    configPath = path.join(directory, 'test-variables.yml');
    callsPath = path.join(directory, 'calls.jsonl');
    resourcesPath = path.join(directory, 'resources.json');
    fs.writeFileSync(configPath, variables);
    fs.writeFileSync(callsPath, '');
    fs.writeFileSync(
      resourcesPath,
      JSON.stringify({ 'namespace//another-run': unrelatedNamespace }),
    );
    fs.writeFileSync(path.join(directory, 'oc'), fakeOc, { mode: 0o700 });
  });

  afterEach(() => {
    fs.rmSync(directory, { recursive: true, force: true });
  });

  const run = (
    action: 'setup' | 'cleanup',
    {
      activeCluster = server,
      failProbe = false,
      failDelete = false,
      failDeleteKind = '',
      failDescriptorWrite = false,
      originalCluster = '',
    } = {},
  ) => {
    const preload = path.join(directory, 'fail-config-rename.cjs');
    if (failDescriptorWrite) {
      fs.writeFileSync(preload, failConfigRename);
    }
    return spawnSync(
      process.execPath,
      [
        ...(failDescriptorWrite ? ['--require', preload] : []),
        '--import',
        require.resolve('tsx'),
        script,
        action,
        'test-run-1',
      ],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          PATH: `${directory}${path.delimiter}${process.env.PATH ?? ''}`,
          CY_TEST_CONFIG: configPath,
          SHARED_E2E_MODEL_CLUSTER_URL: originalCluster,
          FAKE_OC_SERVER: activeCluster,
          FAKE_OC_CALLS: callsPath,
          FAKE_OC_RESOURCES: resourcesPath,
          FAKE_OC_FAIL_PROBE: failProbe ? '1' : '0',
          FAKE_OC_FAIL_DELETE: failDelete ? '1' : '0',
          FAKE_OC_FAIL_DELETE_KIND: failDeleteKind,
        },
        timeout: 15_000,
      },
    );
  };

  const readCalls = (): { args: string[]; resourceKind?: string }[] =>
    fs
      .readFileSync(callsPath, 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line));

  const readResources = () => JSON.parse(fs.readFileSync(resourcesPath, 'utf8'));

  const runStateFiles = () =>
    fs
      .readdirSync(directory)
      .filter(
        (filename) => filename.startsWith('.shared-e2e-model-') && filename.endsWith('.json'),
      );

  test('refuses to mutate a cluster that does not match the test configuration', () => {
    const setup = run('setup', { activeCluster: 'https://api.other.example.test:6443' });

    expect(setup.status).toBe(1);
    expect(setup.stderr).toContain('must match OCP_API_URL');
    expect(readCalls()).toEqual([{ args: ['whoami', '--show-server'] }]);
    expect(fs.readFileSync(configPath, 'utf8')).toBe(variables);
    expect(runStateFiles()).toEqual([]);
  });

  test('refuses setup when the test configuration disagrees with the original cluster', () => {
    const setup = run('setup', { originalCluster: 'https://api.other.example.test:6443' });

    expect(setup.status).toBe(1);
    expect(setup.stderr).toContain('must match the original OpenShift cluster');
    expect(readCalls()).toEqual([]);
    expect(runStateFiles()).toEqual([]);
  });

  test('refuses setup with an invalid MaaS governance namespace before invoking oc', () => {
    fs.appendFileSync(configPath, 'MAAS_SUBSCRIPTION_NAMESPACE: invalid/namespace\n');

    const setup = run('setup');
    expect(setup.status).toBe(1);
    expect(setup.stderr).toContain(
      'MAAS_SUBSCRIPTION_NAMESPACE must be a valid Kubernetes namespace',
    );
    expect(readCalls()).toEqual([]);
    expect(runStateFiles()).toEqual([]);
  });

  test('keeps the configuration intact and rolls back the run when generation fails', () => {
    const setup = run('setup', { failProbe: true });

    expect(setup.status).toBe(1);
    expect(setup.stderr).toContain('Completion probe failed');
    expect(
      readCalls()
        .map(({ resourceKind }) => resourceKind)
        .filter(Boolean),
    ).toEqual(['Namespace', 'LLMInferenceService']);
    expect(readResources()).toEqual({ 'namespace//another-run': unrelatedNamespace });
    expect(fs.readFileSync(configPath, 'utf8')).toBe(variables);
    expect(runStateFiles()).toEqual([]);
  });

  test('preserves the setup failure and state when rollback fails, then allows cleanup to retry', () => {
    const setup = run('setup', { failProbe: true, failDelete: true });

    expect(setup.status).toBe(1);
    expect(setup.stderr).toContain('Shared model cleanup failed');
    expect(setup.stderr.trim().split('\n').at(-1)).toContain('Completion probe failed');
    expect(runStateFiles()).toHaveLength(1);

    const cleanup = run('cleanup');
    expect(cleanup.status).toBe(0);
    expect(readResources()).toEqual({ 'namespace//another-run': unrelatedNamespace });
    expect(runStateFiles()).toEqual([]);
  });

  test('publishes the connection details after generation and removes only this run on cleanup', () => {
    const setup = run('setup');
    expect(setup.status).toBe(0);
    const [stateFile] = runStateFiles();
    expect(stateFile).toBeDefined();
    const statePath = path.join(directory, stateFile);
    expect(JSON.parse(fs.readFileSync(statePath, 'utf8'))).toEqual({
      fixture: 'qwen35-08b',
      origin: server,
      maasNamespace: 'models-as-a-service',
    });
    expect(fs.statSync(statePath).mode & 0o777).toBe(0o600);
    const configText = fs.readFileSync(configPath, 'utf8');
    const config: { SHARED_E2E_MODEL: SharedE2EModel } = YAML.parse(configText);
    const { namespace } = config.SHARED_E2E_MODEL;
    expect(namespace).toMatch(/^shared-e2e-model-[a-f0-9]{12}$/);
    expect(configText).toContain('# Keep the existing test configuration.');
    expect(config).toEqual({
      ...YAML.parse(variables),
      SHARED_E2E_MODEL: {
        namespace,
        name: 'qwen35-08b',
        modelId: 'qwen35-08b',
        endpoint: `https://qwen35-08b-kserve-workload-svc.${namespace}.svc:8000/v1`,
        maas: { modelAlias: 'test-model-alias', subscriptionName: namespace },
      },
    });
    const calls = readCalls();
    expect(calls).toContainEqual({
      args: [
        `--server=${server}`,
        'wait',
        '--for=condition=Ready',
        'llminferenceservice.serving.kserve.io',
        'qwen35-08b',
        '-n',
        namespace,
        '--timeout=12m',
      ],
    });
    const probe = calls.findIndex(({ args }) => args.includes('exec'));
    expect(probe).toBeGreaterThan(-1);
    expect(calls.slice(probe + 1).some(({ resourceKind }) => resourceKind === 'MaaSModelRef')).toBe(
      true,
    );

    const cleanup = run('cleanup');
    expect(cleanup.status).toBe(0);
    expect(YAML.parse(fs.readFileSync(configPath, 'utf8'))).toEqual(YAML.parse(variables));
    expect(readResources()).toEqual({ 'namespace//another-run': unrelatedNamespace });
    expect(runStateFiles()).toEqual([]);
  });

  test('cleans up from a legacy run marker when the test configuration is missing', () => {
    expect(run('setup').status).toBe(0);
    const [stateFile] = runStateFiles();
    fs.writeFileSync(
      path.join(directory, stateFile),
      JSON.stringify({ fixture: 'qwen35-08b', origin: server }),
    );
    fs.unlinkSync(configPath);

    const cleanup = run('cleanup');
    expect(cleanup.status).toBe(0);
    expect(fs.existsSync(configPath)).toBe(false);
    expect(readResources()).toEqual({ 'namespace//another-run': unrelatedNamespace });
    expect(runStateFiles()).toEqual([]);
  });

  test('recovers the configured governance namespace when state and test variables are missing', () => {
    fs.appendFileSync(configPath, 'MAAS_SUBSCRIPTION_NAMESPACE: maas-test-control-plane\n');
    expect(run('setup', { originalCluster: server }).status).toBe(0);
    const [stateFile] = runStateFiles();
    fs.unlinkSync(path.join(directory, stateFile));
    fs.unlinkSync(configPath);

    const callCount = readCalls().length;
    const cleanup = run('cleanup', { originalCluster: server });

    expect(cleanup.status).toBe(0);
    expect(readResources()).toEqual({ 'namespace//another-run': unrelatedNamespace });
    const deleteCalls = readCalls()
      .slice(callCount)
      .filter(({ args }) => args[1] === 'delete');
    expect(deleteCalls.map(({ args }) => args.slice(0, 3))).toEqual([
      [`--server=${server}`, 'delete', 'maassubscription.maas.opendatahub.io'],
      [`--server=${server}`, 'delete', 'maasauthpolicy.maas.opendatahub.io'],
      [`--server=${server}`, 'delete', 'namespace'],
    ]);
    expect(deleteCalls.slice(0, 2).map(({ args }) => args[args.indexOf('-n') + 1])).toEqual([
      'maas-test-control-plane',
      'maas-test-control-plane',
    ]);
  });

  test('does not query MaaS resources when setup is opted out and no run namespace exists', () => {
    fs.writeFileSync(configPath, variables.replace('SHARED_E2E_MODEL_FIXTURE: qwen35-08b\n', ''));
    expect(run('setup', { originalCluster: server }).status).toBe(0);
    expect(run('cleanup', { originalCluster: server }).status).toBe(0);

    expect(readCalls().map(({ args }) => args.slice(0, 3))).toEqual([
      ['whoami', '--show-server'],
      [`--server=${server}`, 'get', 'namespace'],
    ]);
    expect(readResources()).toEqual({ 'namespace//another-run': unrelatedNamespace });
  });

  test('keeps the model namespace when a governance resource cannot be deleted', () => {
    expect(run('setup').status).toBe(0);
    const { SHARED_E2E_MODEL }: { SHARED_E2E_MODEL: SharedE2EModel } = YAML.parse(
      fs.readFileSync(configPath, 'utf8'),
    );

    const cleanup = run('cleanup', { failDeleteKind: 'maassubscription.maas.opendatahub.io' });
    expect(cleanup.status).toBe(1);
    expect(cleanup.stderr).toContain('Shared model cleanup failed');
    expect(readResources()[`namespace//${SHARED_E2E_MODEL.namespace}`]).toBeDefined();
    expect(runStateFiles()).toHaveLength(1);

    expect(run('cleanup').status).toBe(0);
    expect(readResources()).toEqual({ 'namespace//another-run': unrelatedNamespace });
    expect(runStateFiles()).toEqual([]);
  });

  test('keeps retry state when valid test variables cannot be updated', () => {
    expect(run('setup').status).toBe(0);
    const cleanup = run('cleanup', { failDescriptorWrite: true });
    expect(cleanup.status).toBe(1);
    expect(cleanup.stderr).toContain('Simulated descriptor rewrite failure');
    expect(runStateFiles()).toHaveLength(1);
    expect(YAML.parse(fs.readFileSync(configPath, 'utf8')).SHARED_E2E_MODEL).toBeDefined();
    expect(readResources()).toEqual({ 'namespace//another-run': unrelatedNamespace });

    expect(run('cleanup').status).toBe(0);
    expect(YAML.parse(fs.readFileSync(configPath, 'utf8'))).toEqual(YAML.parse(variables));
    expect(runStateFiles()).toEqual([]);
  });

  test('refuses to recover missing run state on a different cluster', () => {
    expect(run('setup', { originalCluster: server }).status).toBe(0);
    const [stateFile] = runStateFiles();
    fs.unlinkSync(path.join(directory, stateFile));
    const activeCluster = 'https://api.other.example.test:6443';
    fs.writeFileSync(configPath, variables.replace(server, activeCluster));
    const resourcesBeforeCleanup = readResources();
    const callCount = readCalls().length;

    const cleanup = run('cleanup', { activeCluster, originalCluster: server });

    expect(cleanup.status).toBe(1);
    expect(cleanup.stderr).toContain('must match the original OpenShift cluster');
    expect(readCalls().slice(callCount)).toEqual([{ args: ['whoami', '--show-server'] }]);
    expect(readResources()).toEqual(resourcesBeforeCleanup);
  });

  test.each(['SHARED_E2E_MODEL_FIXTURE: [\n', 'SHARED_E2E_MODEL_FIXTURE: *missing\n'])(
    'cleans up from saved state when the test configuration contains invalid YAML (%j)',
    (invalidYaml) => {
      expect(run('setup').status).toBe(0);
      fs.writeFileSync(configPath, invalidYaml);

      const cleanup = run('cleanup');
      expect(cleanup.status).toBe(0);
      expect(fs.readFileSync(configPath, 'utf8')).toBe(invalidYaml);
      expect(readResources()).toEqual({ 'namespace//another-run': unrelatedNamespace });
      expect(runStateFiles()).toEqual([]);
    },
  );

  test('cleans up after the fixture selector is cleared', () => {
    expect(run('setup').status).toBe(0);
    const config = YAML.parseDocument(fs.readFileSync(configPath, 'utf8'));
    config.delete('SHARED_E2E_MODEL_FIXTURE');
    fs.writeFileSync(configPath, config.toString());

    const cleanup = run('cleanup');
    expect(cleanup.status).toBe(0);
    expect(YAML.parse(fs.readFileSync(configPath, 'utf8'))).toEqual({
      OCP_API_URL: server,
      OCP_ADMIN_USER: { USERNAME: 'test-admin' },
    });
    expect(readResources()).toEqual({ 'namespace//another-run': unrelatedNamespace });
    expect(runStateFiles()).toEqual([]);
  });

  test('refuses cleanup on a different cluster even if the test configuration now selects it', () => {
    expect(run('setup').status).toBe(0);
    const activeCluster = 'https://api.other.example.test:6443';
    const resourcesBeforeCleanup = readResources();
    const callCount = readCalls().length;
    fs.writeFileSync(configPath, variables.replace(server, activeCluster));

    const cleanup = run('cleanup', { activeCluster });
    expect(cleanup.status).toBe(1);
    expect(cleanup.stderr).toContain('must match the shared model run state');
    expect(readCalls().slice(callCount)).toEqual([{ args: ['whoami', '--show-server'] }]);
    expect(readResources()).toEqual(resourcesBeforeCleanup);
    expect(runStateFiles()).toHaveLength(1);
  });

  test.each([false, true])(
    'refuses to delete a same-name namespace owned by another run (missing state: %s)',
    (missingState) => {
      expect(run('setup').status).toBe(0);
      const config: { SHARED_E2E_MODEL: SharedE2EModel } = YAML.parse(
        fs.readFileSync(configPath, 'utf8'),
      );
      const { namespace } = config.SHARED_E2E_MODEL;
      const key = `namespace//${namespace}`;
      const replacement = {
        metadata: { name: namespace, labels: { 'opendatahub.io/e2e-run': 'another-run' } },
      };
      const callCount = readCalls().length;
      fs.writeFileSync(resourcesPath, JSON.stringify({ ...readResources(), [key]: replacement }));

      if (missingState) {
        const [stateFile] = runStateFiles();
        fs.unlinkSync(path.join(directory, stateFile));
      }

      const cleanup = run('cleanup', { originalCluster: missingState ? server : '' });
      expect(cleanup.status).toBe(1);
      expect(cleanup.stderr).toContain(`Ownership check failed for namespace/${namespace}`);
      expect(readCalls().slice(callCount)).not.toContainEqual({
        args: [
          `--server=${server}`,
          'delete',
          'namespace',
          namespace,
          '--ignore-not-found',
          '--timeout=2m',
        ],
      });
      expect(readResources()[key]).toEqual(replacement);
      expect(runStateFiles()).toHaveLength(missingState ? 0 : 1);
    },
  );
});
