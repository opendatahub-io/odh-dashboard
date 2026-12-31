class BrandingSettings {
  visit(wait = true) {
    cy.visitWithLogin('/settings/branding');
    if (wait) {
      this.wait();
    }
  }

  private wait() {
    cy.findByTestId('app-page-title').should('have.text', 'Branding');
    cy.testA11y();
  }

  /** Takes focus when an action disables or removes the button that had it. */
  findTitle() {
    return cy.findByTestId('branding-title');
  }

  findSection(section: 'dashboard' | 'portal') {
    return cy.findByTestId(`branding-section-${section}`);
  }

  findSectionHelp(section: 'dashboard' | 'portal') {
    return cy.findByTestId(`branding-help-${section}`);
  }

  findSectionHelpContent(section: 'dashboard' | 'portal') {
    return cy.findByTestId(`branding-help-content-${section}`);
  }

  findSectionHelpCloseButton(section: 'dashboard' | 'portal') {
    return this.findSectionHelpContent(section).findByRole('button', { name: 'Close' });
  }

  findInput(field: string) {
    return cy.findByTestId(`branding-${field}`);
  }

  findFieldError(field: string) {
    return cy.findByTestId(`branding-error-${field}`);
  }

  findFieldHelper(field: string) {
    return cy.findByTestId(`branding-helper-${field}`);
  }

  findLogoCard(section: 'dashboard' | 'portal', card: 'single' | 'dual') {
    return cy.findByTestId(`branding-${section}-logo-${card}`);
  }

  findLogoRadio(section: 'dashboard' | 'portal', card: 'single' | 'dual') {
    return this.findLogoCard(section, card).findByRole('radio');
  }

  findDarkLogoNote(section: 'dashboard' | 'portal') {
    return cy.findByTestId(`branding-${section}-logo-dark-note`);
  }

  findFileField(slot: string) {
    return cy.findByTestId(`branding-file-${slot}`);
  }

  findFileUpload(slot: string) {
    return cy.findByTestId(`branding-${slot}`);
  }

  findFileInput(slot: string) {
    return this.findFileUpload(slot).find('input[type=file]');
  }

  findFileName(slot: string) {
    return this.findFileUpload(slot).findByRole('textbox');
  }

  findUploadButton(slot: string) {
    return this.findFileUpload(slot).findByRole('button', { name: 'Upload' });
  }

  findRemoveButton(slot: string) {
    return this.findFileUpload(slot).findByRole('button', { name: 'Remove' });
  }

  findPreview(slot: string) {
    return cy.findByTestId(`branding-preview-${slot}`);
  }

  findPreviewBar(slot: string) {
    return cy.findByTestId(`branding-preview-${slot}-bar`);
  }

  findSaveButton() {
    return cy.findByTestId('branding-save');
  }

  findDiscardButton() {
    return cy.findByTestId('branding-discard');
  }

  findResetButton() {
    return cy.findByTestId('branding-reset');
  }

  findSaveError() {
    return cy.findByTestId('branding-save-error');
  }

  findLoadStoredButton() {
    return cy.findByTestId('branding-load-stored');
  }

  findNotAvailable() {
    return cy.findByTestId('branding-not-available');
  }

  findLoadError() {
    return cy.findByTestId('error-empty-state');
  }

  findNavigationBlockerModal() {
    return cy.findByTestId('navigation-blocker-modal');
  }

  findStayOnPageButton() {
    return this.findNavigationBlockerModal().findByTestId('cancel-discard-changes');
  }

  findLeavePageButton() {
    return this.findNavigationBlockerModal().findByTestId('confirm-discard-changes');
  }
}

class ResetBrandingModal {
  find() {
    return cy.findByTestId('branding-reset-modal');
  }

  findConfirmButton() {
    return this.find().findByTestId('branding-reset-confirm');
  }

  findCancelButton() {
    return this.find().findByTestId('branding-reset-cancel');
  }

  findError() {
    return this.find().findByTestId('error-message-alert');
  }

  /** The reason in the error; takes focus. */
  findErrorMessage() {
    return this.find().findByTestId('branding-reset-error');
  }
}

export const brandingSettings = new BrandingSettings();
export const resetBrandingModal = new ResetBrandingModal();
