const MCP_REGISTRY_PATH = '/ai-hub/mcp-servers/registry';

class McpRegistry {
  visit(workspace?: string) {
    const qs = workspace ? `?workspace=${workspace}` : '';
    cy.visitWithLogin(`${MCP_REGISTRY_PATH}${qs}`);
    this.wait();
  }

  visitServer(encodedName: string) {
    cy.visitWithLogin(`${MCP_REGISTRY_PATH}/${encodedName}`);
  }

  shouldHaveServerPath(encodedName: string) {
    cy.location('pathname').should('eq', `${MCP_REGISTRY_PATH}/${encodedName}`);
  }

  private wait() {
    cy.findByTestId('app-tab-page-title', { timeout: 30000 }).should('exist');
    cy.testA11y();
  }

  findPageTitle() {
    return cy.findByTestId('app-tab-page-title');
  }

  findMlflowUnavailableState() {
    return cy.findByTestId('mlflow-unavailable-empty-state');
  }

  findProjectSelector() {
    return cy.findByTestId('project-selector-toggle', { timeout: 30000 });
  }

  shouldHaveWorkspace(workspace: string) {
    cy.url().should('include', `workspace=${workspace}`);
  }
}

export const mcpRegistry = new McpRegistry();
