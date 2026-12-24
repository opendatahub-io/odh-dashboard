/* eslint-disable camelcase */
import { buildMockRunKF } from '@odh-dashboard/internal/__mocks__/mockRunKF';
import { RuntimeStateKF } from '@odh-dashboard/internal/concepts/pipelines/kfTypes';
import { mockDashboardConfig } from '@odh-dashboard/k8s-core/__mocks__/mockDashboardConfig';
import { mockK8sResourceList } from '@odh-dashboard/k8s-core/__mocks__/mockK8sResourceList';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { mockDscStatus } from '@odh-dashboard/plugin-core/__mocks__/mockDscStatus';
import { DataScienceStackComponent } from '@odh-dashboard/plugin-core/areas';
import { appChrome } from '../../../pages/appChrome';
import { automlConfigurePage } from '../../../pages/automl/configurePage';
import { automlExperimentsPage } from '../../../pages/automl/experimentsPage';
import { automlResultsPage } from '../../../pages/automl/resultsPage';
import { ProjectModel } from '../../../utils/models';
import { asProjectEditUser } from '../../../utils/mockUsers';

const AUTOML_PATH = '/develop-train/automl';
const AUTOML_API = '/automl/api/v1';
const PROJECT_A_CONNECTION = 'project-a-storage';
const PROJECT_B_CONNECTION = 'project-b-storage';

const mockStorageConnection = (name: string) => ({
  uuid: name,
  name,
  type: 's3',
  data: {
    AWS_ACCESS_KEY_ID: 'test-access-key',
    AWS_SECRET_ACCESS_KEY: 'test-secret-key',
    AWS_DEFAULT_REGION: 'us-east-1',
    AWS_S3_ENDPOINT: 'https://s3.example.com',
    AWS_S3_BUCKET: 'training-data',
  },
});
const projectA = {
  name: 'automl-project-a',
  displayName: 'AutoML Project A',
  connection: mockStorageConnection(PROJECT_A_CONNECTION),
  run: buildMockRunKF({
    run_id: 'run-a',
    display_name: 'Project A run',
    runtime_config: { parameters: { train_data_secret_name: PROJECT_A_CONNECTION } },
    state: RuntimeStateKF.RUNNING,
    run_details: { task_details: [] },
  }),
};
const projectB = {
  name: 'automl-project-b',
  displayName: 'AutoML Project B',
  connection: mockStorageConnection(PROJECT_B_CONNECTION),
  run: buildMockRunKF({
    run_id: 'run-b',
    display_name: 'Project B run',
    state: RuntimeStateKF.RUNNING,
    run_details: { task_details: [] },
  }),
};

const mockProjects = (projects: (typeof projectA)[]) => {
  asProjectEditUser({ projects: projects.map(({ name }) => name) });
  cy.interceptK8sList(
    ProjectModel,
    mockK8sResourceList(
      projects.map(({ name, displayName }) =>
        mockProjectK8sResource({ k8sName: name, displayName }),
      ),
    ),
  );
};

const visitAutoML = (route: string) => cy.visitWithLogin(`${AUTOML_PATH}/${route}`);

const expectExperiments = (project: typeof projectA, previous: typeof projectA) => {
  cy.location('pathname').should('eq', `${AUTOML_PATH}/experiments/${project.name}`);
  appChrome.findWorkingProjectSelector().should('contain.text', project.displayName);
  automlResultsPage.findRunLink(project.run.run_id).should('have.text', project.run.display_name);
  automlResultsPage.findRunLink(previous.run.run_id).should('not.exist');
  automlExperimentsPage.findPageProjectSelector().should('not.exist');
};

describe('AutoML unified project selection', () => {
  beforeEach(() => {
    mockProjects([projectA, projectB]);
    cy.interceptOdh(
      'GET /api/config',
      mockDashboardConfig({ automl: true, disablePipelines: false }),
    );
    cy.interceptOdh(
      'GET /api/dsc/status',
      mockDscStatus({
        components: { [DataScienceStackComponent.DS_PIPELINES]: { managementState: 'Managed' } },
      }),
    );
    cy.intercept('GET', `${AUTOML_API}/namespaces`, { statusCode: 500 });
    [projectA, projectB].forEach(({ name, run, connection }) => {
      const query = { namespace: name };
      cy.intercept(
        { method: 'GET', pathname: `${AUTOML_API}/pipeline-runs`, query: { ...query, page: '1' } },
        { data: { runs: [run], total_size: 1, next_page_token: '' } },
      ).as(`${name}-runs`);
      cy.intercept(
        { method: 'GET', pathname: `${AUTOML_API}/pipeline-runs/${run.run_id}`, query },
        { data: run },
      );
      cy.intercept(
        { method: 'GET', pathname: `${AUTOML_API}/pipeline-server/status`, query },
        { data: { status: 'ready' } },
      );
      cy.intercept(
        { method: 'GET', pathname: `${AUTOML_API}/secrets`, query },
        { data: [connection] },
      );
    });
  });

  it('should honor the linked project and reset the runs page when the masthead project changes', () => {
    const pageTwoRun = buildMockRunKF({
      run_id: 'page-two-run',
      display_name: 'Project A page two',
    });
    const firstPageRuns = [
      projectA.run,
      ...Array.from({ length: 19 }, (_, index) =>
        buildMockRunKF({
          run_id: `project-a-run-${index}`,
          display_name: `Additional run ${index + 1}`,
        }),
      ),
    ];
    cy.intercept(
      {
        method: 'GET',
        pathname: `${AUTOML_API}/pipeline-runs`,
        query: { namespace: projectA.name, page: '1' },
      },
      { data: { runs: firstPageRuns, total_size: 21, next_page_token: 'page-two' } },
    );
    cy.intercept(
      {
        method: 'GET',
        pathname: `${AUTOML_API}/pipeline-runs`,
        query: { namespace: projectA.name, page: '2' },
      },
      { data: { runs: [pageTwoRun], total_size: 21, next_page_token: '' } },
    );
    cy.visit(`${AUTOML_PATH}/experiments/${projectA.name}?runId=${projectA.run.run_id}`, {
      onBeforeLoad: (win) => {
        win.localStorage.setItem('mod-arch.namespace.lastUsed', JSON.stringify(projectB.name));
      },
    });
    expectExperiments(projectA, projectB);
    automlResultsPage.findRunsTable().testA11y();
    automlExperimentsPage.findNextRunsPageButton().click();
    automlResultsPage.findRunLink(pageTwoRun.run_id).should('be.visible');

    appChrome.selectWorkingProject(projectB.name);

    expectExperiments(projectB, projectA);
    automlResultsPage.findRunLink(pageTwoRun.run_id).should('not.exist');
    cy.location('search').should('eq', '');
    cy.wait(`@${projectB.name}-runs`).its('request.query').should('include', {
      namespace: projectB.name,
      page: '1',
    });

    cy.reload();
    expectExperiments(projectB, projectA);
  });

  it('should leave the selected AutoML run on project change and follow browser history', () => {
    visitAutoML(`experiments/${projectA.name}`);
    expectExperiments(projectA, projectB);
    automlResultsPage.findRunLink(projectA.run.run_id).click();
    automlResultsPage.findRunDetailsButton().click();
    automlResultsPage.findRunDetailsDrawerPanel().should('be.visible');

    appChrome.selectWorkingProject(projectB.name);

    expectExperiments(projectB, projectA);
    automlResultsPage.findRunDetailsDrawerPanel().should('not.exist');

    cy.go('back');
    expectExperiments(projectA, projectB);
    cy.go('forward');
    expectExperiments(projectB, projectA);
  });

  it('should discard an AutoML configuration draft only when a project switch is confirmed', () => {
    visitAutoML(`configure/${projectA.name}`);
    automlConfigurePage.findNameInput().type('project-a-draft');
    automlConfigurePage.findDescriptionInput().type('Draft for project A');
    automlConfigurePage.findNextButton().click();
    automlConfigurePage.findProjectBreadcrumb().should('contain.text', projectA.displayName);
    automlExperimentsPage.findPageProjectSelector().should('not.exist');

    appChrome.selectWorkingProject(projectB.name);
    automlConfigurePage.cancelProjectSwitch();
    cy.location('pathname').should('eq', `${AUTOML_PATH}/configure/${projectA.name}`);
    appChrome.findWorkingProjectSelector().should('contain.text', projectA.displayName);
    automlConfigurePage.findConfigureStepSubtitle().should('contain.text', 'project-a-draft');

    appChrome.findProjectSelectorDialog().should('be.visible');
    appChrome.findWorkingProjectOption(projectB.name).click();
    appChrome.findWorkingProjectSubmitButton().click();
    automlConfigurePage.confirmProjectSwitch();
    expectExperiments(projectB, projectA);

    automlExperimentsPage.findHeaderCreateRunButton().click();
    cy.location('pathname').should('eq', `${AUTOML_PATH}/configure/${projectB.name}`);
    automlConfigurePage.findNameInput().should('have.value', '');
    automlConfigurePage.findDescriptionInput().should('have.value', '');
    automlConfigurePage.findNextButton().should('be.disabled');
  });

  it('should switch a clean AutoML configuration without asking for confirmation', () => {
    visitAutoML(`configure/${projectA.name}`);
    automlConfigurePage.findCreateRunHeading().should('be.visible');
    appChrome.findWorkingProjectSelector().should('contain.text', projectA.displayName);

    appChrome.selectWorkingProject(projectB.name);

    expectExperiments(projectB, projectA);
    automlConfigurePage.findSwitchProjectModal().should('not.exist');
  });

  it('should clear the source run and its settings when switching projects during reconfiguration', () => {
    visitAutoML(`reconfigure/${projectA.name}/${projectA.run.run_id}`);
    automlConfigurePage.findNameInput().should('have.value', `${projectA.run.display_name} - 1`);
    automlConfigurePage.findProjectBreadcrumb().should('contain.text', projectA.displayName);
    automlExperimentsPage.findPageProjectSelector().should('not.exist');
    automlConfigurePage.findNameInput().clear().type('edited-project-a-run');
    automlConfigurePage.findNextButton().click();
    automlConfigurePage.findSelectedSecretInput().should('have.value', PROJECT_A_CONNECTION);

    appChrome.selectWorkingProject(projectB.name);
    automlConfigurePage.confirmProjectSwitch();

    expectExperiments(projectB, projectA);
    automlExperimentsPage.findHeaderCreateRunButton().click();
    cy.location('pathname').should('eq', `${AUTOML_PATH}/configure/${projectB.name}`);
    automlConfigurePage.findNameInput().should('have.value', '');
    automlConfigurePage.findCreateRunHeading().should('be.visible');
    automlConfigurePage.findNameInput().type('project-b-run');
    automlConfigurePage.findNextButton().click();
    automlConfigurePage.findProjectBreadcrumb().should('contain.text', projectB.displayName);
    automlConfigurePage.findSelectedSecretInput().should('have.value', '');
    automlConfigurePage.findSecretSelector().click();
    automlConfigurePage.findSelectOption(PROJECT_B_CONNECTION).should('be.visible');
    automlConfigurePage.findSelectOption(PROJECT_A_CONNECTION).should('not.exist');
  });

  it('should keep invalid and inaccessible AutoML links on the project error', () => {
    mockProjects([projectA]);
    cy.intercept(
      { method: 'GET', url: new RegExp(`${AUTOML_API}/pipeline-runs`) },
      { statusCode: 500 },
    ).as('unexpectedRunRequest');

    [
      'experiments/missing-project',
      `configure/${projectB.name}`,
      `reconfigure/${projectB.name}/${projectB.run.run_id}`,
      `results/${projectB.name}/${projectB.run.run_id}`,
    ].forEach((route) => {
      visitAutoML(route);
      automlExperimentsPage.findInvalidProjectHeading().should('be.visible');
      automlExperimentsPage.findPageProjectSelector().should('be.visible');
      cy.location('pathname').should('eq', `${AUTOML_PATH}/${route}`);
      automlResultsPage.findRunsTable().should('not.exist');
      automlConfigurePage.findNameInput().should('not.exist');
      automlResultsPage.findRunDetailsButton().should('not.exist');
    });
    cy.get('@unexpectedRunRequest.all').should('have.length', 0);
  });
});
