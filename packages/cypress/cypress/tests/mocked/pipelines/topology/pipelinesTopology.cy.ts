/* eslint-disable camelcase */
import { mockDataSciencePipelineApplicationK8sResource } from '@odh-dashboard/internal/__mocks__/mockDataSciencePipelinesApplicationK8sResource';
import { mockDscStatus } from '@odh-dashboard/plugin-core/__mocks__/mockDscStatus';
import { mockK8sResourceList } from '@odh-dashboard/k8s-core/__mocks__/mockK8sResourceList';
import {
  buildMockPipelineVersion,
  buildMockPipelineVersions,
} from '@odh-dashboard/internal/__mocks__/mockPipelineVersionsProxy';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { mockRouteK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockRouteK8sResource';
import { mockSecretK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockSecretK8sResource';
import { buildMockRecurringRunKF } from '@odh-dashboard/internal/__mocks__/mockRecurringRunKF';
import { mockPodLogs } from '@odh-dashboard/internal/__mocks__/mockPodLogs';
import { buildMockRunKF } from '@odh-dashboard/internal/__mocks__/mockRunKF';
import { mockPipelinePodK8sResource } from '@odh-dashboard/internal/__mocks__/mockPipelinePodK8sResource';
import { buildMockExperimentKF, buildMockPipeline } from '@odh-dashboard/internal/__mocks__';
import { mock404Error, mock500Error } from '@odh-dashboard/k8s-core/__mocks__/mockK8sStatus';
import {
  RecurringRunStatus,
  RuntimeStateKF,
  type PipelineSpec,
} from '@odh-dashboard/internal/concepts/pipelines/kfTypes';
import {
  mockParallelForPipelineSpec,
  mockParallelForWithArtifactsPipelineSpec,
} from '@odh-dashboard/internal/concepts/pipelines/topology/__tests__/mockParallelForPipelineSpec';
import { DataScienceStackComponent } from '@odh-dashboard/plugin-core/areas';
import { SecretModel, PodModel } from '@odh-dashboard/k8s-core/api/models';
import {
  pipelineDetails,
  pipelineRecurringRunDetails,
  pipelineRunDetails,
  pipelineVersionImportModal,
} from '../../../../pages/pipelines';
import { verifyRelativeURL } from '../../../../utils/url';

import {
  DataSciencePipelineApplicationModel,
  ProjectModel,
  RouteModel,
} from '../../../../utils/models';
import { deleteModal } from '../../../../pages/components/DeleteModal';
import { toastNotifications } from '../../../../pages/components/ToastNotifications';
import { initMlmdIntercepts } from '../mlmdUtils';

const projectId = 'test-project';
const mockPipeline = buildMockPipeline({
  pipeline_id: 'test-pipeline',
  display_name: 'test-pipeline',
});
const mockVersion = buildMockPipelineVersion({
  pipeline_id: mockPipeline.pipeline_id,
  pipeline_version_id: 'test-version-id',
  display_name: 'test-version-name',
});
const mockVersion2 = buildMockPipelineVersion({
  pipeline_id: mockPipeline.pipeline_id,
  pipeline_version_id: 'test-version-id-2',
  display_name: 'test-version-2',
});
const mockGroupedVersion = buildMockPipelineVersion({
  pipeline_id: mockPipeline.pipeline_id,
  display_name: 'grouped-pipeline-version',
});
mockGroupedVersion.pipeline_spec = mockParallelForPipelineSpec;
const mockNonAlphabeticalGroupedVersion = buildMockPipelineVersion({
  pipeline_id: mockPipeline.pipeline_id,
  display_name: 'non-alphabetical-grouped-pipeline-version',
});
mockNonAlphabeticalGroupedVersion.pipeline_spec = structuredClone(mockParallelForPipelineSpec);
const groupedComponent =
  mockNonAlphabeticalGroupedVersion.pipeline_spec.components?.['comp-for-loop-2'];
if (!groupedComponent || !groupedComponent.dag) {
  throw new Error('Expected grouped pipeline component');
}
const groupedTasks = groupedComponent.dag.tasks;
const groupedTask = groupedTasks['simple-task'];
groupedTasks['a-second'] = {
  ...groupedTask,
  dependentTasks: ['z-first'],
  taskInfo: { name: 'a-second' },
};
groupedTasks['z-first'] = { ...groupedTask, taskInfo: { name: 'z-first' } };
delete groupedTasks['simple-task'];
const longGroupName = 'for-loop-with-many-iterations';
const mockLongNamedGroupedVersion = buildMockPipelineVersion({
  pipeline_id: mockPipeline.pipeline_id,
  display_name: 'long-named-grouped-pipeline-version',
});
mockLongNamedGroupedVersion.pipeline_spec = structuredClone(
  mockParallelForWithArtifactsPipelineSpec,
);
const longNamedGroupTasks = mockLongNamedGroupedVersion.pipeline_spec.root?.dag.tasks;
if (!longNamedGroupTasks) {
  throw new Error('Expected grouped pipeline tasks');
}
longNamedGroupTasks[longGroupName] = {
  ...longNamedGroupTasks['for-loop-2'],
  taskInfo: { name: longGroupName },
};
delete longNamedGroupTasks['for-loop-2'];
// Twenty parallel tasks make the initial fit land below PatternFly's 0.5 medium-details scale,
// like large imported pipelines. Names stay within PatternFly's 14-character truncation.
const wideTaskNames = Array.from(
  { length: 20 },
  (_, index) => `task-${String(index + 1).padStart(2, '0')}`,
);
const mockWideVersion = buildMockPipelineVersion({
  pipeline_id: mockPipeline.pipeline_id,
  display_name: 'wide-pipeline-version',
});
const wideSpec: PipelineSpec = {
  components: {
    'comp-wide-task': { executorLabel: 'exec-wide-task' },
  },
  deploymentSpec: {
    executors: { 'exec-wide-task': { container: { image: 'python:3.11' } } },
  },
  pipelineInfo: { name: 'wide-pipeline' },
  root: {
    dag: {
      tasks: Object.fromEntries(
        wideTaskNames.map((name) => [
          name,
          {
            cachingOptions: { enableCache: true },
            componentRef: { name: 'comp-wide-task' },
            taskInfo: { name },
          },
        ]),
      ),
    },
  },
  schemaVersion: '2.1.0',
  sdkVersion: 'kfp-2.15.2',
};
mockWideVersion.pipeline_spec = wideSpec;
const mockRun = buildMockRunKF({
  display_name: 'test-pipeline-run',
  run_id: 'test-pipeline-run-id',
  runtime_config: {
    parameters: {
      min_max_scaler: false,
      neighbors: 1,
      standard_scaler: '["test-1", "test-2", "test-3", "test-4"]',
    },
  },
  pipeline_version_reference: {
    pipeline_id: mockPipeline.pipeline_id,
    pipeline_version_id: mockVersion.pipeline_version_id,
  },
});
const mockRunningGroupedRun = buildMockRunKF({
  ...mockRun,
  finished_at: undefined,
  state: RuntimeStateKF.RUNNING,
  pipeline_version_reference: {
    pipeline_id: mockPipeline.pipeline_id,
    pipeline_version_id: mockGroupedVersion.pipeline_version_id,
  },
});
const mockRecurringRun = buildMockRecurringRunKF({
  display_name: 'test-pipeline',
  recurring_run_id: 'test-pipeline',
  pipeline_version_reference: {
    pipeline_id: mockPipeline.pipeline_id,
    pipeline_version_id: mockVersion.pipeline_version_id,
  },
  experiment_id: 'test-experiment',
});

const drawerFocusTimeout = 550;

// Observe only the drawer focus timer; leave Monaco and all other browser timers running.
const afterNextFocusEffect = (select: () => void) => {
  cy.window().then((win) => {
    const nativeSetTimeout = win.setTimeout.bind(win);
    let completedFocusEffect: () => void = () => undefined;
    const completed = new Cypress.Promise<void>((resolve) => {
      completedFocusEffect = resolve;
    });
    const timeoutStub = cy
      .stub(win, 'setTimeout')
      .callsFake((handler: TimerHandler, delay?: number, ...args: unknown[]) => {
        if (delay === drawerFocusTimeout && typeof handler === 'function') {
          return nativeSetTimeout(() => {
            handler(...args);
            completedFocusEffect();
          }, delay);
        }
        return nativeSetTimeout(handler, delay, ...args);
      });
    select();
    cy.wrap(completed).then(() => timeoutStub.restore());
  });
};

const expectNoDrawerFocusTimer = (action: () => void) => {
  cy.window().then((win) => {
    const timeoutSpy = cy.spy(win, 'setTimeout');
    action();
    cy.then(() => {
      expect(
        timeoutSpy.getCalls().filter((call) => call.args[1] === drawerFocusTimeout),
      ).to.have.length(0);
      timeoutSpy.restore();
    });
  });
};

const initIntercepts = (pipelineVersion = mockVersion, run = mockRun) => {
  cy.interceptOdh(
    'GET /api/dsc/status',
    mockDscStatus({
      components: {
        [DataScienceStackComponent.DS_PIPELINES]: { managementState: 'Managed' },
      },
    }),
  );
  cy.interceptK8sList(
    ProjectModel,
    mockK8sResourceList([mockProjectK8sResource({ k8sName: projectId })]),
  );
  cy.interceptK8s(
    DataSciencePipelineApplicationModel,
    mockDataSciencePipelineApplicationK8sResource({
      namespace: projectId,
      name: 'pipelines-definition',
    }),
  );

  cy.interceptK8sList(
    DataSciencePipelineApplicationModel,
    mockK8sResourceList([mockDataSciencePipelineApplicationK8sResource({ namespace: projectId })]),
  );

  cy.interceptK8s(
    DataSciencePipelineApplicationModel,
    mockDataSciencePipelineApplicationK8sResource({ namespace: projectId }),
  );
  cy.interceptK8s(
    SecretModel,
    mockSecretK8sResource({ namespace: projectId, name: 'ds-pipeline-config' }),
  );
  cy.interceptK8s(
    SecretModel,
    mockSecretK8sResource({ namespace: projectId, name: 'aws-connection-testdb' }),
  );
  cy.interceptK8s(
    RouteModel,
    mockRouteK8sResource({
      notebookName: 'ds-pipeline-dspa',
      namespace: projectId,
    }),
  );
  cy.interceptOdh(
    'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/pipelines/:pipelineId',
    {
      path: { namespace: projectId, serviceName: 'dspa', pipelineId: mockPipeline.pipeline_id },
    },
    mockPipeline,
  );
  cy.interceptOdh(
    'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/pipelines/:pipelineId/versions',
    { path: { namespace: projectId, serviceName: 'dspa', pipelineId: mockPipeline.pipeline_id } },
    buildMockPipelineVersions(
      pipelineVersion === mockVersion ? [mockVersion, mockVersion2] : [pipelineVersion],
    ),
  );
  cy.interceptOdh(
    'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/recurringruns/:recurringRunId',
    {
      path: {
        namespace: projectId,
        serviceName: 'dspa',
        recurringRunId: mockRecurringRun.recurring_run_id,
      },
    },
    mockRecurringRun,
  );
  cy.interceptOdh(
    'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/runs/:runId',
    {
      path: { namespace: projectId, serviceName: 'dspa', runId: mockRun.run_id },
    },
    run,
  ).as('getPipelineRun');
  cy.interceptOdh(
    'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/pipelines/:pipelineId/versions/:pipelineVersionId',
    {
      path: {
        namespace: projectId,
        serviceName: 'dspa',
        pipelineId: mockPipeline.pipeline_id,
        pipelineVersionId: pipelineVersion.pipeline_version_id,
      },
    },
    pipelineVersion,
  );
  cy.interceptOdh(
    'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/experiments/:experimentId',
    {
      path: {
        namespace: projectId,
        serviceName: 'dspa',
        experimentId: 'test-experiment',
      },
    },
    buildMockExperimentKF({ experiment_id: 'test-experiment' }),
  );
  cy.interceptOdh(
    'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/experiments',
    {
      path: { namespace: projectId, serviceName: 'dspa' },
    },
    {
      experiments: [buildMockExperimentKF({ experiment_id: 'test-experiment' })],
      total_size: 1,
    },
  );
  cy.interceptK8s(
    PodModel,
    mockPipelinePodK8sResource({
      namespace: projectId,
      name: 'iris-training-pipeline-v4zp7-2757091352',
    }),
  );

  cy.interceptK8s(
    {
      model: PodModel,
      path: 'log',
      name: 'iris-training-pipeline-v4zp7-2757091352',
      ns: projectId,
      queryParams: {
        container: 'step-main',
        tailLines: '500',
      },
    },
    mockPodLogs({
      namespace: projectId,
      podName: 'iris-training-pipeline-v4zp7-2757091352',
      containerName: 'step-main',
    }),
  ).as('logsLoaded');
};

describe('Pipeline topology', () => {
  describe('Pipeline details', () => {
    beforeEach(() => {
      initIntercepts();
      pipelineDetails.visit(projectId, mockVersion.pipeline_id, mockVersion.pipeline_version_id);
    });
    describe('Navigation', () => {
      it('renders the project navigator link', () => {
        pipelineDetails.findProjectNavigatorLink().should('exist');
      });

      it('Test pipeline details create run navigation', () => {
        pipelineDetails.selectActionDropdownItem('Create run');
        verifyRelativeURL(`/develop-train/pipelines/runs/${projectId}/runs/create`);
      });

      it('navigates to "Schedule run" page on "Schedule run" click', () => {
        pipelineDetails.selectActionDropdownItem('Create schedule');
        verifyRelativeURL(`/develop-train/pipelines/runs/${projectId}/schedules/create`);
      });

      it('Test pipeline details view runs navigation', () => {
        pipelineDetails.selectActionDropdownItem('View runs');
        verifyRelativeURL(
          `/develop-train/pipelines/runs/${projectId}/runs/active?pipeline_version=${mockVersion.pipeline_version_id}`,
        );
      });

      it('navigates to "Schedules" on "View schedules" click', () => {
        pipelineDetails.selectActionDropdownItem('View schedules');
        verifyRelativeURL(
          `/develop-train/pipelines/runs/${projectId}/schedules?pipeline_version=${mockVersion.pipeline_version_id}`,
        );
      });
    });

    it('validate clicking on node will open a drawer from right with data.', () => {
      pipelineDetails.findTaskNode('create-dataset').click();
      const taskDrawer = pipelineDetails.getTaskDrawer();
      taskDrawer.shouldHaveTaskName('create-dataset ');
      taskDrawer.findInputArtifacts().should('not.exist');
      taskDrawer.findOutputParameters().should('not.exist');
      taskDrawer.findOutputArtifacts().should('exist');
      taskDrawer.findCommandCodeBlock().should('not.be.empty');
      taskDrawer.findArgumentCodeBlock().should('not.be.empty');
      taskDrawer.findTaskImage().should('have.text', 'Imagequay.io/hukhan/iris-base:1');
      taskDrawer.findCloseDrawerButton().click();
      taskDrawer.find().should('not.exist');
    });

    it('moves focus to task details and back when opened from the keyboard', () => {
      pipelineDetails.findTaskButton('create-dataset').focus();
      cy.press(Cypress.Keyboard.Keys.ENTER);
      pipelineDetails.findDrawerTaskTitle().should('be.focused');
      pipelineDetails.findDrawerCloseButton().click();
      pipelineDetails.findTaskButton('create-dataset').should('be.focused');
    });

    it('delete pipeline version from action dropdown', () => {
      pipelineDetails.selectActionDropdownItem('Delete pipeline version');
      deleteModal.shouldBeOpen();
      deleteModal.findInput().type(mockVersion.display_name);
      cy.interceptOdh(
        'DELETE /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/pipelines/:pipelineId/versions/:pipelineVersionId',
        {
          path: {
            namespace: projectId,
            serviceName: 'dspa',
            pipelineId: mockPipeline.pipeline_id,
            pipelineVersionId: mockVersion.pipeline_version_id,
          },
        },
        {},
      ).as('deletePipelineVersion');

      deleteModal.findSubmitButton().click();
      cy.wait('@deletePipelineVersion');
    });

    it('page details are updated when a new pipeline version is selected', () => {
      cy.interceptOdh(
        'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/pipelines/:pipelineId/versions/:pipelineVersionId',
        {
          path: {
            namespace: projectId,
            serviceName: 'dspa',
            pipelineId: mockPipeline.pipeline_id,
            pipelineVersionId: mockVersion2.pipeline_version_id,
          },
        },
        mockVersion2,
      );
      pipelineDetails.selectPipelineVersionByName(mockVersion2.display_name);
      pipelineDetails.findPageTitle().should('have.text', 'test-version-2');
      verifyRelativeURL(
        `/develop-train/pipelines/definitions/${projectId}/${mockPipeline.pipeline_id}/${mockVersion2.pipeline_version_id}/view`,
      );
    });

    it('page details are updated after uploading a new version', () => {
      cy.interceptOdh(
        'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/pipelines/:pipelineId/versions/:pipelineVersionId',
        {
          path: {
            namespace: projectId,
            serviceName: 'dspa',
            pipelineId: mockPipeline.pipeline_id,
            pipelineVersionId: mockVersion2.pipeline_version_id,
          },
        },
        mockVersion2,
      );
      pipelineDetails.findPageTitle().should('have.text', 'test-version-name');
      pipelineDetails.selectActionDropdownItem('Upload new version');
      pipelineVersionImportModal.findImportPipelineRadio().check();
      pipelineVersionImportModal.findPipelineUrlInput().type('https://example.com/pipeline.yaml');
      cy.interceptOdh(
        'POST /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/pipelines/:pipelineId/versions',
        {
          path: { namespace: projectId, serviceName: 'dspa', pipelineId: mockPipeline.pipeline_id },
        },
        mockVersion2,
      ).as('uploadNewPipelineVersion');

      pipelineVersionImportModal.submit();
      verifyRelativeURL(
        `/develop-train/pipelines/definitions/${projectId}/${mockPipeline.pipeline_id}/${mockVersion2.pipeline_version_id}/view`,
      );
      cy.wait('@uploadNewPipelineVersion').then((interception) => {
        expect(interception.request.body).to.containSubset({
          pipeline_id: 'test-pipeline',
          description: '',
          package_url: { pipeline_url: 'https://example.com/pipeline.yaml' },
        });
      });
      pipelineDetails.findPageTitle().should('have.text', 'test-version-2');
    });

    it('validate for Yaml tab in pipeline details tab', () => {
      pipelineDetails.findYamlTab().click();
      const pipelineDashboardCodeEditor = pipelineDetails.getPipelineDashboardCodeEditor();
      pipelineDashboardCodeEditor.findInput().should('not.be.empty');
    });
  });

  describe('Pipeline group keyboard interaction', () => {
    it('opens the collapsed group task popover from the keyboard', () => {
      initIntercepts(mockGroupedVersion);
      pipelineDetails.visit(
        projectId,
        mockPipeline.pipeline_id,
        mockGroupedVersion.pipeline_version_id,
      );

      pipelineDetails.findGroupButton('for-loop-2').focus();
      cy.press(Cypress.Keyboard.Keys.ENTER);
      pipelineDetails.findGroupButton('for-loop-2').should('have.attr', 'aria-expanded', 'true');
      cy.press(Cypress.Keyboard.Keys.ESC);
      pipelineDetails.findGroupButton('for-loop-2').should('have.attr', 'aria-expanded', 'false');
    });

    it('focuses the drawer for a task selected from a collapsed group', () => {
      initIntercepts(mockGroupedVersion);
      pipelineDetails.visit(
        projectId,
        mockPipeline.pipeline_id,
        mockGroupedVersion.pipeline_version_id,
      );

      pipelineDetails.findGroupButton('for-loop-2').focus();
      cy.press(Cypress.Keyboard.Keys.ENTER);
      pipelineDetails.findGroupTask('simple-task').focus();
      cy.press(Cypress.Keyboard.Keys.ENTER);
      pipelineDetails.findGroupTask('simple-task').should('not.exist');
      // PatternFly may return focus to the group's trigger as the popover closes.
      pipelineDetails.findGroupButton('for-loop-2').focus();
      pipelineDetails.findDrawerTaskTitle().should('be.focused');
      pipelineDetails.findDrawerCloseButton().click();
      pipelineDetails.findGroupButton('for-loop-2').should('be.focused');
    });

    it('focuses the open drawer when the same collapsed-group task is selected again', () => {
      initIntercepts(mockGroupedVersion);
      pipelineDetails.visit(
        projectId,
        mockPipeline.pipeline_id,
        mockGroupedVersion.pipeline_version_id,
      );

      pipelineDetails.findGroupButton('for-loop-2').focus();
      cy.press(Cypress.Keyboard.Keys.ENTER);
      pipelineDetails.findGroupTask('simple-task').focus();
      cy.press(Cypress.Keyboard.Keys.ENTER);
      pipelineDetails.findDrawerTaskTitle().should('be.focused');

      pipelineDetails.findGroupButton('for-loop-2').focus();
      cy.press(Cypress.Keyboard.Keys.ENTER);
      pipelineDetails.findGroupTask('simple-task').focus();
      cy.press(Cypress.Keyboard.Keys.ENTER);
      pipelineDetails.findDrawerTaskTitle().should('be.focused');
    });

    it('keeps focus on the group toggle after leaving a selected task', () => {
      initIntercepts(mockGroupedVersion);
      pipelineDetails.visit(
        projectId,
        mockPipeline.pipeline_id,
        mockGroupedVersion.pipeline_version_id,
      );

      afterNextFocusEffect(() => {
        pipelineDetails.findGroupButton('for-loop-2').focus();
        cy.press(Cypress.Keyboard.Keys.ENTER);
        pipelineDetails.findGroupTask('simple-task').focus();
        cy.press(Cypress.Keyboard.Keys.ENTER);
        pipelineDetails.findGroupTask('simple-task').should('not.exist');
        pipelineDetails.findGroupToggle('for-loop-2').focus();
      });
      pipelineDetails.findGroupToggle('for-loop-2').should('be.focused');
    });

    it('opens group details from the collapsed-group popover', () => {
      initIntercepts(mockGroupedVersion);
      pipelineDetails.visit(
        projectId,
        mockPipeline.pipeline_id,
        mockGroupedVersion.pipeline_version_id,
      );

      pipelineDetails.findGroupButton('for-loop-2').focus();
      cy.press(Cypress.Keyboard.Keys.ENTER);
      pipelineDetails.findGroupDetails('for-loop-2').focus();
      pipelineDetails
        .findGroupDetails('for-loop-2')
        .should('have.attr', 'aria-label', 'View group details for for-loop-2');
      cy.press(Cypress.Keyboard.Keys.ENTER);
      pipelineDetails.findDrawerTaskTitle().should('be.focused');
      pipelineDetails.findDrawerCloseButton().click();
      pipelineDetails.findGroupButton('for-loop-2').should('be.focused');
    });

    it('focuses group details after pointer-selecting the same group', () => {
      initIntercepts(mockGroupedVersion);
      pipelineDetails.visit(
        projectId,
        mockPipeline.pipeline_id,
        mockGroupedVersion.pipeline_version_id,
      );

      pipelineDetails.findGroupToggle('for-loop-2').focus();
      cy.press(Cypress.Keyboard.Keys.ENTER);
      pipelineDetails.findGroupToggle('for-loop-2').blur();
      // The expanded group body is SVG and can be selected with a pointer outside the buttons.
      pipelineDetails.findGroupNode('for-loop-2').click('left');
      pipelineDetails.findDrawerTaskTitle().should('exist');
      pipelineDetails.findGroupToggle('for-loop-2').focus();
      cy.press(Cypress.Keyboard.Keys.ENTER);
      pipelineDetails.findGroupButton('for-loop-2').should('have.attr', 'aria-expanded', 'false');
      pipelineDetails.findGroupButton('for-loop-2').focus();
      cy.press(Cypress.Keyboard.Keys.ENTER);
      pipelineDetails.findGroupButton('for-loop-2').should('have.attr', 'aria-expanded', 'true');
      pipelineDetails.findGroupDetails('for-loop-2').focus();
      cy.press(Cypress.Keyboard.Keys.ENTER);
      pipelineDetails.findDrawerTaskTitle().should('be.focused');
    });

    it('opens expanded group details directly from the keyboard', () => {
      initIntercepts(mockGroupedVersion);
      pipelineDetails.visit(
        projectId,
        mockPipeline.pipeline_id,
        mockGroupedVersion.pipeline_version_id,
      );

      pipelineDetails.findGroupToggle('for-loop-2').focus();
      cy.press(Cypress.Keyboard.Keys.ENTER);
      pipelineDetails.findExpandedGroupDetails('for-loop-2').focus();
      cy.press(Cypress.Keyboard.Keys.ENTER);
      pipelineDetails.findDrawerTaskTitle().should('be.focused');
      pipelineDetails.findDrawerCloseButton().click();
      pipelineDetails.findExpandedGroupDetails('for-loop-2').should('be.focused');
      pipelineDetails.findTaskButton('simple-task').should('exist');
    });

    it('keeps expanded group child tab order aligned with visual order', () => {
      initIntercepts(mockNonAlphabeticalGroupedVersion);
      pipelineDetails.visit(
        projectId,
        mockPipeline.pipeline_id,
        mockNonAlphabeticalGroupedVersion.pipeline_version_id,
      );

      pipelineDetails.findGroupToggle('for-loop-2').focus();
      cy.press(Cypress.Keyboard.Keys.ENTER);
      pipelineDetails.findTaskButton('z-first').should('exist');
      pipelineDetails.findSvgTabStops().should('not.exist');

      pipelineDetails.findGraphButtons().then(($buttons) => {
        const buttonIds = [...$buttons].map((button) => button.dataset.pipelineNodeId);
        const firstChildIndex = buttonIds.indexOf('z-first');
        const secondChildIndex = buttonIds.indexOf('a-second');
        const childButtonOrder = buttonIds.filter((id) => id === 'z-first' || id === 'a-second');
        expect(childButtonOrder).to.deep.equal(['z-first', 'a-second']);
        expect(firstChildIndex).to.be.greaterThan(0);
        expect(secondChildIndex).to.be.greaterThan(firstChildIndex);

        cy.wrap($buttons[firstChildIndex - 1]).focus();
        cy.press(Cypress.Keyboard.Keys.TAB);
        pipelineDetails
          .findFocusedGraphButton()
          .should('have.attr', 'data-pipeline-node-id', 'z-first');

        cy.wrap($buttons[secondChildIndex - 1]).focus();
        cy.press(Cypress.Keyboard.Keys.TAB);
        pipelineDetails
          .findFocusedGraphButton()
          .should('have.attr', 'data-pipeline-node-id', 'a-second');
      });
    });

    it('uses PatternFly collapse behavior from the keyboard accessible control', () => {
      initIntercepts(mockGroupedVersion);
      pipelineDetails.visit(
        projectId,
        mockPipeline.pipeline_id,
        mockGroupedVersion.pipeline_version_id,
      );

      pipelineDetails.findGroupToggle('for-loop-2').focus();
      cy.press(Cypress.Keyboard.Keys.ENTER);
      pipelineDetails
        .findGroupToggle('for-loop-2')
        .should('have.attr', 'aria-expanded', 'true')
        .and('be.focused');
      pipelineDetails.findTaskButton('simple-task').should('exist');

      cy.press(Cypress.Keyboard.Keys.ENTER);
      pipelineDetails
        .findGroupToggle('for-loop-2')
        .should('have.attr', 'aria-expanded', 'false')
        .and('be.focused');
      pipelineDetails.findTaskButton('simple-task').should('not.exist');
    });

    it('keeps the expanded group toggle aligned with its SVG action for a long label', () => {
      initIntercepts(mockLongNamedGroupedVersion);
      pipelineDetails.visit(
        projectId,
        mockPipeline.pipeline_id,
        mockLongNamedGroupedVersion.pipeline_version_id,
      );

      pipelineDetails.findGroupToggle(longGroupName).focus();
      cy.press(Cypress.Keyboard.Keys.ENTER);
      pipelineDetails.findTaskButton('create-features').should('exist');
      const assertToggleAlignment = () => {
        pipelineDetails.findGroupActionIcon(longGroupName).should('have.length', 1);
        pipelineDetails.findGroupToggle(longGroupName).then(($toggle) => {
          pipelineDetails.findGroupActionIcon(longGroupName).then(($action) => {
            const toggle = $toggle[0].getBoundingClientRect();
            const action = $action[0].getBoundingClientRect();
            expect(
              Math.min(toggle.right, action.right) - Math.max(toggle.left, action.left),
            ).to.be.greaterThan(0);
            expect(
              Math.min(toggle.bottom, action.bottom) - Math.max(toggle.top, action.top),
            ).to.be.greaterThan(0);
          });
        });
      };
      assertToggleAlignment();
      for (let i = 0; i < 5; i++) {
        pipelineDetails.findZoomOutButton().click();
      }
      pipelineDetails.findGroupToggle(longGroupName).focus();
      assertToggleAlignment();
    });

    it('shows the expanded group action icon on hover at low zoom', () => {
      initIntercepts(mockLongNamedGroupedVersion);
      pipelineDetails.visit(
        projectId,
        mockPipeline.pipeline_id,
        mockLongNamedGroupedVersion.pipeline_version_id,
      );

      pipelineDetails.findGroupToggle(longGroupName).focus();
      cy.press(Cypress.Keyboard.Keys.ENTER);
      for (let i = 0; i < 5; i++) {
        pipelineDetails.findZoomOutButton().click();
      }

      pipelineDetails.findExpandedGroupHoverSurface().trigger('mouseenter', { force: true });
      pipelineDetails.findGroupActionIcon(longGroupName).should('be.visible');
    });

    it('keeps the expanded group label out of keyboard navigation', () => {
      initIntercepts(mockGroupedVersion);
      pipelineDetails.visit(
        projectId,
        mockPipeline.pipeline_id,
        mockGroupedVersion.pipeline_version_id,
      );

      pipelineDetails.findGroupToggle('for-loop-2').focus();
      cy.press(Cypress.Keyboard.Keys.ENTER);
      pipelineDetails
        .findGroupLabelText('for-loop-2')
        .should('have.attr', 'tabindex', '-1')
        .and('have.attr', 'aria-hidden', 'true');
    });
  });

  describe('Pipeline group pointer interaction', () => {
    it('collapses an expanded group by clicking its SVG action icon', () => {
      initIntercepts(mockGroupedVersion);
      pipelineDetails.visit(
        projectId,
        mockPipeline.pipeline_id,
        mockGroupedVersion.pipeline_version_id,
      );

      pipelineDetails.findGroupToggle('for-loop-2').focus();
      cy.press(Cypress.Keyboard.Keys.ENTER);
      pipelineDetails.findGroupToggle('for-loop-2').should('have.attr', 'aria-expanded', 'true');
      // Remove keyboard-triggered hover before clicking the SVG from outside the group.
      pipelineDetails.findGroupToggle('for-loop-2').blur();
      pipelineDetails.findGroupActionIcon('for-loop-2').click();
      pipelineDetails.findGroupButton('for-loop-2').should('have.attr', 'aria-expanded', 'false');
    });

    it('shows the child-task preview when hovering over a collapsed group', () => {
      initIntercepts(mockGroupedVersion);
      pipelineDetails.visit(
        projectId,
        mockPipeline.pipeline_id,
        mockGroupedVersion.pipeline_version_id,
      );

      pipelineDetails.findGroupHoverSurface('for-loop-2').trigger('mouseenter');
      pipelineDetails.findGroupPreviewTask('simple-task').should('be.visible');
    });

    it('opens collapsed group details when the group is clicked', () => {
      initIntercepts(mockGroupedVersion);
      pipelineDetails.visit(
        projectId,
        mockPipeline.pipeline_id,
        mockGroupedVersion.pipeline_version_id,
      );

      pipelineDetails.findGroupNode('for-loop-2').click('center');
      pipelineDetails.findDrawerTaskTitle().should('exist');
    });

    it('selects and collapses an expanded group through its SVG label and action icon', () => {
      initIntercepts(mockGroupedVersion);
      pipelineDetails.visit(
        projectId,
        mockPipeline.pipeline_id,
        mockGroupedVersion.pipeline_version_id,
      );

      pipelineDetails.findGroupToggle('for-loop-2').focus();
      cy.press(Cypress.Keyboard.Keys.ENTER);
      pipelineDetails.findGroupLabelText('for-loop-2').click();
      pipelineDetails.findDrawerTaskTitle().should('exist');
      pipelineDetails.findDrawerCloseButton().click();
      pipelineDetails.findGroupActionIcon('for-loop-2').click();
      pipelineDetails.findGroupToggle('for-loop-2').should('have.attr', 'aria-expanded', 'false');
    });
  });

  describe('Reduced zoom', () => {
    const visitPipelineVersion = (version: typeof mockVersion) => {
      initIntercepts(version);
      pipelineDetails.visit(projectId, mockPipeline.pipeline_id, version.pipeline_version_id);
    };

    // PatternFly's medium-details threshold is 0.5; test well below it to cover both lower levels.
    const zoomOutToLowDetailScale = () => {
      pipelineDetails.zoomOut(5);
      pipelineDetails.shouldHaveGraphScale((scale) => expect(scale).to.be.at.most(0.3));
    };

    it('shows every task heading when a wide pipeline first fits the screen', () => {
      visitPipelineVersion(mockWideVersion);

      pipelineDetails.shouldHaveGraphScale((scale) => expect(scale).to.be.lessThan(0.5));
      wideTaskNames.forEach((name) => {
        pipelineDetails.findTaskLabelText(name).should('have.text', name);
        pipelineDetails.findTaskStatusCircle(name).should('not.exist');
      });
    });

    it('shows collapsed group headings', () => {
      visitPipelineVersion(mockGroupedVersion);
      zoomOutToLowDetailScale();

      pipelineDetails.findCollapsedGroupLabelText('for-loop-2').should('have.text', 'for-loop-2');
    });

    it('keeps an expanded group heading centered on its group', () => {
      visitPipelineVersion(mockGroupedVersion);
      pipelineDetails.findGroupToggle('for-loop-2').focus();
      cy.press(Cypress.Keyboard.Keys.ENTER);
      pipelineDetails.findTaskButton('simple-task').should('exist');
      zoomOutToLowDetailScale();

      pipelineDetails.findGroupLabelText('for-loop-2').should('have.text', 'for-loop-2');
      pipelineDetails
        .findExpandedGroupBackground()
        .should('have.length', 1)
        .then(($group) => {
          const group = $group[0].getBoundingClientRect();
          pipelineDetails.findGroupLabel('for-loop-2').should(($label) => {
            const label = $label[0].getBoundingClientRect();
            const labelCenter = label.left + label.width / 2;
            const groupCenter = group.left + group.width / 2;
            expect(Math.abs(labelCenter - groupCenter)).to.be.at.most(2);
          });
        });
    });

    it('keeps edges attached to the bottom of their source task', () => {
      visitPipelineVersion(mockVersion);
      zoomOutToLowDetailScale();

      pipelineDetails.findTaskPillBackground('create-dataset').then(($pill) => {
        const pillBottom = $pill[0].getBoundingClientRect().bottom;
        pipelineDetails.findEdgePath('create-dataset-normalize-dataset').should(($path) => {
          // The edge starts at the 35-unit node bounds, just below PatternFly's measured pill.
          // Hidden-details anchors start about 10 px lower at this scale.
          expect($path[0].getBoundingClientRect().top - pillBottom).to.be.within(-1, 3);
        });
      });
    });

    it('keeps SVG task headings out of keyboard navigation', () => {
      visitPipelineVersion(mockVersion);
      zoomOutToLowDetailScale();

      pipelineDetails
        .findTaskLabelText('create-dataset')
        .should('have.attr', 'tabindex', '-1')
        .and('have.attr', 'aria-hidden', 'true');
    });

    it('magnifies a hovered task', () => {
      visitPipelineVersion(mockVersion);
      zoomOutToLowDetailScale();

      pipelineDetails.findTaskHoverTarget('create-dataset').trigger('mouseenter');
      pipelineDetails.findTaskNodeScaleGroup('create-dataset').should(($group) => {
        const match = /scale\(([^)]+)\)/.exec($group.attr('transform') ?? '');
        expect(Number(match?.[1])).to.be.greaterThan(1);
      });
    });

    it('shows artifacts as icons', () => {
      visitPipelineVersion(mockVersion);
      zoomOutToLowDetailScale();

      pipelineDetails.findArtifactIcon('iris_dataset (Type: Dataset)').should('exist');
    });
  });

  describe('Pipeline run details', () => {
    it('keeps focus on the group toggle after collapse and a run poll', () => {
      initIntercepts(mockGroupedVersion, mockRunningGroupedRun);
      cy.on('window:before:load', (win) => {
        Object.assign(win, { FAST_POLL_INTERVAL: 3000 });
      });
      pipelineRunDetails.visit(projectId, mockRunningGroupedRun.run_id);
      cy.wait('@getPipelineRun');

      pipelineRunDetails.findGroupToggle('for-loop-2').focus();
      cy.press(Cypress.Keyboard.Keys.ENTER);
      expectNoDrawerFocusTimer(() => {
        pipelineRunDetails.findTaskNode('simple-task').click();
        pipelineRunDetails.findDrawerTaskTitle().should('exist');
        pipelineRunDetails.findGroupToggle('for-loop-2').focus();
        cy.press(Cypress.Keyboard.Keys.ENTER);
        pipelineRunDetails.findTaskButton('simple-task').should('not.exist');
      });
      pipelineRunDetails.findGroupToggle('for-loop-2').should('be.focused');
      expectNoDrawerFocusTimer(() => {
        cy.wait('@getPipelineRun');
        // Let the response commit and effects flush before checking for a new focus timer.
        cy.window().then((win) => {
          cy.wrap(
            new Cypress.Promise<void>((resolve) => {
              win.requestAnimationFrame(() => win.requestAnimationFrame(() => resolve()));
            }),
          );
        });
      });
      pipelineRunDetails.findGroupToggle('for-loop-2').should('be.focused');
    });

    it('tabs directly between accessible task buttons without stopping on SVG labels', () => {
      initIntercepts();
      pipelineRunDetails.visit(projectId, mockRun.run_id);

      pipelineRunDetails
        .findGraphButtons()
        .first()
        .then(($firstButton) => {
          const firstNodeId = $firstButton.attr('data-pipeline-node-id');
          cy.wrap($firstButton).focus();
          cy.press(Cypress.Keyboard.Keys.TAB);
          pipelineRunDetails.findFocusedGraphButton().should(($focusedButton) => {
            expect($focusedButton.attr('data-pipeline-node-id')).not.to.equal(firstNodeId);
          });
        });
    });

    it('does not move focus to the drawer after a pointer selection', () => {
      initIntercepts();
      pipelineRunDetails.visit(projectId, mockRun.run_id);

      expectNoDrawerFocusTimer(() => {
        pipelineRunDetails.findTaskNode('create-dataset').click();
        pipelineRunDetails.findDrawerTaskTitle().should('exist');
      });
      pipelineRunDetails.findDrawerTaskTitle().should('not.be.focused');
    });

    it('does not reclaim focus after the user tabs away from a selected task', () => {
      initIntercepts();
      pipelineRunDetails.visit(projectId, mockRun.run_id);

      pipelineRunDetails
        .findGraphButtons()
        .first()
        .then(($firstButton) => {
          const firstNodeId = $firstButton.attr('data-pipeline-node-id');
          let nodeIdAfterTab: string | undefined;
          cy.wrap($firstButton).focus();
          afterNextFocusEffect(() => {
            cy.press(Cypress.Keyboard.Keys.ENTER);
            cy.press(Cypress.Keyboard.Keys.TAB);
            pipelineRunDetails.findFocusedGraphButton().then(($focusedButton) => {
              nodeIdAfterTab = $focusedButton.attr('data-pipeline-node-id');
              expect(nodeIdAfterTab).not.to.equal(firstNodeId);
            });
          });
          pipelineRunDetails.findFocusedGraphButton().should(($focusedButton) => {
            expect($focusedButton.attr('data-pipeline-node-id')).to.equal(nodeIdAfterTab);
          });
        });
    });

    it('returns focus to the graph step after closing its details', () => {
      initIntercepts();
      pipelineRunDetails.visit(projectId, mockRun.run_id);

      pipelineRunDetails.findTaskButton('create-dataset').focus();
      cy.press(Cypress.Keyboard.Keys.ENTER);
      pipelineRunDetails.findDrawerTaskTitle().should('be.focused');
      pipelineRunDetails.findDrawerCloseButton().click();
      pipelineRunDetails.findTaskButton('create-dataset').should('be.focused');
    });

    it('opens artifact details from the keyboard and returns focus', () => {
      initIntercepts();
      pipelineRunDetails.visit(projectId, mockRun.run_id);

      pipelineRunDetails.findTaskButton('iris_dataset (Type: Dataset)').focus();
      cy.press(Cypress.Keyboard.Keys.SPACE);
      pipelineRunDetails.findDrawerTaskTitle().should('be.focused');
      pipelineRunDetails.findDrawerCloseButton().click();
      pipelineRunDetails.findTaskButton('iris_dataset (Type: Dataset)').should('be.focused');
    });

    it('shows an artifact label on focus and keeps focus through hover', () => {
      initIntercepts();
      pipelineRunDetails.visit(projectId, mockRun.run_id);

      for (let i = 0; i < 8; i++) {
        pipelineRunDetails.findZoomInButton().click();
      }

      pipelineRunDetails.findArtifactIcon('iris_dataset (Type: Dataset)').should('exist');
      pipelineRunDetails.findTaskButton('iris_dataset (Type: Dataset)').focus();
      pipelineRunDetails.findSvgTabStops().should('not.exist');
      pipelineRunDetails.findArtifactIcon('iris_dataset (Type: Dataset)').should('not.exist');
      pipelineRunDetails.findArtifactVisual('iris_dataset (Type: Dataset)').trigger('mouseenter');
      pipelineRunDetails.findSvgTabStops().should('not.exist');
      pipelineRunDetails.findArtifactIcon('iris_dataset (Type: Dataset)').should('not.exist');
      pipelineRunDetails.findTaskButton('iris_dataset (Type: Dataset)').should('be.focused');
    });

    it('preserves graph keyboard order after selecting a step', () => {
      initIntercepts();
      pipelineRunDetails.visit(projectId, mockRun.run_id);

      pipelineRunDetails.findGraphButtons().then(($buttons) => {
        const initialOrder = [...$buttons].map((button) => button.dataset.pipelineNodeId);
        pipelineRunDetails.findTaskNode('create-dataset').click();
        pipelineRunDetails.findDrawerCloseButton().click();
        pipelineRunDetails.findGraphButtons().should(($currentButtons) => {
          expect([...$currentButtons].map((button) => button.dataset.pipelineNodeId)).to.deep.equal(
            initialOrder,
          );
        });
      });
    });

    describe('Navigation', () => {
      beforeEach(() => {
        initIntercepts();
      });

      it('renders the project navigator link', () => {
        pipelineRunDetails.visit(projectId, mockRun.run_id);
        pipelineRunDetails.findProjectNavigatorLink().should('exist');
      });

      it('Test pipeline run duplicate navigation', () => {
        pipelineRunDetails.visit(projectId, mockRun.run_id);
        pipelineRunDetails.selectActionDropdownItem('Duplicate');
        verifyRelativeURL(
          `/develop-train/pipelines/runs/${projectId}/runs/duplicate/${mockRun.run_id}`,
        );
      });

      it('Test pipeline recurring run duplicate navigation', () => {
        pipelineRecurringRunDetails.visit(projectId, mockRecurringRun.recurring_run_id);
        pipelineRecurringRunDetails.selectActionDropdownItem('Duplicate');
        verifyRelativeURL(
          `/develop-train/pipelines/runs/${projectId}/schedules/duplicate/${mockRecurringRun.recurring_run_id}`,
        );
      });

      it('Test pipeline recurring run delete navigation', () => {
        pipelineRecurringRunDetails.visit(projectId, mockRecurringRun.recurring_run_id);
        pipelineRecurringRunDetails.selectActionDropdownItem('Delete');
        deleteModal.shouldBeOpen();
        deleteModal.findInput().type(mockPipeline.display_name);

        cy.interceptOdh(
          'DELETE /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/recurringruns/:recurringRunId',
          {
            path: {
              namespace: projectId,
              serviceName: 'dspa',
              recurringRunId: mockPipeline.pipeline_id,
            },
          },
          {},
        ).as('deletePipelineRecurringRun');

        deleteModal.findSubmitButton().click();
        cy.wait('@deletePipelineRecurringRun');
      });

      it('Test pipeline recurring run details project navigation', () => {
        pipelineRecurringRunDetails.visit(projectId, mockRecurringRun.recurring_run_id);

        pipelineRecurringRunDetails.findDetailsTab().click();
        pipelineRecurringRunDetails.findDetailItem('Project').findValue().find('a').click();
        verifyRelativeURL(`/projects/${projectId}`);
      });

      it('Test pipeline recurring run details pipeline version navigation', () => {
        pipelineRecurringRunDetails.visit(projectId, mockRecurringRun.recurring_run_id);

        pipelineRecurringRunDetails.findDetailsTab().click();
        pipelineRecurringRunDetails
          .findDetailItem('Pipeline version')
          .findValue()
          .find('a')
          .click();
        verifyRelativeURL(
          `/develop-train/pipelines/definitions/${projectId}/${
            mockRecurringRun.pipeline_version_reference.pipeline_id
          }/${mockRecurringRun.pipeline_version_reference.pipeline_version_id ?? ''}/view`,
        );
      });
    });

    describe('Retry action', () => {
      const failedRunId = 'failed-run-id';
      const failedRunName = 'Failed pipeline run';
      const mockFailedRun = buildMockRunKF({
        display_name: failedRunName,
        run_id: failedRunId,
        state: RuntimeStateKF.FAILED,
        pipeline_version_reference: {
          pipeline_id: mockPipeline.pipeline_id,
          pipeline_version_id: mockVersion.pipeline_version_id,
        },
      });

      beforeEach(() => {
        initIntercepts();
        cy.interceptOdh(
          'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/runs/:runId',
          { path: { namespace: projectId, serviceName: 'dspa', runId: failedRunId } },
          mockFailedRun,
        );
      });

      it('shows success notification after retrying a failed run', () => {
        pipelineRunDetails.mockRetryRun(failedRunId, projectId);
        pipelineRunDetails.visit(projectId, failedRunId);
        pipelineRunDetails.selectActionDropdownItem('Retry');

        toastNotifications
          .findToastNotification(0)
          .should('contain.text', `${failedRunName} pipeline run retried successfully`);
      });

      it('shows error notification when retry fails', () => {
        cy.interceptOdh(
          'POST /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/runs/:runId',
          { path: { namespace: projectId, serviceName: 'dspa', runId: `${failedRunId}:retry` } },
          (req) => {
            req.reply({
              statusCode: 200,
              body: {
                error: 'Internal server error',
                code: 500,
                message: 'Internal server error',
              },
            });
          },
        );
        pipelineRunDetails.visit(projectId, failedRunId);
        pipelineRunDetails.selectActionDropdownItem('Retry');

        toastNotifications
          .findToastNotification(0)
          .should('contain.text', `Unable to retry ${failedRunName} pipeline run`);
      });
    });

    it('Test pipeline recurring run tab parameters', () => {
      initIntercepts();

      pipelineRecurringRunDetails.visit(projectId, mockRecurringRun.recurring_run_id);
      pipelineRecurringRunDetails.findDetailsTab().click();
      pipelineRecurringRunDetails.findInputParameterTab().click();
      pipelineRecurringRunDetails.findDetailItem('min_max_scaler').findValue().contains('False');
      pipelineRecurringRunDetails.findDetailItem('neighbors').findValue().contains('0');
    });

    it('Test pipeline recurring run tab details', () => {
      initIntercepts();

      pipelineRecurringRunDetails.visit(projectId, mockRecurringRun.recurring_run_id);

      pipelineRecurringRunDetails.findDetailsTab().click();
      pipelineRecurringRunDetails
        .findDetailItem('Name')
        .findValue()
        .contains(mockRecurringRun.display_name);
      pipelineRecurringRunDetails.findDetailItem('Project').findValue().contains('Test Project');
      pipelineRecurringRunDetails
        .findDetailItem('Run ID')
        .findValue()
        .contains(mockRecurringRun.display_name);
      pipelineRecurringRunDetails
        .findDetailItem('Pipeline version')
        .findValue()
        .contains('test-version-name');
      pipelineRecurringRunDetails.findDetailItem('Pipeline').findValue().contains('test-pipeline');
      pipelineRecurringRunDetails
        .findDetailItem('Workflow name')
        .findValue()
        .contains('test-pipeline');
      pipelineRecurringRunDetails
        .findDetailItem('Created')
        .findValue()
        .contains('February 8, 2024');
      pipelineRecurringRunDetails.findDetailItem('Run trigger enabled').findValue().contains('Yes');
      pipelineRecurringRunDetails.findDetailItem('Trigger').findValue().contains('Every 1 minute');
    });

    it('Ensure that clicking on a node will open a right-side drawer', () => {
      initIntercepts();

      pipelineRecurringRunDetails.visit(projectId, mockRecurringRun.recurring_run_id);

      pipelineDetails.findTaskNode('create-dataset').click();
      const taskDrawer = pipelineDetails.getTaskDrawer();
      taskDrawer.shouldHaveTaskName('create-dataset ');
      taskDrawer.findInputArtifacts().should('not.exist');
      taskDrawer.findOutputParameters().should('not.exist');
      taskDrawer.findOutputArtifacts().should('exist');
      taskDrawer.findCommandCodeBlock().should('not.be.empty');
      taskDrawer.findArgumentCodeBlock().should('not.be.empty');
      taskDrawer.findTaskImage().should('have.text', 'Imagequay.io/hukhan/iris-base:1');
      taskDrawer.findCloseDrawerButton().click();
      taskDrawer.find().should('not.exist');
    });

    it('moves focus to task details and back when opened from the keyboard', () => {
      initIntercepts();
      pipelineRecurringRunDetails.visit(projectId, mockRecurringRun.recurring_run_id);

      pipelineRecurringRunDetails.findTaskButton('create-dataset').focus();
      cy.press(Cypress.Keyboard.Keys.ENTER);
      pipelineRecurringRunDetails.findDrawerTaskTitle().should('be.focused');
      pipelineRecurringRunDetails.findDrawerCloseButton().click();
      pipelineRecurringRunDetails.findTaskButton('create-dataset').should('be.focused');
    });

    it('Test pipeline triggered run tab details', () => {
      initIntercepts();

      pipelineRunDetails.visit(projectId, mockRun.run_id);

      pipelineRecurringRunDetails.findPipelineSpecTab();
      pipelineRunDetails.findDetailsTab().click();
      pipelineRunDetails.findDetailItem('Name').findValue().contains(mockRecurringRun.display_name);
      pipelineRunDetails
        .findDetailItem('Pipeline version')
        .findValue()
        .contains('test-version-name');
      pipelineRunDetails.findDetailItem('Pipeline').findValue().contains('test-pipeline');
      pipelineRunDetails.findDetailItem('Project').findValue().contains('Test Project');
      pipelineRunDetails
        .findDetailItem('Run ID')
        .findValue()
        .contains(mockRecurringRun.display_name);
      pipelineRunDetails.findDetailItem('Workflow name').findValue().contains('test-pipeline');
      pipelineRunDetails
        .findDetailItem('Started')
        .findValue()
        .contains('Friday, March 15, 2024 at 5:59:36 PM UTC');
      pipelineRunDetails
        .findDetailItem('Finished')
        .findValue()
        .contains('Friday, March 15, 2024 at 6:00:25 PM UTC');
      pipelineRunDetails.findDetailItem('Duration').findValue().contains('49 seconds');
    });

    it('Test pipeline triggered run tab parameters', () => {
      initIntercepts();
      pipelineRunDetails.visit(projectId, mockRun.run_id);
      pipelineRunDetails.findInputParameterTab().click();
      pipelineRunDetails.findDetailItem('min_max_scaler').findValue().contains('False');
      pipelineRunDetails.findDetailItem('neighbors').findValue().contains('1');
      pipelineRecurringRunDetails
        .findDetailItem('standard_scaler')
        .shouldHaveCodeEditorValue('test-1');
    });

    it('Test pipeline triggered run YAML output', () => {
      initIntercepts();
      pipelineRunDetails.visit(projectId, mockRun.run_id);

      pipelineRunDetails.findPipelineSpecTab().click();
      pipelineRunDetails.findYamlOutput().click();
      const pipelineDashboardCodeEditor = pipelineDetails.getPipelineDashboardCodeEditor();
      pipelineDashboardCodeEditor.findInput().should('not.be.empty');
    });
  });

  describe('Pipeline recurring run details', () => {
    const mockDisabledRecurringRun = { ...mockRecurringRun, status: RecurringRunStatus.DISABLED };

    beforeEach(() => {
      initIntercepts();
    });

    it('renders the project navigator link', () => {
      pipelineRecurringRunDetails.visit(projectId, mockRecurringRun.recurring_run_id);
      pipelineRecurringRunDetails.findProjectNavigatorLink().should('exist');
    });

    it('disables recurring run from action dropdown', () => {
      pipelineRecurringRunDetails.mockDisableRecurringRun(mockRecurringRun, projectId);
      pipelineRecurringRunDetails.visit(projectId, mockRecurringRun.recurring_run_id);

      pipelineRecurringRunDetails.selectActionDropdownItem('Disable');

      pipelineRecurringRunDetails.findActionsDropdown().click();
      cy.get('[id="dashboard-page-main"]')
        .findByRole('menuitem', { name: 'Enable' })
        .should('be.visible');
    });

    it('enables recurring run from action dropdown', () => {
      cy.interceptOdh(
        'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/recurringruns/:recurringRunId',
        {
          path: {
            namespace: projectId,
            serviceName: 'dspa',
            recurringRunId: mockDisabledRecurringRun.recurring_run_id,
          },
        },
        mockDisabledRecurringRun,
      );
      pipelineRecurringRunDetails.mockEnableRecurringRun(mockDisabledRecurringRun, projectId);
      pipelineRecurringRunDetails.visit(projectId, mockRecurringRun.recurring_run_id);

      pipelineRecurringRunDetails.selectActionDropdownItem('Enable');

      pipelineRecurringRunDetails.findActionsDropdown().click();
      cy.get('[id="dashboard-page-main"]')
        .findByRole('menuitem', { name: 'Disable' })
        .should('be.visible');
    });
  });

  describe('Pipeline run Input/Output', () => {
    beforeEach(() => {
      initIntercepts();
      pipelineRunDetails.visit(projectId, mockRun.run_id);
    });

    it('Test with input/output artifacts', () => {
      pipelineRunDetails.findTaskNode('create-dataset').click();
      const rightDrawer = pipelineRunDetails.findRightDrawer();
      rightDrawer.findRightDrawerInputOutputTab().should('be.visible');
      rightDrawer.findRightDrawerInputOutputTab().click();
      pipelineDetails.findRunTaskRightDrawer();
      pipelineRunDetails
        .findOutputArtifacts()
        .should('contain', 'Output artifacts')
        .should('contain', 'iris_dataset');

      pipelineRunDetails.findTaskNode('normalize-dataset').click();
      rightDrawer.findRightDrawerInputOutputTab().should('be.visible');
      pipelineDetails.findRunTaskRightDrawer();
      pipelineRunDetails
        .findInputArtifacts()
        .should('contain', 'Input artifacts')
        .should('contain', 'input_iris_dataset');
    });
  });

  describe('Pipeline run Details', () => {
    beforeEach(() => {
      initIntercepts();
      pipelineRunDetails.visit(projectId, mockRun.run_id);
    });

    it('Test with the details', () => {
      pipelineRunDetails.findTaskNode('create-dataset').click();
      const rightDrawer = pipelineRunDetails.findRightDrawer();
      rightDrawer.findRightDrawerDetailsTab().should('be.visible');
      rightDrawer.findRightDrawerDetailsTab().click();
      rightDrawer
        .findRightDrawerDetailItem('Task ID')
        .findValue()
        .should('contain', 'task.create-dataset');

      pipelineRunDetails.findTaskNode('normalize-dataset').click();
      pipelineRunDetails.findRightDrawer().findRightDrawerDetailsTab().should('be.visible');
      rightDrawer
        .findRightDrawerDetailItem('Task ID')
        .findValue()
        .should('contain', 'task.normalize-dataset');
    });
  });

  describe('Pipeline run volume mounts', () => {
    beforeEach(() => {
      initIntercepts();
      pipelineRunDetails.visit(projectId, mockRun.run_id);
    });

    it('Test node with no volume mounts', () => {
      pipelineRunDetails.findTaskNode('create-dataset').click();
      const rightDrawer = pipelineRunDetails.findRightDrawer();
      rightDrawer.findRightDrawerVolumesTab().should('be.visible');
      rightDrawer.findRightDrawerVolumesTab().should('be.disabled');
    });

    it('Test node with volume mounts', () => {
      pipelineRunDetails.findTaskNode('normalize-dataset').click();
      const rightDrawer = pipelineRunDetails.findRightDrawer();
      rightDrawer.findRightDrawerVolumesTab().should('be.visible');
      rightDrawer.findRightDrawerVolumesTab().click();
      rightDrawer
        .findRightDrawerDetailItem('/data/1')
        .findValue()
        .should('contain', 'create-dataset');
      // Close the side drawer to uncover the 'train-model' node
      pipelineRunDetails.findTaskNode('normalize-dataset').click();
      pipelineRunDetails.findTaskNode('train-model').click();
      rightDrawer.findRightDrawerVolumesTab().click();
      rightDrawer
        .findRightDrawerDetailItem('/data/2')
        .findValue()
        .should('contain', 'normalize-dataset');
    });
  });

  describe('Pipelines logs', () => {
    const navigateToLogsTab = () => {
      pipelineRunDetails.visit(projectId, mockRun.run_id);
      pipelineRunDetails.findTaskNode('create-dataset').click();
      const rightDrawer = pipelineRunDetails.findRightDrawer();
      rightDrawer.findRightDrawerDetailsTab().should('be.visible');
      rightDrawer.findRightDrawerLogsTab().should('be.visible');
      rightDrawer.findRightDrawerLogsTab().click();
    };

    beforeEach(() => {
      initIntercepts();
    });

    it('test cached logs', () => {
      initMlmdIntercepts(projectId);
      navigateToLogsTab();
      pipelineRunDetails.findLogsCachedAlert().should('be.visible');
    });

    it('test logs paused while loading', () => {
      cy.interceptK8s(
        PodModel,
        mockPipelinePodK8sResource({
          namespace: projectId,
          name: 'iris-training-pipeline-v4zp7-2757091352',
          isPending: true,
        }),
      ).as('podLoading');
      navigateToLogsTab();

      pipelineRunDetails
        .findLogs()
        .contains(
          'sample log for namespace test-project, pod name iris-training-pipeline-v4zp7-2757091352 and for step step-main',
        );
      cy.wait('@podLoading');

      cy.interceptK8s(
        PodModel,
        mockPipelinePodK8sResource({
          namespace: projectId,
          name: 'iris-training-pipeline-v4zp7-2757091352',
          isPending: false,
        }),
      ).as('podTerminated');

      cy.wait('@podTerminated');

      pipelineRunDetails.findLogsPauseButton().should('not.exist');
    });

    it('test whether the logs load in Logs tab', () => {
      navigateToLogsTab();

      pipelineRunDetails.findLogsSuccessAlert().should('be.visible');

      pipelineRunDetails
        .findLogs()
        .should('be.visible')
        .contains(
          'sample log for namespace test-project, pod name iris-training-pipeline-v4zp7-2757091352 and for step step-main',
        )
        .and(($el) => {
          expect($el.width()).to.be.greaterThan(0);
          expect($el.height()).to.be.greaterThan(0);
        });

      // test whether single step logs download dropdown item is enabled when logs are available
      pipelineRunDetails.findDownloadStepsToggle().click();
      pipelineRunDetails.findCurrentStepLogs().should('not.be.disabled');
      pipelineRunDetails.findDownloadStepsToggle().click();
      pipelineRunDetails.findCurrentStepLogs().should('not.exist');
      // test whether the raw logs dropdown item is enabled when logs are available
      pipelineRunDetails.findLogsKebabToggle().click();
      pipelineRunDetails.findRawLogs().should('not.be.disabled');
      pipelineRunDetails.findLogsKebabToggle().click();
      pipelineRunDetails.findRawLogs().should('not.exist');
    });

    it('test logs of another step', () => {
      navigateToLogsTab();

      pipelineRunDetails.findLogsSuccessAlert().should('be.visible');

      pipelineRunDetails.findStepSelect().should('not.be.disabled');
      pipelineRunDetails.selectStepByName('step-copy-artifacts');
      pipelineRunDetails.findLogs().contains('No logs available');
      // test whether single step logs download dropdown item is disabled when logs are not available
      pipelineRunDetails.findDownloadStepsToggle().click();
      pipelineRunDetails.findCurrentStepLogs().should('not.be.enabled');
      pipelineRunDetails.findDownloadStepsToggle().click();
      // test whether the raw logs dropdown item is disabled when logs are not available
      pipelineRunDetails.findLogsKebabToggle().click();
      pipelineRunDetails.findRawLogs().should('not.be.enabled');
      pipelineRunDetails.findLogsKebabToggle().click();
    });

    it('should handle log retrieval errors (404, 500)', () => {
      const mockPod = () =>
        cy.interceptK8s(
          PodModel,
          mockPipelinePodK8sResource({
            namespace: projectId,
            name: 'iris-training-pipeline-v4zp7-2757091352',
            isPending: false,
          }),
        );

      // 404 pod not found
      mockPod();
      cy.interceptK8s(
        {
          model: PodModel,
          path: 'log',
          name: 'iris-training-pipeline-v4zp7-2757091352',
          ns: projectId,
          queryParams: { container: 'step-main', tailLines: '500' },
        },
        { statusCode: 404, body: mock404Error({}) },
      ).as('logs404');

      navigateToLogsTab();
      cy.wait('@logs404');
      pipelineRunDetails.findLogs().should('be.visible');
      pipelineRunDetails.findLogsSuccessAlert().should('not.exist');

      // 500 server error
      mockPod();
      cy.interceptK8s(
        {
          model: PodModel,
          path: 'log',
          name: 'iris-training-pipeline-v4zp7-2757091352',
          ns: projectId,
          queryParams: { container: 'step-main', tailLines: '500' },
        },
        { statusCode: 500, body: mock500Error({}) },
      ).as('logs500');

      navigateToLogsTab();
      cy.wait('@logs500');
      pipelineRunDetails.findLogs().should('be.visible');
      pipelineRunDetails.findLogsSuccessAlert().should('not.exist');
    });

    it('should handle empty and malformed log data', () => {
      const mockPod = () =>
        cy.interceptK8s(
          PodModel,
          mockPipelinePodK8sResource({
            namespace: projectId,
            name: 'iris-training-pipeline-v4zp7-2757091352',
            isPending: false,
          }),
        );

      // Empty logs
      mockPod();
      cy.interceptK8s(
        {
          model: PodModel,
          path: 'log',
          name: 'iris-training-pipeline-v4zp7-2757091352',
          ns: projectId,
          queryParams: { container: 'step-main', tailLines: '500' },
        },
        '',
      ).as('emptyLogs');

      navigateToLogsTab();
      cy.wait('@emptyLogs');
      pipelineRunDetails.findLogs().should('be.visible');
      pipelineRunDetails.findLogs().contains('No logs available');

      // Malformed log data — still a successful HTTP 200, so the component renders it as content
      mockPod();
      cy.interceptK8s(
        {
          model: PodModel,
          path: 'log',
          name: 'iris-training-pipeline-v4zp7-2757091352',
          ns: projectId,
          queryParams: { container: 'step-main', tailLines: '500' },
        },
        '\x00\x01\x02malformed\nlog\ndata',
      ).as('malformedLogs');

      navigateToLogsTab();
      cy.wait('@malformedLogs');
      pipelineRunDetails.findLogs().should('be.visible');
      pipelineRunDetails.findLogs().should('contain.text', 'malformed');
    });

    it('should retrieve logs for different containers', () => {
      cy.interceptK8s(
        PodModel,
        mockPipelinePodK8sResource({
          namespace: projectId,
          name: 'iris-training-pipeline-v4zp7-2757091352',
          isPending: false,
        }),
      );

      cy.interceptK8s(
        {
          model: PodModel,
          path: 'log',
          name: 'iris-training-pipeline-v4zp7-2757091352',
          ns: projectId,
          queryParams: {
            container: 'step-main',
            tailLines: '500',
          },
        },
        mockPodLogs({
          namespace: projectId,
          podName: 'iris-training-pipeline-v4zp7-2757091352',
          containerName: 'step-main',
        }),
      ).as('mainStepLogs');

      navigateToLogsTab();

      cy.wait('@mainStepLogs');
      pipelineRunDetails
        .findLogs()
        .contains(
          'sample log for namespace test-project, pod name iris-training-pipeline-v4zp7-2757091352 and for step step-main',
        );

      cy.interceptK8s(
        {
          model: PodModel,
          path: 'log',
          name: 'iris-training-pipeline-v4zp7-2757091352',
          ns: projectId,
          queryParams: {
            container: 'step-move-all-results-to-tekton-home',
            tailLines: '500',
          },
        },
        mockPodLogs({
          namespace: projectId,
          podName: 'iris-training-pipeline-v4zp7-2757091352',
          containerName: 'step-move-all-results-to-tekton-home',
        }),
      ).as('moveStepLogs');

      pipelineRunDetails.selectStepByName('step-move-all-results-to-tekton-home');

      cy.wait('@moveStepLogs');
      pipelineRunDetails
        .findLogs()
        .contains(
          'sample log for namespace test-project, pod name iris-training-pipeline-v4zp7-2757091352 and for step step-move-all-results-to-tekton-home',
        );
    });
  });
});
