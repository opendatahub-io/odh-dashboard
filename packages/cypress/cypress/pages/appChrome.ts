import { ApplicationLauncher } from './appLauncher';

class AppChrome {
  visit() {
    cy.visitWithLogin('/');
    this.wait();
  }

  private wait() {
    cy.get('#dashboard-page-main');
    cy.testA11y();
  }

  shouldBeUnauthorized() {
    cy.findByTestId('unauthorized-error');
    return this;
  }

  findWorkingProjectSelector() {
    return cy.findByTestId('working-project-selector');
  }

  findProjectSelectorDialog() {
    return cy.findByRole('dialog', { name: 'Project selector' });
  }

  findWorkingProjectOption(name: string) {
    return cy.findByTestId(`working-project-option-${name}`);
  }

  findWorkingProjectSubmitButton() {
    return cy.findByTestId('modal-submit-button');
  }

  selectWorkingProject(name: string) {
    this.findWorkingProjectSelector().click();
    this.findWorkingProjectOption(name).click();
    this.findWorkingProjectSubmitButton().click();
    this.findProjectSelectorDialog().should('not.exist');
  }

  findCreateProjectButton() {
    return this.findProjectSelectorDialog().findByTestId('create-project');
  }

  findNavToggle() {
    return cy.get('#page-nav-toggle');
  }

  findSideBar(options?: { timeout?: number }) {
    return cy.get('#page-sidebar', options);
  }

  findMainContent() {
    return cy.get('#dashboard-page-main');
  }

  findHelpButton() {
    return cy.get('#help-icon-toggle');
  }

  getApplicationLauncher() {
    return new ApplicationLauncher(() => cy.findByTestId('application-launcher'));
  }

  findNavSection(name: string) {
    return this.findSideBar().findByRole('button', { name });
  }

  findNavItem(args: { name: string; rootSection?: string; subSection?: string }) {
    return this.findSideBar().findAppNavItem(args);
  }

  findDarkThemeToggle() {
    return this.findColorSchemeToggle('Dark');
  }

  findLightThemeToggle() {
    return this.findColorSchemeToggle('Light');
  }

  findColorSchemeToggle(name: 'System' | 'Light' | 'Dark') {
    this.openAppearanceSwitcher();
    return cy.get('#theme-selector-color-scheme-title').parent().findByRole('button', { name });
  }

  findContrastModeToggle(name: 'System' | 'Default' | 'Glass' | 'High contrast') {
    this.openAppearanceSwitcher();
    return cy.get('#theme-selector-contrast-title').parent().findByRole('button', { name });
  }

  openAppearanceSettings() {
    this.openAppearanceSwitcher();
    return cy.get('#theme-selector-color-scheme-title').should('be.visible');
  }

  private openAppearanceSwitcher() {
    cy.findByTestId('appearance-settings-button').then(($btn) => {
      if ($btn.attr('aria-expanded') !== 'true') {
        cy.wrap($btn).click();
      }
    });
  }
}

export const appChrome = new AppChrome();
