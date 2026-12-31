import { portalPath } from '../support/portal';

export const portal = {
  visit: (pathname = '/'): Cypress.Chainable<Cypress.AUTWindow> => cy.visit(portalPath(pathname)),
  findMastheadLogo: (): Cypress.Chainable<JQuery<HTMLElement>> =>
    cy.findByRole('banner').findByRole('link', { name: /^Red Hat AI/ }),
  findMastheadLink: (): Cypress.Chainable<JQuery<HTMLElement>> => cy.findByTestId('masthead-logo'),
  findMastheadImage: (name: string): Cypress.Chainable<JQuery<HTMLElement>> =>
    portal.findMastheadLink().findByRole('img', { name }),
  findAppearanceSettings: (): Cypress.Chainable<JQuery<HTMLElement>> =>
    cy.findByTestId('appearance-settings-button'),
  findColorScheme: (name: string): Cypress.Chainable<JQuery<HTMLElement>> =>
    cy.findByRole('group', { name: 'Color scheme' }).findByRole('button', { name }),
  findNavigation: (): Cypress.Chainable<JQuery<HTMLElement>> =>
    cy.findByRole('navigation', { name: 'Navigation' }),
  findNavLink: (name: string): Cypress.Chainable<JQuery<HTMLElement>> =>
    portal.findNavigation().findByRole('link', { name }),
  findUserMenu: (): Cypress.Chainable<JQuery<HTMLElement>> =>
    cy.findByRole('button', { name: 'User menu' }),
  findLogOut: (): Cypress.Chainable<JQuery<HTMLElement>> =>
    cy.findByRole('menuitem', { name: 'Log out' }),
};
