import { describe, expect as assert, it } from '@jest/globals';
import {
  decideExistingKeycloak,
  type MaaSPortalKeycloakVariables,
  type PortalTenant,
} from '../maasPortalExistingKeycloak';

const issuerUrl = 'https://keycloak.example.com/realms/openshift-ai-maas-portal';
const portalUrl = 'https://portal.example.com/maas-portal/';
const variables: MaaSPortalKeycloakVariables = {
  ISSUER_URL: issuerUrl,
  CLIENT_ID: 'maas-consumer-portal',
  CLIENT_SECRET: 'test-only-secret',
  ADMIN_USER: { USERNAME: 'grid_admin', PASSWORD: 'test-only-admin' },
  PORTAL_USER: { USERNAME: 'grid_non_admin', PASSWORD: 'test-only-user' },
};

const buildTenant = (
  issuer: string | undefined,
  status: Partial<NonNullable<PortalTenant['status']>> = {},
): PortalTenant => ({
  metadata: { generation: 2 },
  spec: issuer ? { oidc: { issuerUrl: issuer } } : {},
  status: {
    tenantNamespace: 'tenant-workload',
    conditions: [
      { type: 'OIDCReady', status: 'True', observedGeneration: 2 },
      { type: 'ConsumerPortalProxyReady', status: 'True', observedGeneration: 2 },
    ],
    consumerPortal: { authMode: 'OIDC', url: portalUrl },
    ...status,
  },
});

const errorOf = (...args: Parameters<typeof decideExistingKeycloak>): string => {
  try {
    decideExistingKeycloak(...args);
  } catch (error) {
    return String(error);
  }
  throw new Error('Expected decideExistingKeycloak to throw');
};

describe('decideExistingKeycloak', () => {
  it('runs with the values from the variables when the realm is set up', () => {
    assert(decideExistingKeycloak(buildTenant(issuerUrl), true, variables)).toEqual({
      portalUrl,
      keycloak: {
        issuerUrl,
        clientId: 'maas-consumer-portal',
        clientSecret: 'test-only-secret',
        adminUser: { username: 'grid_admin', password: 'test-only-admin' },
        portalUser: { username: 'grid_non_admin', password: 'test-only-user' },
      },
    });
  });

  it.each([
    ['there is no AITenant', null],
    ['the AITenant has no issuer', buildTenant(undefined)],
    ['the AITenant has another issuer', buildTenant('https://other.example.com/realms/tenant-a')],
  ])('skips without the client Secret when %s', (_, tenant) => {
    assert(decideExistingKeycloak(tenant, false, variables)).toEqual({
      skipReason: assert.any(String),
    });
  });

  it.each<[string, PortalTenant, boolean, MaaSPortalKeycloakVariables | undefined, string]>([
    [
      'the AITenant has no tenant namespace',
      buildTenant(undefined, { tenantNamespace: undefined }),
      false,
      variables,
      'has no status.tenantNamespace',
    ],
    ['the client Secret is missing', buildTenant(issuerUrl), false, variables, 'does not exist'],
    ['the issuer is missing', buildTenant(undefined), true, variables, 'is not our realm'],
    [
      'the issuer is another realm',
      buildTenant('https://keycloak.example.com/realms/tenant-a'),
      true,
      variables,
      'is not our realm',
    ],
    [
      'our realm is on another host than in the variables',
      buildTenant('https://other.example.com/realms/openshift-ai-maas-portal'),
      true,
      variables,
      'differs from the test variables',
    ],
    ['the variables are missing', buildTenant(issuerUrl), true, undefined, 'ISSUER_URL is missing'],
    [
      'the variables and the client Secret are missing',
      buildTenant(issuerUrl),
      false,
      undefined,
      'ISSUER_URL is missing',
    ],
    [
      'one variable is blank',
      buildTenant(issuerUrl),
      true,
      { ...variables, CLIENT_SECRET: ' ' },
      'CLIENT_SECRET is missing',
    ],
    [
      'the sign-in mode is wrong',
      buildTenant(issuerUrl, { consumerPortal: { authMode: 'OpenShift', url: portalUrl } }),
      true,
      variables,
      'authMode',
    ],
    [
      'there is no Portal URL',
      buildTenant(issuerUrl, { consumerPortal: { authMode: 'OIDC' } }),
      true,
      variables,
      'consumerPortal.url',
    ],
    [
      'a condition is from an older generation',
      buildTenant(issuerUrl, {
        conditions: [
          { type: 'OIDCReady', status: 'True', observedGeneration: 1 },
          { type: 'ConsumerPortalProxyReady', status: 'True', observedGeneration: 2 },
        ],
      }),
      true,
      variables,
      'condition OIDCReady',
    ],
    [
      'a condition is not True',
      buildTenant(issuerUrl, {
        conditions: [
          { type: 'OIDCReady', status: 'True', observedGeneration: 2 },
          { type: 'ConsumerPortalProxyReady', status: 'False', observedGeneration: 2 },
        ],
      }),
      true,
      variables,
      'condition ConsumerPortalProxyReady',
    ],
  ])('fails when %s, without printing a value', (_, tenant, secretExists, values, message) => {
    const error = errorOf(tenant, secretExists, values);
    assert(error).toContain(message);
    assert(error).not.toMatch(/example\.com|test-only/);
  });
});
