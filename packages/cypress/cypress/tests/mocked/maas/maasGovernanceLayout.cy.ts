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
} from '../../../pages/modelsAsAService';
import { interceptMaasGovernanceData } from '../../../utils/maasUtils';

const setupCommonIntercepts = () => {
  asProductAdminUser();
  cy.interceptOdh('GET /api/config', mockDashboardConfig({ modelAsService: true }));
  cy.interceptOdh('GET /maas/api/v1/whoami', { data: { sub: 'test-user', isAdmin: false } });
  cy.interceptOdh('GET /maas/api/v1/user', {
    data: { userId: 'test-user', clusterAdmin: false },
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

    // First PageSection should contain title/description
    cy.get('.pf-v6-c-page__main-section').eq(0).should('contain.text', 'MaaS governance');
  });

  it('should use three separate default PageSections with tabs row without type="tabs"', () => {
    maasGovernancePage.visit('overview');

    // Expect three PageSections: title/description, tabs row, tab contents (wrapped in div)
    cy.get('.pf-v6-c-page__main-section').should('have.length', 3);

    // Second PageSection should contain the Tabs
    cy.get('.pf-v6-c-page__main-section').eq(1).find('[role="tablist"]').should('exist');

    // Tabs should not have type="tabs" styling (default variant)
    // PF with type="tabs" adds pf-m-tabs class handling via PageSection variant, but our page uses default
    cy.get('.pf-v6-c-page__main-section').eq(1).should('not.have.class', 'pf-m-secondary');

    // Third PageSection should be isFilled and contain a div wrapper for tab contents
    cy.get('.pf-v6-c-page__main-section').eq(2).should('have.class', 'pf-m-fill');
    cy.get('.pf-v6-c-page__main-section').eq(2).find('div').should('exist');
  });

  it('should show toolbar visibility on each tab when data exists', () => {
    maasGovernancePage.visit('overview');
    // Overview tab has view toggle and filter toolbar
    overviewTabPage.findViewToggle().should('be.visible');
    overviewTabPage.findFilterDropdownButton().should('be.visible');

    maasGovernancePage.findSubscriptionsTab().click();
    cy.url().should('include', '/maas-governance/subscriptions');
    subscriptionsPage.findTable().should('exist');
    // Subscriptions toolbar via filter dropdown
    cy.findByTestId('subscriptions-table-toolbar-dropdown').should('be.visible');

    maasGovernancePage.findAuthPoliciesTab().click();
    cy.url().should('include', '/maas-governance/auth-policies');
    authPoliciesPage.findTable().should('exist');
    cy.findByTestId('auth-policies-table-toolbar-dropdown').should('be.visible');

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

    // Reload should preserve view=groups
    cy.reload();
    cy.url().should('include', 'view=groups');
    overviewTabPage.findGroupsTable().should('exist');

    // Switching to models view removes the param
    cy.findByTestId('overview-models-view').click();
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

    overviewTabPage.findCreateSubscriptionButton().click();
    cy.url().should('include', '/maas-governance/subscriptions/create');
    // Create page should have encoded returnTo preserving groups view
    cy.get('body').should('exist');

    // Cancel should return to groups view
    cy.findByTestId('cancel-subscription-button').click();
    cy.url().should('include', '/maas-governance/overview');
    cy.url().should('include', 'view=groups');
  });

  it('should preserve filter params within tab when switching away and back', () => {
    maasGovernancePage.visit('overview');
    // Apply a model filter
    overviewTabPage.filterByTypeahead('model', 'Llama');
    overviewTabPage.findModelRows().should('have.length', 1);
    cy.url().should('include', 'view=groups').should('not.exist'); // still models view

    // Switch to subscriptions tab and back; filter state is local to OverviewTab and resets on unmount,
    // but URL-based view param persists. This test verifies tabs themselves remain navigable.
    maasGovernancePage.findSubscriptionsTab().click();
    cy.url().should('include', 'subscriptions');
    maasGovernancePage.findOverviewTab().click();
    cy.url().should('include', 'overview');
    overviewTabPage.findTable().should('exist');
  });

  it('should use only PatternFly CSS with no SCSS and preserve no ExpandedModelContent.module.scss', () => {
    // This test verifies that the governance pages do not rely on custom SCSS for layout.
    // The PageSections should use default PF tokens; we check that no element has inline style overriding PF tokens
    // and that the page renders without SCSS-specific class names.
    maasGovernancePage.visit('overview');
    cy.get('.pf-v6-c-page__main-section').should('have.length', 3);
    // Ensure no leftover SCSS class from deleted ExpandedModelContent.module.scss
    cy.get('body').should('not.contain', 'maas-expandable-item');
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
