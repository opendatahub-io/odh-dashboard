import { TableRow } from './components/table';

class McpDeploymentTableRow extends TableRow {
  findServer(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('mcp-deployment-server');
  }

  findServerRegistry(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('mcp-deployment-server-registry');
  }

  findServerCatalog(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('mcp-deployment-server-catalog');
  }

  findServerNone(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('mcp-deployment-server-none');
  }

  findRegisteredVersionLink(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('mcp-deployment-registered-version-link');
  }

  findRegisteredVersionNone(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('mcp-deployment-registered-version-none');
  }

  findName(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('mcp-deployment-name');
  }

  findStatusLabel(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('mcp-deployment-status-label');
  }

  findStatusPopover(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('mcp-deployment-status-popover');
  }

  findServiceViewButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('mcp-deployment-service-view');
  }

  findServiceUnavailable(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('mcp-deployment-service-unavailable');
  }

  findCreated(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('mcp-deployment-created');
  }

  findDeleteAction(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findKebabAction('Delete');
  }

  findEditAction(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findKebabAction('Edit');
  }
}

class McpDeploymentDeleteModal {
  find() {
    return cy.findByTestId('delete-mcp-deployment-modal');
  }

  findInput() {
    return this.find().findByTestId('delete-modal-input');
  }

  findSubmitButton() {
    return this.find().findByTestId('delete-modal-confirm-button');
  }

  findCancelButton() {
    return this.find().findByRole('button', { name: /^cancel$/i });
  }

  findErrorAlert() {
    return this.find().findByTestId('delete-modal-error-message-alert');
  }

  findCascadeCleanupAlert() {
    return this.find().findByTestId('cascade-cleanup-alert');
  }

  shouldBeVisible() {
    return this.find().should('be.visible');
  }

  shouldNotExist() {
    return this.find().should('not.exist');
  }
}

class McpDeploymentsPage {
  visit(namespace?: string) {
    const url = namespace
      ? `/ai-hub/mcp-servers/deployments/${namespace}`
      : '/ai-hub/mcp-servers/deployments';
    cy.visitWithLogin(url);
  }

  findTable(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('mcp-deployments-table');
  }

  findEmptyState(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('mcp-deployments-empty-state');
  }

  findSelectProjectState(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('mcp-deployments-select-project');
  }

  findFilterInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('mcp-deployments-filter-input');
  }

  findTableRows(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findTable().findAllByTestId(/^mcp-deployment-row-/);
  }

  /**
   * PatternFly sortable columns expose a button inside the &lt;th&gt;; clicking `columnheader` is unreliable.
   */
  findCreatedSortButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findTable().findByRole('button', { name: /^Created$/i });
  }

  // mod-arch-shared's ApplicationsPage uses data-id — we can't change the third-party component
  findLoadingState(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.get('[data-id="loading-empty-state"]');
  }

  findLoadingSpinner(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findLoadingState().find('[role="progressbar"]');
  }

  findErrorState(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.get('[data-id="error-empty-state"]');
  }

  getRow(name: string): McpDeploymentTableRow {
    return new McpDeploymentTableRow(
      () =>
        this.findTable()
          .findByTestId(`mcp-deployment-row-${name}`)
          .closest('tr')
          .should('exist') as unknown as Cypress.Chainable<JQuery<HTMLTableRowElement>>,
    );
  }

  getFirstRow(): McpDeploymentTableRow {
    return new McpDeploymentTableRow(() =>
      this.findTableRows().should('have.length.at.least', 1).first().closest('tr').should('exist'),
    );
  }

  findDeleteModal() {
    return new McpDeploymentDeleteModal();
  }
}

export const mcpDeploymentsPage = new McpDeploymentsPage();

class McpDeployModal {
  findModal(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('mcp-deploy-modal');
  }

  shouldBeOpen(): void {
    this.findModal().should('be.visible');
  }

  shouldNotExist(): void {
    cy.findByTestId('mcp-deploy-modal').should('not.exist');
  }

  findTitle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findModal().find('.pf-v6-c-modal-box__title-text');
  }

  findNameInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findModal().findByTestId('mcp-deploy-name');
  }

  findOciImageInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findModal().findByTestId('mcp-deploy-oci-image-input');
  }

  findSubmitButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findModal().findByTestId('modal-submit-button');
  }

  findCloseButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findModal().findByTestId('modal-cancel-button');
  }

  findResourceNameHelperText(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findModal().findByTestId('mcp-deploy-name-helper');
  }

  findProjectSelectorToggle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findModal().findByTestId('project-selector-toggle');
  }

  findProjectSelectorOption(name: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('project-selector-menuList').findByRole('menuitem', { name });
  }

  selectProject(name: string): void {
    this.findProjectSelectorToggle().click();
    this.findProjectSelectorOption(name).click();
  }

  findGatewayGroup(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findModal().findByTestId('mcp-deploy-gateway-group');
  }

  /** The disabled select shown in place of the gateways when deploying is blocked. */
  findGatewayBlockedSelect(
    reason: 'unavailable' | 'forbidden' | 'check-failed',
  ): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findModal().findByTestId(`mcp-deploy-gateway-${reason}`);
  }

  findGatewayHelperText(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findModal().findByTestId('mcp-deploy-gateway-helper-text');
  }

  findGatewayLostText(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findModal().findByTestId('mcp-deploy-gateway-lost');
  }

  findGatewayDocsLink(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findModal().findByTestId('mcp-deploy-gateway-docs-link');
  }

  findGatewaySelect(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findModal().findByTestId('mcp-deploy-gateway-select');
  }

  /** A gateway option, by the namespace and name of its extension. */
  findGatewayOption(namespace: string, name: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId(`mcp-deploy-gateway-option-${namespace}-${name}`);
  }

  selectGateway(namespace: string, name: string): void {
    this.findGatewaySelect().click();
    this.findGatewayOption(namespace, name).click();
  }

  findListenerGroup(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findModal().findByTestId('mcp-deploy-listener-group');
  }

  findListenerSelect(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findModal().findByTestId('mcp-deploy-listener-select');
  }

  findListenerOption(name: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId(`mcp-deploy-listener-option-${name}`);
  }

  selectListener(name: string): void {
    this.findListenerSelect().click();
    this.findListenerOption(name).click();
  }

  /** The MCP gateway field is only shown for images that require a gateway. */
  shouldNotHaveGatewayField(): void {
    this.findGatewayGroup().should('not.exist');
    this.findListenerGroup().should('not.exist');
  }

  findSubmitError(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findModal().findByTestId('error-message-alert');
  }

  findProgressStep(
    key: 'create' | 'accepted' | 'gateway' | 'ready',
  ): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findModal().findByTestId(`mcp-deploy-step-${key}`);
  }

  findProgressSubStep(key: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findModal().findByTestId(`mcp-deploy-substep-${key}`);
  }

  findProgressNote(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findModal().findByTestId('mcp-deploy-progress-note');
  }

  findWorkingButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findModal().findByTestId('mcp-deploy-working-button');
  }

  findCompleteAlert(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findModal().findByTestId('mcp-deploy-complete-alert');
  }

  findCompleteVersion(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findModal().findByTestId('mcp-deploy-complete-version');
  }

  findViewDeploymentsButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findModal().findByTestId('mcp-deploy-view-deployments-button');
  }

  findLoadError(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findModal().findByTestId('mcp-deploy-load-error');
  }

  findLoadingSpinner(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findModal().find('[role="progressbar"]');
  }

  findPrerequisites(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findModal().findByTestId('mcp-deploy-prerequisites');
  }

  findPrerequisiteState(key: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findPrerequisites().findByTestId(`mcp-deploy-prerequisite-${key}-state`);
  }

  findPrerequisiteNote(key: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findPrerequisites().findByTestId(`mcp-deploy-prerequisite-${key}-note`);
  }

  findPrerequisiteDescription(key: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findPrerequisites().findByTestId(`mcp-deploy-prerequisite-${key}-description`);
  }

  findPrerequisiteDescriptionTooltip(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByRole('tooltip');
  }

  findPrerequisiteContentLink(key: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findPrerequisites().findByTestId(`mcp-deploy-prerequisite-${key}-view-content`);
  }

  findPrerequisiteContentPopover(key: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId(`mcp-deploy-prerequisite-${key}-content-popover`);
  }

  findPrerequisiteCommandLink(key: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findPrerequisites().findByTestId(`mcp-deploy-prerequisite-${key}-view-command`);
  }

  findPrerequisiteCommandPopover(key: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId(`mcp-deploy-prerequisite-${key}-popover`);
  }

  pressEscape(): void {
    cy.get('body').type('{esc}');
  }
}

class McpServerDetailsPage {
  findDeployButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('mcp-deploy-button');
  }

  clickDeployButton() {
    return this.findDeployButton()
      .should('be.visible')
      .and('not.have.attr', 'aria-disabled', 'true')
      .click();
  }

  findBreadcrumbServerName(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('breadcrumb-server-name');
  }

  findNotFoundState(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('mcp-server-not-found');
  }

  findTooltip(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByRole('tooltip');
  }
}

export const mcpDeployModal = new McpDeployModal();
export const mcpServerDetailsPage = new McpServerDetailsPage();
