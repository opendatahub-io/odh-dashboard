class AutomlConfigurePage {
  visit(namespace: string) {
    cy.visitWithLogin(`/develop-train/automl/configure/${namespace}`);
    this.wait();
  }

  private wait() {
    cy.findByTestId('app-page-title');
    cy.testA11y();
  }

  findCreateRunHeading() {
    return cy.findByRole('heading', { name: 'Create AutoML optimization run' });
  }

  findProjectBreadcrumb() {
    return cy.findByTestId('project-navigator-link-in-breadcrumb');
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
  }

  // Step 1 - Create
  findNameInput(timeout?: number) {
    return cy.findByTestId('automl-name-input', timeout ? { timeout } : undefined);
  }

  findDescriptionInput() {
    return cy.findByTestId('automl-description-input');
  }

  findNextButton() {
    return cy.findByTestId('automl-next-button');
  }

  findConfigureStepSubtitle() {
    return cy.findByTestId('configure-step-subtitle');
  }

  findSourceRunLink() {
    return cy.findByTestId('configure-breadcrumb-source-run').find('a');
  }

  // Step 2 - Documents panel
  findAutoSplitRadio() {
    return cy.findByTestId('dataset-split-auto');
  }

  findSeparateDatasetsRadio() {
    return cy.findByTestId('dataset-split-separate');
  }

  findTrainingAccordion() {
    return cy.findByTestId('training-data-accordion-toggle');
  }

  findTestAccordion(timeout?: number) {
    return cy.findByTestId('test-data-accordion-toggle', timeout ? { timeout } : undefined);
  }

  findDatasetSamplingSuccess(dataset: 'training' | 'test') {
    return cy.findByTestId(`${dataset}-data-sampling-success`, { timeout: 60000 });
  }

  findValidationUploadToggle() {
    return cy.findByTestId('test-data-source-upload-toggle');
  }

  findValidationUploadInput() {
    return cy.findByTestId('test-data-upload-file-input');
  }

  findValidationUploadSpinner(timeout?: number) {
    return cy.findByTestId('test-data-upload-spinner', timeout ? { timeout } : undefined);
  }

  findSecretSelector() {
    return cy.findByTestId('aws-secret-selector');
  }

  findSelectedSecretInput() {
    return this.findSecretSelector().find('input');
  }

  findSelectedTrainingDataFile() {
    return cy.findByRole('grid', { name: 'Selected training data file' });
  }

  findSelectFileToggle() {
    return cy.findByTestId('training-data-source-select-toggle');
  }

  findUploadFileToggle() {
    return cy.findByTestId('training-data-source-upload-toggle');
  }

  findUploadFileInput() {
    return cy.findByTestId('automl-upload-file-input');
  }

  findUploadSpinner(timeout?: number) {
    return cy.findByTestId('training-data-upload-spinner', timeout ? { timeout } : undefined);
  }

  findUploadRemoveAction() {
    return cy.findByTestId('training-data-upload-remove');
  }

  findUploadReplaceAction() {
    return cy.findByTestId('training-data-upload-replace');
  }

  findBrowseBucketButton() {
    return cy.findByTestId('browse-bucket-button');
  }

  // File Explorer Modal
  findFileExplorerSearch(timeout?: number) {
    return cy.findByTestId('file-explorer-search', timeout ? { timeout } : undefined);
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

  findFileExplorerCancelBtn() {
    return cy.findByTestId('file-explorer-cancel-btn');
  }

  // Step 2 - Configure details panel
  findTaskTypeCard(type: string) {
    return cy.findByTestId(`task-type-card-${type}`);
  }

  findTaskTypeRadio(type: string) {
    return cy.findByTestId(`task-type-radio-${type}`);
  }

  findRecommendedTaskTypeBadge(type: string) {
    return cy.findByTestId(`task-type-badge-recommended-${type}`);
  }

  findPredictionTypeHelperWithoutTarget() {
    return cy.findByTestId('prediction-type-helper-no-target');
  }

  findTargetColumnFormGroup() {
    return cy.findByTestId('configure-form-group-target-column');
  }

  // Target column (shared across all task types)
  findTargetColumnSelect() {
    return cy.findByTestId('target_column-select');
  }

  findTimestampColumnSelect() {
    return cy.findByTestId('timestamp_column-select');
  }

  findIdColumnSelect() {
    return cy.findByTestId('id_column-select');
  }

  // Preset
  findPresetRadio(preset: string) {
    return cy.findByTestId(`preset-radio-${preset}`);
  }

  // Optimization metric
  findOptimizationMetricCard() {
    return cy.findByTestId('optimization-metric-card');
  }

  findOptimizationMetricValue() {
    return cy.findByTestId('optimization-metric-value');
  }

  findOptimizationMetricEditButton() {
    return cy.findByTestId('optimization-metric-edit');
  }

  findOptimizationMetricModal() {
    return cy.findByTestId('optimization-metric-modal');
  }

  findEvalMetricRadio(metric: string) {
    return cy.findByTestId(`eval-metric-radio-${metric}`);
  }

  findOptimizationMetricSaveButton() {
    return cy.findByTestId('optimization-metric-save');
  }

  findOptimizationMetricCancelButton() {
    return cy.findByTestId('optimization-metric-cancel');
  }

  // Top N models
  findTopNInput() {
    return cy.findByTestId('top-n-input');
  }

  findTopNInputField() {
    return this.findTopNInput().find('input');
  }

  findPredictionLengthInputField() {
    return cy.findByTestId('prediction-length-input').find('input');
  }

  findSelectOption(name: string | RegExp) {
    return cy.findByRole('option', { name: name instanceof RegExp ? name : new RegExp(name) });
  }

  // Upload result
  findUploadedFileCell(timeout?: number) {
    return cy.findByTestId('uploaded-file-cell', timeout ? { timeout } : undefined);
  }

  // Submit
  findCreateRunButton() {
    return cy.findByTestId('automl-create-run-button');
  }
}

export const automlConfigurePage = new AutomlConfigurePage();
