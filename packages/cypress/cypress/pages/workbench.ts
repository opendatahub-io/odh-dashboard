import { K8sNameDescriptionField } from './components/subComponents/K8sNameDescriptionField';
import { Contextual } from './components/Contextual';
import { Modal } from './components/Modal';
import { TableRow } from './components/table';
import type { AccessMode } from '../types';

class SelectStorageClass {
  find() {
    return cy.findByTestId('storage-classes-selector');
  }

  selectStorageClassSelectOption(name: string | RegExp) {
    // Match the exact storage class name string from RegExp
    const matcher = name instanceof RegExp ? new RegExp(`^${name.source}\\b`, name.flags) : name;
    cy.findByRole('option', { name: matcher, hidden: true }).click();
  }

  findSelectStorageClassLabel(name: string | RegExp, accessMode: AccessMode) {
    return cy.findByRole('option', { name, hidden: true }).findByTestId(`${accessMode}-label`);
  }
}
class StorageModal extends Modal {
  constructor() {
    super('Add storage to Test Notebook');
  }

  findNameInput() {
    return this.find().findByTestId('create-new-storage-name');
  }

  findStorageClassSelect() {
    return new SelectStorageClass();
  }

  selectExistingPersistentStorage(name: string) {
    cy.findByTestId('persistent-storage-group')
      .findByRole('button', { name: 'Typeahead menu toggle' })
      .click();
    cy.findByTestId('persistent-storage-group').findByRole('option', { name }).click();
  }

  findSubmitButton() {
    return this.find().findByTestId('modal-submit-button');
  }

  findWorkbenchRestartAlert() {
    return this.find().findByTestId('notebook-restart-alert');
  }

  findMountField() {
    return this.find().findByTestId('mount-path-folder-value');
  }

  findRWOAccessMode() {
    return this.find().findByTestId('ReadWriteOnce-radio');
  }

  findRWXAccessMode() {
    return this.find().findByTestId('ReadWriteMany-radio');
  }

  findROXAccessMode() {
    return this.find().findByTestId('ReadOnlyMany-radio');
  }
}
class WorkbenchPage {
  visit(projectName: string) {
    cy.visitWithLogin(`/projects/${projectName}?section=workbenches`);
    this.wait();
  }

  private wait() {
    cy.findByTestId('app-page-title');
    cy.testA11y();
  }

  findNotebookTable(timeout?: number) {
    return cy.findByTestId('notebook-table', ...(timeout != null ? [{ timeout }] : []));
  }

  findNotebookTableHeaderButton(name: string) {
    return this.findNotebookTable().find('thead').findByRole('button', { name });
  }

  getNotebookRow(name: string) {
    return new NotebookRow(() =>
      this.findNotebookTable().find(`[data-label=Name]`).contains(name).parents('tr'),
    );
  }

  findEmptyState(timeout?: number) {
    return cy.findByTestId('empty-state-title', timeout !== undefined ? { timeout } : {});
  }

  findCreateButton() {
    return cy.findByTestId('create-workbench-button');
  }

  findUpdatingImageIcon() {
    return cy.findByTestId('updating-image-icon');
  }

  findUpdatingImageIconTooltip() {
    return cy.findByTestId('updating-image-icon-tooltip');
  }
}

class EnvironmentVariableTypeField extends Contextual<HTMLElement> {
  getKeyValuePair(index: number) {
    return new KeyValuePairField(() => this.find().findAllByTestId('key-value-pair').eq(index));
  }

  private findUploadPipelineInput() {
    return this.find().find('[data-testid="configmap-upload"] input[type="file"]');
  }

  findRemoveEnvironmentVariableButton() {
    return this.find().findByTestId('remove-environment-variable-button');
  }

  uploadConfigYaml(filePath: string) {
    this.findUploadPipelineInput().selectFile([filePath], { force: true });
  }

  findKeyInput() {
    return this.find().findByTestId('key-input');
  }

  findKeyValue() {
    return this.find().findByTestId('value-input');
  }

  selectEnvDataType(name: string) {
    this.find().findByTestId('env-data-type-field').findByRole('radio', { name }).click();
  }

  selectEnvDataTypeByTestId(testId: string) {
    this.find()
      .findByTestId('env-data-type-field')
      .findByTestId(`env-data-type-radio-${testId}`)
      .click();
  }

  selectEnvironmentVariableType(name: string) {
    this.find()
      .findByTestId('environment-variable-type-select')
      .findByRole('radio', { name })
      .click();
  }

  selectEnvironmentVariableTypeByTestId(testId: string) {
    this.find()
      .findByTestId('environment-variable-type-select')
      .findByTestId(`env-type-radio-${testId}`)
      .click();
  }

  findAnotherKeyValuePairButton() {
    return this.find().findByTestId('another-key-value-pair-button');
  }
}

class KeyValuePairField extends Contextual<HTMLElement> {
  findKeyInput() {
    return this.find().findByTestId('key-input');
  }

  findValueInput() {
    return this.find().findByTestId('value-input');
  }

  findRemoveKeyValuePairButton() {
    return this.find().findByTestId('remove-key-value-pair');
  }
}

class NotebookConfirmModal extends Modal {
  constructor() {
    super('Stop workbench?');
  }

  findStopWorkbenchButton() {
    return this.find().findByTestId('stop-workbench-button');
  }
}

class NotebookDeleteModal extends Modal {
  constructor() {
    super('Delete workbench?');
  }

  findDeleteModal() {
    return cy.get('[data-testid="delete-modal-input"]');
  }

  findDeleteWorkbenchButton() {
    return cy.contains('span.pf-v6-c-button__text', 'Delete workbench');
  }
}

class NotebookImageUpdateModal {
  findUpdateImageButton() {
    return cy.findByTestId('update-latest-version-button');
  }

  findSubmitUpdateImageButton() {
    return cy.findByTestId('submit-update-latest-version');
  }

  findLatestVersionOption() {
    return cy.findByTestId('latest-image');
  }

  findErrorAlert() {
    return cy.findByTestId('update-image-error-alert');
  }
}

class NotebookImageVersionPopover extends Contextual<HTMLElement> {
  findImageVersionName() {
    return cy.findByTestId('notebook-image-version-name');
  }

  findImageVersionBuildCommit() {
    return cy.findByTestId('notebook-image-version-build-commit');
  }

  findImageVersionBuildDate() {
    return cy.findByTestId('notebook-image-version-build-date');
  }

  findImageVersionSoftware() {
    return cy.findByTestId('notebook-image-version-software');
  }
}

class NotebookRow extends TableRow {
  shouldHaveNotebookImageName(name: string) {
    return this.find().findByTestId('image-display-name').should('contain.text', name);
  }

  findMigrationRequiredLabel() {
    return this.find().findByTestId('workbench-migration-required-label');
  }

  findMigrationRequiredPopoverTitle() {
    return cy.findByTestId('workbench-migration-required-popover-title');
  }

  findMigrationRequiredPopover() {
    return cy.findByTestId('workbench-migration-required-popover');
  }

  findNotebookImageAvailability() {
    return cy.findByTestId('notebook-image-availability');
  }

  shouldHaveClusterStorageTitle() {
    this.findExpansion()
      .findByTestId('notebook-storage-bar-title')
      .should('have.text', 'Cluster storage');
    return this;
  }

  shouldHaveMountPath(name: string) {
    this.findExpansion().findByTestId('storage-mount-path').contains(name);
    return this;
  }

  findExpansionButton() {
    return this.find().findByTestId('notebook-table-expand-cell');
  }

  findExpansion() {
    return this.find().siblings();
  }

  findHardwareProfileDRADetails() {
    return this.findExpansion().findByTestId('hardware-profile-dra-details');
  }

  findHardwareProfileDRATemplate() {
    return this.findHardwareProfileDRADetails().findByTestId('hardware-profile-dra-template');
  }

  findHardwareProfileDRAResourceNameButton() {
    return this.findHardwareProfileDRADetails().findByTestId('resource-name-icon-button');
  }

  findLimitsDetails() {
    return this.findExpansion().findByTestId('notebook-limits-details');
  }

  findAddStorageButton() {
    return this.find()
      .siblings()
      .find(`[data-label="Workbench storages"]`)
      .findByTestId('add-storage-button');
  }

  shouldHaveContainerSize(name: string) {
    this.find().find(`[data-label="Container size"]`).contains(name).should('exist');
    return this;
  }

  findProjectScopedLabel() {
    return this.find().findByTestId('project-scoped-label');
  }

  findNotebookRouteLink() {
    return this.find().findByTestId('notebook-route-link');
  }

  findHaveNotebookStatusText(timeout = 10000) {
    return this.find().findByTestId('notebook-status-text', { timeout });
  }

  findNotebookStatusSubtitle(timeout = 10000) {
    return this.find().findByTestId('notebook-status-subtitle', { timeout });
  }

  expectStatusLabelToBe(statusValue: string, timeout?: number) {
    this.findHaveNotebookStatusText(timeout).should('have.text', statusValue);
  }

  findNotebookStopToggle() {
    return this.find().findByTestId('state-action-toggle');
  }

  findNotebookStatusModal() {
    return cy.findByTestId('notebook-status-modal');
  }

  findNotebookDescription(name: string) {
    return this.find().findByTestId('table-row-title-description').contains(name);
  }

  findNotebookImageLabel() {
    return this.find().findByTestId('notebook-image-availability');
  }

  findNotebookImageVersionLink() {
    return this.find().findByTestId('notebook-image-version-link');
  }

  findNotebookImageVersionPopover() {
    return new NotebookImageVersionPopover(() =>
      cy.findByTestId('notebook-image-version-popover').click(),
    );
  }

  findHardwareProfileColumn() {
    return this.find().findByTestId('hardware-profile-table-column');
  }

  findHardwareProfileDeletedLabel() {
    return this.findHardwareProfileColumn().findByTestId('hardware-profile-status-deleted');
  }

  findHardwareProfileDisabledLabel() {
    return this.findHardwareProfileColumn().findByTestId('hardware-profile-status-disabled');
  }

  findHardwareProfileUpdatedLabel() {
    return this.findHardwareProfileColumn().findByTestId('hardware-profile-status-updated');
  }

  findHardwareProfileDeletedPopover() {
    return {
      title: () => cy.findByTestId('hardware-profile-status-deleted-popover-title'),
      body: () => cy.findByTestId('hardware-profile-status-deleted-popover-body'),
    };
  }

  findHardwareProfileErrorIcon() {
    return this.find().findByTestId('hardware-profile-column-error-icon');
  }

  findHardwareProfileErrorPopover() {
    return cy.findByTestId('hardware-profile-column-error-popover');
  }

  shouldHaveHardwareProfile(name: string) {
    this.findHardwareProfileColumn().contains(name).should('exist');
    return this;
  }

  shouldHaveFeatureStoreTitle() {
    this.findExpansion()
      .findByTestId('notebook-feature-store-title')
      .should('have.text', 'Connected feature stores');
    return this;
  }

  shouldHaveFeatureStoreNone() {
    this.findExpansion().findByTestId('notebook-feature-store-none').should('have.text', 'None');
    return this;
  }

  findFeatureStoreList() {
    return this.findExpansion().findByTestId('notebook-feature-store-list');
  }

  shouldHaveFeatureStoreItems(names: string[]) {
    this.findFeatureStoreList().find('li').should('have.length', names.length);
    names.forEach((name) => {
      this.findFeatureStoreList().should('contain.text', name);
    });
    return this;
  }

  shouldHaveFeatureStoreLinks(expected: Array<{ name: string; href: string }>) {
    expected.forEach(({ name, href }) => {
      this.findFeatureStoreList()
        .findByTestId(`feature-store-link-${name}`)
        .should('have.attr', 'href', href);
    });
    return this;
  }

  shouldNotHaveFeatureStoreLinks() {
    this.findFeatureStoreList().find('a').should('not.exist');
    return this;
  }

  findFeatureStoreShowAll() {
    return this.findExpansion().findByTestId('feature-store-show-all');
  }
}

class AttachExistingStorageModal extends Modal {
  constructor() {
    super('Attach existing storage');
  }

  selectExistingPersistentStorage(name: string) {
    this.findPersistentStorageInput()
      .invoke('prop', 'disabled')
      .then((isDisabled) => {
        if (isDisabled) {
          attachExistingStorageModal.findPersistentStorageInput().should('have.value', name);
          return;
        }

        attachExistingStorageModal.findPersistentStorageInput().click();
        attachExistingStorageModal.findPersistentStorageOption(name).should('be.visible').click();
      });
  }

  verifyPSDropdownIsDisabled(): void {
    cy.get('[data-testid="persistent-storage-group"] .pf-v6-c-menu-toggle')
      .should('have.class', 'pf-m-disabled')
      .and('have.attr', 'disabled');
  }

  verifyPSDropdownText(expectedText: string): void {
    cy.get('[data-testid="persistent-storage-group"] .pf-v6-c-text-input-group__text-input').should(
      'have.value',
      expectedText,
    );
  }

  findStandardPathInput() {
    return cy.findByTestId('mount-path-folder-value');
  }

  findAttachButton() {
    return cy.findByTestId('modal-submit-button');
  }

  findExistingStorageField() {
    return this.find().findByTestId('persistent-storage-group');
  }

  findTypeaheadGroup(label: string) {
    return this.find().get(`[data-testid="typeahead-group-${label}"]`);
  }

  findTypeaheadOptionUnderGroup(groupLabel: string, optionText: string) {
    return this.findTypeaheadGroup(groupLabel).contains(optionText);
  }

  findPersistentStorageOption(name: string) {
    const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return cy.findByTestId('persistent-storage-typeahead').findByRole('option', {
      name: new RegExp(`^${escapedName}(?:\\s|$)`),
    });
  }

  findPersistentStorageInput() {
    return cy
      .findByTestId('persistent-storage-group')
      .findByPlaceholderText('Select a persistent storage');
  }
}

class AttachConnectionModal extends Modal {
  constructor() {
    super('Attach existing connections');
  }

  findConnectionsCombobox() {
    return this.find().findByRole('combobox', { name: 'Connections' });
  }

  findConnectionOption(name: string) {
    return this.findConnectionsCombobox().findSelectOption(name);
  }

  shouldHaveConnectionOptionInsideDialog(name: string) {
    this.findConnectionOption(name).should(($option) => {
      expect(
        $option.closest('[role="dialog"]'),
        'overlay stays inside its modal dialog',
      ).to.have.length(1);
    });
    return this;
  }

  selectConnectionOption(name: string) {
    this.findConnectionsCombobox().findSelectOption(name).click();
  }

  findAttachButton() {
    return this.find().findByTestId('attach-button');
  }

  clickAttachButton() {
    this.find().findByRole('combobox', { name: 'Connections' }).closeSelectMenu();
    this.findAttachButton().click();
  }
}

class StorageTableRow extends TableRow {
  private findByDataLabel(label: string) {
    return this.find().find(`[data-label="${label}"]`);
  }

  findNameValue() {
    return this.findByDataLabel('Name');
  }

  findStorageSizeValue() {
    return this.findByDataLabel('Storage size');
  }

  findMountPathValue() {
    return this.findByDataLabel('Mount path');
  }
}

class StorageTable {
  find(timeout?: number) {
    return cy.findByTestId('cluster-storage-table', timeout !== undefined ? { timeout } : {});
  }

  getRowById(id: number) {
    return new StorageTableRow(
      () =>
        this.find().findByTestId(['cluster-storage-table-row', id]) as unknown as Cypress.Chainable<
          JQuery<HTMLTableRowElement>
        >,
    );
  }

  /**
   * Verify that a storage with a specific name has the expected access mode
   * @param storageName - The name of the storage to find
   * @param accessMode - The expected access mode label (e.g., 'ReadWriteOnce')
   */
  verifyStorageAccessMode(storageName: string, accessMode: string) {
    this.find().within(() => {
      cy.contains('tr', storageName).within(() => {
        cy.contains(accessMode).should('exist');
      });
    });
  }

  /**
   * Navigate to the cluster-storage sidebar section then verify the access mode.
   * Use when the storage table is not yet visible and requires a sidebar click first.
   * @param storageName - The name of the storage row to find
   * @param accessMode - The expected access mode label (e.g., 'ReadWriteOnce')
   * @param timeout - Optional timeout (ms) for the table to appear
   */
  verifyStorageAccessModeAfterNav(storageName: string, accessMode: string, timeout?: number) {
    cy.findByTestId('cluster-storage-jump-link').find('a').should('be.visible').click();
    this.find(timeout)
      .contains('tr', storageName)
      .within(() => {
        cy.contains(accessMode).should('exist');
      });
  }

  /**
   * Find a table row by storage name
   * @param storageName - The name of the storage to find
   */
  findRowByName(storageName: string) {
    return this.find().contains('tr', storageName);
  }
}

class NotebookImageGroup extends Contextual<HTMLElement> {}

class NotebookImageVersionDropdown extends Contextual<HTMLElement> {
  findNotebookImageLabel() {
    return this.find().findByTestId('notebook-image-availability');
  }

  findImageVersionButton(name: string) {
    return this.find().findByRole('option', { name });
  }

  findImageVersionOption(imageName: string, version: string) {
    return this.find().findByTestId(`${imageName}-${version}`).findByRole('option');
  }

  findImageVersionSoftware(imageName: string, version: string) {
    return this.findImageVersionOption(imageName, version).findByTestId(
      'workbench-image-version-software',
    );
  }

  findImageVersionBuildDate(imageName: string, version: string) {
    return this.findImageVersionOption(imageName, version).findByTestId(
      'workbench-image-version-build-date',
    );
  }

  findPackagesTooltip() {
    return cy.findByRole('tooltip');
  }
}

class CreateSpawnerPage {
  k8sNameDescription = new K8sNameDescriptionField('workbench');

  shouldHaveAppTitle() {
    cy.findByTestId('app-page-title').should('have.text', 'Create workbench');
    return this;
  }

  getStorageTable() {
    return new StorageTable();
  }

  findScrollContainer() {
    return cy.findByTestId('workbench-spawner-page');
  }

  shouldBeOutsideScrollContainer(element: Cypress.Chainable<JQuery<HTMLElement>>) {
    element.should(($element) => {
      expect(
        $element.closest('[data-testid="workbench-spawner-page"]'),
        'overlay is portaled outside the spawner scroll container',
      ).to.have.length(0);
    });
    return this;
  }

  shouldKeepUsableScrollHeight(minimumHeight: number) {
    this.findScrollContainer().should(($element) => {
      expect($element[0].clientHeight, 'form scroll region keeps usable height').to.be.greaterThan(
        minimumHeight,
      );
    });
    return this;
  }

  getNameInput() {
    return cy.findByTestId('workbench-name');
  }

  getEditResourceLink() {
    return cy.findByTestId('workbench-editResourceLink');
  }

  getResourceInput() {
    return cy.findByTestId('workbench-resourceName');
  }

  getDescriptionInput() {
    return cy.findByTestId('workbench-description');
  }

  private findPVSizeField() {
    return cy.findByTestId('create-new-storage-size');
  }

  private findPVSizeSelectButton() {
    return cy.findByTestId('value-unit-select');
  }

  findAttachExistingStorageButton() {
    return cy.findByTestId('existing-storage-button');
  }

  findCreateStorageButton() {
    return cy.findByTestId('create-storage-button');
  }

  selectPVSize(name: string) {
    this.findPVSizeSelectButton().click();
    cy.findByRole('menuitem', { name }).click();
  }

  findPVSizeMinusButton() {
    return this.findPVSizeField().findByRole('button', { name: 'Minus' });
  }

  findPVSizeInput() {
    return this.findPVSizeField().find('input');
  }

  findPVSizePlusButton() {
    return this.findPVSizeField().findByRole('button', { name: 'Plus' });
  }

  findClusterStorageDescriptionInput() {
    return cy.findByTestId('create-new-storage-description');
  }

  findSubmitButton() {
    return cy.findByTestId('submit-button');
  }

  findWorkbenchRestartAlert() {
    return cy.findByTestId('notebook-restart-alert');
  }

  findLocalQueueMissingWarning() {
    return cy.findByTestId('local-queue-missing-warning');
  }

  findLocalQueueMissingWarningCloseButton() {
    return cy.findByTestId('local-queue-missing-warning-close');
  }

  findLocalQueueMissingIcon() {
    return cy.findByTestId('local-queue-missing-icon');
  }

  findLocalQueueMissingPopoverBody() {
    return cy
      .findByRole('dialog', { name: /Invalid hardware profile/ })
      .findByText(
        "This hardware profile requires a local queue that isn't available in this project. Select a different hardware profile.",
      );
  }

  handleConflictIfPresent() {
    // Wait for the submit API call to complete: the button is disabled while
    // the request is in-flight, then either removed (success) or re-enabled (error).
    this.findSubmitButton().should('be.disabled');
    cy.get('[data-testid="submit-button"]:disabled', { timeout: 30000 }).should('not.exist');

    cy.get('body').then(($body) => {
      if ($body.find('[data-testid="force-update-button"]').length) {
        cy.findByTestId('force-update-button').click();
      }
    });
  }

  findCancelButton() {
    return cy.findByTestId('cancel-button');
  }

  findSideBarItems(section: string) {
    return cy.findByTestId(`${section}-jump-link`).find('a');
  }

  getEnvironmentVariableTypeField(index: number) {
    return new EnvironmentVariableTypeField(() =>
      cy.findAllByTestId('environment-variable-field').eq(index),
    );
  }

  findEnvironmentVariableFields() {
    return cy.findAllByTestId('environment-variable-field');
  }

  findNotebookImageSelector() {
    return cy.findByTestId('workbench-image-stream-selection').findByRole('combobox');
  }

  findNotebookImage(name: string) {
    return this.findNotebookImageSelector()
      .findDropdownItemByTestId(name)
      .findByRole('option')
      .scrollIntoView();
  }

  findNotebookImageSearchSelector() {
    return cy.findByTestId('image-stream-selector-toggle');
  }

  findNotebookImageSearchInput() {
    return cy.findByTestId('image-stream-selector-search').find('input');
  }

  getGlobalImagesLabel() {
    return cy.get('body').contains('Global images');
  }

  getProjectScopedImagesLabel() {
    return cy.get('body').contains('Project-scoped images');
  }

  findProjectScopedLabel() {
    return cy.findByTestId('project-scoped-label');
  }

  findGlobalScopedLabel() {
    return cy.findByTestId('global-scoped-label');
  }

  getProjectScopedNotebookImages() {
    return new NotebookImageGroup(() => cy.findByTestId('project-scoped-notebook-images'));
  }

  getGlobalScopedNotebookImages() {
    return new NotebookImageGroup(() => cy.findByTestId('global-scoped-notebook-images'));
  }

  findNotebookImageDropdown() {
    return new NotebookImageVersionDropdown(() =>
      cy.findByTestId('workbench-image-version-dropdown'),
    );
  }

  findNotebookImageVersionSelector() {
    return cy.findByTestId('workbench-image-version-selection');
  }

  findNotebookVersion(version: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.get(`[data-testid$="-${version}"]`).click();
  }

  selectContainerSize(name: string) {
    cy.findByTestId('container-size-group')
      .findByRole('button', { name: 'Options menu' })
      .findSelectOption(name)
      .click();
  }

  findHardwareProfileSelect() {
    return cy.findByTestId('hardware-profile-select');
  }

  selectHardwareProfile(name: string) {
    this.findHardwareProfileSelect().then(($el) => {
      if ($el.prop('disabled')) {
        cy.wrap($el).contains(name).should('exist');
        cy.log(`Hardware profile dropdown is disabled with: ${name}`);
        return;
      }
      cy.wrap($el).click();
      cy.findByRole('option', { name: new RegExp(name) }).click();
    });
  }

  shouldHaveClusterStorageAlert() {
    cy.findByTestId('cluster-storage-alert').should('exist');
    return this;
  }

  findAddVariableButton() {
    return cy.findByTestId('add-variable-button');
  }

  findContainerSizeInput(name: string) {
    return cy.findByTestId('container-size-group').contains(name);
  }

  findAttachConnectionButton() {
    return cy.findByTestId('attach-existing-connection-button');
  }

  findConnectionsTable() {
    return cy.findByTestId('connections-table');
  }

  findConnectionsTableRow(name: string, type: string) {
    this.findConnectionsTable().scrollIntoView();
    this.findConnectionsTable()
      .find(`[data-label=Name]`)
      .contains(name)
      .parents('tr')
      .within(() => {
        cy.get('[data-label=Name]').should('be.visible').and('contain.text', name);
        cy.get('[data-label=Type]').should('be.visible').and('contain.text', type);
      });
  }

  findFeatureStoreSection() {
    return cy.findByTestId('feature-store-section');
  }

  findSelectFeatureStoreButton() {
    return cy.findByTestId('select-feature-store-button');
  }

  findFeatureStoreEmptyState() {
    return cy.findByTestId('feature-store-empty-state');
  }

  findFeatureStoreConnectedTable() {
    return cy.findByTestId('feature-store-connected-table');
  }

  findSelectFeatureStoresModal() {
    return cy.findByTestId('select-feature-stores-modal');
  }

  openSelectFeatureStoresModal() {
    this.findSelectFeatureStoreButton().click();
    this.findSelectFeatureStoresModal().should('be.visible');
    return this;
  }

  findSelectFeatureStoresModalRow(namespace: string, projectName: string) {
    return cy.findByTestId(`select-feature-stores-row-${namespace}/${projectName}`);
  }

  toggleFeatureStoreInModal(namespace: string, projectName: string) {
    this.findSelectFeatureStoresModalRow(namespace, projectName).findByRole('checkbox').click();
    return this;
  }

  connectFeatureStoresInModal() {
    cy.findByTestId('select-feature-stores-connect-button').click();
    this.findSelectFeatureStoresModal().should('not.exist');
    return this;
  }

  selectFeatureStore(namespace: string, projectName: string) {
    this.openSelectFeatureStoresModal();
    this.toggleFeatureStoreInModal(namespace, projectName);
    this.connectFeatureStoresInModal();
    return this;
  }

  selectFeatureStores(selections: Array<{ projectName: string; namespace: string }>) {
    this.openSelectFeatureStoresModal();
    selections.forEach(({ projectName, namespace }) => {
      this.toggleFeatureStoreInModal(namespace, projectName);
    });
    this.connectFeatureStoresInModal();
    return this;
  }

  removeFeatureStore(namespace: string, projectName: string) {
    cy.findByTestId(`feature-store-remove-button-${namespace}/${projectName}`).click();
    return this;
  }

  shouldHaveFeatureStoreSelected(projectName: string) {
    this.findFeatureStoreConnectedTable().should('contain.text', projectName);
    return this;
  }

  shouldHaveFeatureStoreLink(projectName: string, href: string) {
    this.findFeatureStoreConnectedTable()
      .findByTestId(`feature-store-link-${projectName}`)
      .should('have.attr', 'href', href);
    return this;
  }

  shouldNotHaveFeatureStoreSelected(projectName: string) {
    this.findFeatureStoreConnectedTable().should('not.contain.text', projectName);
    return this;
  }

  shouldHaveFeatureStoreOptionsInModal(
    projects: Array<{ projectName: string; namespace: string }>,
  ) {
    projects.forEach(({ projectName, namespace }) => {
      this.findSelectFeatureStoresModalRow(namespace, projectName).should('exist');
    });
    return this;
  }

  shouldHaveFeatureStoreConnectedInModal(namespace: string, projectName: string) {
    this.findSelectFeatureStoresModalRow(namespace, projectName)
      .findByRole('checkbox')
      .should('be.checked')
      .and('be.enabled');
    return this;
  }

  shouldHaveSelectFeatureStoresModalButtonDisabled() {
    cy.findByTestId('select-feature-stores-connect-button')
      .should('be.disabled')
      .and('have.text', 'Select');
    return this;
  }

  shouldHaveSelectFeatureStoresModalButtonEnabled() {
    cy.findByTestId('select-feature-stores-connect-button')
      .should('be.enabled')
      .and('have.text', 'Connect');
    return this;
  }

  shouldHaveSelectFeatureStoreButtonDisabled() {
    this.findSelectFeatureStoreButton().should('have.attr', 'aria-disabled', 'true');
    return this;
  }

  findFeatureStoreTooltip() {
    return cy.findByRole('tooltip');
  }

  findFeatureStoreTooltipText() {
    return cy.findByText('No feature stores available');
  }

  findFeatureStoreCodeBlock() {
    return cy.findByTestId('feature-store-code-block');
  }

  findFeatureStoreCodeBlockInstructionText() {
    return cy.findByText(/Modify and run this example code/);
  }

  findFeatureStoreSectionTitle() {
    return this.findFeatureStoreSection().findByText('Connected feature stores');
  }

  findFeatureStoreCodeBlockTitle() {
    return cy.findByText('Example code');
  }

  shouldHaveFeatureStoreCodeBlock() {
    this.findFeatureStoreCodeBlockTitle().should('exist');
    this.findFeatureStoreCodeBlock().should('exist');
    return this;
  }

  shouldNotHaveFeatureStoreCodeBlock() {
    this.findFeatureStoreCodeBlockTitle().should('not.exist');
    this.findFeatureStoreCodeBlock().should('not.exist');
    return this;
  }

  shouldHaveFeatureStoreLoadError() {
    this.findFeatureStoreSection().findByTestId('error-content').should('exist');
    this.findFeatureStoreSection().findByText('Could not load required data').should('exist');
    return this;
  }
}

class EditSpawnerPage extends CreateSpawnerPage {
  visit(notebookName: string) {
    cy.visitWithLogin(`/projects/test-project/spawner/${notebookName}`);
    this.wait();
  }

  private wait() {
    cy.findByTestId('app-page-title').should('have.text', 'Edit Test Notebook');
    cy.testA11y();
  }

  shouldHaveNotebookImageSelectInput(name: string) {
    this.findNotebookImageSelector().should('have.value', name);
    return this;
  }

  shouldHaveContainerSizeInput(name: string) {
    cy.findByTestId('container-size-group').contains(name).should('exist');
    return this;
  }

  findAlertMessage() {
    return cy.findByTestId('env-variable-alert-message');
  }

  findCancelButton() {
    return cy.findByTestId('workbench-cancel-button');
  }
}

class NotFoundSpawnerPage {
  visit(notebookName: string) {
    cy.visitWithLogin(`/projects/test-project/spawner/${notebookName}`);
    this.wait();
  }

  private wait() {
    this.findReturnToPage();
    cy.testA11y();
  }

  shouldHaveErrorMessageTitle(name: string) {
    cy.findByTestId('error-message-title').should('contain.text', name);
    return this;
  }

  findReturnToPage() {
    return cy.findByTestId('return-to-project-button');
  }
}

class WorkbenchStatusModal extends Modal {
  constructor() {
    super('Workbench status');
  }

  find(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('notebook-status-modal');
  }

  findProgressTab() {
    return cy.findByTestId('expand-progress');
  }

  findProgressSteps() {
    return cy.findByTestId('notebook-startup-steps').find('[data-testid^="step-status-"]');
  }

  findProgressStepByLabel(label: string) {
    return cy.findByTestId('notebook-startup-steps').contains(label);
  }

  findKueueSubStep() {
    return cy.findByTestId('notebook-startup-steps').find('[id="kueue-"]');
  }

  findKueueToggle() {
    return cy
      .findByTestId('notebook-startup-steps')
      .contains('Pod assigned')
      .closest('[role="treeitem"]')
      .find('button')
      .first();
  }

  findModalTitle() {
    return cy.findByTestId('notebook-status-modal-header').find('h1,h2,h3,h4,h5,h6').first();
  }

  findModalDescription() {
    return cy.findByTestId('notebook-status-modal-description');
  }

  findEventlogTab() {
    return cy.findByTestId('expand-logs');
  }

  findResourcesTab() {
    return cy.findByTestId('expand-resources');
  }

  findLogEntry(text: string | RegExp) {
    return cy.findByTestId('event-logs').find('li span').contains(text);
  }

  findResourcesNoQueueMessage() {
    return cy.findByTestId('resources-no-queue');
  }

  findClusterQueueSection() {
    return cy.findByTestId('cluster-queue-section');
  }

  findQuotasSection() {
    return cy.findByTestId('quotas-section');
  }

  findQueueValue() {
    return cy.findByTestId('queue-value');
  }

  findQuotaSourceValue() {
    return cy.findByTestId('quota-source-value');
  }

  findConsumedQuotaValue() {
    return cy.findByTestId('consumed-quota-value');
  }

  getNotebookStatus(expectedStatus: string, timeout?: number) {
    return cy
      .get(
        '[data-testid="notebook-status-text"]',
        // Only pass timeout if it's explicitly provided
        timeout !== undefined ? { timeout } : {},
      )
      .should('contain.text', expectedStatus);
  }

  findStopWorkbenchFooterButton() {
    return cy.get('[data-id="close-spawn"]');
  }

  findEditWorkbenchFooterButton() {
    return cy.get('[data-id="edit-workbench"]');
  }

  findStartWorkbenchFooterButton() {
    return cy.get('[data-id="start-spawn"]');
  }

  findStopWorkbenchButton() {
    return cy.findByTestId('stop-workbench-button');
  }

  findStartWorkbenchButton() {
    return cy.findByTestId('start-workbench-button');
  }

  getModalCloseButton() {
    return cy.get('[aria-label="Close"]');
  }
}

export const workbenchPage = new WorkbenchPage();

export const workbenchActions = {
  findEditWorkbenchAction(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('edit-workbench-action');
  },
  findDeleteWorkbenchAction(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('delete-workbench-action');
  },
};
export const createSpawnerPage = new CreateSpawnerPage();
export const notebookConfirmModal = new NotebookConfirmModal();
export const notebookDeleteModal = new NotebookDeleteModal();
export const editSpawnerPage = new EditSpawnerPage();
export const storageModal = new StorageModal();
export const notFoundSpawnerPage = new NotFoundSpawnerPage();
export const attachConnectionModal = new AttachConnectionModal();
export const attachExistingStorageModal = new AttachExistingStorageModal();
export const workbenchStatusModal = new WorkbenchStatusModal();
export const notebookImageUpdateModal = new NotebookImageUpdateModal();
