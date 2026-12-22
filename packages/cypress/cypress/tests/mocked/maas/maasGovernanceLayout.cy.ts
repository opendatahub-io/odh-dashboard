import { mockDashboardConfig } from '@odh-dashboard/k8s-core/__mocks__/mockDashboardConfig';
import { mockDscStatus } from '@odh-dashboard/plugin-core/__mocks__/mockDscStatus';
import { MODELS_AS_A_SERVICE_READY } from '@odh-dashboard/k8s-core';
import { DataScienceStackComponent } from '@odh-dashboard/plugin-core/areas';
import { asProductAdminUser } from '../../../utils/mockUsers';
import {
  maasGovernancePage,
  subscriptionsPage,
  authPoliciesPage,
  overviewTabPage,
  createSubscriptionPage,
  policyPage,
} from '../../../pages/modelsAsAService';
import { interceptMaasGovernanceData } from '../../../utils/maasUtils';
import { mockMaaSWhoAmI, mockMaaSUser } from '../../../__mocks__/maasFixtures';

const setupCommonIntercepts = () => {
  asProductAdminUser();
  cy.interceptOdh('GET /api/config', mockDashboardConfig({ modelAsService: true }));
  cy.interceptOdh('GET /maas/api/v1/whoami', { data: mockMaaSWhoAmI() });
  cy.interceptOdh('GET /maas/api/v1/user', {
    data: mockMaaSUser(),
  });
  cy.interceptOdh('GET /maas/api/v1/namespaces', { data: [] });
  cy.interceptOdh(
    'GET /api/dsc/status',
    mockDscStatus({
      components: {
        [DataScienceStackComponent.OGX_OPERATOR]: { managementState: 'Managed' },
      },
      conditions: [{ type: MODELS_AS_A_SERVICE_READY, status: 'True', reason: 'Ready' }],
    }),
  );
  interceptMaasGovernanceData();
};

describe('MaaS Governance Page Layout', () => {
  beforeEach(() => {
    setupCommonIntercepts();
  });

  it('should display page title and description in the first PageSection', () => {
    maasGovernancePage.visit('overview');

    maasGovernancePage.findTitle().should('contain.text', 'MaaS governance');
    maasGovernancePage
      .findDescription()
      .should('contain.text', 'Manage subscriptions and authorization policies');

    maasGovernancePage.findTitleSection().should('contain.text', 'MaaS governance');
  });

  it('should use three separate default PageSections with tabs row without type="tabs"', () => {
    maasGovernancePage.visit('overview');

    maasGovernancePage.findTitleSection().should('exist');
    maasGovernancePage.findTabsSection().should('exist');
    maasGovernancePage.findContentSection().should('exist');

    maasGovernancePage.findPageSections().should('have.length', 3);
    maasGovernancePage.findTitleSection().should('have.class', 'pf-v6-c-page__main-section');
    maasGovernancePage.findTabsSection().should('have.class', 'pf-v6-c-page__main-section');
    maasGovernancePage.findTabsSection().should('not.have.class', 'pf-v6-c-page__main-tabs');
    maasGovernancePage.findTabsSectionTabList().should('exist');
    maasGovernancePage.findContentSection().should('have.class', 'pf-v6-c-page__main-section');
    maasGovernancePage.findContentSection().should('have.class', 'pf-m-fill');
    maasGovernancePage.findContentSectionDiv().should('exist');
    maasGovernancePage.findContentSection().find('.pf-v6-c-page__main-section').should('not.exist');
  });

  it('should show toolbar visibility on each tab when data exists', () => {
    maasGovernancePage.visit('overview');
    overviewTabPage.findViewToggle().should('be.visible');
    overviewTabPage.findFilterDropdownButton().should('be.visible');

    maasGovernancePage.findSubscriptionsTab().click();
    cy.url().should('include', '/maas-governance/subscriptions');
    subscriptionsPage.findTable().should('exist');
    subscriptionsPage.findFilterDropdownButton().should('be.visible');

    maasGovernancePage.findAuthPoliciesTab().click();
    cy.url().should('include', '/maas-governance/auth-policies');
    authPoliciesPage.findTable().should('exist');
    authPoliciesPage.findFilterDropdownButton().should('be.visible');

    maasGovernancePage.findOverviewTab().click();
    cy.url().should('include', '/maas-governance/overview');
    overviewTabPage.findViewToggle().should('be.visible');
  });

  it('should switch tabs and update URL correctly', () => {
    maasGovernancePage.visit();
    maasGovernancePage.findOverviewTab().should('have.attr', 'aria-selected', 'true');

    maasGovernancePage.findSubscriptionsTab().click();
    cy.url().should('include', '/maas-governance/subscriptions');
    maasGovernancePage.findSubscriptionsTab().should('have.attr', 'aria-selected', 'true');
    maasGovernancePage.findOverviewTab().should('have.attr', 'aria-selected', 'false');

    maasGovernancePage.findAuthPoliciesTab().click();
    cy.url().should('include', '/maas-governance/auth-policies');
    maasGovernancePage.findAuthPoliciesTab().should('have.attr', 'aria-selected', 'true');

    maasGovernancePage.findOverviewTab().click();
    cy.url().should('include', '/maas-governance/overview');
    maasGovernancePage.findOverviewTab().should('have.attr', 'aria-selected', 'true');
  });

  it('should persist view toggle via URL search param and survive reload', () => {
    maasGovernancePage.visit('overview');
    overviewTabPage.findGroupsViewButton().click();
    cy.url().should('include', 'view=groups');
    overviewTabPage.findGroupsTable().should('exist');

    cy.reload();
    cy.url().should('include', 'view=groups');
    overviewTabPage.findGroupsTable().should('exist');

    maasGovernancePage.findOverviewModelsViewButton().click();
    cy.url().should('not.include', 'view=groups');
    overviewTabPage.findTable().should('exist');

    cy.reload();
    cy.url().should('not.include', 'view=groups');
    overviewTabPage.findTable().should('exist');
  });

  it('should preserve returnTo and view=groups when navigating from overview create flows', () => {
    maasGovernancePage.visit('overview');
    overviewTabPage.findGroupsViewButton().click();
    cy.url().should('include', 'view=groups');
    overviewTabPage.findGroupsTable().should('exist');

    // Subscription create flow preserves groups view via returnTo state
    overviewTabPage.findCreateSubscriptionButton().click();
    cy.url().should('include', '/maas-governance/subscriptions/create');
    createSubscriptionPage.findTitle().should('contain.text', 'Create subscription');
    cy.findByTestId('breadcrumb-subscriptions-link')
      .should('exist')
      .and('have.attr', 'href')
      .and('include', '/maas-governance/overview');
    createSubscriptionPage.findCancelButton().click();
    cy.url().should('include', '/maas-governance/overview');
    cy.url().should('include', 'view=groups');
    overviewTabPage.findGroupsTable().should('exist');

    // Auth policy create flow also preserves groups view
    overviewTabPage.findCreateAuthorizationPolicyButton().click();
    cy.url().should('include', '/maas-governance/auth-policies/create');
    policyPage.findTitle().should('contain.text', 'Create authorization policy');
    policyPage.findCancelButton().click();
    cy.url().should('include', '/maas-governance/overview');
    cy.url().should('include', 'view=groups');
    overviewTabPage.findGroupsTable().should('exist');
  });

  it('should reset overview filter when switching away and back (filters are per-tab session)', () => {
    maasGovernancePage.visit('overview');
    overviewTabPage.filterByTypeahead('model', 'Llama');
    overviewTabPage.findModelRows().should('have.length', 1);
    cy.url().should('not.include', 'view=groups');

    maasGovernancePage.findSubscriptionsTab().click();
    cy.url().should('include', 'subscriptions');
    maasGovernancePage.findOverviewTab().click();
    cy.url().should('include', 'overview');
    overviewTabPage.findTable().should('exist');
    overviewTabPage.findModelRows().should('have.length.greaterThan', 1);
  });

  it('should use only PatternFly CSS with no SCSS and preserve no ExpandedModelContent.module.scss', () => {
    maasGovernancePage.visit('overview');
    maasGovernancePage.findTitleSection().should('exist');
    maasGovernancePage.findTabsSection().should('exist');
    maasGovernancePage.findContentSection().should('exist');
    maasGovernancePage.shouldHaveNoExpandableItemClass();
  });

  it('should keep toolbar visible after tab switching and maintain navigation state', () => {
    maasGovernancePage.visit('overview');
    overviewTabPage.findFilterDropdownButton().click();
    overviewTabPage.findFilterDropdownItem('groupName').click();
    overviewTabPage.filterByTypeahead('group', 'premium-users', 'premium-users');
    overviewTabPage.findModelRows().should('have.length.greaterThan', 0);

    maasGovernancePage.findSubscriptionsTab().click();
    subscriptionsPage.findTable().should('exist');

    maasGovernancePage.findOverviewTab().click();
    overviewTabPage.findViewToggle().should('be.visible');
    // Toolbar should still be visible after returning
    overviewTabPage.findFilterDropdownButton().should('be.visible');
  });
});
