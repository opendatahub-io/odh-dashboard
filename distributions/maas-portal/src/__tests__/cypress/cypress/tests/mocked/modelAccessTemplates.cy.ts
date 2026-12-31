import { mockSubscriptionListItems } from '@odh-dashboard/cypress/cypress/__mocks__/maasFixtures';
import { mockOrganizationServiceTemplate } from '../../__mocks__/organizationServiceTemplates';
import { modelAccess } from '../../pages/modelAccess';
import { portal } from '../../pages/portal';
import { maasApi, portalPath, setupPortalMocks } from '../../support/portal';

// TODO: Re-enable after MaaS Portal bootstrap supports runtime feature-flag overrides
// for distribution extension registration.
describe.skip('Grid Model access templates', () => {
  beforeEach(() => setupPortalMocks({ isMaaSAdmin: true }));

  it('shows available and enabled subscriptions and opens subscription details', () => {
    cy.intercept('GET', maasApi('/subscriptions/premium-team-sub'), {
      data: mockSubscriptionListItems()[0],
    }).as('subscriptionDetails');

    portal.visit('/maas/models');
    cy.wait('@whoami');
    portal.findNavLink('Model access').click();
    cy.location('pathname').should('eq', portalPath('/maas/model-access'));
    cy.wait('@organizationServiceTemplates');

    cy.findByTestId('app-page-title').should('have.text', 'Model access');
    modelAccess.findAvailableRows().should('have.length', 1).and('contain.text', 'Flan Basic');
    cy.findByTestId('enable-template-flan-basic').should('be.visible');
    modelAccess.findEnabledTable().should('contain.text', 'Premium Team Subscription');
    modelAccess.findEnabledTable().should('contain.text', 'Ready');
    modelAccess.findEnabledTable().should('contain.text', 'Contact your administrator');

    const premiumRow = modelAccess
      .findEnabledTable()
      .findByRole('row', { name: /Premium Team Subscription/ });
    premiumRow.findByRole('button', { name: '1' }).click();
    cy.findAllByTestId('groups-expanded-panel')
      .filter(':visible')
      .should('contain.text', 'premium-users');

    modelAccess
      .findEnabledTable()
      .findByRole('row', { name: /Premium Team Subscription/ })
      .findByRole('button', { name: 'Kebab toggle' })
      .click();
    cy.findByRole('menuitem', { name: 'View details' }).click();
    cy.wait('@subscriptionDetails');
    cy.location('pathname').should('eq', portalPath('/maas/model-access/view/premium-team-sub'));
  });

  it('switches to enabled subscriptions and filters by model', () => {
    portal.visit('/maas/model-access');
    cy.wait('@organizationServiceTemplates');

    cy.findByRole('button', { name: /^Enabled$/ }).click();
    modelAccess.findAvailableTable().should('not.exist');
    modelAccess.findEnabledTable().should('contain.text', 'Premium Team Subscription');

    modelAccess.findFilterInput().click();
    cy.findByRole('option', { name: 'flan-t5-small' }).click();
    modelAccess
      .findEnabledTable()
      .should('contain.text', 'Basic Team Subscription')
      .and('not.contain.text', 'Enterprise Multi-Group Llama Access');

    cy.findByRole('button', { name: /^All$/ }).click();
    modelAccess.findAvailableRows().should('have.length', 1).and('contain.text', 'Flan Basic');
  });

  it('shows pending and failed reasons', () => {
    cy.intercept('GET', maasApi('/organization-service-templates'), {
      data: [
        mockOrganizationServiceTemplate({
          status: 'Pending',
          statusReason: 'Access is being created',
          subscriptionName: undefined,
        }),
        mockOrganizationServiceTemplate({
          id: 'flan-basic',
          displayName: 'Flan Basic',
          status: 'Failed',
          statusReason: 'Model unavailable',
          subscriptionName: undefined,
        }),
      ],
    }).as('pendingAndFailedTemplates');
    cy.intercept('GET', maasApi('/admin-subscriptions'), { data: [] });

    portal.visit('/maas/model-access');
    cy.wait('@pendingAndFailedTemplates');
    modelAccess.findEnabledTable().should('contain.text', 'Pending');
    modelAccess.findEnabledTable().should('contain.text', 'Access is being created');
    modelAccess.findEnabledTable().should('contain.text', 'Failed');
    modelAccess.findEnabledTable().should('contain.text', 'Model unavailable');
  });

  it('explains when all available subscriptions are enabled', () => {
    cy.intercept('GET', maasApi('/organization-service-templates'), {
      data: [mockOrganizationServiceTemplate()],
    }).as('enabledTemplates');

    portal.visit('/maas/model-access');
    cy.wait('@enabledTemplates');
    cy.findByTestId('no-available-templates').should(
      'contain.text',
      'All available subscriptions are enabled for your organization.',
    );
  });

  it('shows an error when organization templates cannot be loaded', () => {
    cy.intercept('GET', maasApi('/organization-service-templates'), {
      statusCode: 503,
      body: { error: { code: '503', message: 'Templates unavailable' } },
    }).as('failedTemplates');

    portal.visit('/maas/model-access');
    cy.wait('@failedTemplates');
    cy.findByRole('alert').should('contain.text', 'Unable to load model access');
  });
});

describe.skip('Grid Model access permissions', () => {
  it('does not expose Model access to non-admin users', () => {
    setupPortalMocks();
    portal.visit('/maas/models');
    cy.wait('@whoami');
    portal.findNavLink('Model access').should('not.exist');
  });
});
