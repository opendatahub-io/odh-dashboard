import { mockDashboardConfig } from '@odh-dashboard/k8s-core/__mocks__/mockDashboardConfig';
import {
  mockDscStatus,
  dataScienceStackComponentMap,
} from '@odh-dashboard/plugin-core/__mocks__/mockDscStatus';
import {
  mockConsoleLink,
  mockConsoleLinks,
  mockMLflowLink,
  mockOpenDataHubConsoleLink,
} from '@odh-dashboard/internal/__mocks__/mockConsoleLinks';
import { DataScienceStackComponent } from '@odh-dashboard/plugin-core/areas';
import { OdhPlatformType } from '@odh-dashboard/internal/types';
import { appChrome } from '../../../pages/appChrome';
import { asDisallowedUser, asProductAdminUser } from '../../../utils/mockUsers';
import { aboutDialog } from '../../../pages/aboutDialog';
import { interceptMlflowStatus } from '../../../utils/mlflowUtils';
import { loginDialog } from '../../../pages/loginDialog';

describe('Application', () => {
  it('should disallow access to the dashboard', () => {
    asDisallowedUser();
    appChrome.visit();
    appChrome.shouldBeUnauthorized();
    appChrome.findNavToggle().should('not.exist');
  });

  it('should show Settings nav section for cluster admins', () => {
    asProductAdminUser();
    appChrome.visit();
    appChrome.findNavSection('Settings').should('exist');
  });

  it('should not show the MLflow link when MLflow component is not installed', () => {
    cy.interceptOdh('GET /api/console-links', mockConsoleLinks());
    const dscStatus = mockDscStatus({});
    dscStatus.components = {
      ...dscStatus.components,
      [DataScienceStackComponent.MLFLOW]: { managementState: 'Removed' },
    };
    cy.interceptOdh('GET /api/dsc/status', dscStatus);
    appChrome.visit();
    const applicationLauncher = appChrome.getApplicationLauncher();
    applicationLauncher.toggleAppLauncherButton();

    // Have a static item
    const applicationLauncherMenuGroupStatic =
      applicationLauncher.getApplicationLauncherMenuGroup('Applications');
    applicationLauncherMenuGroupStatic.shouldHaveApplicationLauncherItem(
      'OpenShift Cluster Manager',
    );

    // Do not have the ODH console link
    applicationLauncher
      .findApplicationLauncherMenuGroup(`OpenShift Open Data Hub`)
      .should('not.exist');

    // Should not have the MLflow link
    applicationLauncherMenuGroupStatic.shouldNotHaveApplicationLauncherItem('MLflow');
  });

  it('Validate clicking on App Launcher opens menu', () => {
    cy.interceptOdh(
      'GET /api/console-links',
      mockConsoleLinks([
        mockOpenDataHubConsoleLink,
        mockMLflowLink,
        {
          ...mockMLflowLink,
          metadata: {
            name: 'mlflow-1234',
          },
          spec: {
            ...mockMLflowLink.spec,
            text: 'MLflow test 1234',
          },
        },
        // Even if the ConsoleLink is configured under a different section,
        // the AppLauncher should place MLflow links under "Applications" when MLflow is enabled.
        {
          ...mockMLflowLink,
          metadata: {
            name: 'mlflow-wrong-section',
          },
          spec: {
            ...mockMLflowLink.spec,
            applicationMenu: {
              imageURL: mockMLflowLink.spec.applicationMenu?.imageURL ?? '',
              section: 'OpenShift Open Data Hub',
            },
            text: 'MLflow wrong section',
          },
        },
        mockConsoleLink({
          name: 'external-image-link',
          displayText: 'External image link',
          section: 'Git Repos',
          href: 'https://github.com/opendatahub-io/odh-dashboard',
          imageURL: 'https://example.com/logo.svg',
        }),
      ]),
    );
    cy.intercept('GET', 'https://example.com/logo.svg', {
      headers: { 'content-type': 'image/svg+xml' },
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>',
    });
    cy.interceptOdh('GET /api/config', mockDashboardConfig({}));
    cy.interceptOdh('GET /api/dsc/status', mockDscStatus({}));
    interceptMlflowStatus();
    appChrome.visit();
    const applicationLauncher = appChrome.getApplicationLauncher();
    applicationLauncher.toggleAppLauncherButton();

    // Have a static item
    const applicationLauncherMenuGroupStatic =
      applicationLauncher.getApplicationLauncherMenuGroup('Applications');

    // Have the MLflow link
    applicationLauncherMenuGroupStatic.shouldHaveApplicationLauncherItem('MLflow');
    applicationLauncherMenuGroupStatic.shouldHaveApplicationLauncherItem('MLflow test 1234');
    applicationLauncherMenuGroupStatic.shouldHaveApplicationLauncherItem('MLflow wrong section');

    applicationLauncherMenuGroupStatic
      .findApplicationLauncherItem('MLflow')
      .should('have.attr', 'href', '/mlflow');

    // Absolute image URLs (data URIs and http(s) URLs) are rendered untouched
    applicationLauncherMenuGroupStatic
      .findApplicationLauncherItemImage('MLflow')
      .should('have.attr', 'src', mockMLflowLink.spec.applicationMenu?.imageURL);
    applicationLauncher
      .getApplicationLauncherMenuGroup('Git Repos')
      .findApplicationLauncherItemImage('External image link')
      .should('have.attr', 'src', 'https://example.com/logo.svg');

    applicationLauncher.toggleAppLauncherButton();
  });

  it('should show the about modal for ODH application', () => {
    cy.interceptOdh('GET /api/operator-subscription-status', {
      channel: 'fast',
      lastUpdated: '2024-06-25T05:36:37Z',
    });
    cy.interceptOdh(
      'GET /api/dsc/status',
      mockDscStatus({ release: { name: 'test application', version: '1.0.1' } }),
    );

    appChrome.visit();
    aboutDialog.show();

    aboutDialog.findText().should('contain.text', 'Open Data Hub');
    aboutDialog.findProductName().should('contain.text', 'test application');
    aboutDialog.findProductVersion().should('contain.text', '1.0.1');
    aboutDialog.findChannel().should('contain.text', 'fast');
    aboutDialog.isUserAccessLevel();
    aboutDialog.findLastUpdate().should('contain.text', 'June 25, 2024');
  });

  it('should show the about modal for ODH component releases table', () => {
    const dscStatus = mockDscStatus({});
    dscStatus.components = {
      ...dscStatus.components,
      [DataScienceStackComponent.DASHBOARD]: {
        managementState: 'Managed',
        releases: [
          { name: 'dashboard', version: 'unknown' },
          { name: 'platform', version: '3.7.0-ea.1' },
        ],
      },
    };
    cy.interceptOdh('GET /api/dsc/status', dscStatus);

    appChrome.visit();
    aboutDialog.show();

    aboutDialog.findTable().should('exist');
    const row1 = aboutDialog.getComponentReleasesRow(
      dataScienceStackComponentMap[DataScienceStackComponent.MODEL_REGISTRY],
    );
    row1.find().findByText('Kubeflow Model Registry').should('exist');
    row1.find().findByText('v0.2.13').should('exist');
    const row2 = aboutDialog.getComponentReleasesRow(
      dataScienceStackComponentMap[DataScienceStackComponent.K_SERVE],
    );
    row2.find().findByText('KServe').should('exist');
    row2.find().findByText('v0.14.0').should('exist');

    const dashboardName = dataScienceStackComponentMap[DataScienceStackComponent.DASHBOARD];
    aboutDialog
      .getComponentReleasesText(dashboardName)
      .should('deep.equal', [dashboardName, 'dashboard', 'unknown', 'platform', '3.7.0-ea.1']);
  });

  it('should show the about modal correctly when release name is not available', () => {
    cy.interceptOdh('GET /api/operator-subscription-status', {
      channel: 'fast',
      lastUpdated: '2024-06-25T05:36:37Z',
    });
    cy.interceptOdh(
      'GET /api/dsc/status',
      mockDscStatus({ release: { name: '', version: '1.0.1' } }),
    );
    appChrome.visit();
    aboutDialog.show();

    aboutDialog.findProductName().should('contain.text', 'Open Data Hub');
  });

  it('should show the about modal for RHOAI application', () => {
    // Validate RHOAI about settings
    const mockConfig = mockDashboardConfig({});
    if (mockConfig.metadata) {
      mockConfig.metadata.namespace = 'redhat-ods-applications';
    }
    cy.interceptOdh('GET /api/config', mockConfig);
    cy.interceptOdh('GET /api/operator-subscription-status', {
      channel: 'fast',
      lastUpdated: '2024-06-25T05:36:37Z',
    });
    cy.interceptOdh(
      'GET /api/dsc/status',
      mockDscStatus({ release: { name: OdhPlatformType.SELF_MANAGED_RHOAI, version: '2.21.0' } }),
    );

    appChrome.visit();
    aboutDialog.show();

    aboutDialog.findText().should('contain.text', 'OpenShift');
    aboutDialog.findProductName().should('contain.text', 'OpenShift AI');
  });

  it('should show the login modal when receiving a 403 status code', () => {
    // Mock the intercept to return a 403 status code
    cy.interceptOdh('GET /api/config', {
      statusCode: 403,
    }).as('getData403');

    // Set up the sign-out intercept before visiting the page
    cy.interceptOdh('GET /oauth2/sign_out').as('signOut');

    // Visit the page where the request is triggered
    cy.visit('/');

    // Wait for the intercept to be triggered
    cy.wait('@getData403');

    // Verify that the login modal is displayed
    loginDialog.shouldBeOpen();

    // Simulate clicking the Log in button
    loginDialog.findLoginButton().click();

    // Wait for the sign out intercept to be triggered
    cy.wait('@signOut');
  });

  it('should contain help actions', () => {
    appChrome.visit();
    appChrome.findHelpButton().click();

    cy.findByRole('menuitem', { name: 'Documentation' }).should('exist');
    cy.findByRole('menuitem', { name: 'Community' }).should('exist');
  });
});
