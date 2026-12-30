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
import { createRunPage, createSchedulePage, pipelineRunsGlobal } from '../../../../pages/pipelines';
import { toastNotifications } from '../../../../pages/components/ToastNotifications';
import { ProjectModel } from '../../../../utils/models';
import { verifyRelativeURL } from '../../../../utils/url';
import { configIntercept, dspaIntercepts } from '../intercepts';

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
  mockNamespaceData(projectName);
  mockNamespaceData(secondProjectName);
};

describe('Pipeline run forms with the unified project selector', () => {
  beforeEach(() => {
    initIntercepts();
  });

  it('keeps Select disabled for the active project and only notifies on a real change', () => {
    pipelineRunsGlobal.visit(projectName, 'active', ['unifiedProjectSelector=true']);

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
    pipelineRunsGlobal.visit(projectName, 'active', ['unifiedProjectSelector=true']);
    // The gate swaps the legacy selector for the masthead one.
    pipelineRunsGlobal.findWorkingProjectSelector().should('be.visible');
    pipelineRunsGlobal.findProjectSelect().should('not.exist');

    pipelineRunsGlobal.findCreateRunButton().click();
    createRunPage.find();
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
    pipelineRunsGlobal.visit(projectName, 'active', ['unifiedProjectSelector=true']);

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
    pipelineRunsGlobal.visit(projectName, 'scheduled', ['unifiedProjectSelector=true']);

    pipelineRunsGlobal.findScheduleRunButton().click();
    createSchedulePage.find();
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
    pipelineRunsGlobal.visit(projectName, 'scheduled', ['unifiedProjectSelector=true']);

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
});
