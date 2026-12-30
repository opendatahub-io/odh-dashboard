import { mockDashboardConfig } from '@odh-dashboard/k8s-core/__mocks__/mockDashboardConfig';
import { mockDscStatus } from '@odh-dashboard/plugin-core/__mocks__/mockDscStatus';
import { MODELS_AS_A_SERVICE_READY } from '@odh-dashboard/k8s-core';
import { asProductAdminUser } from '../../../utils/mockUsers';
import { tablePagination } from '../../../pages/components/Pagination';
import { maasGovernancePage, serviceTemplatesTab } from '../../../pages/modelsAsAService';
import {
  interceptMaasGovernanceData,
  mockServiceTemplates,
  mockSubscriptionFormData,
} from '../../../utils/maasUtils';

const setFlags = (flags: { maasServiceTemplates: boolean; inferencePriorityField?: boolean }) =>
  cy.interceptOdh('GET /api/config', mockDashboardConfig({ modelAsService: true, ...flags }));

describe('MaaS governance service templates tab', () => {
  beforeEach(() => {
    asProductAdminUser();
    setFlags({ maasServiceTemplates: true, inferencePriorityField: true });
    cy.interceptOdh(
      'GET /api/dsc/status',
      mockDscStatus({
        conditions: [{ type: MODELS_AS_A_SERVICE_READY, status: 'True', reason: 'Ready' }],
      }),
    );
    cy.interceptOdh('GET /maas/api/v1/user', {
      data: { userId: 'test-user', clusterAdmin: false },
    });
    cy.interceptOdh('GET /maas/api/v1/namespaces', { data: [] });
    interceptMaasGovernanceData();
    cy.interceptOdh('GET /maas/api/v1/service-templates', { data: mockServiceTemplates() }).as(
      'listServiceTemplates',
    );
  });

  it('should show the overview instead of the tab when the feature flag is off', () => {
    setFlags({ maasServiceTemplates: false });
    serviceTemplatesTab.visit();

    maasGovernancePage.findOverviewTab().should('have.attr', 'aria-selected', 'true');
    maasGovernancePage.findAuthPoliciesTab().should('exist');
    maasGovernancePage.findServiceTemplatesTab().should('not.exist');
    cy.get('@listServiceTemplates.all').should('have.length', 0);
  });

  it('should request the list only when the tab is opened', () => {
    maasGovernancePage.visit();
    maasGovernancePage.findServiceTemplatesTab().should('have.attr', 'aria-selected', 'false');
    cy.get('@listServiceTemplates.all').should('have.length', 0);

    maasGovernancePage.findServiceTemplatesTab().click();
    cy.wait('@listServiceTemplates').then(({ request }) => {
      // Without the header, the BFF returns the list of the default tenant.
      expect(request.headers).not.to.have.property('x-maas-tenant');
    });
    cy.url().should('include', '/maas/maas-governance/service-templates');
    serviceTemplatesTab.findRows().should('have.length', 3);
  });

  it('should show every tab when there are templates but no subscriptions, policies or models', () => {
    interceptMaasGovernanceData(
      mockSubscriptionFormData({ groups: [], modelRefs: [], subscriptions: [], policies: [] }),
    );
    serviceTemplatesTab.visit();
    serviceTemplatesTab.findRows().should('have.length', 3);

    maasGovernancePage.findOverviewTab().click();
    maasGovernancePage.findOverviewEmptyState().should('exist');
    maasGovernancePage.findCreateSubscriptionButton().should('exist');
    maasGovernancePage.findCreateAuthPolicyButton().should('exist');
    cy.testA11y();

    maasGovernancePage.findSubscriptionsTab().click();
    maasGovernancePage.findSubscriptionsEmptyState().should('exist');
    maasGovernancePage.findCreateSubscriptionButton().should('exist');
    cy.testA11y();

    maasGovernancePage.findAuthPoliciesTab().click();
    maasGovernancePage.findAuthPoliciesEmptyState().should('exist');
    maasGovernancePage.findCreateAuthPolicyButton().should('exist');
    cy.testA11y();
  });

  it('should show name, model, status, token limits and inference priority', () => {
    serviceTemplatesTab.visit();

    const graniteRow = serviceTemplatesTab.getRow('Granite Premium');
    graniteRow
      .findName()
      .should('contain.text', 'premium-granite-3-8b')
      .and('contain.text', 'High token limit and high priority for production workloads.');
    graniteRow
      .findModel()
      .should('contain.text', 'Granite 3 8B Instruct')
      .and('contain.text', 'granite-3-8b-instruct');
    graniteRow.findStatus().should('have.text', 'Ready');
    graniteRow.findTokenLimits().should('have.text', '1,000,000 / 1 hour');
    graniteRow.findInferencePriority().should('have.text', '10');

    const flanRow = serviceTemplatesTab.getRow('Flan T5 Standard');
    flanRow.findStatus().should('have.text', 'Ready');
    flanRow.findTokenLimits().should('have.text', '10,000 / 1 minute | 500,000 / 24 hours');
    flanRow.findInferencePriority().should('have.text', '-5');

    const llamaRow = serviceTemplatesTab.getRow('Llama 3 Unlimited');
    llamaRow.findStatus().should('have.text', 'Not enabled');
    llamaRow.findTokenLimits().should('have.text', 'Unlimited');
    llamaRow.findInferencePriority().should('have.text', '—');

    // The actions are part of later work, so there must be no button or menu for them yet.
    serviceTemplatesTab.findRows().findByRole('button').should('not.exist');
    cy.testA11y();
  });

  it('should hide the inference priority when its feature flag is off', () => {
    setFlags({ maasServiceTemplates: true, inferencePriorityField: false });
    serviceTemplatesTab.visit();

    serviceTemplatesTab.findRows().should('have.length', 3);
    serviceTemplatesTab.findTable().should('contain.text', 'Token limits');
    serviceTemplatesTab.findTable().should('not.contain.text', 'Inference priority');
    serviceTemplatesTab.getRow('Granite Premium').findInferencePriority().should('not.exist');
  });

  it('should filter by model name, ID and description', () => {
    serviceTemplatesTab.visit();

    serviceTemplatesTab.filterByModel('Granite', 'Granite 3 8B Instruct');
    serviceTemplatesTab.findRows().should('have.length', 1);
    serviceTemplatesTab.getRow('Granite Premium').find().should('exist');

    serviceTemplatesTab.filterByModel('t5-small');
    serviceTemplatesTab.findFilterChip().should('have.text', 't5-small');
    serviceTemplatesTab.findRows().should('have.length', 1);
    serviceTemplatesTab.getRow('Flan T5 Standard').find().should('exist');

    serviceTemplatesTab.filterByModel('complex reasoning');
    serviceTemplatesTab.findRows().should('have.length', 1);
    serviceTemplatesTab.getRow('Llama 3 Unlimited').find().should('exist');

    serviceTemplatesTab.filterByModel('no such model');
    serviceTemplatesTab.findNoResults().should('exist');
    cy.testA11y();
    serviceTemplatesTab.findClearFiltersButton().click();
    serviceTemplatesTab.findRows().should('have.length', 3);
  });

  it('should open the tab, filter and sort with the keyboard', () => {
    maasGovernancePage.visit();
    maasGovernancePage.findServiceTemplatesTab().focus();
    cy.press(Cypress.Keyboard.Keys.SPACE);
    serviceTemplatesTab.findRows().should('have.length', 3);

    serviceTemplatesTab.findTableHeaderButton('Name').focus();
    serviceTemplatesTab.findRows().first().should('contain.text', 'Flan T5 Standard');
    cy.press(Cypress.Keyboard.Keys.SPACE);
    serviceTemplatesTab.findRows().first().should('contain.text', 'Llama 3 Unlimited');

    serviceTemplatesTab.findModelFilterInput().type('flan{downArrow}{enter}');
    serviceTemplatesTab.findRows().should('have.length', 1);
    serviceTemplatesTab.getRow('Flan T5 Standard').find().should('exist');
  });

  it('should show many service templates in pages', () => {
    const [template] = mockServiceTemplates();
    cy.interceptOdh('GET /maas/api/v1/service-templates', {
      data: Array.from({ length: 25 }, (_, i) => ({
        ...template,
        id: `template-${i + 1}`,
        displayName: `Template ${String(i + 1).padStart(2, '0')}`,
      })),
    });
    serviceTemplatesTab.visit();

    serviceTemplatesTab.findRows().should('have.length', 10);
    tablePagination.top.findNextButton().click();
    tablePagination.top.findNextButton().click();
    serviceTemplatesTab.findRows().should('have.length', 5);
    serviceTemplatesTab.getRow('Template 25').find().should('exist');
  });

  it('should keep the table inside the page with long names', () => {
    const [template] = mockServiceTemplates();
    const longText = 'long-name-without-any-space-'.repeat(8);
    cy.interceptOdh('GET /maas/api/v1/service-templates', {
      data: [
        {
          ...template,
          id: longText,
          displayName: longText,
          models: [{ ...template.models[0], name: longText, displayName: longText }],
        },
      ],
    });
    serviceTemplatesTab.visit();

    serviceTemplatesTab.findRows().should('have.length', 1);
    serviceTemplatesTab.findTable().then(($table) => {
      const table = $table[0];
      expect(table.scrollWidth).to.be.at.most(table.parentElement?.clientWidth ?? 0);
    });
  });

  it('should show a spinner until the list is loaded', () => {
    cy.intercept('GET', '/maas/api/v1/service-templates', {
      delay: 1000,
      body: { data: mockServiceTemplates() },
    });
    maasGovernancePage.visit();
    maasGovernancePage.findServiceTemplatesTab().click();

    serviceTemplatesTab.findLoadingSpinner().should('exist');
    serviceTemplatesTab.findRows().should('have.length', 3);
    serviceTemplatesTab.findLoadingSpinner().should('not.exist');
  });

  it('should show the empty state when there are no service templates', () => {
    cy.interceptOdh('GET /maas/api/v1/service-templates', { data: [] });
    serviceTemplatesTab.visit();

    serviceTemplatesTab.findEmptyState().should('contain.text', 'No service templates');
    serviceTemplatesTab.findTable().should('not.exist');
  });

  it('should show the error of the server and keep the other tabs usable', () => {
    // The BFF answers like this outside the mock mode, where the route does not exist yet.
    cy.intercept('GET', '/maas/api/v1/service-templates', {
      statusCode: 404,
      body: { error: { code: '404', message: 'the requested resource could not be found' } },
    });
    serviceTemplatesTab.visit();

    serviceTemplatesTab
      .findErrorState()
      .should('contain.text', 'Error loading service templates')
      .and('contain.text', 'the requested resource could not be found');
    serviceTemplatesTab.findLoadingSpinner().should('not.exist');

    maasGovernancePage.findSubscriptionsTab().click();
    maasGovernancePage.findSubscriptionsTab().should('have.attr', 'aria-selected', 'true');
    serviceTemplatesTab.findErrorState().should('not.exist');
  });
});
