/* eslint-disable @typescript-eslint/consistent-type-assertions, @typescript-eslint/restrict-template-expressions */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import YAML from 'yaml';

type Credentials = {
  USERNAME?: string;
  PASSWORD?: string;
};
type TestVariables = {
  OCP_API_URL?: string;
  OCP_ADMIN_USER?: Credentials;
  OCP_ADMIN_TOKEN?: string;
  MAAS_PORTAL_E2E_KEYCLOAK_NAMESPACE?: string;
};

const sharedEnvironmentScript = path.join(__dirname, 'maas-portal-shared-environment.sh');
const upstreamTenantARealm = path.join(__dirname, 'realms', 'tenant-a-realm.json');
// Keep this default aligned with TENANT_NAMESPACE in the shared environment script.
const defaultTenantControlPlaneNamespace = 'ai-tenants';
// Keep this prefix aligned with the temporary-issuer guard in the shared environment script.
const keycloakNamePrefix = 'maas-e2e-kc-';

const upstreamPortalIdentity = (): { organizationId: string; userGroups: string[] } => {
  const realm = JSON.parse(fs.readFileSync(upstreamTenantARealm, 'utf8')) as {
    users?: Array<{
      username?: string;
      groups?: string[];
      attributes?: { maasOrganizationId?: string[]; maasOrganizationRoles?: string[] };
    }>;
  };
  const admin = realm.users?.find(({ username }) => username === 'grid_admin');
  const regular = realm.users?.find(({ username }) => username === 'grid_non_admin');
  const organizationId = admin?.attributes?.maasOrganizationId?.[0];
  const regularOrganizationId = regular?.attributes?.maasOrganizationId?.[0];
  if (
    !organizationId ||
    organizationId !== regularOrganizationId ||
    !admin.groups?.includes('ai-grid-admins') ||
    !regular?.attributes?.maasOrganizationRoles?.includes('users')
  ) {
    return fail(
      'The vendored tenant-a realm must contain grid_admin and grid_non_admin in the same organization with their expected roles.',
    );
  }
  return {
    organizationId,
    // The Portal test subscription is intentionally restricted to its dedicated group.
    userGroups: [`${organizationId}/portal-e2e-users`],
  };
};

const fail = (message: string): never => {
  throw new Error(`[MaaS Portal E2E setup] ${message}`);
};

const run = (command: string, args: string[], environment: NodeJS.ProcessEnv): string => {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    env: environment,
    // Keep setup stderr captured so prerequisite failures are returned to the
    // Cypress task instead of being reduced to "setup script failed".
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  if (result.error || result.status !== 0) {
    const details =
      result.error?.message ||
      [result.stdout, result.stderr]
        .filter(
          (output): output is string => typeof output === 'string' && output.trim().length > 0,
        )
        .join('\n')
        .trim();
    const safeArgs = args.map((arg, index) =>
      args[index - 1] === '--password' || args[index - 1] === '--token' ? '[redacted]' : arg,
    );
    fail(`${command} ${safeArgs.join(' ')} failed${details ? `: ${details}` : ''}`);
  }

  return result.stdout.trim();
};

const readTestVariables = (): TestVariables => {
  const configPath = process.env.CY_TEST_CONFIG;
  if (!configPath) {
    return {};
  }

  const absolutePath = path.resolve(configPath);
  if (!fs.existsSync(absolutePath)) {
    fail(`CY_TEST_CONFIG does not exist: ${absolutePath}`);
  }

  return (YAML.parse(fs.readFileSync(absolutePath, 'utf8')) as TestVariables | undefined) ?? {};
};

const runEnvironmentScript = (environment: NodeJS.ProcessEnv, args: string[] = []): string => {
  if (!fs.existsSync(sharedEnvironmentScript)) {
    fail(`Environment script does not exist: ${sharedEnvironmentScript}`);
  }
  console.log(`[MaaS Portal E2E setup] Running ${sharedEnvironmentScript}`);
  return run('bash', [sharedEnvironmentScript, ...args], environment);
};

const parsePortalUrl = (output: string): string => {
  const portalUrl = output.trim();
  try {
    if (new URL(portalUrl).protocol === 'https:') {
      return portalUrl;
    }
  } catch {
    fail('The setup script must print only the generated HTTPS Portal URL to stdout.');
  }
  return fail(`The setup script must print an HTTPS Portal URL; received ${portalUrl}`);
};

const setupClusterAccess = (variables: TestVariables): NodeJS.ProcessEnv => {
  const kubeconfigDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'maas-portal-e2e-'));
  fs.chmodSync(kubeconfigDirectory, 0o700);
  const kubeconfig = path.join(kubeconfigDirectory, 'kubeconfig');
  const environment = { ...process.env, KUBECONFIG: kubeconfig };
  try {
    const server =
      process.env.OC_SERVER ||
      process.env.CYPRESS_OC_SERVER ||
      process.env.OCP_API_URL ||
      variables.OCP_API_URL?.trim() ||
      '';

    const admin = variables.OCP_ADMIN_USER;
    const username = admin?.USERNAME || process.env.ADMIN_USER_USERNAME || '';
    const password = admin?.PASSWORD || process.env.ADMIN_USER_PASSWORD || '';
    const token = process.env.OCP_ADMIN_TOKEN || variables.OCP_ADMIN_TOKEN?.trim() || '';
    if ((!username || !password) && !token) {
      fail(
        'The MaaS Portal E2E requires OCP_API_URL and either OCP_ADMIN_TOKEN or OCP_ADMIN_USER ' +
          'in CY_TEST_CONFIG (or equivalent environment variables).',
      );
    }
    if (!server) {
      fail('The MaaS Portal E2E requires an OpenShift API server URL.');
    }

    // oc has no password-stdin mode. The password is passed only to this short-lived child
    // process and is never logged by this runner.
    if (token) {
      run(
        'oc',
        ['login', '--server', server, '--token', token, '--insecure-skip-tls-verify'],
        environment,
      );
    } else {
      run(
        'oc',
        [
          'login',
          '--server',
          server,
          '--username',
          username,
          '--password',
          password,
          '--insecure-skip-tls-verify',
        ],
        environment,
      );
    }
    return environment;
  } catch (error) {
    fs.rmSync(kubeconfigDirectory, { recursive: true, force: true });
    throw error;
  }
};

export const setupMaaSPortalE2E = (): {
  environment: NodeJS.ProcessEnv;
  kubeconfig: string;
  portalUrl: string;
  tenantName: string;
  tenantControlPlaneNamespace: string;
  tenantNamespace: string;
  apiGatewayName: string;
  apiGatewayNamespace: string;
  cleanup: () => void;
} => {
  const variables = readTestVariables();
  const configuredKeycloakNamespace =
    process.env.MAAS_PORTAL_E2E_KEYCLOAK_NAMESPACE?.trim() ||
    variables.MAAS_PORTAL_E2E_KEYCLOAK_NAMESPACE?.trim() ||
    '';
  if (
    configuredKeycloakNamespace &&
    (configuredKeycloakNamespace.length > 63 ||
      !/^[a-z0-9](?:[-a-z0-9]*[a-z0-9])?$/.test(configuredKeycloakNamespace))
  ) {
    fail('MAAS_PORTAL_E2E_KEYCLOAK_NAMESPACE must be a valid Kubernetes namespace name.');
  }
  const environment = setupClusterAccess(variables);
  const kubeconfig = environment.KUBECONFIG ?? fail('The temporary KUBECONFIG was not created.');
  const kubeconfigDirectory = path.dirname(kubeconfig);
  const setupStateFile = path.join(kubeconfigDirectory, 'keycloak-state.json');
  const suffix = randomBytes(4).toString('hex');
  const tenantControlPlaneNamespace =
    environment.MAAS_PORTAL_E2E_TENANT_NAMESPACE || defaultTenantControlPlaneNamespace;
  environment.MAAS_PORTAL_E2E_NAMESPACE = configuredKeycloakNamespace || `maas-e2e-${suffix}`;
  if (configuredKeycloakNamespace) {
    environment.MAAS_PORTAL_E2E_KEYCLOAK_NAMESPACE = configuredKeycloakNamespace;
  } else {
    delete environment.MAAS_PORTAL_E2E_KEYCLOAK_NAMESPACE;
  }
  environment.MAAS_PORTAL_E2E_API_GATEWAY_NAME = 'maas-default-gateway';
  environment.MAAS_PORTAL_E2E_TENANT_NAME = 'models-as-a-service';
  environment.MAAS_PORTAL_E2E_TENANT_NAMESPACE = tenantControlPlaneNamespace;
  environment.MAAS_PORTAL_E2E_KEYCLOAK_NAME = `${keycloakNamePrefix}${suffix}`;
  environment.MAAS_PORTAL_E2E_OIDC_CLIENT_SECRET_NAME = `maas-e2e-oidc-${suffix}`;

  const cleanupKubeconfig = (): void => {
    fs.rmSync(kubeconfigDirectory, { recursive: true, force: true });
  };

  try {
    // Use the deployed Portal and temporarily change the default AITenant's
    // OIDC configuration, restoring it during cleanup.
    const generatedPassword = (): string => randomBytes(24).toString('base64url');
    const portalAdminUsername = 'grid_admin';
    const portalAdminPassword = generatedPassword();
    const portalUserUsername = 'grid_non_admin';
    const portalUserPassword = generatedPassword();
    environment.MAAS_PORTAL_ADMIN_USER_USERNAME = portalAdminUsername;
    environment.MAAS_PORTAL_ADMIN_USER_PASSWORD = portalAdminPassword;
    environment.MAAS_PORTAL_USER_USERNAME = portalUserUsername;
    environment.MAAS_PORTAL_USER_PASSWORD = portalUserPassword;
    const upstreamIdentity = upstreamPortalIdentity();
    const { organizationId, userGroups } = upstreamIdentity;
    environment.MAAS_PORTAL_ORGANIZATION_ID = organizationId;
    environment.MAAS_PORTAL_USER_GROUPS = userGroups.join(',');
    environment.MAAS_PORTAL_E2E_STATE_FILE = setupStateFile;

    const portalUrl = parsePortalUrl(runEnvironmentScript(environment));
    const tenantNamespace = run(
      'oc',
      [
        'get',
        'aitenant',
        environment.MAAS_PORTAL_E2E_TENANT_NAME,
        '-n',
        tenantControlPlaneNamespace,
        '-o',
        'jsonpath={.status.tenantNamespace}',
      ],
      environment,
    );
    if (!tenantNamespace) {
      fail('The selected MaaS AITenant did not report its tenant namespace.');
    }
    return {
      environment,
      kubeconfig,
      portalUrl,
      tenantName: environment.MAAS_PORTAL_E2E_TENANT_NAME,
      tenantControlPlaneNamespace,
      tenantNamespace,
      apiGatewayName: environment.MAAS_PORTAL_E2E_API_GATEWAY_NAME,
      apiGatewayNamespace: environment.MAAS_PORTAL_E2E_GATEWAY_NAMESPACE || 'openshift-ingress',
      cleanup: () => {
        try {
          runEnvironmentScript(environment, ['cleanup']);
          cleanupKubeconfig();
        } catch (error) {
          console.error(
            `[MaaS Portal E2E setup] Cleanup failed. Recovery state remains in ${kubeconfigDirectory}.`,
          );
          throw error;
        }
      },
    };
  } catch (error) {
    try {
      if (fs.existsSync(setupStateFile)) {
        runEnvironmentScript(environment, ['cleanup']);
      }
    } catch (cleanupError) {
      console.error(
        `[MaaS Portal E2E setup] Cleanup failed. Recovery state remains in ${kubeconfigDirectory}.`,
      );
      throw cleanupError;
    } finally {
      if (!fs.existsSync(setupStateFile)) {
        cleanupKubeconfig();
      }
    }
    throw error;
  }
};
