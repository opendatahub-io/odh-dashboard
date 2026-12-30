import { spawnSync } from 'child_process';
import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import YAML, { type Document } from 'yaml';
import type { SharedE2EModel, TestConfig } from '../cypress/types';

const fixtureName = 'qwen35-08b';
const defaultMaaSNamespace = 'models-as-a-service';
const maasNamespaceLabel = 'opendatahub.io/maas-governance-namespace';
const maasApi = 'maas.opendatahub.io/v1alpha1';
const serviceKind = 'llminferenceservice.serving.kserve.io';
const modelRefKind = 'maasmodelref.maas.opendatahub.io';

type Resource = {
  apiVersion: string;
  kind: string;
  metadata: { name: string; namespace?: string; labels?: Record<string, string> };
};

type ResourceRef = { kind: string; name: string; namespace?: string };
type RunState = { fixture: typeof fixtureName; origin: string; maasNamespace: string };

class InvalidTestConfig extends Error {}

const getMaaSNamespace = (configured: unknown): string => {
  if (configured === undefined) {
    return defaultMaaSNamespace;
  }
  if (
    typeof configured !== 'string' ||
    !/^[a-z0-9](?:[-a-z0-9]{0,61}[a-z0-9])?$/.test(configured)
  ) {
    throw new Error('MAAS_SUBSCRIPTION_NAMESPACE must be a valid Kubernetes namespace.');
  }
  return configured;
};

// The exec session is authenticated to Kubernetes. The vLLM pod serves the model with a local TLS certificate.
const directProbe = `
import http.client, json, ssl, sys

connection = http.client.HTTPSConnection('127.0.0.1', 8000, context=ssl._create_unverified_context(), timeout=75)
connection.request('POST', '/v1/chat/completions', json.dumps({
    'model': sys.argv[1],
    'messages': [{'role': 'user', 'content': 'Reply with exactly the word READY.'}],
    'temperature': 0,
    'max_tokens': 16,
    'chat_template_kwargs': {'enable_thinking': False},
}), {'Content-Type': 'application/json'})
response = connection.getresponse()
if response.status != 200:
    raise SystemExit(f'The shared model returned HTTP {response.status} during the readiness probe.')
choices = json.load(response).get('choices') or []
if not choices or not (choices[0].get('message', {}).get('content') or '').strip():
    raise SystemExit('The shared model did not return a generated reply.')
`;

const oc = (args: string[], options: { input?: string; timeout?: number } = {}): string => {
  const result = spawnSync('oc', args, {
    encoding: 'utf8',
    input: options.input,
    timeout: options.timeout ?? 30_000,
  });
  const command = args.find((arg) => !arg.startsWith('-')) ?? 'command';
  if (result.error) {
    throw new Error(`oc ${command} failed: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const diagnostics = result.stderr.trim().replace(/(\bUser ")[^"]+("\s)/g, '$1[redacted]$2');
    throw new Error(`oc ${command} failed: ${diagnostics || `exit ${String(result.status)}`}`);
  }
  return result.stdout.trim();
};

const writeAtomicFile = (filePath: string, contents: string, exclusive = false): void => {
  const tempDir = fs.mkdtempSync(path.join(path.dirname(filePath), '.shared-e2e-write-'));
  try {
    const tempPath = path.join(tempDir, path.basename(filePath));
    fs.writeFileSync(tempPath, contents, { mode: 0o600 });
    if (exclusive) {
      // Publish a complete marker without replacing the state of another setup using this ID.
      fs.linkSync(tempPath, filePath);
    } else {
      fs.renameSync(tempPath, filePath);
    }
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
};

const readConfig = (
  configPath: string,
): { path: string; document: Document; config: Partial<TestConfig> | undefined } => {
  const resolvedPath = fs.realpathSync(configPath);
  const document = YAML.parseDocument(fs.readFileSync(resolvedPath, 'utf8'));
  if (document.errors.length) {
    throw new InvalidTestConfig('CY_TEST_CONFIG contains invalid YAML.');
  }
  try {
    return { path: resolvedPath, document, config: document.toJSON() };
  } catch {
    throw new InvalidTestConfig('CY_TEST_CONFIG contains invalid YAML.');
  }
};

const readRunState = (statePath: string): RunState | undefined => {
  let contents: string;
  try {
    contents = fs.readFileSync(statePath, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
  const state: Partial<RunState> | null = JSON.parse(contents);
  if (state?.fixture !== fixtureName || typeof state.origin !== 'string') {
    throw new Error('The shared model run state is invalid.');
  }
  return {
    fixture: state.fixture,
    origin: state.origin,
    maasNamespace: getMaaSNamespace(state.maasNamespace),
  };
};

const main = (): void => {
  const [action, runId] = process.argv.slice(2);
  if ((action !== 'setup' && action !== 'cleanup') || !runId) {
    throw new Error(
      'Usage: node --import tsx scripts/shared-e2e-model.ts <setup|cleanup> <run-id>',
    );
  }
  if (!process.env.CY_TEST_CONFIG) {
    throw new Error('CY_TEST_CONFIG must point to the runner’s test variables.');
  }

  // Anchor discovery to the original path so cleanup can find its marker even if the YAML is gone.
  const configPath = path.resolve(process.env.CY_TEST_CONFIG);
  const stateId = createHash('sha256').update(`${configPath}\0${runId}`).digest('hex');
  const statePath = path.join(path.dirname(configPath), `.shared-e2e-model-${stateId}.json`);
  const setupConfig = action === 'setup' ? readConfig(configPath) : undefined;
  const originalCluster = process.env.SHARED_E2E_MODEL_CLUSTER_URL;
  const originalOrigin = originalCluster ? new URL(originalCluster).origin : undefined;
  let clusterSource = setupConfig ? 'OCP_API_URL in CY_TEST_CONFIG' : 'the shared model run state';
  let state: RunState | undefined;
  let recoverWithoutState = false;
  if (setupConfig) {
    const { config } = setupConfig;
    const fixture = config?.SHARED_E2E_MODEL_FIXTURE;
    if (fixture == null || fixture === '') {
      return;
    }
    if (fixture !== fixtureName) {
      throw new Error(`SHARED_E2E_MODEL_FIXTURE must be ${fixtureName}.`);
    }
    if (!config?.OCP_API_URL) {
      throw new Error('OCP_API_URL is required in CY_TEST_CONFIG for the shared model.');
    }
    state = {
      fixture,
      origin: new URL(config.OCP_API_URL).origin,
      maasNamespace: getMaaSNamespace(config.MAAS_SUBSCRIPTION_NAMESPACE),
    };
  } else {
    state = readRunState(statePath);
    // Jenkins retains the URL before setup so marker loss never redirects cleanup to another cluster.
    if (!state && originalOrigin) {
      clusterSource = 'the original OpenShift cluster';
      recoverWithoutState = true;
      state = { fixture: fixtureName, origin: originalOrigin, maasNamespace: defaultMaaSNamespace };
    }
  }
  if (!state) {
    return;
  }
  const target = new URL(state.origin);
  if (originalOrigin && originalOrigin !== target.origin) {
    throw new Error('The shared model target must match the original OpenShift cluster.');
  }
  const active = new URL(oc(['whoami', '--show-server']));
  if (
    target.protocol !== 'https:' ||
    target.origin !== state.origin ||
    active.origin !== target.origin
  ) {
    throw new Error(`The logged-in OpenShift cluster must match ${clusterSource}.`);
  }
  const run = (args: string[], options?: Parameters<typeof oc>[1]): string =>
    oc([`--server=${target.origin}`, ...args], options);
  const id = createHash('sha256').update(`${target.origin}\0${runId}`).digest('hex').slice(0, 12);
  const namespace = `shared-e2e-model-${id}`;
  const labels = {
    'app.kubernetes.io/managed-by': 'dashboard-shared-e2e-model',
    'opendatahub.io/e2e-run': id,
  };

  const refArgs = ({ kind, name, namespace: ns }: ResourceRef): string[] => [
    kind,
    name,
    ...(ns ? ['-n', ns] : []),
  ];
  const readOwnedResource = (ref: ResourceRef): Resource | undefined => {
    const raw = run(['get', ...refArgs(ref), '--ignore-not-found', '-o', 'json']);
    if (!raw) {
      return undefined;
    }
    const resource: Resource = JSON.parse(raw);
    if (Object.entries(labels).some(([key, value]) => resource.metadata.labels?.[key] !== value)) {
      throw new Error(`Ownership check failed for ${ref.kind}/${ref.name}.`);
    }
    return resource;
  };
  const clearPublishedDescriptor = (): void => {
    let variables: ReturnType<typeof readConfig>;
    try {
      variables = readConfig(configPath);
    } catch (error) {
      if (
        error instanceof InvalidTestConfig ||
        (error instanceof Error && 'code' in error && error.code === 'ENOENT')
      ) {
        return;
      }
      throw error;
    }
    if (variables.config?.SHARED_E2E_MODEL?.namespace === namespace) {
      variables.document.delete('SHARED_E2E_MODEL');
      writeAtomicFile(variables.path, variables.document.toString());
    }
  };

  const project = { kind: 'namespace', name: namespace };
  if (recoverWithoutState) {
    const ownedProject = readOwnedResource(project);
    // A run creates its namespace before governance resources and deletes it last.
    if (!ownedProject) {
      clearPublishedDescriptor();
      return;
    }
    state.maasNamespace = getMaaSNamespace(ownedProject.metadata.labels?.[maasNamespaceLabel]);
    console.log(
      '[shared E2E model] Run state missing. Recovering cleanup from the owned namespace.',
    );
  }
  const subscription = {
    kind: 'maassubscription.maas.opendatahub.io',
    name: namespace,
    namespace: state.maasNamespace,
  };
  const policy = {
    kind: 'maasauthpolicy.maas.opendatahub.io',
    name: namespace,
    namespace: state.maasNamespace,
  };
  const workload = { kind: serviceKind, name: fixtureName, namespace };
  const modelRef = { kind: modelRefKind, name: fixtureName, namespace };
  const apply = (ref: ResourceRef, resource: Resource): void => {
    readOwnedResource(ref);
    run(['apply', '-f', '-'], {
      input: JSON.stringify({
        ...resource,
        metadata: { ...resource.metadata, labels: { ...resource.metadata.labels, ...labels } },
      }),
    });
  };

  const cleanup = (): void => {
    const errors: string[] = [];
    const remove = (ref: ResourceRef): void => {
      try {
        if (readOwnedResource(ref)) {
          run(['delete', ...refArgs(ref), '--ignore-not-found', '--timeout=2m'], {
            timeout: 125_000,
          });
        }
      } catch (error) {
        errors.push(error instanceof Error ? error.message : String(error));
      }
    };
    // Keep the model route available until the governance controllers finish deletion.
    [subscription, policy].forEach(remove);
    if (!errors.length) {
      remove(project);
    }
    if (errors.length) {
      throw new Error(`Shared model cleanup failed for run ${namespace}: ${errors.join('\n')}`);
    }
    clearPublishedDescriptor();
    fs.rmSync(statePath, { force: true });
  };
  if (!setupConfig) {
    cleanup();
    return;
  }

  const username = setupConfig.config?.OCP_ADMIN_USER?.USERNAME;
  if (typeof username !== 'string' || !username.trim()) {
    throw new Error(
      'OCP_ADMIN_USER.USERNAME is required for the shared model’s MaaS subscription.',
    );
  }
  const user = username.trim();
  const manifestPath = path.join(
    __dirname,
    '../cypress/fixtures/resources/shared-e2e-model',
    `${state.fixture}.yaml`,
  );
  const manifest: Resource = YAML.parse(
    fs
      .readFileSync(manifestPath, 'utf8')
      .replaceAll('{{MODEL_NAMESPACE}}', namespace)
      .replaceAll('{{MODEL_NAME}}', fixtureName),
  );

  writeAtomicFile(statePath, `${JSON.stringify(state)}\n`, true);
  try {
    console.log(`[shared E2E model] Preparing ${namespace}/${fixtureName}`);
    apply(project, {
      apiVersion: 'v1',
      kind: 'Namespace',
      metadata: { name: namespace, labels: { [maasNamespaceLabel]: state.maasNamespace } },
    });
    apply(workload, manifest);
    // The startup probe allows ten minutes after scheduling, plus time for readiness to propagate.
    run(['wait', '--for=condition=Ready', ...refArgs(workload), '--timeout=12m'], {
      timeout: 725_000,
    });
    run(
      [
        'exec',
        '-n',
        namespace,
        `deployment/${fixtureName}-kserve`,
        '-c',
        'main',
        '--',
        'python3',
        '-c',
        directProbe,
        fixtureName,
      ],
      { timeout: 95_000 },
    );

    const maasResource = (kind: string, ref: ResourceRef, spec: object) => ({
      apiVersion: maasApi,
      kind,
      metadata: {
        name: ref.name,
        namespace: ref.namespace,
        annotations: { 'openshift.io/display-name': ref.name },
      },
      spec,
    });
    const subjects = { groups: [], users: [user] };
    const publishedModel = { name: fixtureName, namespace };
    apply(
      modelRef,
      maasResource('MaaSModelRef', modelRef, {
        modelRef: { kind: 'LLMInferenceService', name: fixtureName },
      }),
    );
    apply(
      policy,
      maasResource('MaaSAuthPolicy', policy, { modelRefs: [publishedModel], subjects }),
    );
    apply(
      subscription,
      maasResource('MaaSSubscription', subscription, {
        modelRefs: [{ ...publishedModel, tokenRateLimits: [{ limit: 10_000, window: '1h' }] }],
        owner: subjects,
        inferencePriority: 1,
      }),
    );
    [policy, subscription].forEach((ref) => {
      run(['wait', '--for=jsonpath={.status.phase}=Active', ...refArgs(ref), '--timeout=3m'], {
        timeout: 185_000,
      });
    });
    run(['wait', '--for=condition=Ready', ...refArgs(modelRef), '--timeout=3m'], {
      timeout: 185_000,
    });
    const modelAlias = run([
      'get',
      ...refArgs(modelRef),
      '-o',
      'jsonpath={.status.resolvedModelAlias}',
    ]);
    if (!modelAlias) {
      throw new Error('The Ready MaaSModelRef did not publish its model alias.');
    }
    const service = `${fixtureName}-kserve-workload-svc`;
    const port = run([
      'get',
      'service',
      service,
      '-n',
      namespace,
      '-o',
      'jsonpath={.spec.ports[?(@.name=="https")].port}',
    ]);
    if (port !== '8000') {
      throw new Error('The shared model workload service must expose HTTPS on port 8000.');
    }
    const sharedModel: SharedE2EModel = {
      namespace,
      name: fixtureName,
      modelId: fixtureName,
      endpoint: `https://${service}.${namespace}.svc:${port}/v1`,
      maas: { modelAlias, subscriptionName: subscription.name },
    };
    setupConfig.document.set('SHARED_E2E_MODEL', sharedModel);
    writeAtomicFile(setupConfig.path, setupConfig.document.toString());
    console.log(`[shared E2E model] Published ${namespace}/${fixtureName} in CY_TEST_CONFIG`);
  } catch (error) {
    try {
      cleanup();
    } catch (cleanupError) {
      console.error(cleanupError instanceof Error ? cleanupError.message : cleanupError);
    }
    throw error;
  }
};

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
