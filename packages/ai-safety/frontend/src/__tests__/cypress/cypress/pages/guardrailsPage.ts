// Monaco instantiates its editor asynchronously after the PF CodeEditor
// container mounts; this returns the editor instances currently attached
// inside the container (empty until Monaco has caught up).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const editorsInContainer = (container: HTMLElement): any[] => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const win = container.ownerDocument.defaultView as any;
  if (!win?.monaco) {
    return [];
  }
  return (
    win.monaco.editor
      .getEditors()
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .filter((editor: any) => {
        const node = editor.getDomNode() as HTMLElement | null;
        return node !== null && container.contains(node);
      })
  );
};

class GuardrailsPage {
  visit() {
    cy.visit('/ai-safety/guardrails');
    this.wait();
  }

  private wait() {
    cy.findByTestId('guardrails-tabs').should('exist');
    cy.testA11y();
  }

  findTemplatesTab() {
    return cy.findByTestId('guardrails-templates-tab');
  }

  findServersTabButton() {
    return cy.findByRole('tab', { name: 'Servers' });
  }

  findConfigurationsTabButton() {
    return cy.findByRole('tab', { name: 'Configurations' });
  }

  findConfigurationRow(name: string) {
    return cy.findByTestId(`guardrails-configuration-row-${name}`);
  }

  findConfigurationsEmpty() {
    return cy.findByTestId('guardrails-configurations-empty');
  }

  findTemplatesGallery() {
    return cy.findByTestId('guardrails-templates-gallery');
  }

  findServersTable() {
    return cy.findByTestId('guardrails-servers-table');
  }

  findTemplateSearch() {
    return cy.findByTestId('guardrails-templates-search');
  }

  findTemplatesEmpty() {
    return cy.findByTestId('guardrails-templates-empty');
  }

  findServersEmpty() {
    return cy.findByTestId('guardrails-servers-empty');
  }

  findTemplateCard(name: string) {
    return cy.findByTestId(`guardrails-template-card-${name}`);
  }

  findTemplateTitle(name: string) {
    return cy.findByTestId(`guardrails-template-title-${name}`);
  }

  findDetailBreadcrumb() {
    return cy.findByTestId('guardrail-detail-breadcrumb');
  }

  findDetailConfigureButton() {
    return cy.findByTestId('guardrail-detail-configure-button');
  }

  findServerDetailActionsToggle() {
    return cy.findByTestId('guardrails-server-detail-actions-toggle');
  }

  findDetailActionsToggle() {
    return cy.findByTestId('guardrail-detail-actions-toggle');
  }

  findDetailDeleteAction() {
    return cy.findByTestId('guardrail-detail-delete-action');
  }

  findDetailAttachAction() {
    return cy.findByTestId('guardrail-detail-attach-action');
  }

  findDetailConfigYaml() {
    return cy.findByTestId('guardrail-detail-config-yaml');
  }

  findDetailSource() {
    return cy.findByTestId('guardrail-detail-source');
  }

  findDetailModel() {
    return cy.findByTestId('guardrail-detail-model');
  }

  findDetailFiles() {
    return cy.findByTestId('guardrail-detail-files');
  }

  findServerSelect() {
    return cy.findByTestId('guardrail-deployment-server-select');
  }

  findCreateServerButton() {
    return cy.findByTestId('guardrails-servers-create-button');
  }

  findServersEmptyCreateButton() {
    return cy.findByTestId('guardrails-servers-empty-create-button');
  }

  findAttachModal() {
    return cy.findByTestId('attach-configuration-modal');
  }

  findAttachServerSelect() {
    return cy.findByTestId('attach-configuration-server-select');
  }

  findAttachServerOption(name: string) {
    return cy.findByTestId(`attach-configuration-server-option-${name}`);
  }

  findAttachServerNameInput() {
    return cy.findByTestId('attach-configuration-server-name-input');
  }

  findAttachOption(name: string) {
    return cy.findByTestId(`attach-configuration-option-${name}`);
  }

  findAttachDefaultOption(name: string) {
    return cy.findByTestId(`attach-configuration-default-option-${name}`);
  }

  findAttachModelOption(name: string) {
    return cy.findByTestId(`attach-configuration-model-option-${name}`);
  }

  findAttachConfigSelect() {
    return cy.findByTestId('attach-configuration-config-select');
  }

  findAttachFixedConfig() {
    return cy.findByTestId('attach-configuration-fixed-config');
  }

  openConfigurationActions(name: string) {
    this.findConfigurationRow(name)
      .findByRole('button', { name: `${name} actions` })
      .click();
    return this;
  }

  findConfigurationAttachAction(name: string) {
    return cy.findByTestId(`guardrails-configuration-attach-${name}`);
  }

  findAttachConfigIdInput() {
    return cy.findByTestId('attach-configuration-config-id-input');
  }

  findAttachIntegrationRadio(mode: 'gateway' | 'direct') {
    return cy.findByTestId(`attach-configuration-integration-${mode}`);
  }

  findAttachDefaultConfigSelect() {
    return cy.findByTestId('attach-configuration-default-select');
  }

  findAttachModelSelect() {
    return cy.findByTestId('attach-configuration-model-select');
  }

  findAttachSubmitButton() {
    return cy.findByTestId('attach-configuration-submit-button');
  }

  findAttachError() {
    return cy.findByTestId('attach-configuration-error');
  }

  findServerAddConfigAction(name: string) {
    return cy.findByTestId(`guardrails-server-add-config-${name}`);
  }

  findTestModal() {
    return cy.findByTestId('test-guardrail-modal');
  }

  findTestMessageInput() {
    return cy.findByTestId('guardrail-test-message-input');
  }

  findTestRunButton() {
    return cy.findByTestId('guardrail-test-run-button');
  }

  findTestResult() {
    return cy.findByTestId('guardrail-test-result');
  }

  findTestVerdict() {
    return cy.findByTestId('guardrail-test-verdict');
  }

  findTestAction(name: string) {
    return cy.findByTestId(`guardrails-config-test-${name}`);
  }

  findDeleteAction(name: string) {
    return cy.findByTestId(`guardrails-server-delete-${name}`);
  }

  /** Opens the row actions menu and returns the chain for item selection. */
  openServerActions(name: string) {
    return this.findServerRow(name)
      .findByRole('button', { name: `${name} actions` })
      .click();
  }

  findServerRow(name: string) {
    return cy.findByTestId(`guardrails-server-row-${name}`);
  }

  findServerDetailBreadcrumb() {
    return cy.findByTestId('guardrails-server-detail-breadcrumb');
  }

  findServerDetailStatus() {
    return cy.findByTestId('guardrails-server-detail-status');
  }

  findServerDetailConfigurationTab() {
    return cy.findByTestId('guardrails-server-detail-configuration-tab');
  }

  findServerDetailEvaluationsTab() {
    return cy.findByTestId('guardrails-server-detail-evaluations-tab');
  }

  findServerEvaluationsEmpty() {
    return cy.findByTestId('guardrails-server-evaluations-empty');
  }

  findServerConfigsText(name: string) {
    return cy.findByTestId(`guardrails-server-configs-text-${name}`);
  }

  /** Opens a configuration row's actions kebab (no-op when already open). */
  openServerConfigActions(configId: string) {
    cy.findByTestId(`guardrails-config-actions-${configId}`).then(($toggle) => {
      if ($toggle.attr('aria-expanded') !== 'true') {
        cy.wrap($toggle).click();
        cy.wrap($toggle).should('have.attr', 'aria-expanded', 'true');
      }
    });
  }

  /** Closes a configuration row's actions kebab (no-op when already closed). */
  closeServerConfigActions(configId: string) {
    cy.findByTestId(`guardrails-config-actions-${configId}`).then(($toggle) => {
      if ($toggle.attr('aria-expanded') === 'true') {
        cy.wrap($toggle).click();
        cy.wrap($toggle).should('have.attr', 'aria-expanded', 'false');
      }
    });
  }

  findServerUsage(name: string) {
    return cy.findByTestId(`guardrails-server-usage-${name}`);
  }

  findServerEndpoint(name: string) {
    return cy.findByTestId(`guardrails-server-endpoint-${name}`);
  }

  findServerStatus(name: string) {
    return cy.findByTestId(`guardrails-server-status-${name}`);
  }

  findNamespaceSelect() {
    return cy.findByTestId('guardrails-namespace-select');
  }

  findManageTemplateInUse() {
    return cy.findByTestId('manage-template-in-use');
  }

  findTemplateConfigPrefill() {
    return cy.findByTestId('guardrail-template-config-prefill');
  }

  findManageTemplateModal() {
    return cy.findByTestId('manage-template-modal');
  }

  findTemplateNameInput() {
    return cy.findByTestId('guardrail-template-name-input');
  }

  findTemplateDescriptionInput() {
    return cy.findByTestId('guardrail-template-description-input');
  }

  findTemplateSubmitButton() {
    return cy.findByTestId('guardrail-template-submit-button');
  }

  findTemplateEditButton(name: string) {
    return cy.findByTestId(`guardrails-template-edit-${name}`);
  }

  findTemplateConfigEditor() {
    return cy.findByTestId('guardrail-template-config-editor');
  }

  /**
   * Waits for the config editor to render. With empty content the PF
   * CodeEditor shows its empty state instead of the monaco surface, so this
   * only waits for the editor container.
   */
  waitForTemplateConfigEditor() {
    this.findTemplateConfigEditor().should('exist');
  }

  /**
   * Sets the config editor content by uploading it through the code editor's
   * built-in file input; the change round-trips through onCodeChange.
   */
  setTemplateConfigYAML(value: string) {
    this.findTemplateConfigEditor()
      .find('input[type="file"]')
      .selectFile(
        {
          contents: Cypress.Buffer.from(value),
          fileName: 'config.yaml',
          mimeType: 'text/yaml',
        },
        { force: true },
      );
  }

  /** Reads the config editor content from the Monaco model. */
  getTemplateConfigYAML(): Cypress.Chainable<string> {
    // The editor instance attaches asynchronously after the container mounts;
    // should() retries the assertion until Monaco has created it.
    return this.findTemplateConfigEditor()
      .should(($container) => {
        expect(editorsInContainer($container[0]), 'one Monaco editor in the modal').to.have.length(
          1,
        );
      })
      .then(($container) => {
        const editors = editorsInContainer($container[0]);
        const model = editors[0].getModel();
        if (!model) {
          throw new Error('The code editor has no Monaco model');
        }
        return model.getValue() as string;
      });
  }
}

export const guardrailsPage = new GuardrailsPage();
