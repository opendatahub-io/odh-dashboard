import type { RoleBindingSubject } from '@odh-dashboard/k8s-core';
import { DataScienceStackComponent } from '@odh-dashboard/plugin-core/areas';
import {
  mockComponents,
  mockOdhApplication,
} from '@odh-dashboard/internal/__mocks__/mockComponents';
import { mockDashboardConfig } from '@odh-dashboard/k8s-core/__mocks__/mockDashboardConfig';
import { mockK8sResourceList } from '@odh-dashboard/k8s-core/__mocks__/mockK8sResourceList';
import { mockDscStatus } from '@odh-dashboard/plugin-core/__mocks__/mockDscStatus';
import { mockRoleBindingK8sResource } from '@odh-dashboard/internal/__mocks__/mockRoleBindingK8sResource';
import { enabledPage } from '../../../pages/enabled';
import { jupyterCard } from '../../../pages/components/JupyterCard';
import { mlflowCard } from '../../../pages/components/MLflowCard';
import { Card } from '../../../pages/components/Card';
import { interceptMlflowStatus, interceptMlflowStatusError } from '../../../utils/mlflowUtils';

describe('Enabled Page', () => {
  beforeEach(() => {
    cy.interceptOdh('GET /api/components', { query: { installed: 'true' } }, mockComponents());
  });

  it('check jupyter card details', () => {
    enabledPage.visit();
    jupyterCard.findBrandImage().should('be.visible');
    jupyterCard.findCardTitle().should('have.text', 'Start basic workbench');
    jupyterCard.findTooltipInfo().should('exist');
    jupyterCard.findPartnerBadge().should('have.text', 'Red Hat managed');
    jupyterCard
      .findPartnerBadgeDescription()
      .should(
        'have.text',
        'A multi-user version of the notebook designed for companies, classrooms and research labs.',
      );
  });
  it('should navigate to the notebook controller spawner page', () => {
    const groupSubjects: RoleBindingSubject[] = [
      {
        kind: 'Group',
        apiGroup: 'rbac.authorization.k8s.io',
        name: 'group-1',
      },
    ];
    cy.interceptOdh(
      'GET /api/rolebindings/opendatahub/openshift-ai-notebooks-image-pullers',
      mockK8sResourceList([
        mockRoleBindingK8sResource({
          name: 'group-1',
          subjects: groupSubjects,
          roleRefName: 'edit',
        }),
      ]),
    );

    enabledPage.visit();
    jupyterCard.findApplicationLink().click();
    cy.findByTestId('app-page-title').should('have.text', 'Start a basic workbench');

    // Now validate with the home page feature flag enabled
    cy.interceptOdh('GET /api/config', mockDashboardConfig({ disableHome: false }));

    enabledPage.visit();
    jupyterCard.findApplicationLink().click();
    cy.findByTestId('app-page-title').should('have.text', 'Start a basic workbench');
  });

  it('redirect from v2 to v3 route', () => {
    cy.visitWithLogin('/enabled');
    enabledPage.shouldHaveEnabledPageSection();
    cy.url().should('include', '/applications/enabled');
  });

  describe('MLflow card', () => {
    it('should show mlflow card with Red Hat managed badge when an MLflow instance is available', () => {
      interceptMlflowStatus();
      enabledPage.visit();
      mlflowCard.find().should('be.visible');
      mlflowCard.findCardTitle().should('have.text', 'MLflow');
      mlflowCard.findPartnerBadge().should('have.text', 'Red Hat managed');
    });

    it('should not show mlflow card when no MLflow instance is configured', () => {
      interceptMlflowStatus(false);
      enabledPage.visit();
      cy.wait('@mlflowStatus');
      jupyterCard.find().should('be.visible');
      mlflowCard.find().should('not.exist');
    });

    it('should not show mlflow card when the status request fails', () => {
      interceptMlflowStatusError();
      enabledPage.visit();
      cy.wait('@mlflowStatusError');
      jupyterCard.find().should('be.visible');
      mlflowCard.find().should('not.exist');
    });

    it('should not show mlflow card when mlflow component is not installed', () => {
      interceptMlflowStatus();
      const dscStatus = mockDscStatus({});
      dscStatus.components = {
        ...dscStatus.components,
        [DataScienceStackComponent.MLFLOW]: { managementState: 'Removed' },
      };
      cy.interceptOdh('GET /api/dsc/status', dscStatus);
      enabledPage.visit();
      jupyterCard.find().should('be.visible');
      mlflowCard.find().should('not.exist');
    });

    it('should navigate to mlflow experiments page', () => {
      interceptMlflowStatus();
      enabledPage.visit();
      mlflowCard.findApplicationLink().click();
      cy.url().should('include', '/develop-train/mlflow/experiments');
    });
  });

  describe('Unavailable applications', () => {
    const testAppCard = new Card('test-app');

    it('should keep the external launch link for an available application', () => {
      cy.interceptOdh(
        'GET /api/components',
        { query: { installed: 'true' } },
        mockComponents({ extraComponents: [mockOdhApplication({})] }),
      );
      enabledPage.visit();
      testAppCard.find().should('not.have.class', 'pf-m-disabled');
      testAppCard
        .findExternalApplicationLink()
        .should('have.attr', 'href', 'https://test-app.example.com')
        .and('have.attr', 'target', '_blank');
      testAppCard.findOpenApplicationDisabled().should('not.exist');
    });

    it('should show a non-activatable Open application with a reason when the app is not enabled', () => {
      cy.interceptOdh(
        'GET /api/components',
        { query: { installed: 'true' } },
        mockComponents({ extraComponents: [mockOdhApplication({ isEnabled: false })] }),
      );
      enabledPage.visit();
      testAppCard.find().should('not.have.class', 'pf-m-disabled');
      testAppCard.findExternalApplicationLink().should('not.exist');
      testAppCard
        .findOpenApplicationDisabled()
        .should('have.attr', 'aria-disabled', 'true')
        .and('not.have.attr', 'href');
      testAppCard.findOpenApplicationDisabled().focus();
      enabledPage
        .findTooltip()
        .should('contain.text', 'This application is not enabled, so it cannot be opened.');
      testAppCard.findOpenApplicationDisabled().click();
      cy.url().should('include', '/applications/enabled');
    });

    it('should disable Open application on every card when workbenches are unavailable', () => {
      const dscStatus = mockDscStatus({});
      dscStatus.components = {
        ...dscStatus.components,
        [DataScienceStackComponent.WORKBENCHES]: { managementState: 'Removed' },
      };
      cy.interceptOdh('GET /api/dsc/status', dscStatus);
      cy.interceptOdh(
        'GET /api/components',
        { query: { installed: 'true' } },
        mockComponents({ extraComponents: [mockOdhApplication({})] }),
      );
      enabledPage.visit();
      jupyterCard.findApplicationLink().should('not.exist');
      jupyterCard.findOpenApplicationDisabled().should('have.attr', 'aria-disabled', 'true');
      testAppCard.findExternalApplicationLink().should('not.exist');
      testAppCard
        .findOpenApplicationDisabled()
        .should('have.attr', 'aria-disabled', 'true')
        .trigger('mouseenter');
      enabledPage
        .findTooltip()
        .should(
          'contain.text',
          'Workbenches are not available, so this application cannot be opened.',
        );
    });
  });
});
