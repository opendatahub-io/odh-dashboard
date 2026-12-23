import {
  mockAPIKeys,
  mockSubscriptionListItems,
  mockSubscriptions,
} from '@odh-dashboard/cypress/cypress/__mocks__/maasFixtures';

export const portalPath = (pathname = '/'): string => `/maas-portal${pathname}`;
export const maasApi = (pathname: string): string => portalPath(`/maas/api/v1${pathname}`);

export const setupPortalMocks = ({ isMaaSAdmin = false }: { isMaaSAdmin?: boolean } = {}): void => {
  cy.intercept('GET', maasApi('/user'), {
    data: { userId: 'portal-user', clusterAdmin: false },
  });
  cy.intercept('GET', maasApi('/namespaces'), { data: [] });
  cy.intercept('GET', maasApi('/whoami'), {
    data: { sub: 'portal-user', isAdmin: isMaaSAdmin },
  }).as('whoami');
  cy.intercept('POST', maasApi('/api-keys/search/tenant'), {
    // eslint-disable-next-line camelcase
    data: { object: 'list', data: mockAPIKeys(), has_more: false },
  }).as('searchKeys');
  cy.intercept('GET', maasApi('/subscriptions'), { data: mockSubscriptionListItems() });
  cy.intercept('GET', maasApi('/admin-subscriptions'), { data: mockSubscriptions() });
  cy.intercept('GET', maasApi('/api-keys-config'), {
    // eslint-disable-next-line camelcase
    data: { max_expiration_days: 365, ephemeral_max_expiration: '1h' },
  });
  cy.intercept('GET', maasApi('/gateway-url'), {
    data: { url: 'https://inference.example.test' },
  });
  cy.intercept('GET', portalPath('/gen-ai/api/v1/user'), { data: { userId: 'portal-user' } });
  cy.intercept('GET', portalPath('/gen-ai/api/v1/namespaces'), { data: [] });
  cy.intercept('GET', portalPath('/gen-ai/api/v1/lsd/status*'), { data: null });
  cy.intercept('GET', portalPath('/gen-ai/api/v1/aaa/models*'), { data: [] });
  cy.intercept('GET', portalPath('/gen-ai/api/v1/aaa/vectorstores*'), { data: [] });
  cy.intercept('GET', portalPath('/gen-ai/api/v1/lsd/vectorstores*'), { data: [] });
};

/** Records every BFF request of the portal, without changing the mocks. */
export const recordApiRequests = (): { path: string; tenant: string | string[] | undefined }[] => {
  const requests: ReturnType<typeof recordApiRequests> = [];
  cy.intercept({ url: '**/api/v1/**', middleware: true }, (request) => {
    requests.push({
      path: new URL(request.url).pathname,
      tenant: request.headers['x-maas-tenant'],
    });
  });
  return requests;
};

/** The route sets the tenant in the portal: its pages neither look it up nor send the header. */
export const checkNoTenantFromBrowser = (
  requests: ReturnType<typeof recordApiRequests>,
  expectedPath: string,
): void => {
  expect(requests.map(({ path }) => path)).to.include(expectedPath);
  expect(requests.filter(({ path }) => path.endsWith('/tenants'))).to.deep.equal([]);
  expect(requests.filter(({ tenant }) => tenant !== undefined)).to.deep.equal([]);
};
