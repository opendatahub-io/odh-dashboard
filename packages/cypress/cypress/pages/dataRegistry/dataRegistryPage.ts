import type { UserAuthConfig } from '../../types';
import { appChrome } from '../appChrome';

const PROJECT_SELECTOR_TIMEOUT_MS = 60000;

class DataRegistryPage {
  navigate(project?: string, credentials?: UserAuthConfig) {
    const projectQuery = project ? `?project=${encodeURIComponent(project)}` : '';
    cy.visitWithLogin(`/ai-hub/data/browse${projectQuery}`, credentials);
    cy.findByTestId('working-project-selector', { timeout: PROJECT_SELECTOR_TIMEOUT_MS }).should(
      'be.visible',
    );
  }

  navigateToCollection(project: string, collection: string, credentials?: UserAuthConfig) {
    cy.visitWithLogin(
      `/ai-hub/data/browse/collections/${encodeURIComponent(project)}/${encodeURIComponent(
        collection,
      )}`,
      credentials,
    );
    this.findPageTitle().should('be.visible');
  }

  visit(project: string) {
    cy.visit(`/data-registry?project=${project}`);
  }

  findProjectSelector(timeout = Cypress.config('defaultCommandTimeout')) {
    return cy.findByTestId('project-selector-toggle', { timeout });
  }

  selectProject(project: string) {
    appChrome.findWorkingProjectSelector().click();
    appChrome.findProjectSelectorDialog().then(($dialog) => {
      const projectHref = `/projects/${encodeURIComponent(project)}`;
      if ($dialog.find(`a[href="${projectHref}"]`).length > 0) {
        appChrome.findProjectSelectorDialog().findByTestId('modal-cancel-button').click();
        return;
      }

      appChrome.findWorkingProjectOption(project).click();
      appChrome.findWorkingProjectSubmitButton().click();
    });
    appChrome.findProjectSelectorDialog().should('not.exist');
    cy.location('search').should('eq', `?project=${encodeURIComponent(project)}`);
  }

  findRegistryTable(timeout = Cypress.config('defaultCommandTimeout')) {
    return cy.findByTestId('registry-table', { timeout });
  }

  findAssetSearchInput() {
    return cy.findByTestId('asset-search').find('input');
  }

  findRegisterDataButton() {
    return cy.findByTestId('register-data-button');
  }

  findEmptyRegisterDataButton() {
    return cy.findByTestId('empty-register-data-button');
  }

  findRegisterDataAction() {
    return cy
      .get('[data-testid="register-data-button"], [data-testid="empty-register-data-button"]')
      .filter(':visible');
  }

  findRegistryActions() {
    return cy.findByTestId('registry-kebab');
  }

  findManageCollectionsAction() {
    return cy.findByTestId('manage-collections-action');
  }

  ensureRegistryActionsOpen() {
    this.findRegistryActions().then(($toggle) => {
      if ($toggle.attr('aria-expanded') !== 'true') {
        cy.wrap($toggle).click();
      }
    });
  }

  openManageCollections() {
    this.findRegistryActions().click();
    this.findManageCollectionsAction().click();
    this.findManageCollectionsModal().should('be.visible');
  }

  findManageLabelsAction() {
    return cy.findByTestId('manage-labels-action');
  }

  openManageLabels() {
    this.findRegistryActions().click();
    this.findManageLabelsAction().click();
    this.findManageLabelsModal().should('be.visible');
  }

  findManageLabelsModal() {
    return cy.findByTestId('manage-labels-modal');
  }

  findManageCollectionsModal() {
    return cy.findByTestId('manage-collections-modal');
  }

  findCollectionsTable() {
    return this.findManageCollectionsModal().findByTestId('collections-table');
  }

  findCollectionLink(collectionName: string) {
    return this.findCollectionsTable().findByRole('link', { name: collectionName });
  }

  findCollectionRows() {
    return this.findCollectionsTable().find('tbody tr');
  }

  findCollectionDeleteButtons() {
    return cy.findAllByTestId(/^collection-delete-/);
  }

  findCreateCollectionButton() {
    return this.findManageCollectionsModal().findByTestId('create-collection-button');
  }

  findCreateCollectionRow() {
    return this.findManageCollectionsModal().findByTestId('create-collection-row');
  }

  findCollectionNameInput() {
    return this.findCreateCollectionRow().findByTestId('new-collection-name-input');
  }

  findCollectionDescriptionInput() {
    return this.findCreateCollectionRow().findByTestId('new-collection-description-input');
  }

  findCreateCollectionSubmit() {
    return this.findCreateCollectionRow().findByTestId('confirm-create-collection');
  }

  closeManageCollections() {
    this.findManageCollectionsModal().findByTestId('manage-collections-close-button').click();
  }

  findCollectionDeleteButton(collectionName: string) {
    return this.findManageCollectionsModal().findByTestId(`collection-delete-${collectionName}`);
  }

  findDeleteCollectionModal() {
    return cy.findByTestId('delete-collection-modal');
  }

  findDeleteCollectionConfirmButton() {
    return this.findDeleteCollectionModal().findByTestId('confirm-delete-button');
  }

  findCollectionActionsToggle() {
    return cy.findByTestId('collection-actions-toggle');
  }

  findCollectionDeleteAction() {
    return cy.findByTestId('collection-action-delete').find('[role="menuitem"]');
  }

  findCollectionRegisterDataAction() {
    return cy.findByTestId('collection-action-register-data');
  }

  findCollectionManageCollectionsAction() {
    return cy.findByTestId('collection-action-manage-collections');
  }

  findRegisterDataModal() {
    return cy.findByTestId('register-data-modal');
  }

  findConnectionsError() {
    return this.findRegisterDataModal().findByTestId('connections-error');
  }

  findConnectionToggle() {
    return this.findRegisterDataModal().findByTestId('data-connection-toggle');
  }

  findConnectionOption(connectionName: string) {
    return cy.findByTestId(`connection-option-secret:${connectionName}`).findByRole('option');
  }

  findDataNameInput() {
    return this.findRegisterDataModal().findByTestId('data-name-input');
  }

  findAssetTypeToggle() {
    return this.findRegisterDataModal().findByTestId('asset-type-toggle');
  }

  findStructuredAssetTypeOption() {
    return cy.findByTestId('asset-type-structured');
  }

  findDataDescriptionInput() {
    return cy.findByTestId('data-description-input');
  }

  findDataCollectionToggle() {
    return this.findRegisterDataModal().findByTestId('data-collection-toggle');
  }

  findDataCollectionOption(collectionName: string) {
    return cy.findByRole('option', { name: collectionName });
  }

  findRegisterDataSubmit() {
    return this.findRegisterDataModal().findByTestId('register-data-submit');
  }

  findAssetActionsToggle() {
    return cy.findByTestId('asset-actions-toggle');
  }

  findEditAssetAction() {
    return cy.findByTestId('asset-action-edit');
  }

  findDeleteAssetAction() {
    return cy.findByTestId('asset-action-delete');
  }

  findEditAssetModal() {
    return cy.findByTestId('edit-asset-modal');
  }

  findEditAssetSave() {
    return this.findEditAssetModal().findByTestId('edit-asset-save');
  }

  findDeleteAssetModal() {
    return cy.findByTestId('delete-asset-modal');
  }

  findDeleteAssetConfirmation() {
    return this.findDeleteAssetModal().findByTestId('delete-asset-confirmation');
  }

  findDeleteAssetConfirm() {
    return this.findDeleteAssetModal().findByTestId('delete-asset-confirm');
  }

  findAssetDescription() {
    return cy.findByTestId('asset-description');
  }

  findAssetLink(assetName: string) {
    return this.findRegistryTable().findByRole('link', { name: assetName });
  }

  openAsset(assetName: string) {
    this.findAssetLink(assetName).click();
  }

  findPageTitle() {
    return cy.findByTestId('app-page-title');
  }

  findAssetTypeBadge() {
    return cy.findByTestId('asset-type-badge');
  }

  findAssetCollectionLink(collectionName: string) {
    return cy.findByTestId('asset-collection').findByRole('link', { name: collectionName });
  }

  openCollectionFromAssetDetails(collectionName: string) {
    this.findAssetCollectionLink(collectionName).click();
  }

  findCollectionDetailsCard() {
    return cy.findByTestId('collection-details-card');
  }

  findCollectionAssetsTable() {
    return cy.findByTestId('collection-assets-table');
  }

  findDataAssetsCard() {
    return cy.findByTestId('data-assets-card');
  }

  findCollectionDetailDescriptionList() {
    return cy.findByTestId('collection-detail-description-list');
  }

  findCollectionAssetsTableHeaders() {
    return this.findCollectionAssetsTable().find('thead th');
  }

  findCollectionAssetLink(assetName: string) {
    return this.findCollectionAssetsTable().findByRole('link', { name: assetName });
  }

  findCollectionDescription(description: string) {
    return cy.contains('p', description);
  }

  findCollectionStructuredCount() {
    return cy.findByTestId('collection-structured-count');
  }

  findCollectionUnstructuredCount() {
    return cy.findByTestId('collection-unstructured-count');
  }

  findCollectionOwner() {
    return cy.findByTestId('collection-owner');
  }

  findCollectionCreatedAt() {
    return cy.findByTestId('collection-created-at');
  }

  shouldHaveAssetDetailUrl(project: string, collection: string, assetName: string) {
    cy.url().should(
      'include',
      `/ai-hub/data/browse/assets/table/${encodeURIComponent(project)}/${encodeURIComponent(
        collection,
      )}/${encodeURIComponent(assetName)}`,
    );
  }

  shouldHaveCollectionDetailUrl(project: string, collection: string) {
    cy.url().should(
      'include',
      `/collections/${encodeURIComponent(project)}/${encodeURIComponent(collection)}`,
    );
  }

  findCollectionTypeBadge() {
    return cy.findByTestId('collection-type-badge');
  }

  waitForErrorState() {
    cy.findByTestId('error-display', { timeout: 10000 }).should('exist');
  }

  shouldShowServiceUnavailable() {
    cy.contains('Data Registry service is temporarily unavailable').should('be.visible');
  }

  shouldShowAccessDenied() {
    cy.contains('You do not have access to this project').should('be.visible');
  }

  shouldShowConnectionError() {
    cy.contains('Connection failed').should('be.visible');
  }

  shouldDisableRegisterDataButton() {
    this.findRegisterDataAction().should('be.disabled');
  }

  shouldDisableManageCollectionsAction() {
    this.ensureRegistryActionsOpen();
    this.findManageCollectionsAction().should('have.attr', 'aria-disabled', 'true');
  }

  shouldDisableManageLabelsAction() {
    this.ensureRegistryActionsOpen();
    this.findManageLabelsAction().should('have.attr', 'aria-disabled', 'true');
  }

  clickRetryButton() {
    cy.findByTestId('retry-button').click();
  }

  shouldShowData() {
    this.findRegistryTable().should('exist');
  }
}

export default new DataRegistryPage();
