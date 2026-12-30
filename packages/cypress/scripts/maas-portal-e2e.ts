/* eslint-disable @typescript-eslint/consistent-type-assertions, @typescript-eslint/restrict-template-expressions */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { spawnSync } from 'node:child_process';
import YAML from 'yaml';
import {
  authenticatePortalUser,
  portalApiDependencies,
  type ExistingKeycloak,
} from './maas-portal-cleanup';
import type { MaaSPortalSetupResult } from '../cypress/types';
import {
  decideExistingKeycloak,
  MAAS_PORTAL_REALM_MARKER,
  type MaaSPortalKeycloakVariables,
  type PortalTenant,
} from '../cypress/utils/maasPortalExistingKeycloak';

type Credentials = {
  USERNAME?: string;
  PASSWORD?: string;
};
type TestVariables = {
  OCP_API_URL?: string;
  OCP_ADMIN_USER?: Credentials;
  OCP_ADMIN_TOKEN?: string;
  MAAS_PORTAL_KEYCLOAK?: MaaSPortalKeycloakVariables;
};

const existingRealm = path.join(__dirname, 'realms', 'openshift-ai-maas-portal-realm.json');
const defaultTenantControlPlaneNamespace = 'ai-tenants';
const defaultTenantName = 'models-as-a-service';

/** The organization of the realm's two users, and the group they are both in. */
export const existingPortalIdentity = (): { organizationId: string; userGroups: string[] } => {
  const realm = JSON.parse(fs.readFileSync(existingRealm, 'utf8')) as {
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
      `${path.basename(
        existingRealm,
      )} must contain grid_admin and grid_non_admin in the same organization with their expected roles.`,
    );
  }
  return { organizationId, userGroups: [`${organizationId}/ai-grid-admins`] };
};

const fail = (message: string): never => {
  throw new Error(`[MaaS Portal E2E setup] ${message}`);
};

const run = (command: string, args: string[], environment: NodeJS.ProcessEnv): string => {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    env: environment,
    // Keep stderr captured so prerequisite failures are returned to the
    // Cypress task instead of being lost in the console.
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

const setupClusterAccess = (variables: TestVariables): NodeJS.ProcessEnv => {
  const kubeconfigDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'maas-portal-e2e-'));
  fs.chmodSync(kubeconfigDirectory, 0o700);
  const kubeconfig = path.join(kubeconfigDirectory, 'kubeconfig');
  const environment = { ...process.env, KUBECONFIG: kubeconfig };
  try {
    const server =
      process.env.OC_SERVER || process.env.OCP_API_URL || variables.OCP_API_URL?.trim() || '';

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

/** Check the issuer over a verified connection before the browser sends it a password. */
export const checkIssuer = async (
  issuerUrl: string,
  request = portalApiDependencies.request,
): Promise<void> => {
  const { status, body } = await request(`${issuerUrl}/.well-known/openid-configuration`, 'GET');
  if (status !== 200 || (body as { issuer?: string } | null)?.issuer !== issuerUrl) {
    fail(`The Keycloak issuer did not return its own OIDC configuration (HTTP ${status}).`);
  }
};

export const readDefaultTenant = (
  namespace: string,
  environment: NodeJS.ProcessEnv,
  oc = run,
): PortalTenant | null => {
  try {
    const output = oc(
      'oc',
      ['get', 'aitenant', defaultTenantName, '-n', namespace, '--ignore-not-found', '-o', 'json'],
      environment,
    );
    return output ? (JSON.parse(output) as PortalTenant) : null;
  } catch (error) {
    // A cluster without MaaS does not have the AITenant CRD.
    if (error instanceof Error && error.message.includes("doesn't have a resource type")) {
      return null;
    }
    throw error;
  }
};

/**
 * Sign in through the realm the default AITenant already uses. This changes nothing on the
 * cluster, and its cleanup only removes the temporary kubeconfig.
 */
export const prepareExistingMaaSPortal = async ({
  readVariables = readTestVariables,
  accessCluster = setupClusterAccess,
  oc = run,
  request = portalApiDependencies.request,
} = {}): Promise<
  | { skipReason: string }
  | { details: MaaSPortalSetupResult; keycloak: ExistingKeycloak; cleanup: () => void }
> => {
  const variables = readVariables();
  const environment = accessCluster(variables);
  const kubeconfig = environment.KUBECONFIG ?? fail('The temporary KUBECONFIG was not created.');
  const cleanup = (): void => {
    fs.rmSync(path.dirname(kubeconfig), { recursive: true, force: true });
  };

  try {
    const tenant = readDefaultTenant(
      environment.MAAS_PORTAL_E2E_TENANT_NAMESPACE || defaultTenantControlPlaneNamespace,
      environment,
      oc,
    );
    const tenantNamespace = tenant?.status?.tenantNamespace ?? '';
    const clientSecretExists =
      !!tenantNamespace &&
      !!oc(
        'oc',
        [
          'get',
          'secret',
          MAAS_PORTAL_REALM_MARKER,
          '-n',
          tenantNamespace,
          '--ignore-not-found',
          '-o',
          'name',
        ],
        environment,
      );
    const decision = decideExistingKeycloak(
      tenant,
      clientSecretExists,
      variables.MAAS_PORTAL_KEYCLOAK,
      () =>
        oc(
          'oc',
          ['get', 'ingresses.config.openshift.io', 'cluster', '-o', 'jsonpath={.spec.domain}'],
          environment,
        ),
    );
    if ('skipReason' in decision) {
      cleanup();
      return decision;
    }

    const { keycloak, portalUrl } = decision;
    await checkIssuer(keycloak.issuerUrl, request);
    // Without this, a wrong client ID or secret would show up only in the API-key cleanup.
    await authenticatePortalUser(keycloak, request);
    const ingressCa = oc(
      'oc',
      [
        'get',
        'configmap',
        'default-ingress-cert',
        '-n',
        'openshift-config-managed',
        '-o',
        'jsonpath={.data.ca-bundle\\.crt}',
      ],
      environment,
    );
    if (!ingressCa) {
      fail('ConfigMap openshift-config-managed/default-ingress-cert has no ca-bundle.crt.');
    }

    const { adminUser, portalUser } = keycloak;
    return {
      details: {
        kubeconfig,
        portalUrl,
        tenantNamespace,
        // The fallbacks are the defaults of these fields in the AITenant CRD.
        apiGatewayName: tenant?.status?.gatewayRef?.name || 'maas-default-gateway',
        apiGatewayNamespace: tenant?.status?.gatewayRef?.namespace || 'openshift-ingress',
        ...existingPortalIdentity(),
        adminUser: { AUTH_TYPE: '', USERNAME: adminUser.username, PASSWORD: adminUser.password },
        portalUser: { AUTH_TYPE: '', USERNAME: portalUser.username, PASSWORD: portalUser.password },
      },
      keycloak: { ...keycloak, clusterCa: [...tls.getCACertificates('default'), ingressCa] },
      cleanup,
    };
  } catch (error) {
    cleanup();
    throw error;
  }
};
