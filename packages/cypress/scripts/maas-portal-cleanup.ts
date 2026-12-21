/* eslint-disable @typescript-eslint/consistent-type-assertions, camelcase */
import { spawnSync } from 'node:child_process';
import https from 'node:https';
import type { MaaSPortalKeycloak } from '../cypress/utils/maasPortalExistingKeycloak';

export type PortalResourceCleanup = {
  modelName: string;
  subscriptionName: string;
  policyName: string;
  apiKeyName: string;
  keyCreationAttempted: boolean;
  tenantName: string;
  tenantControlPlaneNamespace: string;
  tenantNamespace: string;
  gatewayNamespace: string;
  portalUrl: string;
  username: string;
  password: string;
};

type HttpResult = { status: number; body: unknown };
/** Certificate checks are on, against Node's default roots, unless a caller changes them. */
type TlsOptions = { ca?: string[]; rejectUnauthorized?: boolean };
export type CleanupDependencies = {
  oc: (args: string[]) => string;
  request: (
    url: string,
    method: string,
    body?: string,
    token?: string,
    tls?: TlsOptions,
  ) => Promise<HttpResult>;
};
/** The realm the default AITenant already uses, and the roots to trust for the cluster's routes. */
export type ExistingKeycloak = MaaSPortalKeycloak & { clusterCa: string[] };

// Setup mode: test clusters commonly use an ingress CA absent from the local trust store.
const uncheckedTls: TlsOptions = { rejectUnauthorized: false };

export const portalApiDependencies: CleanupDependencies = {
  oc: (args) => {
    const result = spawnSync('oc', ['--request-timeout=30s', ...args], {
      encoding: 'utf8',
      timeout: 70000,
    });
    if (result.status !== 0) {
      const output = `${result.stdout}\n${result.stderr}`;
      if (args.includes('--ignore-not-found') && /not found|notfound/i.test(output)) {
        return result.stdout;
      }
      // Never include command output: secret reads can contain credentials.
      throw new Error(`oc ${args[0]} ${args[1]} failed`);
    }
    return result.stdout;
  },
  request: (url, method, body, token, tls) =>
    new Promise((resolve, reject) => {
      const request = https.request(
        url,
        {
          method,
          // Cypress sets NODE_TLS_REJECT_UNAUTHORIZED=0 for the process that runs tasks, so
          // certificate checks are off unless the request asks for them.
          rejectUnauthorized: true,
          ...tls,
          headers: {
            'Content-Type': token ? 'application/json' : 'application/x-www-form-urlencoded',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
        },
        (response) => {
          let content = '';
          response.on('data', (chunk) => {
            content += String(chunk);
          });
          response.on('error', () => reject(new Error('Cleanup response interrupted')));
          response.on('end', () => {
            let parsed: unknown;
            try {
              parsed = content ? JSON.parse(content) : null;
            } catch {
              parsed = null;
            }
            resolve({ status: response.statusCode ?? 0, body: parsed });
          });
        },
      );
      request.setTimeout(30000, () => request.destroy());
      // Report only the code: the message can contain the Keycloak hostname.
      request.on('error', (error: NodeJS.ErrnoException) =>
        reject(new Error(`HTTP request failed (${error.code ?? 'no error code'})`)),
      );
      request.end(body);
    }),
};

const readTenantClient = (
  input: Pick<PortalResourceCleanup, 'tenantName' | 'tenantControlPlaneNamespace'>,
  deps: CleanupDependencies,
): { issuerUrl: string; clientId: string; clientSecret?: string } => {
  const tenant = JSON.parse(
    deps.oc([
      'get',
      'aitenant',
      input.tenantName,
      '-n',
      input.tenantControlPlaneNamespace,
      '-o',
      'json',
    ]),
  ) as {
    status?: { tenantNamespace?: string };
    spec: {
      oidc: {
        issuerUrl: string;
        clientId: string;
        clientSecretRef?: { name: string; key: string };
      };
    };
  };
  const { oidc } = tenant.spec;
  let clientSecret: string | undefined;
  if (oidc.clientSecretRef) {
    const workloadNamespace = tenant.status?.tenantNamespace;
    if (!workloadNamespace) {
      throw new Error('MaaS tenant workload namespace is missing');
    }
    const secret = JSON.parse(
      deps.oc(['get', 'secret', oidc.clientSecretRef.name, '-n', workloadNamespace, '-o', 'json']),
    ) as { data: Record<string, string> };
    const encoded = secret.data[oidc.clientSecretRef.key];
    if (!encoded) {
      throw new Error('OIDC client secret key is missing');
    }
    clientSecret = Buffer.from(encoded, 'base64').toString('utf8');
  }
  return { issuerUrl: oidc.issuerUrl, clientId: oidc.clientId, clientSecret };
};

// Use MaaS's API so key cleanup does not depend on a particular Postgres deployment.
// DELETE revokes keys; MaaS owns physical deletion according to its retention policy.
export const authenticatePortalUser = async (
  input: Pick<
    PortalResourceCleanup,
    'username' | 'password' | 'tenantName' | 'tenantControlPlaneNamespace'
  >,
  deps: CleanupDependencies = portalApiDependencies,
  existing?: MaaSPortalKeycloak,
): Promise<string> => {
  const client = existing ?? readTenantClient(input, deps);
  const form = new URLSearchParams({
    grant_type: 'password',
    client_id: client.clientId,
    username: input.username,
    password: input.password,
  });
  if (client.clientSecret) {
    form.set('client_secret', client.clientSecret);
  }
  const login = await deps.request(
    `${client.issuerUrl}/protocol/openid-connect/token`,
    'POST',
    form.toString(),
    undefined,
    existing ? undefined : uncheckedTls,
  );
  const token = (login.body as { access_token?: string } | null)?.access_token;
  if (login.status !== 200 || !token) {
    throw new Error(
      `OIDC login failed (HTTP ${login.status}); check the client ID, the client secret and the user, and that the client supports direct access grants`,
    );
  }
  return token;
};

const revokeTestKeys = async (
  input: PortalResourceCleanup,
  deps: CleanupDependencies,
  existing?: ExistingKeycloak,
): Promise<void> => {
  const token = await authenticatePortalUser(input, deps, existing);
  const tls = existing ? { ca: existing.clusterCa } : uncheckedTls;
  const baseUrl = `${new URL(input.portalUrl).origin}/v1/api-keys`;
  const matches: Array<{ id: string; name: string; status: string }> = [];
  let offset = 0;
  for (;;) {
    const result = await deps.request(
      `${baseUrl}/search`,
      'POST',
      JSON.stringify({
        filters: { subscription: input.subscriptionName },
        pagination: { limit: 100, offset },
      }),
      token,
      tls,
    );
    const page = result.body as {
      data?: Array<{ id: string; name: string; status: string }>;
      has_more?: boolean;
    } | null;
    if (result.status !== 200 || !Array.isArray(page?.data)) {
      throw new Error(`API-key cleanup search failed (HTTP ${result.status})`);
    }
    matches.push(...page.data.filter((key) => key.name === input.apiKeyName));
    if (!page.has_more) {
      break;
    }
    if (!page.data.length || offset >= 10000) {
      throw new Error('API-key cleanup pagination did not finish');
    }
    offset += page.data.length;
  }
  for (const key of matches) {
    if (key.status === 'revoked') {
      continue;
    }
    const url = `${baseUrl}/${encodeURIComponent(key.id)}`;
    const result = await deps.request(url, 'DELETE', undefined, token, tls);
    if (result.status !== 200 && result.status !== 204 && result.status !== 404) {
      throw new Error(`API-key revocation failed (HTTP ${result.status})`);
    }
    const check = await deps.request(url, 'GET', undefined, token, tls);
    if (
      check.status !== 404 &&
      (check.status !== 200 || (check.body as { status?: string } | null)?.status !== 'revoked')
    ) {
      throw new Error('API-key cleanup could not verify revocation');
    }
  }
};

export const cleanupPortalResources = async (
  input: PortalResourceCleanup,
  deps: CleanupDependencies = portalApiDependencies,
  existing?: ExistingKeycloak,
): Promise<string[]> => {
  for (const [value, prefix] of [
    [input.modelName, 'portal-e2e-model-'],
    [input.subscriptionName, 'portal-e2e-sub-'],
    [input.policyName, 'portal-e2e-policy-'],
    [input.apiKeyName, 'portal-e2e-key-'],
  ]) {
    if (!value.startsWith(prefix) || !/^[a-z0-9-]{1,63}$/.test(value)) {
      throw new Error('Refusing cleanup of resources without a valid Portal test name');
    }
  }
  const errors: string[] = [];
  const attempt = async (label: string, action: () => void | Promise<void>): Promise<void> => {
    try {
      await action();
    } catch (error) {
      errors.push(`${label}: ${error instanceof Error ? error.message : 'failed'}`);
    }
  };
  // Revoke while the subscription and original test issuer still exist.
  if (input.keyCreationAttempted) {
    await attempt('Revoke test API key', () => revokeTestKeys(input, deps, existing));
  }
  for (const [kind, name] of [
    ['maassubscription', input.subscriptionName],
    ['maasauthpolicy', input.policyName],
    ['maasmodelref', input.modelName],
    ['externalmodels.inference.opendatahub.io', input.modelName],
    ['externalproviders.inference.opendatahub.io', input.modelName],
    ['secret', input.modelName],
    ['service', `${input.modelName}-backend`],
    ['secret', `${input.modelName}-backend-tls`],
    ['deployment', input.modelName],
    ['configmap', `${input.modelName}-server`],
  ]) {
    await attempt(`Delete ${kind}/${name}`, () => {
      deps.oc([
        'delete',
        kind,
        name,
        '-n',
        input.tenantNamespace,
        '--ignore-not-found',
        '--timeout=60s',
      ]);
    });
  }
  await attempt(`Delete provider CA Secret/${input.modelName}-ca`, () => {
    deps.oc([
      'delete',
      'secret',
      `${input.modelName}-ca`,
      '-n',
      input.gatewayNamespace,
      '--ignore-not-found',
      '--timeout=60s',
    ]);
  });
  return errors;
};
