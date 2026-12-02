import type { UserAuthConfig } from '../types';

class MaaSPortalPage {
  visitWithOpenShiftLogin(url: string, credentials: UserAuthConfig): void {
    cy.visitWithLogin(url, credentials);
    cy.location('origin', { timeout: 30000 }).should('eq', new URL(url).origin);
    this.findNavigation({ timeout: 30000 }).should('be.visible');
  }

  visitWithLogin(url: string, credentials: UserAuthConfig): void {
    cy.visitWithLogin(url, {
      ...credentials,
      USERNAME: credentials.EMAIL?.trim() || credentials.USERNAME,
    });
  }

  loginWithCachedSession(url: string, credentials: UserAuthConfig, runId: string): void {
    cy.session(
      ['maas-portal', runId, credentials.USERNAME],
      () => {
        this.visitWithLogin(url, credentials);
        this.findNavigation({ timeout: 30000 }).should('be.visible');
      },
      {
        validate: () => {
          const apiUrl = `${url.replace(/\/$/, '')}/maas/api/v1`;
          for (const endpoint of ['whoami', 'subscriptions']) {
            cy.request({
              url: `${apiUrl}/${endpoint}`,
              followRedirect: false,
              failOnStatusCode: false,
              log: false,
            }).then((response) => {
              expect(response.status, `${endpoint} HTTP status`).to.equal(200);
              expect(response.headers['content-type'], `${endpoint} response type`).to.include(
                'application/json',
              );
              expect(response.body, `${endpoint} response`).to.have.property('data');
            });
          }
        },
      },
    );

    cy.visit(url);
    this.findNavigation({ timeout: 30000 }).should('be.visible');
  }

  findNavigation(options?: Partial<Cypress.Timeoutable>): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByRole('navigation', { name: 'Navigation', ...options });
  }

  findNavLink(name: string | RegExp): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findNavigation().findByRole('link', { name });
  }

  findPageTitle(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('app-page-title');
  }

  findPageTitleOrAlert(timeout = 30000): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.get('[data-testid="app-page-title"], .pf-v6-c-alert', { timeout });
  }

  reload(): void {
    cy.reload();
    this.findNavigation({ timeout: 30000 }).should('be.visible');
  }

  shouldShowPageTitle(title: string): void {
    this.findPageTitle().should('contain.text', title);
  }

  getCreatedModelId(): Cypress.Chainable<string> {
    return cy.get<string>('@createdModelId');
  }

  getStoredApiKey(): Cypress.Chainable<string> {
    return cy.get<string>('@storedApiKey', { log: false });
  }

  openModelEndpointDetailsFor(modelId: string): void {
    cy.findByTestId('ai-models-table')
      .find('tr:has(td)')
      .filter((_, row) => row.textContent.includes(modelId))
      .first()
      .findByTestId('endpoint-view-button')
      .click();
  }

  findModelEndpointsPage(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('maas-models-page');
  }

  ensureModelEndpointsLoaded(): void {
    cy.findByTestId('ai-models-table', { timeout: 30000 }).should('be.visible');
  }

  findModelEndpointRow(modelName: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy
      .findByTestId('ai-models-table')
      .find('tr:has(td)')
      .filter((_, row) => row.textContent.includes(modelName));
  }

  findEndpointDetailsModal(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('endpoint-detail-modal');
  }

  findEndpointUsageExampleCopyButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findEndpointDetailsModal().findByRole('button', { name: 'Copy usage example' });
  }
}

export const maasPortalPage = new MaaSPortalPage();
