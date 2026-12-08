/* eslint-disable camelcase */
import { buildMockExperiments, buildMockPipelines } from '@odh-dashboard/internal/__mocks__';
import { configIntercept, dspaIntercepts, projectsIntercept } from './intercepts';
import { executionRedirectPage } from '../../../pages/pipelines/executions';

const projectName = 'test-project-name';

describe('Retired execution routes', () => {
  beforeEach(() => {
    configIntercept();
    projectsIntercept([{ k8sName: projectName }]);
    dspaIntercepts(projectName);
    cy.interceptOdh(
      'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/pipelines',
      { path: { namespace: projectName, serviceName: 'dspa' } },
      buildMockPipelines([]),
    ).as('listPipelines');
    cy.interceptOdh(
      'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/experiments',
      { path: { namespace: projectName, serviceName: 'dspa' } },
      buildMockExperiments([]),
    );
    cy.interceptOdh(
      'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/runs',
      { path: { namespace: projectName, serviceName: 'dspa' } },
      { runs: [], total_size: 0, next_page_token: '' },
    ).as('listRuns');
  });

  it('redirects a canonical execution list to Runs and explains the move', () => {
    executionRedirectPage.visit(`/develop-train/pipelines/executions/${projectName}`);
    cy.url().should('include', `/develop-train/pipelines/runs/${projectName}`);
    executionRedirectPage.waitForRunsPage();
    executionRedirectPage.findNotice().should('contain.text', 'inputs, outputs, status, and logs');
    executionRedirectPage.findDismissButton().click();
    executionRedirectPage.findNotice().should('not.exist');
    cy.url().should('not.include', 'executionRedirect');
  });

  it('redirects a legacy numeric detail without interpreting it as a native task', () => {
    executionRedirectPage.visit(`/executions/${projectName}/289`);
    cy.url().should('include', `/develop-train/pipelines/runs/${projectName}`);
    cy.url().should('include', 'executionRedirect=detail');
    executionRedirectPage.waitForRunsPage();
    executionRedirectPage
      .findNotice()
      .should(
        'contain.text',
        'This legacy execution link cannot select the corresponding task automatically.',
      );
    cy.url().should('not.include', '/289');
  });

  it('resolves namespace-less bookmarks and retains the notice', () => {
    executionRedirectPage.visit('/executions');
    cy.url().should('include', `/develop-train/pipelines/runs/${projectName}`);
    executionRedirectPage.waitForRunsPage();
    executionRedirectPage.findNotice().should('exist');
  });
});
