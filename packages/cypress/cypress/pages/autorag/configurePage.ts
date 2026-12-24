import { getExactDatabaseOptionRegex } from '../../utils/autoragDatabaseOptionRegex';

export const normalizeVisibleOptionLabel = (label: string): string =>
  label.trim().replace(/\s+/g, ' ').toLocaleLowerCase();

export const getExactVisibleOptionRegex = (label: string): RegExp => {
  const normalizedLabel = normalizeVisibleOptionLabel(label);
  const escapedLabel = normalizedLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escapedLabel.replace(/ /g, '\\s+')}$`, 'i');
};

const getMetricOptionTestId = (value: string): string => {
  const separator = value.indexOf(':');
  const evaluator = separator === -1 ? undefined : value.slice(0, separator);
  const name = separator === -1 ? value : value.slice(separator + 1);
  const identity = [name.trim().toLowerCase(), evaluator?.trim().toLowerCase()]
    .filter(Boolean)
    .join('-')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

  return `metric-option-${identity || 'metric'}`;
};

class AutoragConfigurePage {
  findProjectBreadcrumb() {
    return cy.findByTestId('experiment-breadcrumb-home');
  }

  visit(namespace: string) {
    cy.visitWithLogin(`/gen-ai-studio/autorag/configure/${namespace}`);
    this.wait();
  }

  private wait() {
    cy.findByTestId('app-page-title');
    cy.testA11y();
  }

  findPageTitle() {
    return cy.findByTestId('app-page-title');
  }

  findPageBody() {
    return cy.get('body');
  }

  // Step 1 - Create
  findNameInput(options?: Partial<Cypress.Loggable & Cypress.Timeoutable>) {
    return cy.findByTestId('autorag-name-input', options);
  }

  findDescriptionInput() {
    return cy.findByTestId('autorag-description-input');
  }

  findMaasSecretSelector(options?: Partial<Cypress.Loggable & Cypress.Timeoutable>) {
    return cy.findByTestId('maas-secret-selector', options);
  }

  findAddMaasConnectionButton() {
    return cy.findByTestId('autorag-add-connection');
  }

  findMaasConnectionNameInput() {
    return cy.findByTestId('maas-connection-name');
  }

  findMaasConnectionBaseUrlInput() {
    return cy.findByTestId('maas-connection-base-url');
  }

  findMaasConnectionApiKeyInput() {
    return cy.findByTestId('maas-connection-api-key');
  }

  findMaasConnectionSubmitButton() {
    return cy.findByTestId('modal-submit-button');
  }

  findNextButton() {
    return cy.findByTestId('autorag-next-button');
  }

  findConfigureStepSubtitle() {
    return cy.findByTestId('configure-step-subtitle');
  }

  // Step 2 - Documents panel
  findSecretSelector() {
    return cy.findByTestId('aws-secret-selector');
  }

  findSecretSelectorInput() {
    return cy.findByTestId('aws-secret-selector-input');
  }

  findSelectFileToggle() {
    return cy.findByTestId('input-data-source-select-toggle');
  }

  findUploadFileToggle() {
    return cy.findByTestId('input-data-source-upload-toggle');
  }

  findUploadFileInput() {
    return cy.findByTestId('autorag-upload-file-input');
  }

  findUploadSpinner() {
    return cy.findByTestId('input-data-upload-spinner');
  }

  findBrowseBucketButton() {
    return cy.findByTestId('browse-bucket-button');
  }

  // File Explorer
  findFileExplorerSearch() {
    return cy.findByTestId('file-explorer-search');
  }

  findFileExplorerTable() {
    return cy.findByTestId('file-explorer-table');
  }

  findFileExplorerRow(filePath: string) {
    const sanitized = filePath.replace(/[^a-zA-Z0-9-_]/g, '-');
    return cy.findByTestId(`file-explorer-row-${sanitized}`);
  }

  findFileExplorerSelectBtn() {
    return cy.findByTestId('file-explorer-select-btn');
  }

  // Step 2 - Model selection
  findModelSelectionSection() {
    return cy.findByTestId('model-selection-section');
  }

  findModelTable(modelType: 'llm' | 'embedding') {
    return cy.findByTestId(`${modelType}-models-table`);
  }

  findModelRow(modelType: 'llm' | 'embedding', modelId: string) {
    return this.findModelTable(modelType).findByTestId(`model-row-${modelId}`);
  }

  findModelRowOnCurrentPage(modelType: 'llm' | 'embedding', modelId: string) {
    return this.findModelTable(modelType).then(($table) =>
      $table.find(`[data-testid="model-row-${modelId}"]`),
    );
  }

  findModelCheckboxOnCurrentPage(modelType: 'llm' | 'embedding', modelId: string) {
    return this.findModelRowOnCurrentPage(modelType, modelId).findByRole('checkbox');
  }

  findModelPagination(modelType: 'llm' | 'embedding') {
    return cy.findByTestId(`${modelType}-pagination`);
  }

  findNextModelPageButton(modelType: 'llm' | 'embedding') {
    return this.findModelPagination(modelType).find('button[aria-label="Go to next page"]');
  }

  findSelectModelsButton() {
    return cy.findByTestId('select-models-button');
  }

  findModelAccessSelect() {
    return cy.findByTestId('autorag-model-access-select');
  }

  findModelAccessOption(kind: 'subscription' | 'secret', name: string) {
    return cy.findByTestId(`autorag-${kind}-option-${name}`);
  }

  findGenerationModelsPanel() {
    return cy.findByTestId('generation-models-panel');
  }

  findEmbeddingModelsPanel() {
    return cy.findByTestId('embedding-models-panel');
  }

  findModelCheckbox(modelType: 'llm' | 'embedding', modelId: string) {
    return this.findModelRow(modelType, modelId).findByRole('checkbox');
  }

  findExperimentSettingsSaveButton() {
    return cy.findByTestId('experiment-settings-save');
  }

  // Step 2 - Database connection
  findDatabaseSelector(options?: Partial<Cypress.Loggable & Cypress.Timeoutable>) {
    return cy.findByTestId('database-secret-selector', options);
  }

  findAddDatabaseConnectionButton() {
    return cy.findByTestId('add-database-connection-button');
  }

  findAddDatabaseDropdownToggle() {
    return cy.findByTestId('add-database-dropdown-toggle');
  }

  findAddPgvectorConnectionOption() {
    return cy.findByTestId('add-pgvector-connection-option');
  }

  findAddNeo4jConnectionOption() {
    return cy.findByTestId('add-neo4j-connection-option');
  }

  findPgvectorConnectionNameInput() {
    return cy.findByTestId('vector-db-connection-name');
  }

  findPgvectorInput(field: 'host' | 'port' | 'db' | 'user' | 'password') {
    return cy.findByTestId(`pgvector-${field}-input`);
  }

  findPgvectorConnectionSubmitButton() {
    return cy.findByTestId('modal-submit-button');
  }

  // Step 2 - Optimization
  findOptimizationMetricSelect() {
    return cy.findByTestId('optimization-metric-select');
  }

  findMetricOption(value: string) {
    return cy.findByTestId(getMetricOptionTestId(value));
  }

  findMaxRagPatternsInput() {
    return cy.findByTestId('max-rag-patterns-input');
  }

  findMaxRagPatternsInputField() {
    return this.findMaxRagPatternsInput().find('input');
  }

  // Step 2 - Experiment settings
  findExperimentSettingsModal() {
    return cy.findByTestId('experiment-settings-modal');
  }

  findExperimentSettingsSave() {
    return cy.findByTestId('experiment-settings-save');
  }

  findExperimentSettingsCancel() {
    return cy.findByTestId('experiment-settings-cancel');
  }

  findSelectOption(name: string) {
    return cy.findByRole('option', { name: getExactVisibleOptionRegex(name) });
  }

  findDatabaseOption(name: string) {
    return cy
      .findAllByRole('option', { name: getExactDatabaseOptionRegex(name) })
      .filter(':not([aria-disabled="true"])')
      .should('have.length', 1);
  }

  // Evaluation dataset — PF FileUpload renders input with id from field.name
  findEvaluationFileInput() {
    return cy.findByTestId('evaluation-file-selector').find('input[type="file"]');
  }

  // Evaluation file selector (text input showing the selected file key)
  findEvaluationFileValue() {
    return cy.findByTestId('evaluation-file-selector').find('input[readonly]');
  }

  findEvaluationFileClearButton() {
    return cy.findByTestId('evaluation-file-selector').findByRole('button', { name: 'Clear file' });
  }

  // Evaluation file creator modal
  findEvaluationCreateButton() {
    return cy.findByTestId('evaluation-create-button');
  }

  findEvaluationCreatorModal() {
    return cy.findByRole('dialog', { name: 'Create an evaluation source' });
  }

  findEvalQuestion() {
    return cy.findByTestId('eval-question');
  }

  findEvalAnswer() {
    return cy.findByTestId('eval-answer');
  }

  findEvalAddRow() {
    return cy.findByTestId('eval-add-row');
  }

  findEvalEntriesTable() {
    return cy.findByTestId('eval-entries-table');
  }

  findEvalSubmit() {
    return cy.findByTestId('eval-create-submit');
  }

  // Uploaded file table
  findUploadedFileCell() {
    return cy.findByTestId('uploaded-file-cell');
  }

  // Submit
  findCreateRunButton(options?: Partial<Cypress.Loggable & Cypress.Timeoutable>) {
    return cy.findByTestId('autorag-create-run-button', options);
  }
}

export const autoragConfigurePage = new AutoragConfigurePage();
