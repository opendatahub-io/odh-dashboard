export const modelAccess = {
  findAvailableTable: (): Cypress.Chainable<JQuery<HTMLElement>> =>
    cy.findByTestId('available-subscriptions-table'),
  findEnabledTable: (): Cypress.Chainable<JQuery<HTMLElement>> =>
    cy.findByTestId('enabled-subscriptions-table'),
  findAvailableRows: (): Cypress.Chainable<JQuery<HTMLElement>> =>
    modelAccess.findAvailableTable().findAllByTestId('available-template-row'),
  findFilterInput: (): Cypress.Chainable<JQuery<HTMLElement>> =>
    cy.findByTestId('model-access-template-filter').findByRole('combobox'),
};
