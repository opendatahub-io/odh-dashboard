/* eslint-disable camelcase */
import {
  buildMockExperimentKF,
  buildMockPipeline,
  buildMockPipelineVersion,
} from '@odh-dashboard/internal/__mocks__';
import { asProductAdminUser } from '../../../../utils/mockUsers';
import { interceptMlflowStatus } from '../../../../utils/mlflowUtils';
import { createRunPage, createSchedulePage, pipelineRunsGlobal } from '../../../../pages/pipelines';
import { configIntercept, dspaIntercepts, projectsIntercept } from '../intercepts';

const projectName = 'test-project-name';

const initRunsPage = () => {
  configIntercept();
  dspaIntercepts(projectName);
  projectsIntercept([{ k8sName: projectName, displayName: 'Test project' }]);
  cy.interceptOdh(
    'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/runs',
    { path: { namespace: projectName, serviceName: 'dspa' } },
    { runs: [], total_size: 0 },
  );
  cy.interceptOdh(
    'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/recurringruns',
    { path: { namespace: projectName, serviceName: 'dspa' } },
    { recurringRuns: [], total_size: 0 },
  );
};

describe('Run form overlays at a short viewport', () => {
  it('portals the pipeline selector menu outside the run form scroll region', () => {
    cy.viewport(1280, 600);
    asProductAdminUser();

    const mockPipelines = [0, 1, 2, 3, 4].map((i) =>
      buildMockPipeline({ display_name: `Test pipeline ${i}`, pipeline_id: `pipeline-${i}` }),
    );
    const initialPipelineVersion = buildMockPipelineVersion({
      pipeline_id: mockPipelines[0].pipeline_id,
    });
    const selectedPipelineVersion = buildMockPipelineVersion({
      pipeline_id: mockPipelines[4].pipeline_id,
    });

    initRunsPage();

    pipelineRunsGlobal.visit(projectName);

    createRunPage.mockGetExperiments(projectName, []);
    createRunPage.mockGetPipelines(projectName, mockPipelines);
    createRunPage.mockGetPipelineVersions(
      projectName,
      [initialPipelineVersion],
      mockPipelines[0].pipeline_id,
    );
    createRunPage
      .mockGetPipelineVersions(projectName, [selectedPipelineVersion], mockPipelines[4].pipeline_id)
      .as('selectedPipelineVersions');

    pipelineRunsGlobal.findCreateRunButton().click();
    createRunPage.find();

    createRunPage.positionPipelineSelectorNearScrollBoundary();
    createRunPage.pipelineSelect.findToggleButton().click({ scrollBehavior: false });

    createRunPage.pipelineSelect.findSearchInput().should('be.visible');
    createRunPage.pipelineSelect.shouldBeOutside('pipeline-run-form-content');
    createRunPage.pipelineSelect
      .findResultTableList()
      .contains('Test pipeline 4')
      .should('be.visible')
      .click();
    cy.wait('@selectedPipelineVersions');
    createRunPage.pipelineSelect.findToggleButton().should('contain.text', 'Test pipeline 4');
  });

  it('portals the remaining schedule selectors outside the run form scroll region', () => {
    cy.viewport(1280, 600);
    asProductAdminUser();
    initRunsPage();

    const mockPipeline = buildMockPipeline({ pipeline_id: 'pipeline-0' });
    createSchedulePage.mockGetExperiments(projectName, [
      buildMockExperimentKF({ experiment_id: 'experiment-0', display_name: 'Test run group' }),
    ]);
    createSchedulePage.mockGetPipelines(projectName, [mockPipeline]);
    createSchedulePage.mockGetPipelineVersions(
      projectName,
      [buildMockPipelineVersion({ pipeline_id: mockPipeline.pipeline_id })],
      mockPipeline.pipeline_id,
    );

    pipelineRunsGlobal.visit(projectName, 'scheduled');
    pipelineRunsGlobal.findScheduleRunButton().click();
    createSchedulePage.find();

    createSchedulePage.positionRunGroupSelectorNearScrollBoundary();
    createSchedulePage.runGroupSelect.findToggleButton().click({ scrollBehavior: false });
    createSchedulePage.runGroupSelect.shouldBeOutside('pipeline-run-form-content');
    createSchedulePage.findCreateRunGroupButton().should('be.visible');
    createSchedulePage.runGroupSelect.findResultTableList().contains('Test run group').click();
    createSchedulePage.runGroupSelect.findToggleButton().should('contain.text', 'Test run group');

    createSchedulePage.positionRunEveryUnitNearScrollBoundary();
    createSchedulePage.findRunEveryUnitDropdown().click({ scrollBehavior: false });
    createSchedulePage.shouldBeOutsideScrollContainer(
      createSchedulePage.findRunEveryUnitOption('Minute').should('be.visible'),
    );
    createSchedulePage.findRunEveryUnitOption('Minute').click();
    createSchedulePage.findRunEveryUnitDropdown().should('contain.text', 'Minute');
  });

  it('portals the MLflow experiment selector outside the run form scroll region', () => {
    cy.viewport(1280, 500);
    asProductAdminUser();
    initRunsPage();
    interceptMlflowStatus();

    const mockPipeline = buildMockPipeline({ pipeline_id: 'pipeline-0' });
    createRunPage.mockGetExperiments(projectName, []);
    createRunPage.mockGetPipelines(projectName, [mockPipeline]);
    createRunPage.mockGetPipelineVersions(
      projectName,
      [buildMockPipelineVersion({ pipeline_id: mockPipeline.pipeline_id })],
      mockPipeline.pipeline_id,
    );
    createRunPage.mockGetMlflowExperiments(projectName, [
      { id: 'mlflow-exp-0', name: 'MLflow experiment 0' },
      { id: 'mlflow-exp-1', name: 'MLflow experiment 1' },
      { id: 'mlflow-exp-2', name: 'MLflow experiment 2' },
    ]);

    pipelineRunsGlobal.visit(projectName);
    pipelineRunsGlobal.findCreateRunButton().click();
    createRunPage.find();

    createRunPage.positionMlflowExperimentSelectorNearScrollBoundary();
    createRunPage.mlflowExperimentSelect.findToggleButton().click({ scrollBehavior: false });
    createRunPage.mlflowExperimentSelect.shouldBeOutside('pipeline-run-form-content');
    createRunPage.mlflowExperimentSelect
      .findResultTableList()
      .contains('MLflow experiment 2')
      .should('be.visible')
      .click();
    createRunPage.mlflowExperimentSelect
      .findToggleButton()
      .should('contain.text', 'MLflow experiment 2');
  });
});
