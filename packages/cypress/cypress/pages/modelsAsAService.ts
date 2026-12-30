import { DeleteModal } from './components/DeleteModal';
import { Modal } from './components/Modal';
import { Contextual } from './components/Contextual';
import { TableRow } from './components/table';
import { DashboardCodeEditor } from './components/DashboardCodeEditor';
import { appChrome } from './appChrome';
import type { UserAuthConfig } from '../types';

/**
 * Types a partial text fragment into a typeahead filter and commits it. By
 * default the typed text is committed as a fragment via the "Filter by"
 * create option; pass optionName to select a specific menu option instead
 * (required when the text exactly matches an existing option, which hides
 * the create option).
 */
const filterByTypeahead = (toggleTestId: string, text: string, optionName?: string): void => {
  cy.findByTestId(toggleTestId).click();
  cy.findByTestId(toggleTestId).find('input').clear();
  cy.findByTestId(toggleTestId).find('input').type(text);
  cy.findByRole('option', { name: optionName ?? `Filter by "${text}"` }).click();
};

// MaaS Wizard Field helpers for the model deployment wizard
class MaaSWizardField {
  findProjectMembersRadio() {
    return cy.findByTestId('project-members-radio');
  }

  findSubscribedUsersRadio() {
    return cy.findByTestId('maas/save-as-maas-checkbox');
  }

  findProjectMembersCard() {
    return cy.findByTestId('project-members-card');
  }

  findSubscribedUsersCard() {
    return cy.findByTestId('subscribed-users-card');
  }

  selectProjectMembers(): void {
    this.findProjectMembersCard().click();
    this.findProjectMembersRadio().should('be.checked');
  }

  selectSubscribedUsers(): void {
    this.findSubscribedUsersCard().click();
    this.findSubscribedUsersRadio().should('be.checked');
  }
}

class APIKeysPage {
  findNavItem(): Cypress.Chainable<JQuery<HTMLElement>> {
    return appChrome
      .findNavItem({ name: 'API keys', rootSection: 'Gen AI studio' })
      .filter('a[href="/maas/keys-and-subs"]');
  }

  visitWithLogin(): void {
    cy.visitWithLogin('/maas/keys-and-subs');
    this.wait();
  }

  visit(): void {
    cy.visit('/maas/keys-and-subs');
    this.wait();
  }

  private wait(): void {
    cy.findByTestId('app-page-title').should('exist');
    cy.testA11y();
  }

  findErrorState(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('error-empty-state-body');
  }

  findTitle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('app-page-title');
  }

  findApiKeysTab(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('api-keys-tab');
  }

  findSubscriptionsTab(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('subscriptions-tab');
  }

  findTable(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('api-keys-table');
  }

  getRow(name: string): APIKeyTableRow {
    return new APIKeyTableRow(() =>
      this.findTable().find('tr:has(td)').contains('td', name).parents('tr'),
    );
  }

  findRows(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findTable().find('tr:has(td)');
  }

  findActionsToggle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('api-keys-actions');
  }

  findRevokeAllAPIKeysAction(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('revoke-all-api-keys-action');
  }

  findRevokeAllAPIKeysActionButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findRevokeAllAPIKeysAction().findByRole('menuitem');
  }

  findEmptyTableState(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('dashboard-empty-table-state');
  }

  findEmptyState(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('empty-state-title');
  }

  findCreateApiKeyButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('create-api-key-button');
  }

  findStatusFilterToggle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('api-key-status-filter-toggle');
  }

  findStatusFilterOption(status: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByRole('menuitem', { name: new RegExp(`^${status}$`, 'i') });
  }

  findSubscriptionFilterToggle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('api-key-subscription-filter-toggle');
  }

  findSubscriptionFilterOption(name: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId(`subscription-filter-option-${name}`);
  }

  findAllSubscriptionsOption(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('subscription-filter-option-all');
  }

  findStatusFilterOptionCheckbox(status: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findStatusFilterOption(status).findByRole('checkbox');
  }

  findToolbar(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('api-keys-toolbar');
  }

  clearAllFilters() {
    this.findToolbar().contains('button', 'Clear all filters').click();
  }

  findColumnSortButton(columnLabel: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findTable().find('thead').contains('th', columnLabel).findByRole('button');
  }

  findFilterInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('username-filter-input');
  }

  findUsernameInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByRole('textbox', { name: 'Filter by username' });
  }

  findOptionalFilterInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.get('body').find('[data-testid="username-filter-input"]');
  }

  findFilterSearchButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByRole('button', { name: 'Search' });
  }

  filterByUsername(username: string): void {
    this.findUsernameInput()
      .should('be.visible')
      .click()
      .clear()
      .type(username)
      .should('have.value', username);
    this.findFilterSearchButton().click();
    this.findRows().should('be.visible').and('contain.text', username);
  }

  findUsernameFilterTooltip(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('username-filter-tooltip');
  }

  findRevokeMenuItem(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByRole('menuitem', { name: /^Revoke$/ });
  }

  findRevokeActionsButton(rowName: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.getRow(rowName).findKebabAction('Revoke');
  }
}

class MySubscriptionsPage {
  visit(subName: string): void {
    cy.visit(`/maas/keys-and-subs/subscriptions/${subName}`);
    this.wait();
  }

  visitWithLogin(subName: string, credentials?: UserAuthConfig): void {
    cy.visitWithLogin(`/maas/keys-and-subs/subscriptions/${subName}`, credentials);
    this.wait();
  }

  findTitle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('app-page-title');
  }

  private wait(): void {
    cy.findByTestId('app-page-title').should('exist');
    cy.findByTestId('my-subscription-details-section').should('exist');
    cy.testA11y();
  }

  findDetailsSection(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('my-subscription-details-section');
  }

  findModelsSection(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('subscription-models-section');
  }

  findApiKeysTable(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('subscription-api-keys-table');
  }

  getRow(name: string): APIKeyTableRow {
    return new APIKeyTableRow(() =>
      this.findApiKeysTable().find('tbody tr').contains('td', name).parents('tr'),
    );
  }

  findCreateApiKeyButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('create-api-key-button');
  }

  findColumnSortButton(columnLabel: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findApiKeysTable().find('thead').contains('th', columnLabel).findByRole('button');
  }

  findApiKeyEmptyState(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('subscription-api-keys-empty');
  }

  findMySubscriptionsLink(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('breadcrumb-my-subscriptions-link');
  }
}

class APIKeyTableRow extends TableRow {
  findActionsToggle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByRole('button', { name: 'Kebab toggle' });
  }

  findName(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('api-key-name');
  }

  findDescription(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('table-row-title-description');
  }

  findStatus(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('api-key-status');
  }

  findSubscription(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('api-key-subscription');
  }

  findSubscriptionDetailLink(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('subscription-detail-link');
  }

  findSubscriptionGovernanceLink(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('subscription-governance-link');
  }

  findOwner(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('api-key-owner');
  }

  findCreationDate(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('api-key-creation-date');
  }

  findLastUsedAt(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('api-key-last-used-at');
  }

  findExpirationDate(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('api-key-expiration-date');
  }

  findRevokeButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findKebabAction('Revoke');
  }
}

class ModelInfoPopover {
  findBody(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('model-info-popover-body');
  }

  findModelIdCopy(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findBody().findByTestId('model-id-copy').find('input, textarea').first();
  }
}

class SubscriptionPopover {
  findBody(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('subscription-popover-body');
  }

  findModelCount(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findBody().contains(/\d+ models?/);
  }

  findModelName(name: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findBody().contains(name);
  }
}

export const subscriptionPopover = new SubscriptionPopover();

class InactiveStatusPopover {
  findHeader(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByText('Subscription unavailable');
  }

  shouldBeVisible(): void {
    this.findHeader().should('be.visible');
  }
}

export const inactiveStatusPopover = new InactiveStatusPopover();

class BulkRevokeAPIKeyModal extends Modal {
  constructor() {
    super('Revoke all API keys?');
  }

  findRevokeButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('revoke-keys-button');
  }

  findRevokeConfirmationInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('revoke-confirmation-input');
  }
}

class RevokeAPIKeyModal extends Modal {
  constructor() {
    super('Revoke API key?');
  }

  findRevokeAllButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByRole('button', { name: 'Permanently revoke all keys' });
  }

  findRevokeButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByRole('button', { name: 'Revoke' });
  }

  findRevokeConfirmationInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('delete-modal-input');
  }
}

class CreateApiKeyModal extends Modal {
  constructor() {
    super('Create API key');
  }

  find(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByRole('dialog', { name: /Create API key/ });
  }

  shouldBeOpen(open = true): void {
    if (open) {
      this.find().should('be.visible');
    } else {
      cy.get('[role="dialog"]').should('not.exist');
    }
  }

  findNameInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('api-key-name-input');
  }

  findDescriptionInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('api-key-description-input');
  }

  findExpirationModeToggle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('api-key-expiration-mode-toggle');
  }

  findExpirationModeOption(
    mode: 'max' | 'onDate' | 'after',
  ): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId(`api-key-expiration-mode-${mode}`);
  }

  selectExpirationMode(mode: 'max' | 'onDate' | 'after'): void {
    this.findExpirationModeToggle().click();
    this.findExpirationModeOption(mode).click();
  }

  // Use .find() (not findByTestId) so .should('not.exist') works after leaving on-date mode.
  findExpirationDatePicker(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().find('[data-testid="api-key-expiration-date-picker"]');
  }

  findExpirationDateInput(): Cypress.Chainable<JQuery<HTMLInputElement>> {
    return this.findExpirationDatePicker().find('input');
  }

  findAfterDaysInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().find('[data-testid="api-key-expiration-after-days-input"]');
  }

  findExpirationHelper(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('api-key-expiration-helper');
  }

  /** Sets after-days mode and enters a day count. */
  setAfterDays(days: number): void {
    this.selectExpirationMode('after');
    this.findAfterDaysInput().clear().type(String(days)).blur();
  }

  /** Sets on-date mode and enters today + days (YYYY-MM-DD). */
  setExpirationDaysFromToday(days: number): void {
    this.selectExpirationMode('onDate');
    const date = new Date();
    date.setDate(date.getDate() + days);
    const value = [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, '0'),
      String(date.getDate()).padStart(2, '0'),
    ].join('-');
    this.findExpirationDateInput().clear().type(value).blur();
  }

  findSubmitButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('submit-create-api-key-button');
  }

  findErrorAlert(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('create-api-key-error-alert');
  }

  findSubscriptionToggle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('api-key-subscription-toggle');
  }

  findSubscriptionCombobox(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findSubscriptionToggle().find('[role="combobox"]');
  }

  findSubscriptionOption(value: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId(`api-key-subscription-option-${value}`);
  }

  findSubscriptionCostCenterDetails(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('subscription-cost-center-details');
  }

  findSubscriptionCostCenter(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('subscription-cost-center');
  }

  findSubscriptionModelsTable(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('subscription-models-table');
  }

  findSubscriptionModelDisplayName(modelName: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find()
      .findByTestId('subscription-models-table')
      .contains('tr', modelName)
      .findByTestId('table-row-title');
  }

  findSubscriptionModelDescription(modelName: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find()
      .findByTestId('subscription-models-table')
      .contains('tr', modelName)
      .findByTestId('table-row-title-description');
  }

  findSubscriptionModelRateLimit(modelName: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find()
      .findByTestId('subscription-models-table')
      .contains('tr', modelName)
      .find('[data-label="Token rate limit"]');
  }

  findNoSubscriptionsAlert(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('no-subscriptions-alert');
  }

  findSubscriptionsErrorAlert(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('subscriptions-error-alert');
  }
}

class CopyApiKeyModal extends Modal {
  constructor() {
    super('API key created');
  }

  find(): Cypress.Chainable<JQuery<HTMLElement>> {
    // PF dialog accessible name includes body text; match title as a prefix.
    return cy.findByRole('dialog', { name: /API key created/ });
  }

  shouldBeOpen(open = true): void {
    if (open) {
      this.find().should('be.visible');
    } else {
      // findByRole waits for presence; use get for absence assertions.
      cy.get('[role="dialog"]').should('not.exist');
    }
  }

  findApiKeyTokenCopy(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('api-key-token-copy-section');
  }

  findApiKeyTokenCopyButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('api-key-token-copy-button');
  }

  findApiKeyTokenInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    // input/textarea holds the value; PF wraps TextInput in a span, value on the span is undefined).
    return this.find().find('input[aria-label="API key"], textarea[aria-label="API key"]');
  }

  findApiKeyTokenVisibilityToggle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('api-key-visibility-toggle');
  }

  findApiKeyName(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('api-key-display-name');
  }

  findSubscriptionName(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('api-key-display-subscription');
  }

  findApiKeyExpirationDate(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('api-key-display-expiration');
  }

  findCloseButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('close-api-key-button');
  }

  findCopiedAcknowledgement(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('api-key-copied-acknowledgement');
  }

  acknowledgeKeyCopiedCheckbox(): void {
    this.findCopiedAcknowledgement().check({ force: true });
  }

  findAccessDetails(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('api-key-access-details');
  }

  expandAccessDetails(): void {
    this.findAccessDetails()
      .find('button')
      .first()
      .then(($btn) => {
        if ($btn.attr('aria-expanded') === 'false') {
          cy.wrap($btn).click();
        }
      });
    this.findAccessDetails().find('button').first().should('have.attr', 'aria-expanded', 'true');
  }

  findUsageExample(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('api-key-usage-example');
  }

  findUsageExampleCopyButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('api-key-usage-example-copy-button');
  }

  findEndpointCompatibilityAlert(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('api-key-endpoint-compatibility-alert');
  }

  findAvailableModelsToggle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('api-key-available-models-toggle');
  }

  findAvailableModelsOption(value: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId(`api-key-available-models-option-${value}`);
  }

  selectAvailableModel(value: string): void {
    this.expandAccessDetails();
    this.findAvailableModelsToggle().click();
    this.findAvailableModelsOption(value).click();
  }

  findSubscriptionInfoButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('api-key-subscription-info-button');
  }

  findSubscriptionInfoPopoverBody(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('api-key-subscription-info-popover-body');
  }

  findSubscriptionID(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findSubscriptionInfoPopoverBody()
      .findByTestId('api-key-subscription-id-copy')
      .find('input, textarea')
      .first();
  }

  findModelID(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().find('#api-key-model-id');
  }

  findBaseURL(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().find('#api-key-base-url');
  }
}

class AdminBulkRevokeAPIKeyModal extends Modal {
  constructor() {
    super('Revoke user API keys?');
  }

  findUsernameInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('admin-revoke-username-input');
  }

  findSearchButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('admin-revoke-search-button');
  }

  findRevokeButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('admin-revoke-keys-button');
  }

  findNoKeysAlert(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('admin-revoke-no-keys-alert');
  }

  findKeysFoundHeading(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('admin-revoke-keys-found-alert');
  }

  findSearchError(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('admin-revoke-search-error');
  }

  findRevokeError(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('admin-revoke-error-alert');
  }
}

class SubscriptionsPage {
  visitWithLogin(): void {
    cy.visitWithLogin('/maas/maas-governance/subscriptions');
    this.wait();
  }

  visit(): void {
    cy.visit('/maas/maas-governance/subscriptions');
    this.wait();
  }

  reload(): void {
    cy.reload();
    this.wait();
    this.findTable().should('exist');
  }

  private wait(): void {
    cy.findByTestId('app-page-title').should('exist');
    cy.testA11y();
  }

  findErrorState(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('error-empty-state-body');
  }

  findTable(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('subscriptions-table');
  }

  findRows(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findTable().find('[data-testid="subscription-row"]');
  }

  findActionsToggle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('subscription-actions');
  }

  getRow(name: string): SubscriptionTableRow {
    return new SubscriptionTableRow(() =>
      this.findTable().find('[data-testid="subscription-row"]').contains('td', name).parents('tr'),
    );
  }

  findTitle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('app-page-title');
  }

  findDescription(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('app-page-description');
  }

  findFilterToggle(
    category: 'model' | 'group' | 'subscription',
    testIdPrefix = 'subscriptions',
  ): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId(`${testIdPrefix}-${category}-filter-toggle`);
  }

  /** Model is the default filter category; select it explicitly for clarity after filtering others. */
  selectFilterCategory(
    category: 'model' | 'group' | 'subscription',
    testIdPrefix = 'subscriptions',
  ): void {
    cy.findByTestId(`${testIdPrefix}-table-toolbar-dropdown`).click();
    cy.findByTestId(`${testIdPrefix}-table-toolbar-option-${category}`).click();
  }

  /** Commits a partial text fragment (or a specific option) in a typeahead filter. */
  filterByTypeahead(
    category: 'model' | 'group' | 'subscription',
    text: string,
    optionName?: string,
    testIdPrefix = 'subscriptions',
  ): void {
    this.selectFilterCategory(category, testIdPrefix);
    filterByTypeahead(`${testIdPrefix}-${category}-filter-toggle`, text, optionName);
  }

  findFilterResetButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByRole('button', { name: 'Clear all filters' });
  }

  findCreateSubscriptionButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('create-subscription-button');
  }

  findEmptyState(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('empty-subscriptions-page');
  }

  findViewDetailsButton(rowName: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.getRow(rowName).findKebabAction('View details');
  }

  findEditButton(rowName: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.getRow(rowName).findKebabAction('Edit');
  }

  findDeleteMenuItem(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByRole('menuitem', { name: 'Delete' });
  }

  findDeleteButton(rowName: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.getRow(rowName).findKebabAction('Delete');
  }
}

class SubscriptionTableRow extends TableRow {
  /** Scopes to the outer Tbody so sibling expansion rows are reachable. */
  private scope(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().parent();
  }

  findName(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().find('[data-label="Subscription"]');
  }

  findActionsToggle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByLabelText('Kebab toggle');
  }

  findTitleButton(): Cypress.Chainable<JQuery<HTMLAnchorElement>> {
    return this.find().findByTestId('table-row-title').find('a');
  }

  findPhase(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().find('[data-label="Status"]');
  }

  findPhaseLabelSubtext(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('phase-label-subtext');
  }

  findPhaseLabel(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findPhase().findByTestId('phase-label');
  }

  findGroups(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().find('[data-label="Groups"]');
  }

  findModels(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().find('[data-label="Models"]');
  }

  findPriority(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().find('[data-label="Inference Priority"]');
  }

  findExpandGroupButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('subscription-groups-expand-btn');
  }

  findExpandModelButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('subscription-models-expand-btn');
  }

  findGroupsExpandedPanel(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.scope().findByTestId('groups-expanded-panel');
  }

  findModelsExpandedPanel(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.scope().findByTestId('subscription-models-expanded-panel');
  }

  findExpandedGroupItems(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findGroupsExpandedPanel().find('[data-testid="expanded-group-item"]');
  }

  findExpandedGroupName(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.scope().findByTestId('expanded-group-name');
  }

  findExpandedModelRows(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('expanded-subscription-model-row');
  }

  findExpandedModelName(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.scope().findAllByTestId('subscription-expanded-model-display-name');
  }

  findExpandedModelResourceName(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.scope().findAllByTestId('subscription-expanded-model-resource-name');
  }

  findExpandedModelTokenLimits(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.scope().findAllByTestId('subscription-expanded-model-token-limits');
  }

  findEmptyGroupsPanel(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.scope().findByTestId('empty-groups-expanded-panel');
  }

  findEmptyModelsPanel(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.scope().findByTestId('empty-subscription-models-expanded-panel');
  }
}

class PhaseModal extends Modal {
  constructor() {
    super('Phase modal');
  }

  find(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('phase-modal');
  }

  findAlert(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('phase-modal-alert');
  }

  findAlertBody(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findAlert().findByTestId('phase-modal-alert-body');
  }

  findApiDetailsButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('phase-api-details').findByRole('button');
  }

  findAlertDetailsCodeBlock(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findAlert().findByTestId('phase-api-details-code-block');
  }

  findViewDetailsLink(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('phase-modal-view-details-link');
  }

  findAffectedModelsTable(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('affected-models-table');
  }

  findAffectedModelName(name: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findAffectedModelsTable().findByTestId(`affected-model-name-${name}`);
  }

  findAffectedModelNamespace(name: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findAffectedModelsTable().findByTestId(`affected-model-namespace-${name}`);
  }

  findAffectedModelStatus(name: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findAffectedModelsTable().findByTestId(`affected-model-status-${name}`);
  }

  findAffectedModelStatusMessage(name: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findAffectedModelsTable().findByTestId(`affected-model-status-message-${name}`);
  }
}
class CreateSubscriptionPage {
  visit(): void {
    cy.visit('/maas/maas-governance/subscriptions/create');
    this.wait();
  }

  visitWithLogin(credentials?: UserAuthConfig): void {
    cy.visitWithLogin('/maas/maas-governance/subscriptions/create', credentials);
    this.wait();
  }

  private wait(): void {
    cy.findByTestId('app-page-title').should('exist');
    cy.testA11y();
  }

  findTitle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('app-page-title');
  }

  findDisplayNameInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('subscription-name-desc-name');
  }

  findDescriptionInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('subscription-name-desc-description');
  }

  findPriorityField(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('subscription-inference-priority');
  }

  findPriorityInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findPriorityField().find('input[type="number"]');
  }

  findPriorityPlusButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findPriorityField().findByRole('button', { name: 'Plus' });
  }

  findPriorityMinusButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findPriorityField().findByRole('button', { name: 'Minus' });
  }

  findPriorityValidationError(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy
      .findByTestId('subscription-inference-priority')
      .parents('.pf-v6-c-form__group')
      .find('.pf-v6-c-helper-text__item');
  }

  findGroupsSelect(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('subscription-groups');
  }

  findGroupOption(name: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByRole('option', { name });
  }

  findGroupsInput(): Cypress.Chainable<JQuery<HTMLInputElement>> {
    return this.findGroupsSelect().find('input');
  }

  selectGroup(name: string): void {
    this.findGroupsSelect().click();
    this.findGroupOption(name).click();
    this.findGroupsSelect().closeSelectMenu();
  }

  typeCustomGroup(name: string): void {
    this.findGroupsSelect().find('input').type(name);
    cy.findByRole('option', { name: `Add group "${name}"` }).click();
    this.findGroupsSelect().closeSelectMenu();
  }

  selectCustomGroup(name: string): void {
    this.findGroupsSelect().find('input').type(name);
    cy.findByTestId(`select-multi-typeahead-${name}`).click();
    this.findGroupsSelect().closeSelectMenu();
  }

  findAddModelsButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('add-models-button');
  }

  findModelsTable(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('subscription-models-table');
  }

  findAuthPolicyCheckbox(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('subscription-create-auth-policy');
  }

  findCreateButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('create-subscription-button');
  }

  findCancelButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('cancel-subscription-button');
  }

  findModelActionsMenu(index: number): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findModelsTable().findByTestId(`model-actions-${index}`);
  }

  addTokenRateLimit(index: number): void {
    this.findModelsTable()
      .find(`[data-testid="edit-token-limits-${index}"], [data-testid="add-token-limit-${index}"]`)
      .click();
    editRateLimitsModal.findCustomModeRadio().check();
  }

  findTokenLimitRequiredError(index: number): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId(`token-limit-required-error-${index}`);
  }

  findSystemAuthenticatedWarning(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('system-authenticated-warning');
  }
}

class EditSubscriptionPage {
  visit(name: string): void {
    cy.visit(`/maas/maas-governance/subscriptions/edit/${name}`);
    this.wait();
  }

  visitWithLogin(name: string, credentials?: UserAuthConfig): void {
    cy.visitWithLogin(`/maas/maas-governance/subscriptions/edit/${name}`, credentials);
    this.wait();
  }

  private wait(): void {
    cy.findByTestId('app-page-title').should('exist');
    cy.testA11y();
  }

  findTitle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('app-page-title');
  }

  findNameInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('subscription-name-desc-name');
  }

  findDescriptionInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('subscription-name-desc-description');
  }

  findPriorityField(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('subscription-inference-priority');
  }

  findPriorityInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findPriorityField().find('input[type="number"]');
  }

  findGroupsSelect(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('subscription-groups');
  }

  selectGroup(name: string): void {
    this.findGroupsSelect().click();
    cy.findByRole('option', { name }).click();
    this.findGroupsSelect().closeSelectMenu();
  }

  findModelsTable(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('subscription-models-table');
  }

  findAddModelsButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('add-models-button');
  }

  findPolicyChangeWarning(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('policy-change-warning');
  }

  typeCustomGroup(name: string): void {
    this.findGroupsSelect().find('input').type(name);
    cy.findByRole('option', { name: `Add group "${name}"` }).click();
    this.findGroupsSelect().closeSelectMenu();
  }

  findSaveButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('update-subscription-button');
  }

  findCancelButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('cancel-subscription-button');
  }

  findSubmitError(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('subscription-submit-error');
  }
}

class AddModelsToSubscriptionModal extends Modal {
  constructor() {
    super('Add models');
  }

  find(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('add-models-modal');
  }

  findFilterInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('add-models-filter');
  }

  findRows(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findTable().find('tbody tr');
  }

  findTable(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('add-models-table');
  }

  findToggleModelButton(
    modelName: string,
    namespace: string,
  ): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId(`toggle-model-${modelName}-${namespace}`);
  }

  findConfirmButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('confirm-add-models');
  }
}

class EditRateLimitsModal extends Modal {
  constructor() {
    super(/Edit subscription token limits/);
  }

  find(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByRole('dialog', { name: /Edit subscription token limits/ });
  }

  findCustomModeRadio(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('custom-rate-limits');
  }

  findCountInput(index: number): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId(`edit-token-limit-${index}-count`).find('input[type="number"]');
  }

  findTimeInput(index: number): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId(`edit-token-limit-${index}-time`).find('input[type="number"]');
  }

  findUnitDropdown(index: number): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId(`edit-token-limit-${index}-unit`);
  }

  selectUnit(index: number, unit: string): void {
    this.findUnitDropdown(index).findDropdownItem(unit).click();
  }

  findSaveButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('save-rate-limits');
  }

  findHelperText(index: number): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId(`edit-token-limit-${index}-helper-text`);
  }
}

class DeleteSubscriptionModal extends DeleteModal {
  constructor() {
    super('Delete Subscription?');
  }

  findInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByLabelText('Delete modal input');
  }

  findSubmitButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByRole('button', { name: /Delete/, hidden: true });
  }

  findConfirmationMessage(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('delete-modal-confirmation-message');
  }

  shouldShowResourceName(name: string): this {
    this.findConfirmationMessage().find('strong').should('have.text', name);
    return this;
  }
}
class ViewSubscriptionPage {
  visit(name: string): void {
    cy.visit(`/maas/maas-governance/subscriptions/view/${name}`);
    this.wait();
  }

  visitWithLogin(name: string, credentials?: UserAuthConfig): void {
    cy.visitWithLogin(`/maas/maas-governance/subscriptions/view/${name}`, credentials);
    this.wait();
  }

  private wait(): void {
    cy.findByTestId('app-page-title').should('exist');
    cy.testA11y();
  }

  findTitle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('app-page-title');
  }

  findBreadcrumb(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('app-page-breadcrumb');
  }

  findBreadcrumbSubscriptionsLink(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('breadcrumb-subscriptions-link');
  }

  findDetailsSection(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('subscription-details-section');
  }

  findGroupsSection(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('subscription-groups-section');
  }

  findGroupsTable(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('subscription-groups-table');
  }

  findModelsSection(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('subscription-models-section');
  }

  findModelsTable(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('subscription-models-table');
  }

  findPageError(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('error-empty-state-body');
  }

  findDetailsTab(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('subscription-details-tab');
  }

  findYamlTab(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('subscription-yaml-tab');
  }

  findYamlContent(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('resource-yaml-tab-content');
  }

  findYAMLCodeEditor() {
    return new DashboardCodeEditor(() => cy.findByTestId('resource-yaml-tab-content'));
  }

  findActionsToggle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('subscription-actions-toggle');
  }

  findDeleteActionButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByRole('menuitem', { name: 'Delete' });
  }

  findEditActionButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByRole('menuitem', { name: 'Edit' });
  }

  findModelStatus(modelName: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId(`model-status-${modelName}`);
  }

  findInferencePriorityStatusButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('subscription-inference-priority-view-more-details');
  }
}

class InferencePriorityStatusModal extends Modal {
  constructor() {
    super('Inference priority details');
  }

  find(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('inference-priority-status-modal');
  }

  findInferencePriorityStatusModalCloseButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('inference-priority-status-modal-close-button');
  }

  findInferencePriorityStatusModal(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('inference-priority-status-modal');
  }

  findInferencePriorityStatusModelReason(
    modelName: string,
  ): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId(`${modelName}-reason`);
  }

  findInferencePriorityStatusModelMessage(
    modelName: string,
  ): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId(`${modelName}-message`);
  }

  findInferencePriorityStatusModelProject(
    modelName: string,
  ): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId(`${modelName}-project`);
  }

  findInferencePriorityStatusModelApplied(
    modelName: string,
  ): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId(`${modelName}-applied`);
  }

  findInferencePriorityStatusModelModel(modelName: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId(`${modelName}-model`);
  }
}

class PolicyPage {
  visit(policyName?: string): void {
    const path = policyName
      ? `/maas/maas-governance/auth-policies/edit/${encodeURIComponent(policyName)}`
      : '/maas/maas-governance/auth-policies/create';
    cy.visit(path);
    this.wait();
  }

  visitWithLogin(policyName?: string, credentials?: UserAuthConfig): void {
    const path = policyName
      ? `/maas/maas-governance/auth-policies/edit/${encodeURIComponent(policyName)}`
      : '/maas/maas-governance/auth-policies/create';
    cy.visitWithLogin(path, credentials);
    this.wait();
  }

  private wait(): void {
    cy.findByTestId('app-page-title').should('exist');
    cy.testA11y();
  }

  findTitle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('app-page-title');
  }

  findDisplayNameInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('policy-name-desc-name');
  }

  findDescriptionInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('policy-name-desc-description');
  }

  findGroupsSelect(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('policy-groups');
  }

  selectGroup(name: string): void {
    this.findGroupsSelect().click();
    cy.findByRole('option', { name }).click();
    this.findGroupsSelect().closeSelectMenu();
  }

  findAddModelsButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('policy-add-models-button');
  }

  findAddModelsModal(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('add-models-modal');
  }

  findToggleModelInModal(
    modelName: string,
    namespace: string,
  ): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findAddModelsModal().findByTestId(`toggle-model-${modelName}-${namespace}`);
  }

  findConfirmAddModelsButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findAddModelsModal().findByTestId('confirm-add-models');
  }

  findModelsTable(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('policy-models-table');
  }

  findCancelButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('policy-cancel-button');
  }

  findSubmitButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('policy-submit-button');
  }

  findSystemAuthenticatedWarning(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('system-authenticated-warning');
  }
}

class AuthPoliciesPage {
  visitWithLogin(): void {
    cy.visitWithLogin('/maas/maas-governance/auth-policies');
    this.wait();
  }

  visit(): void {
    cy.visit('/maas/maas-governance/auth-policies');
    this.wait();
  }

  private wait(): void {
    cy.findByTestId('app-page-title').should('exist');
    cy.testA11y();
  }

  findErrorState(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('error-empty-state-body');
  }

  findTitle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('app-page-title');
  }

  findTable(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('auth-policies-table');
  }

  findRows(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findTable().find('[data-testid="auth-policy-row"]');
  }

  findCreateAuthPolicyButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('create-auth-policy-button');
  }

  findActionsToggle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('auth-policy-actions');
  }

  getRow(name: string): AuthPolicyTableRow {
    return new AuthPolicyTableRow(() =>
      this.findTable().find('[data-testid="auth-policy-row"]').contains('td', name).parents('tr'),
    );
  }

  getFirstRowPolicyName(): Cypress.Chainable<string> {
    return this.findRows()
      .first()
      .findByTestId('table-row-title')
      .find('a')
      .invoke('text')
      .then((text) => text.trim());
  }

  findEmptyState(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('empty-auth-policies-page');
  }

  findFilterToggle(category: 'model' | 'group' | 'policy'): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId(`auth-policies-${category}-filter-toggle`);
  }

  /** Model is the default filter category; select it explicitly for clarity after filtering others. */
  selectFilterCategory(category: 'model' | 'group' | 'policy'): void {
    cy.findByTestId('auth-policies-table-toolbar-dropdown').click();
    cy.findByTestId(`auth-policies-table-toolbar-option-${category}`).click();
  }

  /** Commits a partial text fragment (or a specific option) in a typeahead filter. */
  filterByTypeahead(
    category: 'model' | 'group' | 'policy',
    text: string,
    optionName?: string,
  ): void {
    this.selectFilterCategory(category);
    filterByTypeahead(`auth-policies-${category}-filter-toggle`, text, optionName);
  }

  clearAllFilters(): void {
    cy.findByRole('button', { name: 'Clear all filters' }).click();
  }
}

class AuthPolicyTableRow extends TableRow {
  /** Scopes to the outer Tbody so sibling expansion rows are reachable. */
  private scope(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().parent();
  }

  findName(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().find('[data-label="Authorization policy"]');
  }

  findActionsToggle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByLabelText('Kebab toggle');
  }

  findTitleButton(): Cypress.Chainable<JQuery<HTMLAnchorElement>> {
    return this.find().findByTestId('table-row-title').find('a');
  }

  findDescription(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findName().findByTestId('table-row-title-description');
  }

  findPhase(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().find('[data-label="Status"]');
  }

  findPhaseLabel(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findPhase().findByTestId('phase-label');
  }

  findPhasePopover(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('phase-popover');
  }

  findGroups(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().find('[data-label="Groups"]');
  }

  findModels(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().find('[data-label="Models"]');
  }

  findExpandGroupButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('auth-policy-groups-expand-btn');
  }

  findExpandModelButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('auth-policy-models-expand-btn');
  }

  findGroupsExpandedPanel(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.scope().findByTestId('groups-expanded-panel');
  }

  findModelsExpandedPanel(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.scope().findByTestId('auth-policy-models-expanded-panel');
  }

  findExpandedGroupItems(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('expanded-group-item');
  }

  findExpandedGroupName(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.scope().findAllByTestId('expanded-group-name');
  }

  findExpandedModelRows(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('expanded-auth-policy-model-row');
  }

  findExpandedModelName(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.scope().findAllByTestId('auth-policy-expanded-model-display-name');
  }

  findExpandedModelResourceName(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.scope().findAllByTestId('auth-policy-expanded-model-resource-name');
  }

  findEmptyGroupsPanel(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.scope().findByTestId('empty-groups-expanded-panel');
  }

  findEmptyModelsPanel(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.scope().findByTestId('empty-auth-policy-models-expanded-panel');
  }

  findViewDetailsButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findKebabAction('View details');
  }

  findEditButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findKebabAction('Edit');
  }

  findDeleteButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findKebabAction('Delete');
  }
}

class DeleteAuthPolicyModal extends DeleteModal {
  constructor() {
    super('Delete Auth Policy?');
  }

  findInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByLabelText('Delete modal input');
  }

  findSubmitButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByRole('button', { name: /Delete/, hidden: true });
  }

  findConfirmationMessage(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('delete-modal-confirmation-message');
  }

  shouldShowResourceName(name: string): this {
    this.findConfirmationMessage().find('strong').should('have.text', name);
    return this;
  }
}

class ViewAuthPolicyPage {
  visit(name: string): void {
    cy.visit(`/maas/maas-governance/auth-policies/view/${name}`);
    this.wait();
  }

  visitWithLogin(name: string, credentials?: UserAuthConfig): void {
    cy.visitWithLogin(`/maas/maas-governance/auth-policies/view/${name}`, credentials);
    this.wait();
  }

  private wait(): void {
    cy.findByTestId('app-page-title').should('exist');
    cy.testA11y();
  }

  findTitle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('app-page-title');
  }

  findBreadcrumbPoliciesLink(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('breadcrumb-policies-link');
  }

  findDetailsTab(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('policy-details-tab');
  }

  findYamlTab(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('policy-yaml-tab');
  }

  findYamlContent(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('resource-yaml-tab-content');
  }

  findYAMLCodeEditor() {
    return new DashboardCodeEditor(() => cy.findByTestId('resource-yaml-tab-content'));
  }

  findDetailsSection(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('policy-details-section');
  }

  findGroupsSection(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('policy-groups-section');
  }

  findGroupsTable(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('policy-groups-table');
  }

  findModelsSection(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('authorization-policy-models-table');
  }

  findModelsTable(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('authorization-policy-models-table');
  }

  findActionsToggle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('policy-actions-toggle');
  }

  findDeleteActionButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByRole('menuitem', { name: 'Delete' });
  }

  findEditActionButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByRole('menuitem', { name: 'Edit' });
  }

  findPageError(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('error-empty-state-body');
  }
}

class SubscriptionsTab {
  findToolbar(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('subscriptions-toolbar');
  }

  findSearchInput(): Cypress.Chainable<JQuery<HTMLInputElement>> {
    return cy.findByTestId('subscriptions-search-input').find('input');
  }

  clearSearch(): void {
    cy.findByTestId('subscriptions-search-input').find('button[aria-label="Reset"]').click();
  }

  findSortBySubscriptionButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('sort-by-subscription');
  }

  findSortByModelButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('sort-by-model');
  }

  findSubscriptionsTable(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('subscriptions-table');
  }

  findModelsTable(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('models-table');
  }

  findSubscriptionModelsTable(
    subscriptionIdHeader: string,
  ): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId(`subscription-models-table-${subscriptionIdHeader}`);
  }

  findSubscriptionRows(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findSubscriptionsTable().find('[data-testid="subscription-row"]');
  }

  expandSubscriptionRow(index: number): void {
    this.findSubscriptionRows()
      .eq(index)
      .findByTestId('expand-subscription')
      .find('button')
      .click();
  }

  findModelGroupRows(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findModelsTable().find('[data-testid="model-group-row"]');
  }

  expandModelGroupRow(index: number): void {
    this.findModelGroupRows().eq(index).findByTestId('expand-model-group').find('button').click();
  }

  findEmptyState(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('empty-subscriptions');
  }

  findFilterEmptyState(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('empty-subscriptions-filter');
  }

  findSubscriptionDetailLink(subscriptionName: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId(`subscription-detail-link-${subscriptionName}`);
  }

  findModelInfoButton(modelId: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId(`model-info-button-${modelId}`);
  }

  findModelInfoButtonInSubscriptionTable(
    subscriptionIdHeader: string,
    modelId: string,
  ): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findSubscriptionModelsTable(subscriptionIdHeader).findByTestId(
      `model-info-button-${modelId}`,
    );
  }

  findModelInfoButtonInModelsTable(modelId: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findModelsTable().findByTestId(`model-info-button-${modelId}`);
  }
}

class OverviewTableRow extends TableRow {
  findModelName(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().find('[data-label="Model name"]').findByTestId('table-row-title');
  }

  findModelId(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().find('[data-label="Model name"]');
  }

  findModelDescription(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('table-row-title-description');
  }

  findModelProject(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().find('[data-label="Project"]');
  }

  findModelPhase(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().find('[data-label="Status"]');
  }

  findModelPhaseLabel(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('phase-label');
  }

  findModelSubscriptions(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().find('[data-label="Subscriptions"]');
  }

  findModelSubscriptionsWarning(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('no-subscriptions-warning');
  }

  findModelAuthorizationPolicies(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().find('[data-label="Authorization policies"]');
  }

  findModelPoliciesWarning(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('no-policies-warning');
  }

  findKebabToggle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByLabelText('Kebab toggle');
  }

  findCreateSubscriptionKebabAction(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByRole('menuitem', { name: 'Create subscription' });
  }

  findCreatePolicyKebabAction(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByRole('menuitem', { name: 'Create authorization policy' });
  }
}

class OverviewTabPage {
  findModelRow(modelId: string, namespace: string): OverviewTableRow {
    return new OverviewTableRow(() => this.findModelRowRoot(modelId, namespace).find('tr').first());
  }

  getRow(modelId: string, namespace: string): OverviewTableRow {
    return this.findModelRow(modelId, namespace);
  }

  findTable(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('overview-table');
  }

  findModelRows(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findTable().find('[data-testid^="overview-model-row-"]');
  }

  findModelRowRoot(modelId: string, namespace: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId(`overview-model-row-${modelId}-${namespace}`);
  }

  findColumnSortButton(label: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findTable().find('thead').contains('th', label).findByRole('button');
  }

  findViewToggle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('overview-view-toggle');
  }

  findGroupsViewButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('overview-groups-view');
  }

  findGroupsTable(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('groups-table');
  }

  findGroupRows(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findGroupsTable().find('[data-testid^="overview-group-row-"]');
  }

  findGroupRow(group: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findGroupsTable().findByTestId(`overview-group-row-${group}`);
  }

  expandGroupRow(group: string): void {
    this.findGroupRow(group).findByTestId('expand-group').find('button').click();
  }

  findExpandableItemInGroupRow(
    group: string,
    name: string,
  ): Cypress.Chainable<JQuery<HTMLTableSectionElement>> {
    return this.findGroupRow(group).contains(name).closest('tbody');
  }

  expandExpandableItemInGroupRow(group: string, name: string): void {
    this.findGroupRow(group)
      .contains(name)
      .closest('tr')
      .find('button[aria-label="Details"]')
      .click();
  }

  findExpandableItemNameInGroupRow(
    group: string,
    name: string,
  ): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findExpandableItemInGroupRow(group, name).findByTestId('expandable-item-name');
  }

  expandModelRow(modelId: string, namespace: string): void {
    this.findModelRowRoot(modelId, namespace).findByTestId('expand-model').find('button').click();
  }

  findGroupChip(
    group: string,
    modelId: string,
    namespace: string,
  ): Cypress.Chainable<JQuery<HTMLElement>> {
    // Chips for the same group exist on every matching sub/policy in the DOM;
    // only query chips inside expanded nested items (not collapsed ones).
    return this.findModelRowRoot(modelId, namespace)
      .find('tbody.pf-m-expanded')
      .find(`[data-testid="group-chip-${group}"]`)
      .first();
  }

  findGroupChips(
    group: string,
    modelId: string,
    namespace: string,
  ): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findModelRowRoot(modelId, namespace)
      .find('tbody.pf-m-expanded')
      .find(`[data-testid="group-chip-${group}"]`);
  }

  findExpandableItemInRow(
    modelId: string,
    namespace: string,
    name: string,
  ): Cypress.Chainable<JQuery<HTMLTableSectionElement>> {
    return this.findModelRowRoot(modelId, namespace).contains(name).closest('tbody');
  }

  findExpandableItemName(
    modelId: string,
    namespace: string,
    name: string,
  ): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findExpandableItemInRow(modelId, namespace, name).findByTestId(
      'expandable-item-name',
    );
  }

  findExpandableItemPhase(
    modelId: string,
    namespace: string,
    name: string,
  ): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findExpandableItemInRow(modelId, namespace, name).findByTestId('phase-label');
  }

  findExpandableItemTokenLimits(
    modelId: string,
    namespace: string,
    name: string,
  ): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findExpandableItemInRow(modelId, namespace, name).findByTestId(
      'expandable-item-token-limits',
    );
  }

  findExpandableItemGroupChip(
    modelId: string,
    namespace: string,
    itemName: string,
    group: string,
  ): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findExpandableItemInRow(modelId, namespace, itemName).findByTestId(
      `group-chip-${group}`,
    );
  }

  shouldExpandableItemInRowBeExpanded(
    modelId: string,
    namespace: string,
    name: string,
    expanded = true,
  ): void {
    const chain = this.findExpandableItemInRow(modelId, namespace, name);
    if (expanded) {
      chain.should('have.class', 'pf-m-expanded');
    } else {
      chain.should('not.have.class', 'pf-m-expanded');
    }
  }

  shouldGroupChipsBeHighlighted(
    group: string,
    modelId: string,
    namespace: string,
    highlighted = true,
    expectedCount?: number,
  ): void {
    const chips = this.findGroupChips(group, modelId, namespace);
    if (expectedCount !== undefined) {
      chips.should('have.length', expectedCount);
    }
    chips.each(($chip) => {
      cy.wrap($chip).should(highlighted ? 'have.class' : 'not.have.class', 'pf-m-blue');
    });
  }

  expandExpandableItemInRow(modelId: string, namespace: string, name: string): void {
    this.findModelRowRoot(modelId, namespace)
      .contains(name)
      .closest('tr')
      .find('button[aria-label="Details"]')
      .click();
  }

  findExpandAllSubscriptionsInRow(
    modelId: string,
    namespace: string,
  ): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findModelRowRoot(modelId, namespace).findByTestId('expand-all-subscriptions');
  }

  findExpandAllPoliciesInRow(
    modelId: string,
    namespace: string,
  ): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findModelRowRoot(modelId, namespace).findByTestId('expand-all-policies');
  }

  findShowMoreGroupsInRow(
    modelId: string,
    namespace: string,
  ): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findModelRowRoot(modelId, namespace).findByTestId('show-more-groups');
  }

  findShowLessGroupsInRow(
    modelId: string,
    namespace: string,
  ): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findModelRowRoot(modelId, namespace).findByTestId('show-less-groups');
  }

  findKebabToggleInRow(modelId: string, namespace: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findModelRowRoot(modelId, namespace).findByLabelText('Kebab toggle');
  }

  findKebabAction(name: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByRole('menuitem', { name });
  }

  findFilterToggle(
    name: 'model' | 'project' | 'group' | 'subscription' | 'policy',
  ): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId(`overview-${name}-name-filter-toggle`);
  }

  /** Commits a partial text fragment (or a specific option) in a typeahead filter. */
  filterByTypeahead(
    name: 'model' | 'project' | 'group' | 'subscription' | 'policy',
    text: string,
    optionName?: string,
  ): void {
    const filterKeys: Record<string, string> = {
      model: 'modelName',
      project: 'project',
      group: 'groupName',
      subscription: 'subscriptionName',
      policy: 'authPolicyName',
    };
    this.findFilterDropdownButton().click();
    this.findFilterDropdownItem(filterKeys[name]).click();
    filterByTypeahead(`overview-${name}-name-filter-toggle`, text, optionName);
  }

  findFilterDropdownButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('overview-table-toolbar-dropdown');
  }

  findFilterDropdownItem(name: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId(`overview-table-toolbar-option-${name}`);
  }

  clearAllFilters() {
    return cy.findByRole('button', { name: 'Clear all filters' }).click();
  }

  findCreateSubscriptionButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('toolbar-create-subscription-button');
  }

  findCreateAuthorizationPolicyButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('toolbar-create-authorization-policy-button');
  }

  findEmptyTableState(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('dashboard-empty-table-state');
  }

  findClearFiltersButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('clear-filters-button');
  }

  findPhaseLabelInRow(modelId: string, namespace: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findModelRowRoot(modelId, namespace).findByTestId('phase-label');
  }
}

class MaaSGovernancePage {
  visit(tab?: string): void {
    const path = tab ? `/maas/maas-governance/${tab}` : '/maas/maas-governance';
    cy.visit(path);
    this.wait();
  }

  visitWithLogin(tab?: string, credentials?: UserAuthConfig): void {
    const path = tab ? `/maas/maas-governance/${tab}` : '/maas/maas-governance';
    cy.visitWithLogin(path, credentials);
    this.wait();
  }

  private wait(): void {
    cy.findByTestId('app-page-title').should('exist');
    cy.testA11y();
  }

  findTitle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('app-page-title');
  }

  findDescription(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('app-page-description');
  }

  findOverviewTab(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('overview-tab');
  }

  findSubscriptionsTab(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('subscriptions-tab');
  }

  findAuthPoliciesTab(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('auth-policies-tab');
  }

  findServiceTemplatesTab(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('service-templates-tab');
  }

  findOverviewEmptyState(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('empty-overview-page');
  }

  findSubscriptionsEmptyState(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('empty-subscriptions-page');
  }

  findAuthPoliciesEmptyState(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('empty-auth-policies-page');
  }

  findCreateSubscriptionButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('create-subscription-button');
  }

  findCreateAuthPolicyButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('create-auth-policy-button');
  }
}

class ServiceTemplateTableRow extends TableRow {
  findName(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('service-template-name');
  }

  findModel(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('service-template-model');
  }

  findStatus(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('service-template-status');
  }

  findTokenLimits(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('service-template-token-limits');
  }

  findInferencePriority(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('service-template-inference-priority');
  }
}

class ServiceTemplatesTab {
  visit(): void {
    maasGovernancePage.visit('service-templates');
  }

  findTable(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('service-templates-table');
  }

  findTableHeaderButton(name: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findTable().find('thead').findByRole('button', { name });
  }

  findRows(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findTable().findAllByTestId('service-template-row');
  }

  getRow(name: string): ServiceTemplateTableRow {
    return new ServiceTemplateTableRow(() =>
      this.findRows().contains('td', name).parents<HTMLTableRowElement>('tr'),
    );
  }

  findModelFilterInput(): Cypress.Chainable<JQuery<HTMLInputElement>> {
    return cy.findByTestId('service-templates-model-filter-toggle').find('input');
  }

  filterByModel(text: string, optionName?: string): void {
    filterByTypeahead('service-templates-model-filter-toggle', text, optionName);
  }

  findFilterChip(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('model-filter-chip');
  }

  findNoResults(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('dashboard-empty-table-state');
  }

  findClearFiltersButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('clear-filters-button');
  }

  findEmptyState(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('empty-service-templates-page');
  }

  findErrorState(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('error-empty-state');
  }

  findLoadingSpinner(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByRole('progressbar', { name: 'Loading service templates' });
  }
}

class ExternalModelsPage {
  visit(): void {
    cy.visitWithLogin('/ai-hub/models/deployments/external');
    cy.testA11y();
  }

  visitAsUser(user: UserAuthConfig, options?: { projectName?: string }): void {
    const projectSegment = options?.projectName ? `/${options.projectName}` : '';
    cy.visitWithLogin(`/ai-hub/models/deployments/external${projectSegment}`, user);
    cy.testA11y();
  }

  findTabPageTitle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('app-tab-page-title');
  }

  findDescription(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('app-page-description');
  }

  findPage(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('external-models-tab-content');
  }

  findProjectSelector(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('maas-external-resources-project-selector');
  }

  findProjectSelectorToggle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findProjectSelector().findByTestId('project-selector-toggle');
  }

  findProjectSelectorOption(name: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('project-selector-menuList').findByRole('menuitem', { name });
  }

  selectProject(name: string): void {
    this.findProjectSelectorToggle().click();
    this.findProjectSelectorOption(name).click();
  }

  findEmptyState(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('empty-external-models-page');
  }

  findNoProjectsPage(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('external-models-no-projects');
  }

  findExternalModelsTab(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('external-models-tab');
  }

  findTable(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('external-models-table');
  }

  findColumnHeaders(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findTable().children('thead').findAllByRole('columnheader');
  }

  findRows(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findTable().findAllByTestId('external-model-row');
  }

  findFilterInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('external-models-filter-input');
  }

  findFilterResetButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByRole('button', { name: 'Clear all filters' });
  }

  getRow(name: string): ExternalModelTableRow {
    return new ExternalModelTableRow(() =>
      this.findRows().filter(`:contains("${name}")`).first().find('tr').first(),
    );
  }

  findExternalProvidersButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('manage-external-providers-button');
  }

  findAddExternalModelButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('add-external-model-button');
  }

  findDeletedProviderRefsAlert(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('deleted-provider-refs-alert');
  }

  findMaaSPublishedPostDeployAlert() {
    return cy.findByTestId('maas-published-post-deploy-alert');
  }

  findMaaSPublishedPostDeployAlertLink() {
    return cy.findByTestId('maas-published-post-deploy-alert-link');
  }
}

class ProviderRefTableRow extends Contextual<HTMLElement> {
  findName(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().find('[data-label="Provider"]');
  }

  findMissingProviderIcon(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().find('[data-testid^="provider-ref-missing-"]');
  }

  findMissingProviderPopover(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId(/^provider-ref-missing-popover-/);
  }

  findTargetModelId(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().find('[data-label="Target model ID"]');
  }

  findApiFormat(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().find('[data-label="API format"]');
  }

  findWeightInput(): Cypress.Chainable<JQuery<HTMLInputElement>> {
    return this.find().find('[data-label="Weight"]').find('input[type="number"]');
  }

  findWeightMinusButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().find('[data-label="Weight"]').find('button[aria-label="Minus"]');
  }

  findWeightPlusButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().find('[data-label="Weight"]').find('button[aria-label="Plus"]');
  }

  setWeight(weight: number): void {
    this.findWeightInput()
      .type('{selectall}', { parseSpecialCharSequences: true })
      .type(String(weight), { parseSpecialCharSequences: false })
      .should('have.value', String(weight));
  }

  findWeightPercent(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().find('[data-testid^="provider-ref-weight-percent-"]');
  }

  findEditButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByRole('button', { name: 'Edit provider reference' });
  }

  findRemoveButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByRole('button', { name: 'Remove provider reference' });
  }
}

class CreateExternalModelPage {
  visit(namespace = 'test-project'): void {
    cy.visitWithLogin(`/ai-hub/models/deployments/external/${namespace}/register`);
    this.wait();
  }

  private wait(): void {
    cy.findByTestId('app-page-title').should('exist');
    cy.testA11y();
  }

  findTitle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('app-page-title');
  }

  findDisplayNameInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('external-model-name-desc-name');
  }

  findEditResourceNameButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('external-model-name-desc-editResourceLink');
  }

  findResourceNameInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('external-model-name-desc-resourceName');
  }

  findDescriptionInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('external-model-name-desc-description');
  }

  findProjectInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('external-model-project');
  }

  findAddProviderReferenceButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('add-provider-reference-button');
  }

  findProviderReferencesTable(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('provider-references-table');
  }

  findCreateButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('create-external-model-button');
  }

  findCancelButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('cancel-external-model-button');
  }

  findProviderRefsRequiredInfo(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('provider-refs-required-info');
  }

  findAdditionalConfigurationRequiredAlert(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('additional-configuration-required-alert');
  }

  findProviderRefEditButton(index: number): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId(`provider-ref-edit-${index}`);
  }

  findProviderRefRow(index: number): ProviderRefTableRow {
    return new ProviderRefTableRow(() => cy.findByTestId(`provider-ref-row-${index}`));
  }

  findZeroTotalWeightWarning(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('provider-refs-zero-total-weight-warning');
  }

  findDistributeEquallyButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('distribute-equally-button');
  }

  findDistributeEquallyHelp(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('distribute-equally-help');
  }
}

class EditExternalModelPage {
  visit(modelName: string, namespace = 'test-project'): void {
    cy.visitWithLogin(
      `/ai-hub/models/deployments/external/${namespace}/${encodeURIComponent(modelName)}/edit`,
    );
    this.wait();
  }

  private wait(): void {
    cy.findByTestId('app-page-title').should('exist');
    cy.testA11y();
  }

  findTitle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('app-page-title');
  }

  findPageDescription(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('app-page-description');
  }

  findBreadcrumbExternalModelsLink(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('breadcrumb-external-models-link');
  }

  findDisplayNameInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('external-model-name-desc-name');
  }

  findDescriptionInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('external-model-name-desc-description');
  }

  findProjectInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('external-model-project');
  }

  findProviderReferencesTable(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('provider-references-table');
  }

  findAddProviderReferenceButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('add-provider-reference-button');
  }

  findProviderRefRow(index: number): ProviderRefTableRow {
    return new ProviderRefTableRow(() => cy.findByTestId(`provider-ref-row-${index}`));
  }

  findDistributeEquallyButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('distribute-equally-button');
  }

  findUpdateButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('update-external-model-button');
  }

  findCancelButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('cancel-external-model-button');
  }
}

class ProviderReferenceModalBase extends Modal {
  findTargetModelInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('provider-ref-target-model');
  }

  fillTargetModel(targetModel: string): void {
    this.findTargetModelInput().clear();
    this.findTargetModelInput().type(targetModel);
  }

  selectApiFormat(key: string): void {
    this.findApiFormatSelect().should('be.visible').click();
    cy.findByTestId(key).click();
  }

  findApiFormatSelect(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('provider-ref-api-format');
  }

  selectOpenAIFormat(): void {
    this.findApiFormatSelect().click();
    cy.findByTestId('openai-chat').click();
  }

  selectAnthropicFormat(): void {
    this.findApiFormatSelect().click();
    cy.findByTestId('messages').click();
  }

  findPathInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('provider-ref-path');
  }

  findPathError(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('provider-ref-path-error');
  }

  fillPath(path: string): void {
    this.findPathInput().clear();
    this.findPathInput().type(path, { parseSpecialCharSequences: false });
  }

  findResetPathButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('provider-ref-path-reset');
  }

  findAdvancedSettingsSection(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('provider-ref-advanced-settings');
  }

  // PF v6 ExpandableSection puts data-testid on the section root; the toggle is a child button.
  findAdvancedSettingsToggle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findAdvancedSettingsSection().find('button[aria-expanded]').first();
  }

  expandAdvancedSettings(): void {
    this.findAdvancedSettingsToggle()
      .scrollIntoView()
      .then(($btn) => {
        if ($btn.attr('aria-expanded') !== 'true') {
          cy.wrap($btn).click();
        }
      });
    this.findAdvancedSettingsToggle().should('have.attr', 'aria-expanded', 'true');
  }

  findAddConfigurationPairButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('add-configuration-pair-button');
  }

  addModelConfigPair(index: number, key: string, value: string): void {
    this.expandAdvancedSettings();
    this.findAddConfigurationPairButton().scrollIntoView().should('be.visible').click();
    this.find()
      .findByTestId(`provider-ref-config-key-${index}`)
      .type(key, { parseSpecialCharSequences: false });
    this.find()
      .findByTestId(`provider-ref-config-value-${index}`)
      .type(value, { parseSpecialCharSequences: false });
  }

  findInheritedProviderConfig(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('inherited-provider-config').scrollIntoView();
  }

  findInheritedConfigKey(key: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId(`inherited-config-key-${key}`);
  }

  findInheritedConfigValue(key: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId(`inherited-config-value-${key}`);
  }
}

class AddProviderReferenceWizard extends ProviderReferenceModalBase {
  constructor() {
    super('Add provider reference');
  }

  find(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('add-provider-reference-wizard');
  }

  findNextButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('provider-ref-wizard-next');
  }

  findAddButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('add-provider-reference-submit');
  }

  findBackButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('provider-ref-wizard-back');
  }

  findCancelButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('provider-ref-wizard-cancel');
  }

  findProviderSelect(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('provider-ref-provider-select');
  }

  findSelectExistingProviderRadio(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('provider-source-existing');
  }

  findCreateNewProviderRadio(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('provider-source-create-new');
  }

  findNoExternalProvidersHelper(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('no-external-providers-helper');
  }

  selectProvider(displayName: string): void {
    this.findProviderSelect().click();
    cy.findByRole('option', { name: displayName }).click();
  }

  selectCreateNewProvider(): void {
    this.findCreateNewProviderRadio().click();
  }

  selectProviderType(value: string): void {
    this.find().findByTestId('provider-type-toggle').click();
    cy.findByTestId(`provider-type-option-${value}`).click();
  }

  selectAuthentication(value: string): void {
    this.find().findByTestId('external-provider-auth-toggle').click();
    cy.findByTestId(`external-provider-auth-option-${value}`).click();
  }

  selectCreateNewSecret(): void {
    this.find().findByTestId('credential-secret-toggle').click();
    cy.findByTestId('credential-secret-create-new-option').click();
  }

  fillNewProviderFields(options: {
    displayName: string;
    providerType: string;
    endpoint: string;
    newSecret: { name: string; apiKey: string };
  }): void {
    this.selectCreateNewProvider();
    this.find().findByTestId('external-provider-name-desc-name').type(options.displayName);
    this.selectProviderType(options.providerType);
    this.find().findByTestId('external-provider-endpoint-input').type(options.endpoint);
    this.selectCreateNewSecret();
    this.find().findByTestId('credential-secret-name-input').type(options.newSecret.name);
    this.find()
      .findByTestId('credential-secret-value-input')
      .type(options.newSecret.apiKey, { log: false, parseSpecialCharSequences: false });
    this.selectAuthentication('apikey');
  }

  findExternalProviderAdvancedSettingsSection(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('external-provider-advanced-settings');
  }

  findExternalProviderAdvancedSettingsToggle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findExternalProviderAdvancedSettingsSection().find('button[aria-expanded]').first();
  }

  expandExternalProviderAdvancedSettings(): void {
    this.findExternalProviderAdvancedSettingsToggle()
      .scrollIntoView()
      .then(($btn) => {
        if ($btn.attr('aria-expanded') !== 'true') {
          cy.wrap($btn).click();
        }
      });
    this.findExternalProviderAdvancedSettingsToggle().should('have.attr', 'aria-expanded', 'true');
  }

  /**
   * Fills provider configuration pairs on the create-new-provider step.
   * Those pairs later appear as inherited config on the configure step.
   */
  addInheritedProviderConfigPair(index: number, key: string, value: string): void {
    this.expandExternalProviderAdvancedSettings();
    this.find()
      .findByTestId(`provider-config-key-${index}`)
      .clear()
      .type(key, { parseSpecialCharSequences: false });
    this.find()
      .findByTestId(`provider-config-value-${index}`)
      .clear()
      .type(value, { parseSpecialCharSequences: false });
  }

  goToConfigureStep(): void {
    this.findNextButton().click();
  }

  addProviderReference(providerDisplayName: string, targetModel: string, apiFormat: string): void {
    this.selectProvider(providerDisplayName);
    this.goToConfigureStep();
    this.fillTargetModel(targetModel);
    this.selectApiFormat(apiFormat);
    this.findAddButton().click();
    this.shouldBeOpen(false);
  }
}

class EditProviderReferenceModal extends ProviderReferenceModalBase {
  constructor() {
    super('Edit provider reference');
  }

  find(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('edit-provider-reference-modal');
  }

  findExternalProviderSection(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('edit-provider-ref-external-provider-section');
  }

  findExternalProviderInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('edit-provider-ref-external-provider');
  }

  findConfigurationSection(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('edit-provider-ref-configuration-section');
  }

  findSaveButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('edit-provider-reference-submit');
  }

  findCancelButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('edit-provider-reference-cancel');
  }
}

class ExternalModelTableRow extends TableRow {
  /** Scopes to the outer Tbody so sibling expansion rows are reachable. */
  private scope(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().parent();
  }

  findName(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('external-model-name');
  }

  findDescription(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('table-row-title-description');
  }

  findProviderLabel(providerName: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId(`external-model-provider-name-${providerName}`);
  }

  findPhaseLabel(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('phase-label');
  }

  findUserAccess(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('model-user-access');
  }

  findLabeledCells(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().children('td[data-label]');
  }

  findKebabAfterUserAccess(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findUserAccess().next().findKebab();
  }

  findPendingAccess(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findUserAccess().findByTestId('maas-access-pending');
  }

  findPendingAccessPopover(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('maas-access-pending-popover');
  }

  findDeletedProviderIcon(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('external-model-deleted-provider-icon');
  }

  findExpandedProviderRow(providerName: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.scope().findByTestId(`expanded-provider-row-${providerName}`);
  }

  findExpandedProviderName(providerName: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findExpandedProviderRow(providerName).findByTestId(
      `expanded-table-row-provider-name-${providerName}`,
    );
  }

  findExpandedViewUrlButton(providerName: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findExpandedProviderRow(providerName).findByTestId(
      `expanded-table-row-view-url-button-${providerName}`,
    );
  }

  findExpandedViewPathButton(providerName: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findExpandedProviderRow(providerName).findByTestId(
      `expanded-table-row-view-path-button-${providerName}`,
    );
  }

  findExpandedAuthMechanism(providerName: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findExpandedProviderRow(providerName).findByTestId(
      `expanded-table-row-auth-mechanism-${providerName}`,
    );
  }

  findExpandedCredentialSecret(providerName: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findExpandedProviderRow(providerName).findByTestId(
      `expanded-table-row-credential-secret-ref-${providerName}`,
    );
  }

  findExpandedProviderStatus(providerName: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findExpandedProviderRow(providerName).findByTestId(
      `expanded-table-row-provider-status-${providerName}`,
    );
  }

  findExpandedApiFormat(providerName: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findExpandedProviderRow(providerName).findByTestId(
      `expanded-table-row-api-format-${providerName}`,
    );
  }

  findExpandedTargetModel(providerName: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findExpandedProviderRow(providerName).findByTestId(
      `expanded-table-row-target-model-${providerName}`,
    );
  }

  findExpandedWeight(providerName: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findExpandedProviderRow(providerName).findByTestId(
      `expanded-table-row-weight-${providerName}`,
    );
  }

  findEditButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findKebabAction('Edit');
  }

  findDeleteButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findKebabAction('Delete');
  }
}

class DeleteExternalModelModal extends DeleteModal {
  constructor() {
    super('Delete external model?');
  }

  findConfirmationMessage(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('delete-modal-confirmation-message');
  }

  shouldShowResourceName(name: string): this {
    this.findConfirmationMessage().find('strong').should('have.text', name);
    return this;
  }
}

class PathModal extends Modal {
  constructor() {
    super('Path');
  }

  find(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('path-modal');
  }

  findInputValue(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('path-modal-input-value');
  }

  findSubContent(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('path-modal-sub-content');
  }

  findCloseButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('path-modal-close-button');
  }
}

class ExternalModelProviderUrlModal extends Modal {
  constructor() {
    super('Provider URL');
  }

  find(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('provider-url-modal');
  }

  findInputValue(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('provider-url-modal-input-value');
  }

  findProviderRef(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('provider-modal-provider-ref-content');
  }

  findTargetModelId(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('provider-modal-target-model-id-content');
  }

  findCloseButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('provider-modal-close-button');
  }
}

class ExternalProvidersPage {
  visit(): void {
    cy.visitWithLogin('/ai-hub/models/deployments/external-providers');
    cy.testA11y();
  }

  visitAsUser(user: UserAuthConfig, options?: { projectName?: string }): void {
    const projectSegment = options?.projectName ? `/${options.projectName}` : '';
    cy.visitWithLogin(`/ai-hub/models/deployments/external-providers${projectSegment}`, user);
    cy.testA11y();
  }

  findPageTitle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('app-page-title');
  }

  findDescription(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('app-page-description');
  }

  findBreadcrumbExternalModelsLink(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('breadcrumb-external-models-link');
  }

  findPage(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('all-external-providers-page');
  }

  findProjectSelector(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('maas-external-resources-project-selector');
  }

  findProjectSelectorToggle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findProjectSelector().findByTestId('project-selector-toggle');
  }

  findProjectSelectorOption(name: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('project-selector-menuList').findByRole('menuitem', { name });
  }

  selectProject(name: string): void {
    this.findProjectSelectorToggle().click();
    this.findProjectSelectorOption(name).click();
  }

  findEmptyState(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('empty-external-providers-page');
  }

  findCreateExternalProviderButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('create-external-provider-button');
  }

  findAddExternalProviderButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('add-external-provider-button');
  }

  findNoProjectsPage(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('external-providers-no-projects');
  }

  findTable(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('external-providers-table');
  }

  findRows(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findTable().findAllByTestId('external-provider-row');
  }

  findFilterInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId(`external-providers-filter-input`);
  }

  openFilterSelect(testId: string): void {
    cy.findByTestId(`${testId}-toggle`).click();
  }

  selectFilterOption(testId: string, value: string): void {
    cy.findByTestId(`${testId}-option-${value}`).click();
  }

  selectProviderTypeFilter(value: string): void {
    this.openFilterSelect('external-providers-provider-type-filter');
    this.selectFilterOption('external-providers-provider-type-filter', value);
  }

  selectAuthenticationFilter(value: string): void {
    this.openFilterSelect('external-providers-authentication-filter');
    this.selectFilterOption('external-providers-authentication-filter', value);
  }

  selectStatusFilter(value: string): void {
    this.openFilterSelect('external-providers-status-filter');
    this.selectFilterOption('external-providers-status-filter', value);
  }

  selectMultipleStatusFilters(values: string[]): void {
    this.openFilterSelect('external-providers-status-filter');
    values.forEach((value) => {
      this.selectFilterOption('external-providers-status-filter', value);
    });
  }

  findFilterDropdownButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('filter-toolbar-dropdown');
  }

  findFilterDropdownItem(name: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId(`filter-toolbar-option-${name}`);
  }

  findFilterResetButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByRole('button', { name: 'Clear all filters' });
  }

  findEmptyFilterState(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('dashboard-empty-table-state');
  }

  findColumnSortButton(label: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findTable()
      .find('thead')
      .findByRole('button', { name: new RegExp(`^${label}$`, 'i') });
  }

  getRow(name: string): ExternalProviderTableRow {
    return new ExternalProviderTableRow(() =>
      this.findRows().filter(`:contains("${name}")`).first().find('tr').first(),
    );
  }
}

class ExternalProviderTableRow extends TableRow {
  findName(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('external-provider-name');
  }

  findDescription(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('table-row-title-description');
  }

  findPhaseLabel(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('phase-label');
  }

  findActionsToggle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('external-provider-actions-toggle');
  }

  findCredentialSecretRef(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('external-provider-credential-secret-ref');
  }

  findEndpointUrlLink(name: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId(`external-provider-view-endpoint-button-${name}`);
  }

  findAuthMechanism(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('external-provider-auth-mechanism');
  }

  findProviderType(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('external-provider-provider-type');
  }

  findStatusSubtext(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('phase-label-subtext');
  }

  findEditButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findKebabAction('Edit');
  }

  findDeleteButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findKebabAction('Delete');
  }
}

class CreateExternalProviderModal extends Modal {
  constructor() {
    super('Add external provider');
  }

  find(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('create-external-provider-submit').closest('[role="dialog"]');
  }

  shouldBeOpen(open = true): void {
    if (open) {
      this.find().should('be.visible');
    } else {
      cy.findByTestId('create-external-provider-submit').should('not.exist');
    }
  }

  findProjectInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('external-provider-project-input');
  }

  findDisplayNameInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('external-provider-name-desc-name');
  }

  findResourceNameInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('external-provider-name-desc-resourceName');
  }

  findDescriptionInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('external-provider-name-desc-description');
  }

  findEndpointInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('external-provider-endpoint-input');
  }

  findEndpointError(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('external-provider-endpoint-error');
  }

  findSubmitButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('create-external-provider-submit');
  }

  findCancelButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('create-external-provider-cancel');
  }

  findErrorAlert(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('create-external-provider-error');
  }

  selectProviderType(value: string): void {
    this.find().findByTestId('provider-type-toggle').click();
    cy.findByTestId(`provider-type-option-${value}`).click();
  }

  selectAuthentication(value: string): void {
    this.find().findByTestId('external-provider-auth-toggle').click();
    cy.findByTestId(`external-provider-auth-option-${value}`).click();
  }

  findCredentialSecretToggle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('credential-secret-toggle');
  }

  findCredentialSecretInput(): Cypress.Chainable<JQuery<HTMLInputElement>> {
    return this.findCredentialSecretToggle().find('input');
  }

  selectExistingSecret(secretName: string): void {
    this.findCredentialSecretToggle().click();
    cy.findByTestId(`credential-secret-option-${secretName}`).click();
  }

  selectCreateNewSecret(): void {
    this.find().findByTestId('credential-secret-toggle').click();
    cy.findByTestId('credential-secret-create-new-option').click();
  }

  findSecretNameInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('credential-secret-name-input');
  }

  findSecretValueInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('credential-secret-value-input');
  }

  findAdvancedSettingsSection(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('external-provider-advanced-settings');
  }

  findAdvancedSettingsToggle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findAdvancedSettingsSection().find('button[aria-expanded]').first();
  }

  expandAdvancedSettings(): void {
    this.findAdvancedSettingsToggle()
      .scrollIntoView()
      .then(($btn) => {
        if ($btn.attr('aria-expanded') !== 'true') {
          cy.wrap($btn).click();
        }
      });
    this.findAdvancedSettingsToggle().should('have.attr', 'aria-expanded', 'true');
  }

  findAddProviderConfigPairButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('add-provider-config-pair-button');
  }

  findProviderConfigPair(index: number): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId(`provider-config-pair-${index}`);
  }

  findProviderConfigKey(index: number): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId(`provider-config-key-${index}`);
  }

  findProviderConfigValue(index: number): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId(`provider-config-value-${index}`);
  }

  findProviderConfigRemoveButton(index: number): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId(`provider-config-remove-${index}`);
  }

  /**
   * Fills an existing provider config row (index 0 already exists after expand because ensureEmptyRow).
   */
  fillProviderConfigPair(index: number, key: string, value: string): void {
    this.expandAdvancedSettings();
    this.findProviderConfigKey(index).clear().type(key, { parseSpecialCharSequences: false });
    this.findProviderConfigValue(index).clear().type(value, { parseSpecialCharSequences: false });
  }

  /**
   * Adds a new config pair row, then fills it at the given index.
   * Use for index > 0; for the first pair prefer fillProviderConfigPair(0, ...).
   */
  addProviderConfigPair(index: number, key: string, value: string): void {
    this.expandAdvancedSettings();
    this.findAddProviderConfigPairButton().scrollIntoView().should('be.visible').click();
    this.fillProviderConfigPair(index, key, value);
  }

  fillRequiredFields(options: {
    displayName: string;
    providerType: string;
    endpoint: string;
    existingSecret?: string;
    newSecret?: { name: string; apiKey: string };
  }): void {
    this.findDisplayNameInput().type(options.displayName);
    this.selectProviderType(options.providerType);
    this.findEndpointInput().type(options.endpoint);

    if (options.existingSecret) {
      this.selectExistingSecret(options.existingSecret);
    } else if (options.newSecret) {
      this.selectCreateNewSecret();
      this.findSecretNameInput().type(options.newSecret.name);
      this.findSecretValueInput().type(options.newSecret.apiKey);
    }

    this.selectAuthentication('apikey');
  }
}

class EditExternalProviderModal extends CreateExternalProviderModal {
  constructor() {
    super();
  }

  find(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('edit-external-provider-submit').closest('[role="dialog"]');
  }

  shouldBeOpen(open = true): void {
    if (open) {
      this.find().should('be.visible');
    } else {
      cy.findByTestId('edit-external-provider-submit').should('not.exist');
    }
  }

  findSubmitButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('edit-external-provider-submit');
  }

  findCancelButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('edit-external-provider-cancel');
  }

  findErrorAlert(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('edit-external-provider-error');
  }

  findMissingCredentialSecretWarning(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('credential-secret-missing-warning');
  }
}

class DeleteExternalProviderModal extends DeleteModal {
  constructor() {
    super('Delete external provider?');
  }

  findConfirmationMessage(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('delete-modal-confirmation-message');
  }

  shouldShowResourceName(name: string): this {
    this.findConfirmationMessage().find('strong').should('contain.text', name);
    return this;
  }
}

export const maasWizardField = new MaaSWizardField();
export const apiKeysPage = new APIKeysPage();
export const subscriptionsTab = new SubscriptionsTab();
export const bulkRevokeAPIKeyModal = new BulkRevokeAPIKeyModal();
export const adminBulkRevokeAPIKeyModal = new AdminBulkRevokeAPIKeyModal();
export const revokeAPIKeyModal = new RevokeAPIKeyModal();
export const createApiKeyModal = new CreateApiKeyModal();
export const copyApiKeyModal = new CopyApiKeyModal();
export const subscriptionsPage = new SubscriptionsPage();
export const deleteSubscriptionModal = new DeleteSubscriptionModal();
export const viewSubscriptionPage = new ViewSubscriptionPage();
export const createSubscriptionPage = new CreateSubscriptionPage();
export const addModelsToSubscriptionModal = new AddModelsToSubscriptionModal();
export const editRateLimitsModal = new EditRateLimitsModal();
export const editSubscriptionPage = new EditSubscriptionPage();
export const policyPage = new PolicyPage();
export const authPoliciesPage = new AuthPoliciesPage();
export const deleteAuthPolicyModal = new DeleteAuthPolicyModal();
export const viewAuthPolicyPage = new ViewAuthPolicyPage();
export const mySubscriptionsPage = new MySubscriptionsPage();
export const overviewTabPage = new OverviewTabPage();
export const maasGovernancePage = new MaaSGovernancePage();
export const serviceTemplatesTab = new ServiceTemplatesTab();
export const externalModelsPage = new ExternalModelsPage();
export const createExternalModelPage = new CreateExternalModelPage();
export const editExternalModelPage = new EditExternalModelPage();
export const addProviderReferenceWizard = new AddProviderReferenceWizard();
export const editProviderReferenceModal = new EditProviderReferenceModal();
export const deleteExternalModelModal = new DeleteExternalModelModal();
export const pathModal = new PathModal();
export const externalModelProviderUrlModal = new ExternalModelProviderUrlModal();
export const modelInfoPopover = new ModelInfoPopover();
export const phaseModal = new PhaseModal();
export const externalProvidersPage = new ExternalProvidersPage();
export const createExternalProviderModal = new CreateExternalProviderModal();
export const editExternalProviderModal = new EditExternalProviderModal();
export const deleteExternalProviderModal = new DeleteExternalProviderModal();
export const inferencePriorityStatusModal = new InferencePriorityStatusModal();
