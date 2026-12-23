import { mockSubscriptionFormData, type MaasGovernanceFormData } from '../__mocks__/maasFixtures';

export * from '../__mocks__/maasFixtures';

/** Intercept the four governance list endpoints used by MaaSGovernanceContext. */
export const interceptMaasGovernanceData = (
  data: MaasGovernanceFormData = mockSubscriptionFormData(),
): void => {
  cy.interceptOdh('GET /maas/api/v1/all-subscriptions', { data: data.subscriptions });
  cy.interceptOdh('GET /maas/api/v1/all-policies', { data: data.policies });
  cy.interceptOdh('GET /maas/api/v1/all-maas-models', { data: data.modelRefs });
  cy.interceptOdh('GET /maas/api/v1/all-groups', { data: data.groups });
};

type RecordedMaasRequest = { request: string; tenant: string | string[] | undefined };

/** Records every request to the MaaS BFF with its tenant header, without changing the mocks. */
export const recordMaasRequests = (): RecordedMaasRequest[] => {
  const requests: RecordedMaasRequest[] = [];
  cy.intercept({ url: '/maas/api/v1/**', middleware: true }, (req) => {
    requests.push({
      request: `${req.method} ${new URL(req.url).pathname}`,
      tenant: req.headers['x-maas-tenant'],
    });
  });
  return requests;
};
