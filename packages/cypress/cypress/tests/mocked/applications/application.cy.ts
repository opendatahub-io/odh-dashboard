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
import { mockPageBranding } from '@odh-dashboard/ui-core/__mocks__/mockPageBranding';
import { DataScienceStackComponent } from '@odh-dashboard/plugin-core/areas';
import { OdhPlatformType } from '@odh-dashboard/internal/types';
import { appChrome } from '../../../pages/appChrome';
import { asDisallowedUser, asProductAdminUser } from '../../../utils/mockUsers';
import { aboutDialog } from '../../../pages/aboutDialog';
import { interceptBrandLogos, interceptPageBranding } from '../../../utils/brandingUtils';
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

  describe('Brand', () => {
    const logoLight = '/branding/logo-light.svg?v=0123456789abcdef';
    const logoDark = '/branding/logo-dark.svg?v=fedcba9876543210';

    const shouldShowLogo = (logo: Cypress.Chainable<JQuery<HTMLElement>>, src: string) => {
      logo
        .should('have.attr', 'src', src)
        .and(($logo) => expect($logo).to.have.prop('tagName', 'IMG'))
        .and(($logo) => expect($logo.prop('naturalWidth')).to.be.greaterThan(0));
    };

    const shouldBeUnbranded = () => {
      const productName = Cypress.env('ODH_PRODUCT_NAME');
      const { origin } = new URL(Cypress.config('baseUrl') ?? '');
      appChrome.findLightThemeToggle().click();
      shouldShowLogo(
        appChrome.findMastheadLogo().should('have.attr', 'alt', productName),
        `${origin}/images/odh-logo-light-theme.svg`,
      );
      appChrome.findDarkThemeToggle().click();
      shouldShowLogo(
        appChrome.findMastheadLogo().should('have.attr', 'alt', productName),
        `${origin}/images/odh-logo-dark-theme.svg`,
      );
      aboutDialog.show();
      aboutDialog.findHeading(productName).should('exist');
      aboutDialog.findHeading('Installed components').should('exist');
      aboutDialog.findText().should('contain.text', 'Open Data Hub is an open source AI platform');
      shouldShowLogo(
        aboutDialog.findLogo(`${productName} logo`),
        `${origin}/images/odh-logo-dark-theme.svg`,
      );
    };

    beforeEach(() => {
      interceptBrandLogos();
    });

    it('should show the masthead logo of the current theme', () => {
      interceptPageBranding(mockPageBranding({ logoLight, logoDark }));
      appChrome.visit();

      appChrome.findLightThemeToggle().click();
      shouldShowLogo(appChrome.findMastheadLogo(), logoLight);
      appChrome.findDarkThemeToggle().click();
      shouldShowLogo(appChrome.findMastheadLogo(), logoDark);
      appChrome.findMastheadLogo().should('have.attr', 'alt', 'Acme AI');
    });

    it('should use one logo alone in both themes', () => {
      interceptPageBranding({ appName: 'Acme AI', logoDark });
      appChrome.visit();

      appChrome.findLightThemeToggle().click();
      shouldShowLogo(appChrome.findMastheadLogo(), logoDark);
      appChrome.findDarkThemeToggle().click();
      shouldShowLogo(appChrome.findMastheadLogo(), logoDark);
    });

    it("should use the brand's logo alt text in the masthead", () => {
      interceptPageBranding(mockPageBranding({ logoAltText: 'Acme home' }));
      appChrome.visit();

      appChrome.findMastheadLogo().should('have.attr', 'alt', 'Acme home');
    });

    it('should keep the shape of a logo that is wider than the masthead or the about modal allows', () => {
      interceptBrandLogos({ width: 600, height: 60 });
      interceptPageBranding({ logoLight });
      appChrome.visit();

      shouldShowLogo(appChrome.findMastheadLogo(), logoLight);
      appChrome
        .findMastheadLogo()
        .should('have.css', 'object-fit', 'contain')
        .and(($logo) => expect($logo.width()).to.be.lessThan(600 * (36 / 60)))
        .and(($logo) => {
          const box = $logo.parent()[0].getBoundingClientRect();
          expect($logo[0].getBoundingClientRect().width).to.be.at.most(box.width);
        });

      aboutDialog.show();
      aboutDialog
        .findLogo(`${Cypress.env('ODH_PRODUCT_NAME')} logo`)
        .should('have.css', 'object-fit', 'contain');
    });

    it("should show the brand's name, logo and About text in the about modal", () => {
      const aboutText = 'Acme AI is our platform.\nAsk your administrator for <b>access</b>.';
      interceptPageBranding(mockPageBranding({ aboutText, logoLight }));
      appChrome.visit();
      appChrome.findLightThemeToggle().click();
      aboutDialog.show();

      aboutDialog.findHeading('Acme AI').should('be.visible');
      shouldShowLogo(aboutDialog.findLogo('Acme AI logo'), logoLight);
      // The rendered text has the line break, and the markup is text.
      aboutDialog.findText().should(($text) => {
        expect($text[0].innerText).to.equal(aboutText);
        expect($text.children()).to.have.length(0);
      });
      aboutDialog.findHeading('Installed components').should('exist');
    });

    it("should show the brand's logo with the build's name when the brand has no name", () => {
      const productName = Cypress.env('ODH_PRODUCT_NAME');
      interceptPageBranding({ logoLight });
      appChrome.visit();

      shouldShowLogo(
        appChrome.findMastheadLogo().should('have.attr', 'alt', productName),
        logoLight,
      );
      aboutDialog.show();
      aboutDialog.findHeading(productName).should('exist');
      shouldShowLogo(aboutDialog.findLogo(`${productName} logo`), logoLight);
    });

    describe('when a logo cannot be loaded', () => {
      const stockLogo = (theme: string) =>
        `${new URL(Cypress.config('baseUrl') ?? '').origin}/images/odh-logo-${theme}-theme.svg`;
      const removeLogos = (pathname: string) =>
        cy.intercept({ method: 'GET', pathname }, { statusCode: 404, body: 'Not found' });

      beforeEach(() => {
        interceptPageBranding(mockPageBranding({ logoLight, logoDark }));
      });

      it("should show the stock logo in that theme only, not the other theme's logo", () => {
        removeLogos('/branding/logo-light.svg');
        appChrome.visit();

        appChrome.findLightThemeToggle().click();
        shouldShowLogo(appChrome.findMastheadLogo(), stockLogo('light'));
        appChrome.findDarkThemeToggle().click();
        shouldShowLogo(appChrome.findMastheadLogo(), logoDark);
        appChrome.findLightThemeToggle().click();
        shouldShowLogo(appChrome.findMastheadLogo(), stockLogo('light'));
        aboutDialog.show();
        shouldShowLogo(aboutDialog.findLogo('Acme AI logo'), stockLogo('light'));
      });

      it('should show the stock logo of the theme when both logos are missing', () => {
        removeLogos('/branding/*');
        appChrome.visit();

        appChrome.findLightThemeToggle().click();
        shouldShowLogo(appChrome.findMastheadLogo(), stockLogo('light'));
        appChrome.findDarkThemeToggle().click();
        shouldShowLogo(appChrome.findMastheadLogo(), stockLogo('dark'));
        aboutDialog.show();
        shouldShowLogo(aboutDialog.findLogo('Acme AI logo'), stockLogo('dark'));
      });

      it('should show the stock logo after the brand was reset and the theme changed without a reload', () => {
        // The browser can prefer dark, and then the page would load the dark logo before the reset.
        cy.on('window:before:load', (win) => {
          win.localStorage.setItem('odh.dashboard.ui.colorScheme', JSON.stringify('light'));
        });
        appChrome.visit();
        shouldShowLogo(appChrome.findMastheadLogo(), logoLight);

        removeLogos('/branding/*').as('removedLogo');
        appChrome.findDarkThemeToggle().click();
        cy.wait('@removedLogo');
        shouldShowLogo(appChrome.findMastheadLogo(), stockLogo('dark'));
      });

      it('should request each logo once when the stock logo fails too', () => {
        removeLogos('/branding/*').as('brandLogo');
        removeLogos('/images/odh-logo-*').as('stockLogo');
        appChrome.visit();
        appChrome.findMastheadLogo().should('have.attr', 'src').and('contain', '/images/odh-logo-');
        cy.wait('@stockLogo');
        appChrome.findHelpButton().click();
        cy.get('@brandLogo.all').should('have.length', 1);
        cy.get('@stockLogo.all').should('have.length', 1);
      });
    });

    it('should be unbranded without a brand block', () => {
      appChrome.visit();

      appChrome.findPageBrandingBlock().should('not.exist');
      shouldBeUnbranded();
    });

    it('should be unbranded with a broken brand block', () => {
      interceptPageBranding('{"appName": "Acme AI",');
      appChrome.visit();

      appChrome.findPageBrandingBlock().should('exist');
      shouldBeUnbranded();
    });
  });
});
