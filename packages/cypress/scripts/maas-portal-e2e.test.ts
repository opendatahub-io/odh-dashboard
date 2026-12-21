import { describe, expect, test } from '@jest/globals';
import { checkIssuer, existingPortalIdentity, readDefaultTenant } from './maas-portal-e2e';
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
