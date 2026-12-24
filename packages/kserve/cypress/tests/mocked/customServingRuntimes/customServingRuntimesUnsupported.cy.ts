import { servingRuntimeTemplates } from '@odh-dashboard/cypress/cypress/pages/modelDeploymentSettings/servingRuntimeTemplates';
import { unsupportedStatusAcceptanceModal } from '@odh-dashboard/cypress/cypress/pages/modelDeploymentSettings/llmInferenceServiceConfigurations';
import { asProductAdminUser } from '@odh-dashboard/cypress/cypress/utils/mockUsers';
import {
  customServingRuntimesIntercept,
  interceptTemplatePatch,
  interceptDashboardConfigPatch,
} from './customServingRuntimesUtils';

const stubAnalytics = () => {
  cy.window().then((win) => {
    Object.defineProperty(win, 'analytics', {
      value: { track: cy.stub().as('analyticsTrack') },
      writable: true,
      configurable: true,
    });
  });
};

describe('Custom serving runtimes — unsupported resource handling', () => {
  beforeEach(() => {
    asProductAdminUser();
    customServingRuntimesIntercept();

    servingRuntimeTemplates.visit();
  });

  it('should show toggle OFF for unsupported unaccepted template', () => {
    servingRuntimeTemplates.getRowById('template-unsupported-unaccepted').shouldBeEnabled(false);
    servingRuntimeTemplates
      .getRowById('template-unsupported-unaccepted')
      .shouldHaveUnsupportedLabel(true);
  });

  it('should show acceptance modal when toggling on an unsupported unaccepted template', () => {
    unsupportedStatusAcceptanceModal.shouldNotExist();

    servingRuntimeTemplates
      .getRowById('template-unsupported-unaccepted')
      .findEnabledToggle()
      .click();

    unsupportedStatusAcceptanceModal.shouldBeOpen();
    unsupportedStatusAcceptanceModal
      .find()
      .should('contain.text', 'Enable limited-support runtime?');
  });

  it('should dismiss modal without patching when cancel is clicked', () => {
    servingRuntimeTemplates
      .getRowById('template-unsupported-unaccepted')
      .findEnabledToggle()
      .click();
    unsupportedStatusAcceptanceModal.shouldBeOpen();

    unsupportedStatusAcceptanceModal.findCancelButton().click();

    unsupportedStatusAcceptanceModal.shouldNotExist();
    servingRuntimeTemplates.getRowById('template-unsupported-unaccepted').shouldBeEnabled(false);
  });

  it('should patch template annotation and enable when accept is clicked', () => {
    stubAnalytics();
    interceptTemplatePatch('template-unsupported-unaccepted');
    interceptDashboardConfigPatch();

    servingRuntimeTemplates
      .getRowById('template-unsupported-unaccepted')
      .findEnabledToggle()
      .click();
    unsupportedStatusAcceptanceModal.shouldBeOpen();

    unsupportedStatusAcceptanceModal.findAcceptButton().should('be.disabled');
    unsupportedStatusAcceptanceModal.findAcceptanceCheckbox().click();
    unsupportedStatusAcceptanceModal.findAcceptButton().click();

    cy.wait('@patchTemplate').then((interception) => {
      expect(interception.request.body).to.containSubset([
        {
          op: 'add',
          path: '/metadata/annotations/opendatahub.io~1unsupported-status-accepted',
          value: 'true',
        },
      ]);
    });
    cy.wait('@patchDashboardConfig');
    unsupportedStatusAcceptanceModal.shouldNotExist();
    cy.get('@analyticsTrack').should(
      'be.calledWithMatch',
      'Model Serving Unsupported Runtime Risk Accepted',
      Cypress.sinon
        .match({
          runtimeResourceType: 'serving-runtime-template',
          rhaiisVersion: '0.11.0+rhai5',
          outcome: 'submit',
          success: true,
        })
        .and(
          Cypress.sinon.match((properties: Record<string, unknown>) =>
            ['resourceId', 'resourceName', 'version', 'fastVersion', 'acceptanceSource'].every(
              (key) => !Object.prototype.hasOwnProperty.call(properties, key),
            ),
          ),
        ),
    );
  });

  it('should toggle already-accepted unsupported template normally without modal', () => {
    stubAnalytics();
    interceptDashboardConfigPatch();
    servingRuntimeTemplates.getRowById('template-unsupported-accepted').shouldBeEnabled(true);

    servingRuntimeTemplates.getRowById('template-unsupported-accepted').findEnabledToggle().click();

    cy.wait('@patchDashboardConfig');
    unsupportedStatusAcceptanceModal.shouldNotExist();
    cy.get('@analyticsTrack').should(
      'be.calledWithMatch',
      'Model Serving Serving Runtime Template Enablement Changed',
    );
    cy.get('@analyticsTrack').should(
      'not.be.calledWithMatch',
      'Model Serving Unsupported Runtime Risk Accepted',
    );
  });

  it('should show limited support label on unsupported templates', () => {
    servingRuntimeTemplates
      .getRowById('template-unsupported-unaccepted')
      .shouldHaveUnsupportedLabel(true);
    servingRuntimeTemplates
      .getRowById('template-unsupported-accepted')
      .shouldHaveUnsupportedLabel(true);
  });

  it('should not show limited support label on normal templates', () => {
    servingRuntimeTemplates.getRowById('template-1').shouldHaveUnsupportedLabel(false);
  });

  it('should show version label on templates with version annotation', () => {
    servingRuntimeTemplates
      .getRowById('template-unsupported-unaccepted')
      .findServingRuntimeVersionLabel()
      .should('have.text', '0.11.0+rhai5');
  });
});
