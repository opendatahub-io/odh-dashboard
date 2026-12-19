import { mockDashboardConfig } from '@odh-dashboard/k8s-core/__mocks__/mockDashboardConfig';
import { mockDscStatus } from '@odh-dashboard/plugin-core/__mocks__/mockDscStatus';
import { MODELS_AS_A_SERVICE_READY } from '@odh-dashboard/k8s-core';
import { DataScienceStackComponent } from '@odh-dashboard/plugin-core/areas';
import { mockSearchResponse } from './maasApiKeysTestUtils';
import { asProductAdminUser } from '../../../utils/mockUsers';
import {
  viewSubscriptionPage,
  viewAuthPolicyPage,
  mySubscriptionsPage,
} from '../../../pages/modelsAsAService';
import {
  mockSubscriptionInfo,
  interceptMaasGovernanceData,
  mockPolicyInfo,
  mockSubscriptionListItems,
  mockAPIKeys,
} from '../../../utils/maasUtils';

const setupGovernanceCommon = () => {
  asProductAdminUser();
  cy.interceptOdh('GET /api/config', mockDashboardConfig({ modelAsService: true }));
  cy.interceptOdh('GET /maas/api/v1/whoami', { data: { sub: 'test-user', isAdmin: false } });
  cy.interceptOdh('GET /maas/api/v1/user', { data: { userId: 'test-user', clusterAdmin: false } });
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

describe('MaaS Details Screenshots - Sticky header verification', () => {
  it('should show governance subscription details with subtitle, cards, and sticky header', () => {
    setupGovernanceCommon();
    const subscriptionName = 'premium-team-sub';
    cy.interceptOdh(
      'GET /maas/api/v1/subscription-info/:name',
      { path: { name: subscriptionName } },
      { data: mockSubscriptionInfo(subscriptionName) },
    );

    viewSubscriptionPage.visit(subscriptionName);

    viewSubscriptionPage.findTitle().should('contain.text', 'Premium Team Subscription');
    viewSubscriptionPage.findSubtitle().should('contain.text', 'Subscription');
    viewSubscriptionPage.findHeader().should('exist');
    viewSubscriptionPage.findStickyHeaderGroup().should('exist');
    viewSubscriptionPage.findStickyHeaderGroup().should('not.have.class', 'pf-m-fill');
    viewSubscriptionPage
      .findDetailsSection()
      .should('contain.text', 'Subscription details')
      .and('contain.text', 'Name')
      .and('contain.text', 'Resource name')
      .and('contain.text', 'Description')
      .and('contain.text', 'Status')
      .and('contain.text', 'Created');

    // Governance sections use cards with responsive compact horizontal lists
    cy.get('.pf-v6-c-card').should('have.length.at.least', 3);
    cy.get('.pf-v6-l-grid').should('exist');
    cy.get('.pf-v6-c-description-list.pf-m-compact.pf-m-horizontal').should('exist');

    // Sticky header does not fill vertical space on short pages (isFilled false)
    cy.get('.pf-v6-c-page__main-group.pf-m-sticky-top').should('have.css', 'position', 'sticky');
    cy.get('.pf-v6-c-page__main-group.pf-m-sticky-top').should('not.have.class', 'pf-m-fill');
  });

  it('should show authorization policy details with subtitle, cards, and sticky header', () => {
    setupGovernanceCommon();
    const policyName = 'premium-team-policy';
    cy.interceptOdh(
      'GET /maas/api/v1/view-policy/:name',
      { path: { name: policyName } },
      { data: mockPolicyInfo(policyName) },
    );

    viewAuthPolicyPage.visit(policyName);

    viewAuthPolicyPage.findTitle().should('contain.text', 'Premium Team Policy');
    viewAuthPolicyPage.findSubtitle().should('contain.text', 'Authorization policy');
    viewAuthPolicyPage.findHeader().should('exist');
    viewAuthPolicyPage.findStickyHeaderGroup().should('exist');
    viewAuthPolicyPage.findStickyHeaderGroup().should('not.have.class', 'pf-m-fill');
    viewAuthPolicyPage
      .findDetailsSection()
      .should('contain.text', 'Authorization policy details')
      .and('contain.text', 'Name')
      .and('contain.text', 'Resource name')
      .and('contain.text', 'Description')
      .and('contain.text', 'Status')
      .and('contain.text', 'Created');

    cy.get('.pf-v6-c-card').should('have.length.at.least', 3);
    cy.get('.pf-v6-l-grid').should('exist');
    cy.get('.pf-v6-c-description-list.pf-m-compact.pf-m-horizontal').should('exist');
    cy.get('.pf-v6-c-page__main-group.pf-m-sticky-top').should('have.css', 'position', 'sticky');
  });

  it('should show consumer subscription details with subtitle, grid layout, and placeholder', () => {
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
    cy.intercept('POST', '/maas/api/v1/api-keys/search', (req) => {
      req.reply(
        mockSearchResponse(mockAPIKeys().filter((k) => k.subscription === 'premium-team-sub')),
      );
    });
    cy.interceptOdh('GET /maas/api/v1/subscriptions', { data: mockSubscriptionListItems() });
    cy.interceptOdh('GET /maas/api/v1/all-subscriptions', { data: [] });
    cy.intercept('GET', '/maas/api/v1/subscriptions/*', (req) => {
      const id = req.url.split('/').pop();
      const sub = mockSubscriptionListItems().find((s) => s.subscription_id_header === id);
      req.reply(sub ? { data: sub } : { statusCode: 404, body: { error: 'not found' } });
    });

    mySubscriptionsPage.visit('premium-team-sub');

    mySubscriptionsPage.findTitle().should('contain.text', 'Premium Team');
    mySubscriptionsPage.findSubtitle().should('contain.text', 'Subscription');
    mySubscriptionsPage.findHeader().should('exist');
    mySubscriptionsPage.findStickyHeaderGroup().should('exist');
    mySubscriptionsPage.findStickyHeaderGroup().should('not.have.class', 'pf-m-fill');
    mySubscriptionsPage
      .findDetailsSection()
      .should('contain.text', 'Name')
      .and('contain.text', 'ID')
      .and('contain.text', 'Description');

    // Consumer fields occupy the left column via compact horizontal grid
    cy.get('.pf-v6-l-grid').should('exist');
    cy.get('.pf-v6-c-description-list.pf-m-compact.pf-m-horizontal').should('exist');
    // Verify placeholder handling is covered elsewhere; here we ensure layout is compact
    cy.get('.pf-v6-c-page__main-group.pf-m-sticky-top').should('have.css', 'position', 'sticky');
  });
});
