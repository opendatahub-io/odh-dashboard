import { appChrome } from '../appChrome';

const DEV_FEATURE_FLAGS_SESSION_KEY = 'odh-feature-flags';
const DEV_FEATURE_FLAGS_BANNER_KEY = 'odh.dashboard.devFlag.banner';

class AutomlExperimentsPage {
  visit(namespace: string) {
    const clearDevFeatureFlagOverrides = ({ localStorage, sessionStorage }: Cypress.AUTWindow) => {
      sessionStorage.removeItem(DEV_FEATURE_FLAGS_SESSION_KEY);
      localStorage.removeItem(DEV_FEATURE_FLAGS_BANNER_KEY);
    };
    // Clear overrides before the dashboard reads them, without reloading the app.
    cy.on('window:before:load', clearDevFeatureFlagOverrides);
    cy.visitWithLogin(`/develop-train/automl/experiments/${namespace}`);
    this.findModuleHeaderIconContainer(120000).should('be.visible');
    this.findNavItem().should('be.visible');
    this.wait();
    cy.then(() => {
      cy.off('window:before:load', clearDevFeatureFlagOverrides);
    });
  }

  private wait() {
    cy.findByTestId('app-page-title');
    cy.testA11y();
  }

  findNavItem() {
    return appChrome.findNavItem({ name: 'AutoML', rootSection: 'Develop & train' });
  }

  // Renders once the lazy AutoML route has actually mounted — the host's loading fallback
  // for lazy routes is empty, so waiting on this proves AutoML content is on the page.
  // Default matches visit(): federated remotes often need well over Cypress's 10s default.
  findModuleHeaderIconContainer(timeout = 120000) {
    return cy.findByTestId('automl-header-icon-container', { timeout });
  }

  findEmptyState(timeout?: number) {
    return cy.findByTestId('empty-experiments-state', timeout ? { timeout } : undefined);
  }

  findCreateRunButton() {
    return cy.findByTestId('create-run-button');
  }

  findHeaderCreateRunButton() {
    return cy.findByTestId('automl-header-create-experiment-button');
  }

  findAnyCreateRunButton(options?: Partial<Cypress.Loggable & Cypress.Timeoutable>) {
    return cy
      .get(
        '[data-testid="automl-header-create-experiment-button"], [data-testid="create-run-button"]',
        options,
      )
      .first();
  }
}

export const automlExperimentsPage = new AutomlExperimentsPage();
