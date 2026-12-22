/* eslint-disable camelcase */
import {
  InputDefinitionParameterType,
  StorageStateKF,
} from '@odh-dashboard/internal/concepts/pipelines/kfTypes';
import { mockK8sResourceList } from '@odh-dashboard/k8s-core/__mocks__/mockK8sResourceList';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import {
  buildMockExperimentKF,
  buildMockPipeline,
  buildMockPipelineVersion,
  buildMockRecurringRunKF,
  buildMockRunKF,
} from '@odh-dashboard/internal/__mocks__';
import {
  createRunPage,
  createSchedulePage,
  duplicateRunPage,
  pipelineRunsGlobal,
} from '../../../../pages/pipelines';
import { toastNotifications } from '../../../../pages/components/ToastNotifications';
import { ProjectModel } from '../../../../utils/models';
import { verifyRelativeURL } from '../../../../utils/url';
import { interceptMlflowStatus } from '../../../../utils/mlflowUtils';
import { configIntercept, dspaIntercepts } from '../intercepts';
import { initMlmdIntercepts } from '../mlmdUtils';

const projectName = 'test-project-name';
const secondProjectName = 'second-project-name';

const mockPipeline = buildMockPipeline();
const mockPipelineVersion = buildMockPipelineVersion(
  { pipeline_id: mockPipeline.pipeline_id },
  {
    parameters: {
      min_max_scaler: { parameterType: InputDefinitionParameterType.BOOLEAN },
      neighbors: { parameterType: InputDefinitionParameterType.INTEGER },
      standard_scaler: { parameterType: InputDefinitionParameterType.STRING },
    },
  },
);
const mockExperiments = [
  buildMockExperimentKF({
    display_name: 'Default',
    experiment_id: 'default',
    storage_state: StorageStateKF.AVAILABLE,
    created_at: '2024-01-29T15:46:33Z',
  }),
];

const mockNamespaceData = (namespace: string) => {
  cy.interceptOdh(
    'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/runs',
    { path: { namespace, serviceName: 'dspa' } },
    { runs: [buildMockRunKF()], total_size: 1 },
  );
  cy.interceptOdh(
    'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/recurringruns',
    { path: { namespace, serviceName: 'dspa' } },
    { recurringRuns: [buildMockRecurringRunKF()], total_size: 1 },
  );
  createRunPage.mockGetExperiments(namespace, mockExperiments);
  createRunPage.mockGetPipelines(namespace, [mockPipeline]);
  createRunPage.mockGetPipelineVersions(namespace, [mockPipelineVersion], mockPipeline.pipeline_id);
};

const initIntercepts = () => {
  configIntercept();
  cy.interceptK8sList(
    ProjectModel,
    mockK8sResourceList([
      mockProjectK8sResource({ k8sName: projectName, displayName: 'Test project' }),
      mockProjectK8sResource({ k8sName: secondProjectName, displayName: 'Second project' }),
    ]),
  );
  dspaIntercepts(projectName);
  dspaIntercepts(secondProjectName);
  initMlmdIntercepts(projectName);
  initMlmdIntercepts(secondProjectName);
  mockNamespaceData(projectName);
  mockNamespaceData(secondProjectName);
};

describe('Pipeline run forms with the unified project selector', () => {
  beforeEach(() => {
    initIntercepts();
  });

  it('keeps Select disabled for the active project and only notifies on a real change', () => {
    pipelineRunsGlobal.visit(projectName, 'active');

    pipelineRunsGlobal.findWorkingProjectSelector().click();
    pipelineRunsGlobal.findWorkingProjectSubmitButton().should('be.disabled');
    pipelineRunsGlobal.findWorkingProjectOption(projectName).click();
    pipelineRunsGlobal.findWorkingProjectSubmitButton().should('be.disabled');
    pipelineRunsGlobal.findWorkingProjectOption(secondProjectName).click();
    pipelineRunsGlobal.findWorkingProjectSubmitButton().should('be.enabled');
    pipelineRunsGlobal.findWorkingProjectOption(projectName).click();
    pipelineRunsGlobal.findWorkingProjectSubmitButton().should('be.disabled');
    toastNotifications
      .findToastNotificationList()
      .findByTestId('toast-notification-alert')
      .should('not.exist');

    pipelineRunsGlobal.findWorkingProjectOption(secondProjectName).click();
    pipelineRunsGlobal.findWorkingProjectSubmitButton().click();
    verifyRelativeURL(`/develop-train/pipelines/runs/${secondProjectName}`);
    toastNotifications
      .findToastNotificationList()
      .should('contain.text', 'Now working in Second project');
  });

  it('keeps the create run page on the same project when the change is cancelled', () => {
    pipelineRunsGlobal.visit(projectName, 'active');
    // The masthead owns project selection; the page keeps no selector of its own.
    pipelineRunsGlobal.findWorkingProjectSelector().should('be.visible');
    pipelineRunsGlobal.findProjectSelect().should('not.exist');

    pipelineRunsGlobal.findCreateRunButton().click();
    createRunPage.find();
    createRunPage.shouldHaveReadOnlyProject('Test project');
    createRunPage.fillName('cancel-run');

    pipelineRunsGlobal.selectWorkingProject(secondProjectName);
    pipelineRunsGlobal
      .findSwitchProjectModal()
      .should('be.visible')
      .and('contain.text', 'Your unsaved changes to this run will be discarded.');
    pipelineRunsGlobal.cancelProjectSwitch();

    pipelineRunsGlobal.findSwitchProjectModal().should('not.exist');
    verifyRelativeURL(`/develop-train/pipelines/runs/${projectName}/runs/create`);
    createRunPage.findNameInput().should('have.value', 'cancel-run');
  });

  it('discards the create run page and moves to the new project when the change continues', () => {
    pipelineRunsGlobal.visit(projectName, 'active');

    pipelineRunsGlobal.findCreateRunButton().click();
    createRunPage.find();
    createRunPage.fillName('discard-run');

    pipelineRunsGlobal.selectWorkingProject(secondProjectName);
    pipelineRunsGlobal
      .findSwitchProjectModal()
      .should('be.visible')
      .and('contain.text', 'Your unsaved changes to this run will be discarded.');
    pipelineRunsGlobal.confirmProjectSwitch();

    // A pipeline route suffix carries resource ids, so the switch lands on the section base route.
    verifyRelativeURL(`/develop-train/pipelines/runs/${secondProjectName}`);
    pipelineRunsGlobal.findSwitchProjectModal().should('not.exist');
    createRunPage.find().should('not.exist');
  });

  it('keeps the schedule form when the change is cancelled', () => {
    pipelineRunsGlobal.visit(projectName, 'scheduled');

    pipelineRunsGlobal.findScheduleRunButton().click();
    createSchedulePage.find();
    createSchedulePage.shouldHaveReadOnlyProject('Test project');
    createSchedulePage.fillName('cancel-schedule');

    pipelineRunsGlobal.selectWorkingProject(secondProjectName);
    pipelineRunsGlobal
      .findSwitchProjectModal()
      .should('be.visible')
      .and('contain.text', 'Your unsaved changes to this run will be discarded.');
    pipelineRunsGlobal.cancelProjectSwitch();

    pipelineRunsGlobal.findSwitchProjectModal().should('not.exist');
    verifyRelativeURL(`/develop-train/pipelines/runs/${projectName}/schedules/create`);
    createSchedulePage.findNameInput().should('have.value', 'cancel-schedule');
  });

  it('discards the schedule form and moves to the new project when the change continues', () => {
    pipelineRunsGlobal.visit(projectName, 'scheduled');

    pipelineRunsGlobal.findScheduleRunButton().click();
    createSchedulePage.find();
    createSchedulePage.fillName('discard-schedule');

    pipelineRunsGlobal.selectWorkingProject(secondProjectName);
    pipelineRunsGlobal
      .findSwitchProjectModal()
      .should('be.visible')
      .and('contain.text', 'Your unsaved changes to this run will be discarded.');
    pipelineRunsGlobal.confirmProjectSwitch();

    verifyRelativeURL(`/develop-train/pipelines/runs/${secondProjectName}`);
    pipelineRunsGlobal.findSwitchProjectModal().should('not.exist');
    createRunPage.find().should('not.exist');
  });

  it('discards duplicate prefills after confirmation and opens a fresh form', () => {
    const run = buildMockRunKF({
      display_name: 'Source run',
      experiment_id: 'default',
      pipeline_version_reference: {
        pipeline_id: mockPipeline.pipeline_id,
        pipeline_version_id: mockPipelineVersion.pipeline_version_id,
      },
    });
    duplicateRunPage.mockGetRun(projectName, run);
    duplicateRunPage.mockGetPipeline(projectName, mockPipeline);
    duplicateRunPage.mockGetPipelineVersion(projectName, mockPipelineVersion);
    duplicateRunPage.mockGetExperiment(projectName, mockExperiments[0]);
    cy.visitWithLogin(`/develop-train/pipelines/runs/${projectName}/runs/duplicate/${run.run_id}`);
    duplicateRunPage.findNameInput().should('have.value', 'Duplicate of Source run');
    duplicateRunPage.shouldHaveReadOnlyProject('Test project');
    duplicateRunPage.fillName('Edited duplicate');
    cy.testA11y();
    pipelineRunsGlobal.selectWorkingProject(secondProjectName);
    pipelineRunsGlobal.confirmProjectSwitch();
    verifyRelativeURL(`/develop-train/pipelines/runs/${secondProjectName}`);
    pipelineRunsGlobal.findCreateRunButton().click();
    createRunPage.shouldHaveReadOnlyProject('Second project');
    createRunPage.findNameInput().should('have.value', '');
    createRunPage.pipelineSelect
      .findToggleButton()
      .should('not.contain.text', mockPipeline.display_name);
    createRunPage.findSubmitButton().should('be.disabled');
  });

  it('switches a clean form without prompting and submits only in the new namespace', () => {
    pipelineRunsGlobal.visit(projectName, 'active');
    pipelineRunsGlobal.findCreateRunButton().click();
    createRunPage.shouldHaveReadOnlyProject('Test project');
    pipelineRunsGlobal.selectWorkingProject(secondProjectName);
    pipelineRunsGlobal.findSwitchProjectModal().should('not.exist');
    verifyRelativeURL(`/develop-train/pipelines/runs/${secondProjectName}`);
    pipelineRunsGlobal.findCreateRunButton().click();
    createRunPage.shouldHaveReadOnlyProject('Second project');
    createRunPage.fillName('Run in second project');
    createRunPage.pipelineSelect.findToggleButton().click();
    createRunPage.selectPipelineByName(mockPipeline.display_name);
    const parameters = createRunPage.getParamsSection();
    parameters.findParamById('radio-min_max_scaler-false').click();
    parameters.fillParamInputById('neighbors', '2');
    parameters.fillParamInputById('standard_scaler', 'yes');
    cy.interceptOdh(
      'POST /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/runs',
      { path: { namespace: secondProjectName, serviceName: 'dspa' } },
      (req) => req.reply({ statusCode: 400, body: { error: 'Submission captured' } }),
    ).as('submitSecondProject');
    createRunPage.submit();
    cy.wait('@submitSecondProject').then(({ request }) => {
      expect(request.url).to.contain(`/${secondProjectName}/dspa/`);
      expect(request.body).to.containSubset({
        pipeline_version_reference: {
          pipeline_id: mockPipeline.pipeline_id,
          pipeline_version_id: mockPipelineVersion.pipeline_version_id,
        },
      });
    });
  });

  it('ignores a duplicate-run response that arrives after switching projects', () => {
    let releaseSource: (() => void) | undefined;
    const run = buildMockRunKF({ display_name: 'Stale source run' });
    cy.interceptOdh(
      'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/runs/:runId',
      { path: { namespace: projectName, serviceName: 'dspa', runId: run.run_id } },
      (req) =>
        new Promise<void>((resolve) => {
          releaseSource = () => {
            req.reply(run);
            resolve();
          };
        }),
    ).as('delayedSource');
    cy.visitWithLogin(`/develop-train/pipelines/runs/${projectName}/runs/duplicate/${run.run_id}`);
    cy.wrap(null).should(() => expect(releaseSource).to.be.a('function'));
    pipelineRunsGlobal.selectWorkingProject(secondProjectName);
    verifyRelativeURL(`/develop-train/pipelines/runs/${secondProjectName}`);
    pipelineRunsGlobal.findCreateRunButton().click();
    createRunPage.shouldHaveReadOnlyProject('Second project');
    cy.then(() => releaseSource?.());
    cy.wait('@delayedSource');
    createRunPage.findNameInput().should('have.value', '');
    pipelineRunsGlobal.findContent().should('not.contain.text', 'Stale source run');
    verifyRelativeURL(`/develop-train/pipelines/runs/${secondProjectName}/runs/create`);
  });

  it('retains same-project run/schedule prefills but discards them when switching projects', () => {
    interceptMlflowStatus();
    [projectName, secondProjectName].forEach((workspace) => {
      cy.intercept(
        { method: 'GET', pathname: '/_bff/mlflow/api/v1/experiments', query: { workspace } },
        { data: { experiments: [] } },
      );
    });
    pipelineRunsGlobal.visit(projectName, 'active');
    pipelineRunsGlobal.findCreateRunButton().click();
    createRunPage.fillName('Carried name');
    createRunPage.findMlflowNewRadio().click();
    createRunPage.findMlflowNewExperimentNameInput().fill('Previous project tracking');
    createRunPage.findRunTypeSwitchLink().click();
    createSchedulePage.shouldHaveReadOnlyProject('Test project');
    createSchedulePage.findNameInput().should('have.value', 'Carried name');
    createSchedulePage
      .findMlflowNewExperimentNameInput()
      .should('have.value', 'Previous project tracking');
    pipelineRunsGlobal.selectWorkingProject(secondProjectName);
    pipelineRunsGlobal.confirmProjectSwitch();
    verifyRelativeURL(`/develop-train/pipelines/runs/${secondProjectName}`);
    pipelineRunsGlobal.findSwitchProjectModal().should('not.exist');
    createSchedulePage.find().should('not.exist');
    pipelineRunsGlobal.findSchedulesTab().click();
    pipelineRunsGlobal.findScheduleRunButton().click();
    createSchedulePage.shouldHaveReadOnlyProject('Second project');
    createSchedulePage.findNameInput().should('have.value', '');
    createSchedulePage.findMlflowNewRadio().click();
    createSchedulePage.findMlflowNewExperimentNameInput().should('have.value', '');
    createSchedulePage.findSubmitButton().should('be.disabled');
  });
});
