/* eslint-disable camelcase */
import { expect, test } from '@jest/globals';
import {
  authenticatePortalUser,
  cleanupPortalResources,
  PortalResourceCleanup,
} from './maas-portal-cleanup';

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
