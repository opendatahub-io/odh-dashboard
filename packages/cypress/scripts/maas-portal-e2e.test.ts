/* eslint-disable camelcase */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from '@jest/globals';
import {
  checkIssuer,
  existingPortalIdentity,
  prepareExistingMaaSPortal,
  readDefaultTenant,
} from './maas-portal-e2e';
import { decideExistingKeycloak } from '../cypress/utils/maasPortalExistingKeycloak';

const issuerUrl = 'https://issuer.example.test/realms/existing';

test('reads the organization and the shared group from our realm definition', () => {
  const { organizationId, userGroups } = existingPortalIdentity();
  expect(organizationId).toMatch(/^[0-9a-f-]{36}$/);
  expect(userGroups).toEqual([`${organizationId}/ai-grid-admins`]);
});

describe('checkIssuer', () => {
  test('accepts an issuer that returns its own configuration, with certificate checks on', async () => {
    const calls: unknown[][] = [];
    await checkIssuer(issuerUrl, async (...args) => {
      calls.push(args);
      return { status: 200, body: { issuer: issuerUrl } };
    });
    expect(calls).toEqual([[`${issuerUrl}/.well-known/openid-configuration`, 'GET']]);
  });

  test.each([
    { status: 404, body: null },
    { status: 200, body: { issuer: 'https://other.example.test/realms/existing' } },
  ])('refuses %j without printing the issuer', async (response) => {
    const error = await checkIssuer(issuerUrl, async () => response).catch(String);
    expect(error).toMatch(/did not return its own OIDC configuration/);
    expect(error).not.toContain('example.test');
  });
});

describe('readDefaultTenant', () => {
  const failWith = (message: string) => (): string => {
    throw new Error(message);
  };

  test('finds no tenant on a cluster without the AITenant CRD, so the spec is skipped', () => {
    const tenant = readDefaultTenant(
      'ai-tenants',
      {},
      failWith('oc get failed: error: the server doesn\'t have a resource type "aitenant"'),
    );
    expect(tenant).toBeNull();
    expect(decideExistingKeycloak(tenant, false, undefined)).toHaveProperty('skipReason');
  });

  test('passes on any other oc error', () => {
    expect(() =>
      readDefaultTenant('ai-tenants', {}, failWith('oc get failed: Unauthorized')),
    ).toThrow('Unauthorized');
  });

  test('returns a tenant without a tenant namespace, which then fails the check', () => {
    const tenant = readDefaultTenant('ai-tenants', {}, () =>
      JSON.stringify({ metadata: { generation: 1 }, spec: {}, status: {} }),
    );
    expect(() => decideExistingKeycloak(tenant, false, undefined)).toThrow(
      'has no status.tenantNamespace',
    );
  });
});

describe('prepareExistingMaaSPortal', () => {
  const realmIssuerUrl = 'https://issuer.example.test/realms/openshift-ai-maas-portal';
  const portalUrl = 'https://portal.example.test/maas-portal/';
  let kubeconfig: string;
  let ocCalls: string[][];

  beforeEach(() => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'maas-portal-prepare-test-'));
    kubeconfig = path.join(directory, 'kubeconfig');
    fs.writeFileSync(kubeconfig, '');
    ocCalls = [];
  });

  afterEach(() => {
    fs.rmSync(path.dirname(kubeconfig), { recursive: true, force: true });
    // Preparing must never change the cluster.
    expect(ocCalls.map(([verb]) => verb)).toEqual(Array(ocCalls.length).fill('get'));
  });

  const prepare = (issuerStatus: number, secret: string, issuer: string, gatewayRef?: object) =>
    prepareExistingMaaSPortal({
      readVariables: () => ({
        MAAS_PORTAL_KEYCLOAK: {
          ISSUER_URL: realmIssuerUrl,
          CLIENT_ID: 'test-client',
          CLIENT_SECRET: 'test-secret',
          ADMIN_USER: { USERNAME: 'test-admin', PASSWORD: 'test-only-admin' },
          PORTAL_USER: { USERNAME: 'test-user', PASSWORD: 'test-only-user' },
        },
      }),
      accessCluster: () => ({ KUBECONFIG: kubeconfig }),
      oc: (_command, args) => {
        ocCalls.push(args);
        if (args[1] === 'secret') {
          return secret;
        }
        if (args[1] === 'configmap') {
          return 'test-ingress-ca';
        }
        return JSON.stringify({
          metadata: { generation: 1 },
          spec: { oidc: { issuerUrl: issuer } },
          status: {
            tenantNamespace: 'tenant-workload',
            gatewayRef,
            conditions: ['OIDCReady', 'ConsumerPortalProxyReady'].map((type) => ({
              type,
              status: 'True',
              observedGeneration: 1,
            })),
            consumerPortal: { authMode: 'OIDC', url: portalUrl },
          },
        });
      },
      request: async (url) =>
        url.endsWith('/token')
          ? { status: 200, body: { access_token: 'test-token' } }
          : { status: issuerStatus, body: { issuer: realmIssuerUrl } },
    });

  test('removes the kubeconfig when the spec is skipped', async () => {
    const prepared = await prepare(200, '', 'https://other.example.test/realms/other');
    expect(prepared).toEqual({ skipReason: expect.any(String) });
    expect(fs.existsSync(path.dirname(kubeconfig))).toBe(false);
  });

  test('removes the kubeconfig when a check fails', async () => {
    await expect(prepare(503, 'secret/test', realmIssuerUrl)).rejects.toThrow('HTTP 503');
    expect(fs.existsSync(path.dirname(kubeconfig))).toBe(false);
  });

  test.each([
    [
      'the Gateway of the tenant',
      { name: 'test-gateway', namespace: 'test-gateways' },
      { apiGatewayName: 'test-gateway', apiGatewayNamespace: 'test-gateways' },
    ],
    [
      'the default Gateway when the tenant reports none',
      undefined,
      { apiGatewayName: 'maas-default-gateway', apiGatewayNamespace: 'openshift-ingress' },
    ],
  ])('returns %s and keeps the kubeconfig until cleanup', async (_, gatewayRef, gateway) => {
    const prepared = await prepare(200, 'secret/test', realmIssuerUrl, gatewayRef);
    if ('skipReason' in prepared) {
      throw new Error(prepared.skipReason);
    }
    expect(prepared.details).toMatchObject({
      kubeconfig,
      portalUrl,
      tenantNamespace: 'tenant-workload',
      ...gateway,
    });
    expect(JSON.stringify(prepared.details)).not.toContain('test-secret');
    expect(prepared.keycloak.clusterCa).toContain('test-ingress-ca');
    expect(fs.existsSync(kubeconfig)).toBe(true);
    prepared.cleanup();
    expect(fs.existsSync(path.dirname(kubeconfig))).toBe(false);
  });
});
