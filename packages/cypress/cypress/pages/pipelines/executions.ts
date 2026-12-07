class ExecutionRedirectPage {
  visit(path: string) {
    cy.visitWithLogin(path);
  }

  findNotice() {
    return cy.findByTestId('execution-redirect-notice');
  }

  findDismissButton() {
    return this.findNotice().findByRole('button', { name: 'Dismiss execution notice' });
  }

  findRunsTitle() {
    return cy.findByTestId('app-page-title');
  }
}

export const executionRedirectPage = new ExecutionRedirectPage();
