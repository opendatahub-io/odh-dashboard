/* eslint-disable camelcase */
import { mockDashboardConfig } from '@odh-dashboard/k8s-core/__mocks__/mockDashboardConfig';
import { mockK8sResourceList } from '@odh-dashboard/k8s-core/__mocks__/mockK8sResourceList';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { mockCollection } from '@odh-dashboard/eval-hub/__mocks__/mockCollection';
import { mockEvalHubHealth } from '@odh-dashboard/eval-hub/__mocks__/mockEvalHubHealth';
import { mockEvaluationJob } from '@odh-dashboard/eval-hub/__mocks__/mockEvaluationJob';
import { mockNamespace } from '@odh-dashboard/eval-hub/__mocks__/mockNamespace';
import { mockUserSettings } from '@odh-dashboard/eval-hub/__mocks__/mockUserSettings';
import { appChrome } from '../../../pages/appChrome';
import { createEvaluationPage } from '../../../pages/evalHub/createEvaluationPage';
import { evaluationResultsPage } from '../../../pages/evalHub/evaluationResultsPage';
import { evaluationsPage } from '../../../pages/evalHub/evaluationsPage';
import { ProjectModel } from '../../../utils/models';
import { asProjectEditUser } from '../../../utils/mockUsers';

const projectA = 'eval-project-a';
const projectB = 'eval-project-b';
const projectADisplayName = 'Project A';
const projectBDisplayName = 'Project B';
const displayNames: Record<string, string> = {
  [projectA]: projectADisplayName,
  [projectB]: projectBDisplayName,
};
const apiPath = '/eval-hub/api/v1';
const runAName = 'Project A evaluation';
const runBName = 'Project B evaluation';
const runAId = 'run-a';
const suiteAName = 'Project A collection';
const suiteBName = 'Project B collection';
const preferredProjectStorageKey = 'mod-arch.namespace.lastUsed';
const mockProjectRun = (project: string, id: string, name: string) =>
  mockEvaluationJob({
    id,
    name,
    tenant: project,
    mlflowExperimentId: id,
    benchmarkResults: [
      {
        id: 'default-benchmark',
        provider_id: 'lm_evaluation_harness',
        mlflow_run_id: id,
        metrics: {},
      },
    ],
  });
const jobs = {
  [projectA]: [
    mockProjectRun(projectA, runAId, runAName),
    mockProjectRun(projectA, 'run-a2', 'Another project A evaluation'),
  ],
  [projectB]: [mockProjectRun(projectB, 'run-b', runBName)],
};
const collections = [
  mockCollection({ id: 'suite-a', name: suiteAName, tenant: projectA }),
  mockCollection({ id: 'suite-b', name: suiteBName, tenant: projectB }),
];
const switchConfirmationText =
  'Switching projects will discard your unsaved evaluation changes and selections.';
const expectProject = (project: string) => {
  cy.location('pathname').should('eq', `/evaluation/${project}`);
  appChrome.findWorkingProjectSelector().should('contain.text', displayNames[project]);
};
const expectSelectedProject = (project: string) =>
  appChrome.findWorkingProjectSelector().should('contain.text', displayNames[project]);

const initIntercepts = () => {
  asProjectEditUser({ projects: [projectA, projectB] });
  cy.interceptOdh('GET /api/config', mockDashboardConfig({ disableLMEval: false }));
  cy.interceptK8sList(
    ProjectModel,
    mockK8sResourceList(
      [projectA, projectB].map((name) =>
        mockProjectK8sResource({ k8sName: name, displayName: displayNames[name] }),
      ),
    ),
  );

  cy.intercept('GET', `${apiPath}/user`, {
    body: { data: mockUserSettings({ userId: 'test-user', clusterAdmin: false }) },
  });
  cy.intercept('GET', `${apiPath}/namespaces`, {
    body: {
      data: [projectA, projectB].map((name) =>
        mockNamespace({ name, displayName: displayNames[name] }),
      ),
    },
  });
  cy.intercept('GET', `${apiPath}/evalhub/health*`, { body: { data: mockEvalHubHealth() } });
  cy.intercept('GET', `${apiPath}/inferenceservices*`, { body: { data: { items: [] } } });
  cy.intercept('GET', `/_bff/mlflow/api/v1/experiments*`, { body: { data: { experiments: [] } } });
  cy.intercept('GET', `${apiPath}/evaluations/providers*`, { body: { data: { items: [] } } });
  cy.intercept('GET', `${apiPath}/evaluations/collection-imports/access*`, {
    body: { data: { allowed: true } },
  });
  cy.intercept('GET', `${apiPath}/info*`, { body: { data: { hardware_profiles: [] } } });
  cy.intercept({ method: 'GET', pathname: `${apiPath}/evaluations/collections` }, (request) => {
    const scopedCollections =
      request.query.scope === 'tenant'
        ? collections.filter((suite) => suite.resource.tenant === request.query.namespace)
        : [];
    request.reply({ data: { items: scopedCollections } });
  });

  cy.intercept(
    { method: 'GET', pathname: `${apiPath}/evaluations/jobs`, query: { namespace: projectA } },
    { body: { data: jobs[projectA] } },
  ).as('projectARuns');
  cy.intercept(
    { method: 'GET', pathname: `${apiPath}/evaluations/jobs`, query: { namespace: projectB } },
    { body: { data: jobs[projectB] } },
  ).as('projectBRuns');
  cy.intercept(
    {
      method: 'GET',
      pathname: `${apiPath}/evaluations/jobs/${runAId}`,
      query: { namespace: projectA },
    },
    { body: { data: jobs[projectA][0] } },
  ).as('projectAResult');
};

describe('Eval Hub unified project selector', () => {
  beforeEach(() => {
    initIntercepts();
  });

  it('switches the Runs tab to the selected project and clears the old run selection', () => {
    cy.visitWithLogin(`/evaluation/${projectA}?tab=runs`);
    expectProject(projectA);
    cy.wait('@projectARuns');
    evaluationsPage.findEvaluationsTable().should('contain.text', runAName);
    evaluationsPage.findProjectSelector().should('not.exist');
    cy.testA11y();
    evaluationsPage.findSelectAllRuns().check();
    evaluationsPage.findCompareButton().should('not.have.attr', 'aria-disabled', 'true');

    evaluationsPage.selectWorkingProject(projectB);

    expectProject(projectB);
    cy.url().should('include', '?tab=runs');
    cy.wait('@projectBRuns');
    evaluationsPage
      .findEvaluationsTable()
      .should('contain.text', runBName)
      .and('not.contain.text', runAName);
    evaluationsPage.findSelectAllRuns().should('not.be.checked');
    evaluationsPage.findCompareButton().should('have.attr', 'aria-disabled', 'true');

    evaluationsPage.selectWorkingProject(projectA);
    expectProject(projectA);
    evaluationsPage.findEvaluationsTable().should('contain.text', runAName);
    evaluationsPage.findSelectAllRuns().should('not.be.checked');
    evaluationsPage.findCompareButton().should('have.attr', 'aria-disabled', 'true');
  });

  it('clears a run comparison when the working project changes', () => {
    cy.visitWithLogin(`/evaluation/${projectA}?tab=runs`);
    evaluationsPage.findEvaluationsTable().should('contain.text', runAName);
    evaluationsPage.findSelectAllRuns().check();
    evaluationsPage.findCompareButton().click();
    cy.location('pathname').should('eq', `/evaluation/${projectA}/compare-runs`);
    cy.location('search').should('contain', 'runs=');
    evaluationsPage
      .findPageTitle()
      .should('contain.text', 'Comparing')
      .and('contain.text', runAName);

    evaluationsPage.selectWorkingProject(projectB);

    expectProject(projectB);
    cy.url().should('not.include', 'runs=');
    evaluationsPage.findGalleryTabContent().should('be.visible');
    evaluationsPage.findPageTitle().should('not.contain.text', runAName);
  });

  it('keeps the collections tab selected and loads the new project collections', () => {
    cy.visitWithLogin(`/evaluation/${projectA}?tab=evaluate`);
    evaluationsPage.findBenchmarkSuiteCardByName(suiteAName).should('be.visible');

    evaluationsPage.selectWorkingProject(projectB);

    expectProject(projectB);
    cy.url().should('include', '?tab=evaluate');
    evaluationsPage.findBenchmarkSuiteCardByName(suiteBName).should('be.visible');
    evaluationsPage.findBenchmarkSuitesGallery().should('not.contain.text', suiteAName);
  });

  it('loads a nested result link on reload and Back/Forward, then leaves the result on a project switch', () => {
    const resultsPath = `/evaluation/${projectA}/results/${runAId}`;
    cy.visitWithLogin(`/evaluation/${projectB}?tab=runs`);
    expectProject(projectB);
    evaluationsPage.findEvaluationsTable().should('contain.text', runBName);

    cy.visitWithLogin(resultsPath);
    cy.wait('@projectAResult');
    expectSelectedProject(projectA);
    cy.location('pathname').should('eq', resultsPath);
    evaluationResultsPage.findResultsTitle().should('contain.text', runAName);

    cy.go('back');
    expectProject(projectB);
    evaluationsPage.findEvaluationsTable().should('contain.text', runBName);
    cy.go('forward');
    expectSelectedProject(projectA);
    cy.location('pathname').should('eq', resultsPath);
    evaluationResultsPage.findResultsTitle().should('contain.text', runAName);

    cy.reload();
    cy.location('pathname').should('eq', resultsPath);
    evaluationResultsPage.findResultsTitle().should('contain.text', runAName);
    evaluationResultsPage.findRunsBreadcrumb().click();
    cy.url().should('include', '?tab=runs');
    evaluationsPage.findEvaluationsTable().should('contain.text', runAName);
    cy.go('back');
    cy.location('pathname').should('eq', resultsPath);
    evaluationResultsPage.findResultsTitle().should('contain.text', runAName);
    cy.go('forward');
    cy.url().should('include', '?tab=runs');
    evaluationsPage.findEvaluationsTable().should('contain.text', runAName);
    cy.go('back');
    evaluationResultsPage.findResultsTitle().should('contain.text', runAName);

    evaluationsPage.selectWorkingProject(projectB);

    expectProject(projectB);
    evaluationResultsPage.findResultsTitle().should('not.exist');
    evaluationsPage.findGalleryTabContent().should('be.visible');
  });

  it('closes the old run status modal when the project changes in another tab', () => {
    cy.visitWithLogin(`/evaluation/${projectA}?tab=runs`);
    expectProject(projectA);
    evaluationsPage.findEvaluationStatusButtonInRow(runAName).click();
    evaluationsPage.findStatusModal().should('be.visible');

    cy.window().then((win) => {
      const newValue = JSON.stringify(projectB);
      win.localStorage.setItem(preferredProjectStorageKey, newValue);
      win.dispatchEvent(
        new win.StorageEvent('storage', {
          key: preferredProjectStorageKey,
          newValue,
          storageArea: win.localStorage,
        }),
      );
    });

    expectProject(projectB);
    evaluationsPage.findStatusModal().should('not.exist');
    evaluationsPage
      .findEvaluationsTable()
      .should('contain.text', runBName)
      .and('not.contain.text', runAName);
  });

  it('switches directly from a pristine reconfigure form and confirms a dirty one', () => {
    const formPath = `/evaluation/${projectA}/reconfigure/${runAId}`;
    const draftName = 'Unsaved evaluation run';
    cy.visitWithLogin(formPath);
    createEvaluationPage.findStartEvaluationForm().should('be.visible');
    createEvaluationPage.findEvaluationNameInput().should('have.value', runAName);

    evaluationsPage.selectWorkingProject(projectB);
    expectProject(projectB);
    evaluationsPage.findSwitchProjectModal().should('not.exist');
    createEvaluationPage.findStartEvaluationForm().should('not.exist');

    cy.visitWithLogin(formPath);
    createEvaluationPage.findEvaluationNameInput().clear().type(draftName);

    evaluationsPage.selectWorkingProject(projectB);
    evaluationsPage.findSwitchProjectModal().should('contain.text', switchConfirmationText);
    cy.testA11y();
    evaluationsPage.cancelProjectSwitch();
    evaluationsPage.cancelWorkingProjectSelection();
    cy.location('pathname').should('eq', formPath);
    expectSelectedProject(projectA);
    createEvaluationPage.findEvaluationNameInput().should('have.value', draftName);

    evaluationsPage.selectWorkingProject(projectB);
    evaluationsPage.findSwitchProjectModal().should('contain.text', switchConfirmationText);
    evaluationsPage.confirmProjectSwitch();
    expectProject(projectB);
    createEvaluationPage.findStartEvaluationForm().should('not.exist');
  });

  it('keeps draft collection edits on Cancel and discards them on Continue', () => {
    const editorPath = `/evaluation/${projectA}/create/collections/new`;
    const draftName = 'Unsaved collection';
    cy.visitWithLogin(editorPath);
    createEvaluationPage.findSuiteNameInput().type(draftName);

    evaluationsPage.selectWorkingProject(projectB);
    evaluationsPage.findSwitchProjectModal().should('contain.text', switchConfirmationText);
    evaluationsPage.cancelProjectSwitch();
    evaluationsPage.cancelWorkingProjectSelection();
    cy.location('pathname').should('eq', editorPath);
    expectSelectedProject(projectA);
    createEvaluationPage.findSuiteNameInput().should('have.value', draftName);

    evaluationsPage.selectWorkingProject(projectB);
    evaluationsPage.findSwitchProjectModal().should('contain.text', switchConfirmationText);
    evaluationsPage.confirmProjectSwitch();
    expectProject(projectB);
    createEvaluationPage.findSuiteNameInput().should('not.exist');
  });

  it('keeps an inaccessible project link isolated from accessible project data', () => {
    const inaccessiblePath = `/evaluation/unavailable-project/results/${runAId}`;
    cy.intercept({ method: 'GET', pathname: new RegExp(`${apiPath}/evaluations/jobs`) }).as(
      'anyRunsRequest',
    );
    cy.visitWithLogin(inaccessiblePath);

    evaluationsPage
      .findInvalidProjectState()
      .should('be.visible')
      .and('contain.text', 'unavailable-project');
    cy.location('pathname').should('eq', inaccessiblePath);
    evaluationResultsPage.findResultsTitle().should('not.exist');
    evaluationsPage.findEvaluationsTable().should('not.exist');
    cy.testA11y();
    cy.get('@anyRunsRequest.all').should('have.length', 0);
  });
});
