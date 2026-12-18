import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { MaaSPortalKeycloakConfig } from '../cypress/types';

// Invokes `maas-portal-shared-environment.sh ensure`, supplying credentials read from
// CY_TEST_CONFIG under MAAS_PORTAL_KEYCLOAK. Relies on whichever `oc` session is already
// authenticated. Secret values are never echoed to output.

const sharedEnvironmentScript = path.join(__dirname, 'maas-portal-shared-environment.sh');

const fail = (message: string): never => {
  throw new Error(`[MaaS Portal Keycloak ensure] ${message}`);
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const readTestVariables = (): Record<string, unknown> => {
  const configPath = process.env.CY_TEST_CONFIG;
  if (!configPath) {
    return fail('CY_TEST_CONFIG must point to the test variables file.');
  }
  const absolutePath = path.resolve(configPath);
  if (!fs.existsSync(absolutePath)) {
    fail(`CY_TEST_CONFIG does not exist: ${absolutePath}`);
  }
  let variables: unknown;
  try {
    variables = YAML.parse(fs.readFileSync(absolutePath, 'utf8'));
  } catch {
    // Parser errors may embed the file path; that file contains sensitive values.
    return fail('CY_TEST_CONFIG contains invalid YAML.');
  }
  return isRecord(variables) ? variables : {};
};

const requiredString = (block: Record<string, unknown>, keys: string[]): string => {
  const name = `MAAS_PORTAL_KEYCLOAK.${keys.join('.')}`;
  const value = keys.reduce<unknown>(
    (current, key) => (isRecord(current) ? current[key] : undefined),
    block,
  );
  if (typeof value !== 'string' || !value.trim()) {
    return fail(`${name} must be a non-empty string in CY_TEST_CONFIG.`);
  }
  return value;
};

const readKeycloakConfig = (variables: Record<string, unknown>): MaaSPortalKeycloakConfig => {
  const block = variables.MAAS_PORTAL_KEYCLOAK;
  if (!isRecord(block)) {
    return fail('CY_TEST_CONFIG has no MAAS_PORTAL_KEYCLOAK block.');
  }
  return {
    CLIENT_SECRET: requiredString(block, ['CLIENT_SECRET']),
    ADMIN_USER: {
      USERNAME: requiredString(block, ['ADMIN_USER', 'USERNAME']),
      PASSWORD: requiredString(block, ['ADMIN_USER', 'PASSWORD']),
    },
    USER: {
      USERNAME: requiredString(block, ['USER', 'USERNAME']),
      PASSWORD: requiredString(block, ['USER', 'PASSWORD']),
    },
    OTHER_USERS_PASSWORD: requiredString(block, ['OTHER_USERS_PASSWORD']),
  };
};

// Process env takes precedence over CY_TEST_CONFIG for this setting, as in maas-portal-e2e.ts.
const keycloakNamespace = (variables: Record<string, unknown>): string | undefined => {
  const fromEnvironment = process.env.MAAS_PORTAL_E2E_KEYCLOAK_NAMESPACE?.trim();
  if (fromEnvironment) {
    return fromEnvironment;
  }
  const configured = variables.MAAS_PORTAL_E2E_KEYCLOAK_NAMESPACE;
  if (configured === undefined || configured === null) {
    return undefined;
  }
  if (typeof configured !== 'string') {
    return fail('MAAS_PORTAL_E2E_KEYCLOAK_NAMESPACE must be a string in CY_TEST_CONFIG.');
  }
  return configured.trim() || undefined;
};

const main = (): number => {
  const variables = readTestVariables();
  const keycloak = readKeycloakConfig(variables);
  const namespace = keycloakNamespace(variables);
  const environment: NodeJS.ProcessEnv = {
    ...process.env,
    MAAS_PORTAL_KEYCLOAK_CLIENT_SECRET: keycloak.CLIENT_SECRET,
    MAAS_PORTAL_ADMIN_USER_USERNAME: keycloak.ADMIN_USER.USERNAME,
    MAAS_PORTAL_ADMIN_USER_PASSWORD: keycloak.ADMIN_USER.PASSWORD,
    MAAS_PORTAL_USER_USERNAME: keycloak.USER.USERNAME,
    MAAS_PORTAL_USER_PASSWORD: keycloak.USER.PASSWORD,
    MAAS_PORTAL_KEYCLOAK_OTHER_USERS_PASSWORD: keycloak.OTHER_USERS_PASSWORD,
    ...(namespace ? { MAAS_PORTAL_E2E_KEYCLOAK_NAMESPACE: namespace } : {}),
  };
  const result = spawnSync('bash', [sharedEnvironmentScript, 'ensure'], {
    env: environment,
    stdio: 'inherit',
  });
  if (result.error) {
    return fail(`Could not run ${sharedEnvironmentScript}: ${result.error.message}`);
  }
  return result.status ?? 1;
};

try {
  process.exitCode = main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
