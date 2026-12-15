class NoProjectsEmptyState {
  find() {
    return cy.findByTestId('no-projects-empty-state');
  }

  findAdministratorHelp() {
    return this.find().findByTestId('create-project-admin-help');
  }

  findCreateProjectButton() {
    return this.find().findByTestId('create-project');
  }
}

export const noProjectsEmptyState = new NoProjectsEmptyState();
