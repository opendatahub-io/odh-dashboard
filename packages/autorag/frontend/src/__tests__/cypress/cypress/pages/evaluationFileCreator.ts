import { Modal } from './components/Modal';

class EvaluationFileCreator extends Modal {
  constructor() {
    super('Create an evaluation source');
  }

  findQuestionInput() {
    return this.find().findByTestId('eval-question');
  }

  findAnswerInput() {
    return this.find().findByTestId('eval-answer');
  }

  findSelectDocumentsButton() {
    return this.find().findByTestId('eval-select-documents');
  }

  findAddButton() {
    return this.find().findByTestId('eval-add-row');
  }

  findEntriesTable() {
    return this.find().findByTestId('eval-entries-table');
  }

  findSubmitButton() {
    return this.find().findByTestId('eval-create-submit');
  }

  findCancelButton() {
    return this.find().findByTestId('eval-create-cancel');
  }

  findEmptyState() {
    return this.findEntriesTable().contains('No questions or answers');
  }

  findTableRow(question: string) {
    return this.findEntriesTable().contains('tr', question);
  }

  findKebabAction(question: string, action: string) {
    return this.findTableRow(question).findKebabAction(action);
  }

  clickKebabAction(question: string, action: string) {
    this.findKebabAction(question, action).then(($action) => {
      // Clicking an action removes or re-renders the menu immediately, so Cypress's
      // normal click command can report that the subject detached after the click.
      $action[0].click();
    });
  }
}

class FileExplorer {
  findBrowseBucketButton() {
    return cy.findByTestId('browse-bucket-button');
  }

  find() {
    return cy.findByTestId('file-explorer-table');
  }

  // When multiple file explorer instances are open at once (e.g. document selector
  // layered over the main configure page), the most recently opened one is last in the DOM.
  findLast() {
    return cy.findAllByTestId('file-explorer-table').last();
  }

  findSearch() {
    return cy.findByTestId('file-explorer-search');
  }

  findFolder(folderName: string) {
    return this.find().findByRole('button', { name: folderName });
  }

  findRow(rowText: string) {
    return this.find().contains('td', rowText);
  }

  findLastRowCheckbox(rowText: string) {
    return this.findLast().contains('tr', rowText).find('input[type="checkbox"]');
  }

  findSelectButton() {
    return cy.findByTestId('file-explorer-select-btn');
  }

  findLastSelectButton() {
    return cy.findAllByTestId('file-explorer-select-btn').last();
  }

  navigateIntoFolder(folderName: string) {
    this.findFolder(folderName).click();
    return this;
  }
}

class AutoragConfigurePage {
  visit(namespace: string) {
    cy.visit(`/gen-ai-studio/autorag/configure/${namespace}`);
  }

  findNameInput() {
    return cy.findByTestId('autorag-name-input');
  }

  findNextButton() {
    return cy.findByTestId('autorag-next-button');
  }

  findConfigureStepSubtitle() {
    return cy.findByTestId('configure-step-subtitle');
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

  findExperimentSettingsSaveButton() {
    return cy.findByTestId('experiment-settings-save');
  }

  findModelSelectionModal() {
    return cy.findByTestId('experiment-settings-modal');
  }

  findModelPanel(modelType: 'generation' | 'embedding') {
    return cy.findByTestId(`${modelType}-models-panel`);
  }

  findModelCheckbox(modelType: 'llm' | 'embedding', modelId: string) {
    return cy.findByTestId(`${modelType}-model-checkbox-${modelId}`);
  }

  findDisabledModelTooltip(modelType: 'llm' | 'embedding', modelId: string) {
    return cy.findByTestId(`${modelType}-disabled-model-tooltip-${modelId}`);
  }

  findDisabledModelTooltipContent(modelType: 'llm' | 'embedding', modelId: string) {
    return cy.findByTestId(`${modelType}-disabled-model-tooltip-${modelId}-content`);
  }

  findTooltip() {
    return cy.findByRole('tooltip');
  }

  findMaaSSecretSelector(options?: { timeout?: number }) {
    return cy.findByTestId('maas-secret-selector', options);
  }

  findMaaSSecretInput() {
    return this.findMaaSSecretSelector().find('input');
  }

  findStorageSecretSelector(options?: { timeout?: number }) {
    return cy.findByTestId('aws-secret-selector', options);
  }

  findStorageSecretInput() {
    return this.findStorageSecretSelector().find('input');
  }

  findSecretOption(secretName: string) {
    return cy.findByRole('option', { name: new RegExp(`^${secretName}$`, 'i') });
  }

  findInputDataUploadToggle() {
    return cy.findByTestId('input-data-source-upload-toggle');
  }

  findInputDataUploadFile() {
    return cy.findByTestId('autorag-upload-file-input');
  }

  findUploadedInputDataFile() {
    return cy.findByTestId('uploaded-file-cell');
  }

  selectMaaSSecret(secretName: string) {
    const selectorTestId = 'maas-secret-selector';
    cy.findByTestId(selectorTestId).click();
    cy.findByTestId(selectorTestId).find('input').type(secretName);
    cy.findByRole('option', { name: new RegExp(`^${secretName}$`, 'i') })
      .should('be.visible')
      .click();
    cy.findByTestId(selectorTestId).find('input').should('have.value', secretName);
  }

  selectStorageSecret(secretName: string) {
    const selectorTestId = 'aws-secret-selector';
    cy.findByTestId(selectorTestId).click();
    cy.findByTestId(selectorTestId).find('input').type(secretName);
    cy.findByRole('option', { name: new RegExp(`^${secretName}$`, 'i') })
      .should('be.visible')
      .click();
    cy.findByTestId(selectorTestId).find('input').should('have.value', secretName);
  }
}

class EvaluationFileSelector {
  find() {
    return cy.findByTestId('evaluation-file-selector');
  }

  findFileInput() {
    return this.find().find('input[readonly]');
  }

  findClearButton() {
    return this.find().findByRole('button', { name: 'Clear file' });
  }

  findCreateButton() {
    return cy.findByTestId('evaluation-create-button');
  }

  findS3BrowseButton() {
    return this.find().findByRole('button', { name: /S3/i });
  }
}

export const evaluationFileCreator = new EvaluationFileCreator();
export const evaluationFileSelector = new EvaluationFileSelector();
export const fileExplorer = new FileExplorer();
export const autoragConfigurePage = new AutoragConfigurePage();
