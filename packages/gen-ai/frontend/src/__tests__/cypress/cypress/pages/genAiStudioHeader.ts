/**
 * Page-level project selector rendered by Gen AI Studio in standalone mode.
 *
 * The Cypress harness boots the standalone module (`src/bootstrap.tsx`), which mounts no
 * WorkingProjectProvider and no dashboard masthead. `useWorkingProject()` therefore reports
 * `WorkingProjectStatusValue.ProviderAbsent`, and GenAiCoreHeader / GenAiCoreLoader treat that as
 * standalone mode and render the page-level selector. Its test ids come from ui-core's
 * SearchSelector and ProjectSelector (`project-selector-*`).
 *
 * In the dashboard the working-project provider is present, the global masthead selector
 * (`working-project-selector`) owns project selection and this header selector is not rendered.
 * Both states cannot be covered by this harness, so the masthead assertions below only document
 * that absence.
 */
class GenAiStudioHeader {
  findProjectSelectorToggle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('project-selector-toggle');
  }

  /**
   * Label that precedes the selector. It only exists in the standalone header, so its presence is
   * itself a standalone-mode signal.
   */
  findProjectLabel(): Cypress.Chainable<JQuery<HTMLParagraphElement>> {
    return cy.contains('p', /^Project$/);
  }

  findProjectMenu(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('project-selector-menu');
  }

  findAllProjectSelectorToggles(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.get('[data-testid="project-selector-toggle"]');
  }

  /** Global UPS masthead selector. Rendered by the dashboard, never by this harness. */
  findWorkingProjectSelector(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.get('[data-testid="working-project-selector"]');
  }

  openProjectMenu(): void {
    this.findProjectSelectorToggle().click();
    this.findProjectMenu().should('be.visible');
  }

  findProjectMenuItem(projectDisplayName: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByRole('menuitem', { name: projectDisplayName });
  }

  selectProject(projectDisplayName: string): void {
    this.openProjectMenu();
    this.findProjectMenuItem(projectDisplayName).click();
  }
}

export const genAiStudioHeader = new GenAiStudioHeader();
