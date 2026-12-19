import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from '@jest/globals';

const script = path.join(__dirname, 'maas-portal-keycloak-ensure.ts');
const sharedEnvironmentScript = path.join(__dirname, 'maas-portal-shared-environment.sh');

const secrets = {
  clientSecret: 'client-secret-5d1e',
  adminPassword: 'admin-password-8a2f',
  userPassword: 'user-password-3c7b',
  otherPassword: 'other-password-9e4d',
};
const keycloakBlock = `MAAS_PORTAL_KEYCLOAK:
  CLIENT_SECRET: ${secrets.clientSecret}
  ADMIN_USER:
    USERNAME: grid_admin
    PASSWORD: ${secrets.adminPassword}
  USER:
    USERNAME: grid_non_admin
    PASSWORD: ${secrets.userPassword}
  OTHER_USERS_PASSWORD: ${secrets.otherPassword}
`;
const variables = `OCP_API_URL: https://api.keycloak-ensure.example.test:6443
${keycloakBlock}`;
const forwardedVariables = [
  'MAAS_PORTAL_KEYCLOAK_CLIENT_SECRET',
  'MAAS_PORTAL_ADMIN_USER_USERNAME',
  'MAAS_PORTAL_ADMIN_USER_PASSWORD',
  'MAAS_PORTAL_USER_USERNAME',
  'MAAS_PORTAL_USER_PASSWORD',
  'MAAS_PORTAL_KEYCLOAK_OTHER_USERS_PASSWORD',
  'MAAS_PORTAL_E2E_KEYCLOAK_NAMESPACE',
];

// Stub `bash`: persist argv and propagated env vars, emit one stdout line,
// then exit using the code in FAKE_BASH_STATUS.
const fakeBash = `#!/bin/sh
printf '%s\\n' "$*" > "$FAKE_BASH_DIR/args"
for name in ${forwardedVariables.join(' ')}; do
  eval "value=\\\${$name-<unset>}"
  printf '%s=%s\\n' "$name" "$value" >> "$FAKE_BASH_DIR/env"
done
echo 'https://maas.apps.example.test/maas-portal/'
exit "$FAKE_BASH_STATUS"
`;

describe('maas-portal-keycloak-ensure', () => {
  let directory: string;
  let configPath: string;

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'maas-portal-keycloak-ensure-'));
    configPath = path.join(directory, 'test-variables.yml');
    fs.writeFileSync(path.join(directory, 'bash'), fakeBash, { mode: 0o700 });
  });

  afterEach(() => {
    fs.rmSync(directory, { recursive: true, force: true });
  });

  const run = (config: string | undefined, extra: NodeJS.ProcessEnv = {}, status = '0') => {
    if (config !== undefined) {
      fs.writeFileSync(configPath, config);
    }
    const environment: NodeJS.ProcessEnv = Object.fromEntries(
      Object.entries(process.env).filter(
        ([key]) => !key.startsWith('MAAS_PORTAL_') && key !== 'CY_TEST_CONFIG',
      ),
    );
    return spawnSync(process.execPath, ['--import', require.resolve('tsx'), script], {
      encoding: 'utf8',
      env: {
        ...environment,
        PATH: `${directory}${path.delimiter}${process.env.PATH ?? ''}`,
        FAKE_BASH_DIR: directory,
        FAKE_BASH_STATUS: status,
        ...(config !== undefined ? { CY_TEST_CONFIG: configPath } : {}),
        ...extra,
      },
      timeout: 15_000,
    });
  };

  const forwarded = (): Record<string, string> =>
    Object.fromEntries(
      fs
        .readFileSync(path.join(directory, 'env'), 'utf8')
        .trim()
        .split('\n')
        .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
    );
  const scriptRan = (): boolean => fs.existsSync(path.join(directory, 'args'));
  const expectNoSecret = (output: string): void =>
    Object.values(secrets).forEach((value) => expect(output).not.toContain(value));

  test('should pass the MAAS_PORTAL_KEYCLOAK block to ensure mode as environment variables', () => {
    const result = run(variables);

    expect(result.status).toBe(0);
    expect(fs.readFileSync(path.join(directory, 'args'), 'utf8').trim()).toBe(
      `${sharedEnvironmentScript} ensure`,
    );
    expect(forwarded()).toEqual({
      MAAS_PORTAL_KEYCLOAK_CLIENT_SECRET: secrets.clientSecret,
      MAAS_PORTAL_ADMIN_USER_USERNAME: 'grid_admin',
      MAAS_PORTAL_ADMIN_USER_PASSWORD: secrets.adminPassword,
      MAAS_PORTAL_USER_USERNAME: 'grid_non_admin',
      MAAS_PORTAL_USER_PASSWORD: secrets.userPassword,
      MAAS_PORTAL_KEYCLOAK_OTHER_USERS_PASSWORD: secrets.otherPassword,
      MAAS_PORTAL_E2E_KEYCLOAK_NAMESPACE: '<unset>',
    });
    // Parent stdout should match the ensure script output with no rewriting.
    expect(result.stdout).toBe('https://maas.apps.example.test/maas-portal/\n');
    expectNoSecret(`${result.stdout}${result.stderr}`);
  });

  test('should exit with the status of the ensure script', () => {
    const result = run(variables, {}, '3');

    expect(result.status).toBe(3);
    expectNoSecret(`${result.stdout}${result.stderr}`);
  });

  test('should take the Keycloak namespace from CY_TEST_CONFIG unless the environment sets it', () => {
    const config = `${variables}MAAS_PORTAL_E2E_KEYCLOAK_NAMESPACE: keycloak-from-config\n`;

    expect(run(config).status).toBe(0);
    expect(forwarded().MAAS_PORTAL_E2E_KEYCLOAK_NAMESPACE).toBe('keycloak-from-config');

    fs.rmSync(path.join(directory, 'env'));
    expect(run(config, { MAAS_PORTAL_E2E_KEYCLOAK_NAMESPACE: 'keycloak-from-env' }).status).toBe(0);
    expect(forwarded().MAAS_PORTAL_E2E_KEYCLOAK_NAMESPACE).toBe('keycloak-from-env');
  });

  test('should fail without running the script when the MAAS_PORTAL_KEYCLOAK block is missing', () => {
    const result = run('OCP_API_URL: https://api.keycloak-ensure.example.test:6443\n');

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('CY_TEST_CONFIG has no MAAS_PORTAL_KEYCLOAK block.');
    expect(scriptRan()).toBe(false);
  });

  test.each([
    { key: 'CLIENT_SECRET', config: variables.replace(secrets.clientSecret, "''") },
    {
      key: 'ADMIN_USER.PASSWORD',
      config: variables.replace(`PASSWORD: ${secrets.adminPassword}`, 'PASSWORD:'),
    },
    { key: 'USER.USERNAME', config: variables.replace('USERNAME: grid_non_admin', 'USERNAME: 42') },
    {
      key: 'OTHER_USERS_PASSWORD',
      config: variables.replace(`  OTHER_USERS_PASSWORD: ${secrets.otherPassword}\n`, ''),
    },
  ])(
    'should fail without printing values when $key is missing or not a string',
    ({ key, config }) => {
      const result = run(config);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain(
        `MAAS_PORTAL_KEYCLOAK.${key} must be a non-empty string in CY_TEST_CONFIG.`,
      );
      expect(scriptRan()).toBe(false);
      expectNoSecret(`${result.stdout}${result.stderr}`);
    },
  );

  test('should fail without quoting the file when CY_TEST_CONFIG is invalid YAML', () => {
    const result = run(`${keycloakBlock}  broken: [${secrets.clientSecret}\n`);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('CY_TEST_CONFIG contains invalid YAML.');
    expect(scriptRan()).toBe(false);
    expectNoSecret(`${result.stdout}${result.stderr}`);
  });

  test('should fail when CY_TEST_CONFIG is not set', () => {
    const result = run(undefined);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('CY_TEST_CONFIG must point to the test variables file.');
    expect(scriptRan()).toBe(false);
  });
});
