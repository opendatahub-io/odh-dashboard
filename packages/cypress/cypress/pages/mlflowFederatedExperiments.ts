class MlflowFederatedExperiments {
  visit() {
    cy.visitWithLogin('/mlflow-bff/main-view');
  }

  findWorkingProject() {
    return cy.findByTestId('mlflow-working-project');
  }

  findProjectSelector() {
    return cy.findByTestId('project-selector-toggle');
  }

  shouldHaveWorkspace(workspace: string) {
    cy.url().should('include', `workspace=${workspace}`);
  }

  findExperimentSelector() {
    return cy.findByTestId('mlflow-experiment-selector-toggle');
  }

  findExperimentMenu() {
    return cy.findByTestId('mlflow-experiment-selector-menu');
  }
}

export const mlflowFederatedExperiments = new MlflowFederatedExperiments();
