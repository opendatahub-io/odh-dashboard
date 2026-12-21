/* eslint-disable camelcase */
import { EventEmitter } from 'node:events';
import https from 'node:https';
import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import {
  authenticatePortalUser,
  cleanupPortalResources,
  portalApiDependencies,
  PortalResourceCleanup,
} from './maas-portal-cleanup';
import { checkIssuer } from './maas-portal-e2e';

const input: PortalResourceCleanup = {
  modelName: 'portal-e2e-model-test',
  subscriptionName: 'portal-e2e-sub-test',
  policyName: 'portal-e2e-policy-test',
  apiKeyName: 'portal-e2e-key-test',
  keyCreationAttempted: true,
  tenantName: 'test-tenant',
  tenantControlPlaneNamespace: 'ai-tenants',
  tenantNamespace: 'ai-tenant-test',
  gatewayNamespace: 'openshift-ingress',
  portalUrl: 'https://portal.example.test/maas-portal',
  username: 'test-user',
  password: 'test-only-password',
};

test('reads the OIDC client Secret from the tenant workload namespace', async () => {
  const reads: string[][] = [];
  const token = await authenticatePortalUser(input, {
    oc: (args) => {
      reads.push(args);
      if (args[1] === 'aitenant') {
        return JSON.stringify({
          status: { tenantNamespace: input.tenantNamespace },
          spec: {
            oidc: {
              issuerUrl: 'https://issuer.example.test',
              clientId: 'test',
              clientSecretRef: { name: 'portal-client', key: 'clientSecret' },
            },
          },
        });
      }
      return JSON.stringify({
        data: { clientSecret: Buffer.from('test-secret').toString('base64') },
      });
    },
    request: async () => ({ status: 200, body: { access_token: 'test-token' } }),
  });
  expect(token).toBe('test-token');
  expect(reads[1]).toEqual([
    'get',
    'secret',
    'portal-client',
    '-n',
    input.tenantNamespace,
    '-o',
    'json',
  ]);
});

test('revokes only the matching key across pages and deletes only named resources', async () => {
  const deletes: string[][] = [];
  const revoked: string[] = [];
  let searches = 0;
  const errors = await cleanupPortalResources(input, {
    oc: (args) => {
      if (args[0] === 'delete') {
        deletes.push(args);
        return '';
      }
      return JSON.stringify({
        spec: { oidc: { issuerUrl: 'https://issuer.example.test', clientId: 'test' } },
      });
    },
    request: async (url, method) => {
      if (url.endsWith('/token')) {
        return { status: 200, body: { access_token: 'test-token' } };
      }
      if (url.endsWith('/search')) {
        searches += 1;
        return {
          status: 200,
          body: {
            data:
              searches === 1
                ? [{ id: 'unrelated', name: 'someone-elses-key', status: 'active' }]
                : [{ id: 'ours', name: input.apiKeyName, status: 'active' }],
            has_more: searches === 1,
          },
        };
      }
      if (method === 'DELETE') {
        revoked.push(url);
      }
      return { status: 200, body: { status: 'revoked' } };
    },
  });
  expect(errors).toEqual([]);
  expect(revoked).toEqual(['https://portal.example.test/v1/api-keys/ours']);
  expect(deletes.map((args) => args.slice(1, 5))).toEqual([
    ['maassubscription', input.subscriptionName, '-n', input.tenantNamespace],
    ['maasauthpolicy', input.policyName, '-n', input.tenantNamespace],
    ['maasmodelref', input.modelName, '-n', input.tenantNamespace],
    ['externalmodels.inference.opendatahub.io', input.modelName, '-n', input.tenantNamespace],
    ['externalproviders.inference.opendatahub.io', input.modelName, '-n', input.tenantNamespace],
    ['secret', input.modelName, '-n', input.tenantNamespace],
    ['service', `${input.modelName}-backend`, '-n', input.tenantNamespace],
    ['secret', `${input.modelName}-backend-tls`, '-n', input.tenantNamespace],
    ['deployment', input.modelName, '-n', input.tenantNamespace],
    ['configmap', `${input.modelName}-server`, '-n', input.tenantNamespace],
    ['secret', `${input.modelName}-ca`, '-n', input.gatewayNamespace],
  ]);
});

test('continues deleting resources after revocation and individual deletion failures', async () => {
  const deleted: string[] = [];
  const errors = await cleanupPortalResources(input, {
    oc: (args) => {
      if (args[0] === 'get') {
        throw new Error('Tenant lookup failed');
      }
      deleted.push(args[1]);
      if (args[1] === 'maassubscription') {
        throw new Error('Deletion timed out');
      }
      return '';
    },
    request: async () => {
      throw new Error('Should not make an HTTP request');
    },
  });
  expect(errors).toHaveLength(2);
  expect(deleted).toHaveLength(11);
});

test('does not require OIDC credentials when the test failed before key creation', async () => {
  const errors = await cleanupPortalResources(
    { ...input, keyCreationAttempted: false },
    {
      oc: (args) => {
        expect(args[0]).toBe('delete');
        return '';
      },
      request: async () => {
        throw new Error('Should not authenticate');
      },
    },
  );
  expect(errors).toEqual([]);
});

test('rejects non-test resource names before any cluster operation', async () => {
  await expect(
    cleanupPortalResources(
      { ...input, modelName: 'existing-model' },
      {
        oc: () => {
          throw new Error('Must not access the cluster');
        },
        request: async () => {
          throw new Error('Must not access the API');
        },
      },
    ),
  ).rejects.toThrow(/Refusing cleanup/);
});

test('reports a key that remains active after a successful DELETE response', async () => {
  const errors = await cleanupPortalResources(input, {
    oc: (args) =>
      args[0] === 'get'
        ? JSON.stringify({
            spec: { oidc: { issuerUrl: 'https://issuer.example.test', clientId: 'test' } },
          })
        : '',
    request: async (url) => {
      if (url.endsWith('/token')) {
        return { status: 200, body: { access_token: 'test-token' } };
      }
      if (url.endsWith('/search')) {
        return {
          status: 200,
          body: { data: [{ id: 'ours', name: input.apiKeyName, status: 'active' }] },
        };
      }
      return { status: 200, body: { status: 'active' } };
    },
  });
  expect(errors).toHaveLength(1);
  expect(errors[0]).toMatch(/could not verify revocation/);
});

test('uses the given client and checks certificates when the realm already exists', async () => {
  const requests: { url: string; body?: string; tls?: unknown }[] = [];
  const errors = await cleanupPortalResources(
    input,
    {
      oc: (args) => {
        if (args[0] !== 'delete') {
          throw new Error('Must not read the client from the cluster');
        }
        return '';
      },
      request: async (url, _method, body, _token, tls) => {
        requests.push({ url, body, tls });
        if (url.endsWith('/token')) {
          return { status: 200, body: { access_token: 'test-token' } };
        }
        if (url.endsWith('/search')) {
          return {
            status: 200,
            body: { data: [{ id: 'ours', name: input.apiKeyName, status: 'active' }] },
          };
        }
        return { status: 200, body: { status: 'revoked' } };
      },
    },
    {
      issuerUrl: 'https://issuer.example.test/realms/existing',
      clientId: 'existing-client',
      clientSecret: 'test-secret',
      adminUser: { username: 'test-admin', password: 'test-only-password' },
      portalUser: { username: 'test-user', password: 'test-only-password' },
      clusterCa: ['test-ca'],
    },
  );
  expect(errors).toEqual([]);
  const [login, ...apiCalls] = requests;
  expect(login.url).toBe(
    'https://issuer.example.test/realms/existing/protocol/openid-connect/token',
  );
  expect(new URLSearchParams(login.body).get('client_secret')).toBe('test-secret');
  expect(login.tls).toBeUndefined();
  expect(apiCalls.map(({ tls }) => tls)).toEqual(Array(3).fill({ ca: ['test-ca'] }));
});

test('keeps certificate checks off in setup mode', async () => {
  const tlsOptions: unknown[] = [];
  await cleanupPortalResources(input, {
    oc: (args) =>
      args[0] === 'get'
        ? JSON.stringify({
            spec: { oidc: { issuerUrl: 'https://issuer.example.test', clientId: 'test' } },
          })
        : '',
    request: async (url, _method, _body, _token, tls) => {
      tlsOptions.push(tls);
      return url.endsWith('/token')
        ? { status: 200, body: { access_token: 'test-token' } }
        : { status: 200, body: { data: [] } };
    },
  });
  expect(tlsOptions).toEqual(Array(2).fill({ rejectUnauthorized: false }));
});

test('reports a refused sign-in by status only', async () => {
  const error = await authenticatePortalUser(
    input,
    {
      oc: () => '',
      request: async () => ({ status: 401, body: { error: 'unauthorized_client' } }),
    },
    {
      issuerUrl: 'https://issuer.example.test/realms/existing',
      clientId: 'existing-client',
      clientSecret: 'test-secret',
      adminUser: { username: 'test-admin', password: 'test-only-password' },
      portalUser: { username: 'test-user', password: 'test-only-password' },
    },
  ).catch(String);
  expect(error).toMatch(/OIDC login failed \(HTTP 401\); check the client ID/);
  expect(error).not.toMatch(/example\.test|existing-client|test-secret|test-user|test-only/);
});

describe('certificate checks when Cypress turns them off for the process', () => {
  const issuerUrl = 'https://issuer.example.test/realms/existing';
  const originalSetting = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  let sent: { path: string; rejectUnauthorized?: boolean; ca?: unknown }[];

  beforeEach(() => {
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
    sent = [];
    // Answers every call without network and records the options https.request really gets.
    const fakeRequest = (
      url: string,
      options: https.RequestOptions,
      onResponse: (response: EventEmitter) => void,
    ): unknown => {
      const { pathname } = new URL(url);
      sent.push({
        path: pathname,
        rejectUnauthorized: options.rejectUnauthorized,
        ca: options.ca,
      });
      let body: unknown = { status: 'revoked' };
      if (pathname.endsWith('/openid-configuration')) {
        body = { issuer: issuerUrl };
      } else if (pathname.endsWith('/token')) {
        body = { access_token: 'test-token' };
      } else if (pathname.endsWith('/search')) {
        body = { data: [{ id: 'ours', name: input.apiKeyName, status: 'active' }] };
      }
      return Object.assign(new EventEmitter(), {
        setTimeout: () => undefined,
        end: () => {
          const response = Object.assign(new EventEmitter(), { statusCode: 200 });
          onResponse(response);
          response.emit('data', JSON.stringify(body));
          response.emit('end');
        },
      });
    };
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
    jest.spyOn(https, 'request').mockImplementation(fakeRequest as unknown as typeof https.request);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    if (originalSetting === undefined) {
      delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    } else {
      process.env.NODE_TLS_REJECT_UNAUTHORIZED = originalSetting;
    }
  });

  const oc = (args: string[]): string =>
    args[0] === 'get' ? JSON.stringify({ spec: { oidc: { issuerUrl, clientId: 'test' } } }) : '';

  test('stay on for the issuer and the MaaS API with an existing realm', async () => {
    await checkIssuer(issuerUrl);
    const errors = await cleanupPortalResources(
      input,
      { ...portalApiDependencies, oc },
      {
        issuerUrl,
        clientId: 'existing-client',
        clientSecret: 'test-secret',
        adminUser: { username: 'test-admin', password: 'test-only-password' },
        portalUser: { username: 'test-user', password: 'test-only-password' },
        clusterCa: ['test-ca'],
      },
    );
    expect(errors).toEqual([]);
    const key = { path: '/v1/api-keys/ours', rejectUnauthorized: true, ca: ['test-ca'] };
    expect(sent).toEqual([
      {
        path: '/realms/existing/.well-known/openid-configuration',
        rejectUnauthorized: true,
        ca: undefined,
      },
      {
        path: '/realms/existing/protocol/openid-connect/token',
        rejectUnauthorized: true,
        ca: undefined,
      },
      { path: '/v1/api-keys/search', rejectUnauthorized: true, ca: ['test-ca'] },
      key,
      key,
    ]);
  });

  test('stay off in setup mode', async () => {
    const errors = await cleanupPortalResources(input, { ...portalApiDependencies, oc });
    expect(errors).toEqual([]);
    expect(sent.map(({ rejectUnauthorized }) => rejectUnauthorized)).toEqual(Array(4).fill(false));
  });
});
