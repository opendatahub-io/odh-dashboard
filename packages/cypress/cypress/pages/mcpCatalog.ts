import { appChrome } from './appChrome';

class McpCatalogPage {
  navigate() {
    appChrome.findNavItem({ name: 'MCP servers', rootSection: 'AI hub' }).click();
    this.wait();
  }

  visit() {
    cy.visitWithLogin('/ai-hub/mcp-servers/catalog');
    this.wait();
  }

  private wait() {
    cy.findByTestId('app-tab-page-title').should('exist');
    cy.testA11y();
  }

  findMcpCatalogCards() {
    return cy.findAllByTestId(/^mcp-catalog-card-\d+$/);
  }

  findCardDetailsLinkByName(name: string) {
    return cy.contains(
      '[data-testid^="mcp-catalog-card-detail-link-"]',
      new RegExp(`^${Cypress._.escapeRegExp(name)}$`),
    );
  }

  findPageTitle() {
    return cy.findByTestId('app-tab-page-title');
  }

  findSearchInput() {
    return cy.findByTestId('mcp-catalog-search-input');
  }

  findSearchTextInput() {
    return this.findSearchInput().find('input');
  }
}

class McpServerDetailsPage {
  findDeployButton() {
    return cy.findByTestId('mcp-deploy-button');
  }

  clickDeployButtonWithRetry() {
    const maxRetries = 3;
    let attempt = 0;
    const tryClick = () => {
      attempt++;
      cy.log(`Deploy button click attempt #${attempt}`);
      this.findDeployButton().click();
      // cy.location() is an async Cypress command that acts as a queue spacer,
      // giving extension-loaded modals time to render before the DOM check
      cy.location('pathname').then(() => {
        if (Cypress.$('[data-testid="mcp-deploy-modal"]').length === 0 && attempt < maxRetries) {
          cy.log('Deploy modal did not open, retrying...');
          tryClick();
        }
      });
    };
    tryClick();
  }
}

class McpDeployModal {
  find() {
    return cy.findByTestId('mcp-deploy-modal');
  }

  findNameInput() {
    return cy.findByTestId('mcp-deploy-name');
  }

  findProjectSelectorToggle() {
    return cy.findByTestId('project-selector-toggle');
  }

  findProjectSelectorOption(name: string) {
    return cy.findByTestId('project-selector-menuList').findByRole('menuitem', { name });
  }

  findOciImageInput() {
    return cy.findByTestId('mcp-deploy-oci-image-input');
  }

  findSubmitButton() {
    return this.find().findByTestId('modal-submit-button');
  }

  findViewDeploymentsButton() {
    return this.find().findByTestId('mcp-deploy-view-deployments-button');
  }
}

class McpDeploymentsPage {
  findProjectSelectorToggle() {
    return cy.findByTestId('project-selector-toggle');
  }

  findProjectSelectorOption(name: string) {
    return cy.findByTestId('project-selector-menuList').findByRole('menuitem', { name });
  }

  selectProject(name: string) {
    cy.location('pathname').should('include', 'mcp-servers/deployments');
    this.findProjectSelectorToggle().click();
    this.findProjectSelectorOption(name).click();
  }

  findTable() {
    return cy.findByTestId('mcp-deployments-table');
  }

  findDeploymentByName(name: string) {
    return cy.findByTestId(`mcp-deployment-row-${name}`, { timeout: 30000 });
  }

  findDeploymentStatusLabelByName(name: string) {
    return this.findDeploymentByName(name).findByTestId('mcp-deployment-status-label');
  }
}

export const mcpCatalogPage = new McpCatalogPage();
export const mcpServerDetailsPage = new McpServerDetailsPage();
export const mcpDeployModal = new McpDeployModal();
export const mcpDeploymentsPage = new McpDeploymentsPage();
