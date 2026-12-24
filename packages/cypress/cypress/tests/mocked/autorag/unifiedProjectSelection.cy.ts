import {
  autoragPath,
  initIntercepts,
  mockAutoragRun,
  mockProjects,
  otherProjectDisplayName,
  otherProjectName,
  projectDisplayName,
  projectName,
} from './autoragTestUtils';
import { autoragExperimentsPage } from '../../../pages/autorag/experimentsPage';
import { autoragConfigurePage } from '../../../pages/autorag/configurePage';
import { autoragResultsPage } from '../../../pages/autorag/resultsPage';
import { appChrome } from '../../../pages/appChrome';
import { asProjectEditUser } from '../../../utils/mockUsers';

const expectProjectRuns = (namespace: string, displayName: string, previousProject: string) => {
  cy.location('pathname').should('eq', `${autoragPath}/experiments/${namespace}`);
  appChrome.findWorkingProjectSelector().should('contain.text', displayName);
  autoragResultsPage
    .findRunsTable()
    .should('contain.text', mockAutoragRun(namespace).display_name)
    .and('not.contain.text', mockAutoragRun(previousProject).display_name);
  autoragExperimentsPage.findPageProjectSelector().should('not.exist');
};

describe('AutoRAG unified project selection', () => {
  beforeEach(() => {
    asProjectEditUser({ projects: [projectName, otherProjectName] });
    initIntercepts();
  });

  it('switches the shared AutoX run list and restores project selection on reload and Back/Forward', () => {
    autoragExperimentsPage.visitHosted(`experiments/${projectName}`);
    expectProjectRuns(projectName, projectDisplayName, otherProjectName);
    cy.wait('@legacyNamespaces').its('response.statusCode').should('eq', 500);
    cy.testA11y();

    autoragExperimentsPage.selectWorkingProject(otherProjectName);
    expectProjectRuns(otherProjectName, otherProjectDisplayName, projectName);
    cy.wait(`@${otherProjectName}-runs`)
      .its('request.query.namespace')
      .should('eq', otherProjectName);

    // Masthead changes replace the project-bearing entry. Resource navigation adds history.
    const otherRun = mockAutoragRun(otherProjectName);
    autoragResultsPage.findRunLink(otherRun.run_id).click();
    autoragResultsPage.findRunDetailsButton().should('be.visible');
    cy.go('back');
    expectProjectRuns(otherProjectName, otherProjectDisplayName, projectName);
    cy.go('forward');
    cy.location('pathname').should(
      'eq',
      `${autoragPath}/results/${otherProjectName}/${otherRun.run_id}`,
    );
    appChrome.findWorkingProjectSelector().should('contain.text', otherProjectDisplayName);
    autoragResultsPage.findRunDetailsButton().should('be.visible');
    cy.go('back');
    expectProjectRuns(otherProjectName, otherProjectDisplayName, projectName);
    cy.reload();
    expectProjectRuns(otherProjectName, otherProjectDisplayName, projectName);
  });

  it('uses a deep-linked project instead of the saved working project and clears stale query state on switch', () => {
    cy.visit(`${autoragPath}/experiments/${projectName}?page=3&runId=old-run`, {
      onBeforeLoad: (win) => {
        win.localStorage.setItem('mod-arch.namespace.lastUsed', JSON.stringify(otherProjectName));
      },
    });
    expectProjectRuns(projectName, projectDisplayName, otherProjectName);

    autoragExperimentsPage.selectWorkingProject(otherProjectName);
    expectProjectRuns(otherProjectName, otherProjectDisplayName, projectName);
    cy.location('search').should('eq', '');
    cy.location('hash').should('eq', '');
  });

  it('preserves a draft when switching is cancelled and discards it only after confirmation', () => {
    autoragExperimentsPage.visitHosted(`configure/${projectName}`);
    autoragConfigurePage.findNameInput().type('Project A draft');
    autoragConfigurePage.findDescriptionInput().type('Do not carry into project B');
    autoragConfigurePage.findNextButton().click();
    autoragConfigurePage.findProjectBreadcrumb().should('contain.text', projectDisplayName);
    autoragConfigurePage.findSecretSelector().click();
    autoragConfigurePage.findSelectOption(`${projectName}-storage`).click();
    autoragConfigurePage.findSecretSelectorInput().should('have.value', `${projectName}-storage`);
    autoragExperimentsPage.findPageProjectSelector().should('not.exist');
    cy.testA11y();

    autoragExperimentsPage.selectWorkingProject(otherProjectName);
    autoragExperimentsPage.findSwitchProjectModal().should('contain.text', 'discard');
    autoragExperimentsPage.cancelProjectSwitch();
    cy.location('pathname').should('eq', `${autoragPath}/configure/${projectName}`);
    autoragConfigurePage.findConfigureStepSubtitle().should('contain.text', 'Project A draft');
    appChrome.findWorkingProjectSelector().should('contain.text', projectDisplayName);
    autoragConfigurePage.findSecretSelectorInput().should('have.value', `${projectName}-storage`);

    autoragExperimentsPage.selectWorkingProject(otherProjectName);
    autoragExperimentsPage.confirmProjectSwitch();
    expectProjectRuns(otherProjectName, otherProjectDisplayName, projectName);
    autoragExperimentsPage.findHeaderCreateRunButton().click();
    autoragConfigurePage.findNameInput().should('have.value', '');
    autoragConfigurePage.findDescriptionInput().should('have.value', '');
    autoragConfigurePage.findNextButton().should('be.disabled');
    autoragConfigurePage.findNameInput().type('Project B draft');
    autoragConfigurePage.findNextButton().click();
    autoragConfigurePage.findProjectBreadcrumb().should('contain.text', otherProjectDisplayName);
    autoragConfigurePage.findSecretSelectorInput().should('have.value', '');
    autoragConfigurePage.findCreateRunButton().should('be.disabled');
    cy.wait(`@${otherProjectName}-secrets`)
      .its('request.query.namespace')
      .should('eq', otherProjectName);
    cy.get('@createRun.all').should('have.length', 0);
  });

  it('clears restored reconfiguration values and the source run when changing projects', () => {
    const run = mockAutoragRun(projectName);
    autoragExperimentsPage.visitHosted(`reconfigure/${projectName}/${run.run_id}`);
    autoragConfigurePage.findNameInput().should('contain.value', run.display_name);
    autoragConfigurePage.findDescriptionInput().should('have.value', run.description);
    autoragConfigurePage.findProjectBreadcrumb().should('contain.text', projectDisplayName);
    autoragExperimentsPage.findPageProjectSelector().should('not.exist');
    autoragConfigurePage.findNameInput().clear().type('Edited reconfiguration');

    autoragExperimentsPage.selectWorkingProject(otherProjectName);
    autoragExperimentsPage.confirmProjectSwitch();
    expectProjectRuns(otherProjectName, otherProjectDisplayName, projectName);
    autoragExperimentsPage.findHeaderCreateRunButton().click();
    autoragConfigurePage.findNameInput().should('have.value', '');
    autoragConfigurePage.findDescriptionInput().should('have.value', '');
    cy.location('pathname').should('eq', `${autoragPath}/configure/${otherProjectName}`);
    cy.get('@createRun.all').should('have.length', 0);
  });

  it('clears the selected result and its details drawer before opening another project run', () => {
    const run = mockAutoragRun(projectName);
    autoragExperimentsPage.visitHosted(`results/${projectName}/${run.run_id}`);
    autoragResultsPage.findRunDetailsButton().click();
    autoragResultsPage.findRunDetailsDrawerPanel().should('be.visible');
    autoragExperimentsPage.findPageProjectSelector().should('not.exist');

    autoragExperimentsPage.selectWorkingProject(otherProjectName);
    expectProjectRuns(otherProjectName, otherProjectDisplayName, projectName);
    autoragResultsPage.findRunDetailsDrawerPanel().should('not.exist');
    const otherRun = mockAutoragRun(otherProjectName);
    autoragResultsPage.findRunLink(otherRun.run_id).click();
    cy.location('pathname').should(
      'eq',
      `${autoragPath}/results/${otherProjectName}/${otherRun.run_id}`,
    );
    autoragResultsPage.findRunDetailsButton().should('be.visible');
    autoragResultsPage.findRunDetailsDrawerPanel().should('not.exist');
    cy.wait(`@${otherProjectName}-run`)
      .its('request.query.namespace')
      .should('eq', otherProjectName);
  });

  it('does not replace invalid or inaccessible deep links with another project resources', () => {
    asProjectEditUser({ projects: [projectName] });
    mockProjects([projectName]);
    cy.intercept(
      { method: 'GET', pathname: '/autorag/api/v1/pipeline-runs{,/**}' },
      { statusCode: 500 },
    ).as('unexpectedResourceRequest');

    [otherProjectName, 'missing-project'].forEach((namespace) => {
      ['experiments', 'configure', 'reconfigure', 'results'].forEach((page) => {
        const suffix = ['reconfigure', 'results'].includes(page) ? '/unavailable-run' : '';
        autoragExperimentsPage.visitHosted(`${page}/${namespace}${suffix}`);
        cy.location('pathname').should('eq', `${autoragPath}/${page}/${namespace}${suffix}`);
        autoragExperimentsPage.findProjectError().should('be.visible');
        autoragResultsPage.findRunsTable().should('not.exist');
        autoragConfigurePage.findNameInput().should('not.exist');
        autoragResultsPage.findRunDetailsButton().should('not.exist');
      });
    });
    cy.get('@unexpectedResourceRequest.all').should('have.length', 0);
  });
});
