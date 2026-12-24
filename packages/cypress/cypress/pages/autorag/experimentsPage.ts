import { appChrome } from '../appChrome';

const AUTORAG_DEV_FEATURE_FLAGS = 'devFeatureFlags=genAiStudio=true';

class AutoragExperimentsPage {
  visitHosted(path: string) {
    cy.visitWithLogin(`/gen-ai-studio/autorag/${path}`);
  }

  findPageProjectSelector() {
    return appChrome.findMainContent().findByTestId('project-selector-toggle');
  }

  findProjectError() {
    return appChrome.findMainContent().findByText('Project not found');
  }

  selectWorkingProject(name: string) {
    appChrome.findWorkingProjectSelector().click();
    appChrome.findProjectSelectorDialog().findByTestId(`working-project-option-${name}`).click();
    appChrome.findProjectSelectorDialog().findByTestId('modal-submit-button').click();
    appChrome.findProjectSelectorDialog().should('not.exist');
  }

  findSwitchProjectModal() {
    return cy.findByTestId('switch-project-modal');
  }

  confirmProjectSwitch() {
    this.findSwitchProjectModal().findByTestId('confirm-project-switch').click();
  }

  cancelProjectSwitch() {
    this.findSwitchProjectModal().findByTestId('cancel-project-switch').click();
    this.findSwitchProjectModal().should('not.exist');
    appChrome.findProjectSelectorDialog().findByTestId('modal-cancel-button').click();
    appChrome.findProjectSelectorDialog().should('not.exist');
  }

  pathWithDevFlags(): string {
    return `/?${AUTORAG_DEV_FEATURE_FLAGS}`;
  }

  visit(namespace: string) {
    cy.visit(`/gen-ai-studio/autorag/experiments/${namespace}?${AUTORAG_DEV_FEATURE_FLAGS}`);
    cy.reload();
    this.wait();
  }

  private wait() {
    cy.findByTestId('app-page-title');
    cy.testA11y();
  }

  findNavItem() {
    return appChrome.findNavItem({ name: 'AutoRAG', rootSection: 'Gen AI studio' });
  }

  findPageTitle(timeout?: number) {
    return cy.findByTestId('app-page-title', timeout ? { timeout } : undefined);
  }

  findEmptyState(timeout?: number) {
    return cy.findByTestId('empty-experiments-state', timeout ? { timeout } : undefined);
  }

  findCreateRunButton() {
    return cy.findByTestId('create-run-button');
  }

  findHeaderCreateRunButton() {
    return cy.findByTestId('autorag-header-create-run-button');
  }

  findAnyCreateRunButton(options?: Partial<Cypress.Loggable & Cypress.Timeoutable>) {
    return cy
      .get(
        '[data-testid="autorag-header-create-run-button"], [data-testid="create-run-button"]',
        options,
      )
      .first();
  }
}

export const autoragExperimentsPage = new AutoragExperimentsPage();
