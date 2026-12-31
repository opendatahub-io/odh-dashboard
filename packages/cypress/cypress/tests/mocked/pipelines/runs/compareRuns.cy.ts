/* eslint-disable camelcase */
import { PluginStateKF } from '@odh-dashboard/internal/concepts/pipelines/kfTypes';
import { DSPAMlflowIntegrationMode } from '@odh-dashboard/k8s-core';
import { mockDashboardConfig } from '@odh-dashboard/k8s-core/__mocks__/mockDashboardConfig';
import { mockK8sResourceList } from '@odh-dashboard/k8s-core/__mocks__/mockK8sResourceList';
import { mockRouteK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockRouteK8sResource';
import { mockDscStatus } from '@odh-dashboard/plugin-core/__mocks__/mockDscStatus';
import {
  buildMockExperimentKF,
  mockDataSciencePipelineApplicationK8sResource,
  buildMockPipeline,
  buildMockPipelines,
  buildMockPipelineVersion,
  buildMockRunKF,
  buildMockPipelineVersions,
} from '@odh-dashboard/internal/__mocks__';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import {
  mockCancelledGoogleRpcStatus,
  mockNotFoundGoogleRpcStatus,
} from '@odh-dashboard/internal/__mocks__/mockGoogleRpcStatusKF';
import { mockArtifactStorage } from '@odh-dashboard/internal/__mocks__/mockArtifactStorage';
import { verifyRelativeURL } from '../../../../utils/url';
import {
  DataSciencePipelineApplicationModel,
  ProjectModel,
  RouteModel,
} from '../../../../utils/models';
import {
  compareRunsGlobal,
  compareRunsListTable,
  compareRunParamsTable,
  compareRunsMetricsContent,
} from '../../../../pages/pipelines/compareRuns';
import { appChrome } from '../../../../pages/appChrome';
import {
  interceptDSPAMlflowIntegration,
  interceptMlflowStatus,
} from '../../../../utils/mlflowUtils';

const projectName = 'test-project-name';
const initialMockPipeline = buildMockPipeline({ display_name: 'Test pipeline' });
const initialMockPipelineVersion = buildMockPipelineVersion({
  pipeline_id: initialMockPipeline.pipeline_id,
});
const mockExperiment = buildMockExperimentKF({
  display_name: 'Test experiment 1',
  experiment_id: '1',
});

const mockRun = buildMockRunKF({
  display_name: 'Run 1',
  run_id: 'run-1',
  pipeline_version_reference: {
    pipeline_id: initialMockPipeline.pipeline_id,
    pipeline_version_id: initialMockPipelineVersion.pipeline_version_id,
  },
  experiment_id: mockExperiment.experiment_id,
  runtime_config: {
    parameters: {
      paramOne: true,
      paramTwo: false,
    },
  },
});

const mockRun2 = buildMockRunKF({
  display_name: 'Run 2',
  run_id: 'run-2',
  pipeline_version_reference: {
    pipeline_id: initialMockPipeline.pipeline_id,
    pipeline_version_id: initialMockPipelineVersion.pipeline_version_id,
  },
  experiment_id: mockExperiment.experiment_id,
  runtime_config: {
    parameters: {
      paramOne: false,
      paramTwo: false,
      paramThree: 'Threeseretops',
    },
  },
});

const mockRun3 = buildMockRunKF({
  display_name: 'Run 3',
  run_id: 'run-3',
  pipeline_version_reference: {
    pipeline_id: initialMockPipeline.pipeline_id,
    pipeline_version_id: initialMockPipelineVersion.pipeline_version_id,
  },
  experiment_id: mockExperiment.experiment_id,
  runtime_config: { parameters: {} },
});

describe('Compare runs', () => {
  beforeEach(() => {
    initIntercepts({});
  });

  it('renders the project navigator link', () => {
    compareRunsGlobal.visit(projectName, [mockRun.run_id, mockRun2.run_id]);
    compareRunsGlobal.findProjectNavigatorLink().should('exist');
  });

  it('zero runs in url', () => {
    compareRunsGlobal.visit(projectName);
    compareRunsGlobal.findInvalidRunsError().should('exist');
  });

  it('valid number of runs', () => {
    compareRunsGlobal.visit(projectName, [mockRun.run_id, mockRun2.run_id]);
    cy.wait('@validRun');
    compareRunsGlobal.findInvalidRunsError().should('not.exist');

    compareRunsListTable.findRowByName('Run 1').should('exist');
    compareRunsListTable.findRowByName('Run 2').should('exist');
  });

  it('valid number of runs but it is invalid', () => {
    cy.interceptOdh(
      'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/runs/:runId',
      {
        path: { namespace: projectName, serviceName: 'dspa', runId: 'invalid_run_id' },
      },
      {
        statusCode: 404,
        body: mockNotFoundGoogleRpcStatus({ message: 'Run not found' }),
      },
    ).as('invalidRun');

    compareRunsGlobal.visit(projectName, ['invalid_run_id']);
    cy.wait('@invalidRun');
    compareRunsGlobal.findInvalidRunsError().should('exist');
  });

  it('invalid runs are removed from url', () => {
    cy.interceptOdh(
      'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/runs/:runId',
      {
        path: { namespace: projectName, serviceName: 'dspa', runId: 'invalid_run_id' },
      },
      {
        statusCode: 404,
        body: mockNotFoundGoogleRpcStatus({ message: 'Run not found' }),
      },
    ).as('invalidRun');
    compareRunsGlobal.visit(projectName, ['invalid_run_id', mockRun.run_id]);
    cy.wait('@invalidRun');
    cy.wait('@validRun');
    compareRunsGlobal.findInvalidRunsError().should('not.exist');
    verifyRelativeURL(
      `/develop-train/pipelines/runs/${projectName}/compare-runs?compareRuns=${mockRun.run_id}`,
    );
  });

  it('other failed requests dont change the url ', () => {
    cy.interceptOdh(
      'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/runs/:runId',
      {
        path: { namespace: projectName, serviceName: 'dspa', runId: 'invalid_run_id' },
      },
      mockCancelledGoogleRpcStatus({ message: 'Run cancelled by caller' }),
    ).as('invalidRun');
    compareRunsGlobal.visit(projectName, ['invalid_run_id', mockRun.run_id]);
    cy.wait('@invalidRun');
    cy.wait('@validRun');
    compareRunsGlobal.findInvalidRunsError().should('not.exist');
    verifyRelativeURL(
      `/develop-train/pipelines/runs/${projectName}/compare-runs?compareRuns=invalid_run_id,${mockRun.run_id}`,
    );
  });

  describe('MLflow column visibility', () => {
    it('hides the MLflow experiment column when MLflow is disabled', () => {
      compareRunsGlobal.visit(projectName, [mockRun.run_id, mockRun2.run_id]);
      cy.wait('@validRun');

      compareRunsListTable.findColumnHeaders().should('not.contain', 'MLflow experiment');
    });

    it('shows the MLflow experiment column when MLflow is enabled', () => {
      cy.interceptOdh('GET /api/config', mockDashboardConfig({}));
      cy.interceptOdh('GET /api/dsc/status', mockDscStatus({}));
      interceptMlflowStatus();
      compareRunsGlobal.visit(projectName, [mockRun.run_id, mockRun2.run_id]);
      cy.wait('@validRun');

      compareRunsListTable.findColumnHeaders().should('contain', 'MLflow experiment');
    });

    it('hides the MLflow experiment column when DSPA has MLflow integration disabled', () => {
      cy.interceptOdh('GET /api/config', mockDashboardConfig({}));
      interceptMlflowStatus();
      interceptDSPAMlflowIntegration(projectName, DSPAMlflowIntegrationMode.DISABLED);
      compareRunsGlobal.visit(projectName, [mockRun.run_id, mockRun2.run_id]);
      cy.wait('@validRun');

      compareRunsListTable.findColumnHeaders().should('not.contain', 'MLflow experiment');
    });

    it('shows the MLflow experiment link in the run list when MLflow is enabled', () => {
      const mockRunWithMlflow = buildMockRunKF({
        display_name: 'Run with MLflow',
        run_id: 'run-mlflow',
        pipeline_version_reference: {
          pipeline_id: initialMockPipeline.pipeline_id,
          pipeline_version_id: initialMockPipelineVersion.pipeline_version_id,
        },
        experiment_id: mockExperiment.experiment_id,
        plugins_output: {
          mlflow: {
            entries: {
              experiment_name: { value: 'My MLflow Exp' },
              experiment_id: { value: 'mlflow-exp-id' },
            },
            state: PluginStateKF.PLUGIN_SUCCEEDED,
          },
        },
      });

      cy.interceptOdh('GET /api/config', mockDashboardConfig({}));
      cy.interceptOdh('GET /api/dsc/status', mockDscStatus({}));
      interceptMlflowStatus();
      cy.intercept('GET', '/_bff/mlflow/api/v1/experiments*', (req) => {
        expect(req.query.workspace).to.equal(projectName);
        req.reply({ data: { experiments: [] } });
      }).as('getMlflowExperiments');
      cy.interceptOdh(
        'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/runs/:runId',
        {
          path: { namespace: projectName, serviceName: 'dspa', runId: mockRunWithMlflow.run_id },
        },
        mockRunWithMlflow,
      );

      compareRunsGlobal.visit(projectName, [mockRunWithMlflow.run_id]);

      compareRunsListTable
        .findRowByName('Run with MLflow')
        .findByTestId('mlflow-experiment-link')
        .should('have.text', 'My MLflow Exp')
        .and('have.attr', 'href')
        .and('include', '/develop-train/mlflow/experiments/mlflow-exp-id');
    });
  });

  describe('Parameters', () => {
    beforeEach(() => {
      compareRunsGlobal.visit(projectName, [mockRun.run_id, mockRun2.run_id]);
    });

    it('shows empty state when the Runs list has no selections', () => {
      compareRunsListTable.findSelectAllCheckbox().click();
      compareRunParamsTable.findEmptyState().should('exist');
    });

    it('displays table data based on selections from Run list', () => {
      compareRunsListTable.findRowByName('Run 1').should('exist');
      compareRunsListTable.findRowByName('Run 2').should('exist');

      compareRunParamsTable.findColumnByName('Run 1').should('exist');
      compareRunParamsTable.findColumnByName('Run 2').should('exist');

      compareRunParamsTable.findParamName('paramOne').should('exist');
      compareRunParamsTable.findParamName('paramTwo').should('exist');
      compareRunParamsTable.findParamName('paramThree').should('exist');
    });

    it('removes run column from params table when run list selection is removed', () => {
      compareRunsListTable.findRowByName('Run 1').should('exist');
      compareRunsListTable.findRowByName('Run 2').should('exist');

      compareRunParamsTable.findColumnByName('Run 1').should('exist');
      compareRunParamsTable.findColumnByName('Run 2').should('exist');

      compareRunsListTable.getRowByName('Run 2').findCheckbox().click();
      compareRunParamsTable.findColumnByName('Run 1').should('exist');
      compareRunParamsTable.findColumnByName('Run 2').should('not.exist');
    });

    it('only shows parameters with differences when "Hide parameters with no differences" switch is on', () => {
      compareRunsListTable.findRowByName('Run 1').should('exist');
      compareRunsListTable.findRowByName('Run 2').should('exist');

      compareRunParamsTable.findParamName('paramOne').should('exist');
      compareRunParamsTable.findParamName('paramTwo').should('exist');
      compareRunParamsTable.findParamName('paramThree').should('exist');

      cy.pfSwitch('hide-same-params-switch').click();

      compareRunParamsTable.findParamName('paramOne').should('exist');
      compareRunParamsTable.findParamName('paramTwo').should('not.exist');
      compareRunParamsTable.findParamName('paramThree').should('exist');
    });
  });

  describe('Metrics', () => {
    it('renders opaque sticky column backgrounds under glass', () => {
      initIntercepts({});
      compareRunsGlobal.visit(projectName, [mockRun.run_id, mockRun2.run_id, mockRun3.run_id]);
      cy.wait('@validRun');

      appChrome.openAppearanceSettings();
      appChrome.findContrastModeToggle('Glass').click();
      cy.get('html').should('have.class', 'pf-v6-theme-glass');
      cy.get('body').type('{esc}');

      const expectOpaqueStickyCell = ($cell: JQuery) => {
        const view = $cell[0].ownerDocument.defaultView;
        if (!view) {
          throw new Error('cell window unavailable');
        }
        const bg = view.getComputedStyle($cell[0]).backgroundColor;
        // the pre-fix inline secondary surface rendered translucent under glass
        expect(bg, 'sticky background is not translucent').to.not.match(/rgba\(.+,\s*0\.\d+\)/);
      };

      // parameters table sticky column
      compareRunParamsTable
        .find()
        .find('tbody td.pf-v6-c-table__sticky-cell')
        .first()
        .then(expectOpaqueStickyCell);

      // scalar metrics table sticky column
      compareRunsMetricsContent
        .findScalarMetricsTabContent()
        .findScalarMetricsTable()
        .should('exist')
        .find('tbody td.pf-v6-c-table__sticky-cell')
        .first()
        .then(expectOpaqueStickyCell);

      // restore the default appearance for subsequent tests
      cy.window().then((win) => {
        win.localStorage.removeItem('odh.dashboard.ui.contrastMode');
      });
    });

    describe('Metrics', () => {
      beforeEach(() => {
        initIntercepts({});
        compareRunsGlobal.visit(projectName, [mockRun.run_id, mockRun2.run_id, mockRun3.run_id]);
      });

      it('shows empty state when the Runs list has no selections', () => {
        compareRunsListTable.findSelectAllCheckbox().click(); // Uncheck all
        compareRunsMetricsContent
          .findScalarMetricsTabContent()
          .findScalarMetricsEmptyState()
          .should('exist');
        compareRunsMetricsContent.findConfusionMatrixTab().click();
        compareRunsMetricsContent
          .findConfusionMatrixTabContent()
          .findConfusionMatrixEmptyState()
          .should('exist');
        compareRunsMetricsContent.findRocCurveTab().click();
        compareRunsMetricsContent.findRocCurveTabContent().findRocCurveEmptyState().should('exist');
        compareRunsMetricsContent.findMarkdownTab().click();
        compareRunsMetricsContent.findMarkdownTabContent().findMarkdownEmptyState().should('exist');
      });

      it('displays scalar metrics table data based on selections from Run list', () => {
        compareRunsMetricsContent
          .findScalarMetricsTabContent()
          .findScalarMetricsTable()
          .should('exist');
        compareRunsMetricsContent
          .findScalarMetricsTabContent()
          .findScalarMetricsColumnByName('Run name')
          .should('exist');
        compareRunsMetricsContent
          .findScalarMetricsTabContent()
          .findScalarMetricsColumnByName('Run 1')
          .should('exist');
        compareRunsMetricsContent
          .findScalarMetricsTabContent()
          .findScalarMetricsColumnByName('Run 2')
          .should('exist');

        compareRunsMetricsContent
          .findScalarMetricsTabContent()
          .findScalarMetricsColumnByName('Task > Artifact')
          .should('exist');
        compareRunsMetricsContent
          .findScalarMetricsTabContent()
          .findScalarMetricsColumnByName('digit-classification > metrics')
          .should('exist');

        compareRunsMetricsContent
          .findScalarMetricsTabContent()
          .findScalarMetricName('accuracy')
          .should('exist');
        compareRunsMetricsContent
          .findScalarMetricsTabContent()
          .findScalarMetricCell('accuracy', 1)
          .should('contain.text', '92');
        compareRunsMetricsContent
          .findScalarMetricsTabContent()
          .findScalarMetricCell('accuracy', 2)
          .should('contain.text', '92');

        compareRunsMetricsContent
          .findScalarMetricsTabContent()
          .findScalarMetricName('displayName')
          .should('exist');
        compareRunsMetricsContent
          .findScalarMetricsTabContent()
          .findScalarMetricCell('displayName', 1)
          .should('contain.text', 'metrics');
        compareRunsMetricsContent
          .findScalarMetricsTabContent()
          .findScalarMetricCell('displayName', 2)
          .should('contain.text', 'metrics');
      });

      it('displays confusion matrix data based on selections from Run list', () => {
        compareRunsMetricsContent.findConfusionMatrixTab().click();

        const confusionMatrixCompare = compareRunsMetricsContent
          .findConfusionMatrixTabContent()
          .findConfusionMatrixSelect(mockRun.run_id);

        // check graph data
        const graph = confusionMatrixCompare.findConfusionMatrixGraph();
        graph.checkLabels(['Setosa', 'Versicolour', 'Virginica']);
        graph.checkCells([
          [38, 0, 0],
          [2, 19, 9],
          [1, 17, 19],
        ]);

        // check expanded graph
        confusionMatrixCompare.findExpandButton().click();
        compareRunsMetricsContent
          .findConfusionMatrixTabContent()
          .findExpandedConfusionMatrix()
          .find()
          .should('exist');
      });

      it('displays ROC curve empty state when no artifacts are found', () => {
        compareRunsMetricsContent.findRocCurveTab().click();
        const content = compareRunsMetricsContent.findRocCurveTabContent();
        content.findRocCurveSearchBar().type('invalid');
        content.findRocCurveTableEmptyState().should('exist');
      });

      it('display markdown based on selections from Run list', () => {
        compareRunsMetricsContent.findMarkdownTab().click();
        let markDown = compareRunsMetricsContent
          .findMarkdownTabContent()
          .findMarkdownSelect(mockRun.run_id);
        markDown.findIframeContent().should('have.text', 'helloWorld');
        markDown = compareRunsMetricsContent
          .findMarkdownTabContent()
          .findMarkdownSelect(mockRun2.run_id);
        markDown.findIframeContent().should('have.text', 'helloWorld');
        markDown.findExpandButton().click();
        compareRunsMetricsContent.findMarkdownTabContent().findExpandedMarkdown().should('exist');
      });
    });
  });

  describe('No metrics', () => {
    beforeEach(() => {
      initIntercepts({ noMetrics: true });
      compareRunsGlobal.visit(projectName, [mockRun.run_id, mockRun2.run_id, mockRun3.run_id]);
    });

    it('shows no data state when the Runs list has selections but no metrics', () => {
      compareRunsMetricsContent
        .findScalarMetricsTabContent()
        .findScalarMetricsNoMetricsState()
        .should('exist');
      compareRunsMetricsContent.findConfusionMatrixTab().click();
      compareRunsMetricsContent
        .findConfusionMatrixTabContent()
        .findConfusionMatrixNoMetricsState()
        .should('exist');
      compareRunsMetricsContent.findRocCurveTab().click();
      compareRunsMetricsContent
        .findRocCurveTabContent()
        .findRocCurveNoMetricsState()
        .should('exist');
      compareRunsMetricsContent.findMarkdownTab().click();
      compareRunsMetricsContent
        .findMarkdownTabContent()
        .findMarkdownNoMetricsState()
        .should('exist');
    });

    it('shows empty state when the Runs list has no selections', () => {
      compareRunsListTable.findSelectAllCheckbox().click(); // Uncheck all
      compareRunsMetricsContent
        .findScalarMetricsTabContent()
        .findScalarMetricsEmptyState()
        .should('exist');
      compareRunsMetricsContent.findConfusionMatrixTab().click();
      compareRunsMetricsContent
        .findConfusionMatrixTabContent()
        .findConfusionMatrixEmptyState()
        .should('exist');
      compareRunsMetricsContent.findRocCurveTab().click();
      compareRunsMetricsContent.findRocCurveTabContent().findRocCurveEmptyState().should('exist');
      compareRunsMetricsContent.findMarkdownTab().click();
      compareRunsMetricsContent.findMarkdownTabContent().findMarkdownEmptyState().should('exist');
    });
  });

  describe('redirect from v2 to v3 route', () => {
    beforeEach(() => {
      cy.interceptOdh(
        'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/runs',
        {
          path: { namespace: projectName, serviceName: 'dspa' },
        },
        { runs: [mockRun, mockRun2, mockRun3] },
      );

      cy.interceptOdh(
        'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/pipelines/:pipelineId/versions',
        {
          path: {
            namespace: projectName,
            serviceName: 'dspa',
            pipelineId: initialMockPipeline.pipeline_id,
          },
        },
        buildMockPipelineVersions([initialMockPipelineVersion]),
      );
    });

    it('experiments - compare runs redirects to runs page', () => {
      cy.visitWithLogin(
        `/experiments/${projectName}/${mockExperiment.experiment_id}/compareRuns?compareRuns=${mockRun.run_id},${mockRun2.run_id}`,
      );
      cy.url().should('include', `/develop-train/pipelines/runs/${projectName}`);
    });

    it('experiments - compare runs add redirects to runs page', () => {
      cy.visitWithLogin(
        `/experiments/${projectName}/${mockExperiment.experiment_id}/compareRuns/add?compareRuns=${mockRun.run_id},${mockRun2.run_id}`,
      );
      cy.url().should('include', `/develop-train/pipelines/runs/${projectName}`);
    });

    it('runs - compare runs', () => {
      cy.visitWithLogin(
        `/pipelineRuns/${projectName}/compareRuns?compareRuns=${mockRun.run_id},${mockRun2.run_id}`,
      );
      cy.findByRole('link', { name: 'Manage runs' }).should('exist');
      cy.url().should(
        'include',
        `/develop-train/pipelines/runs/${projectName}/compare-runs?compareRuns=${mockRun.run_id},${mockRun2.run_id}`,
      );
    });

    it('runs - compare runs add', () => {
      cy.visitWithLogin(
        `/pipelineRuns/${projectName}/compareRuns/add?compareRuns=${mockRun.run_id},${mockRun2.run_id}`,
      );
      cy.findByTestId('app-page-title').contains('Manage runs');
      cy.url().should(
        'include',
        `/develop-train/pipelines/runs/${projectName}/compare-runs/add?compareRuns=${mockRun.run_id},${mockRun2.run_id}`,
      );
    });
  });
});

type InterceptsType = {
  noMetrics?: boolean;
};

const initIntercepts = ({ noMetrics }: InterceptsType) => {
  cy.interceptOdh('GET /api/config', mockDashboardConfig({}));
  cy.interceptK8sList(
    DataSciencePipelineApplicationModel,
    mockK8sResourceList([
      mockDataSciencePipelineApplicationK8sResource({ namespace: projectName }),
    ]),
  );
  cy.interceptK8s(
    DataSciencePipelineApplicationModel,
    mockDataSciencePipelineApplicationK8sResource({ namespace: projectName }),
  );
  cy.interceptK8s(
    RouteModel,
    mockRouteK8sResource({
      notebookName: 'ds-pipeline-dspa',
      namespace: projectName,
    }),
  );
  cy.interceptK8sList(
    ProjectModel,
    mockK8sResourceList([
      mockProjectK8sResource({ k8sName: projectName, displayName: projectName }),
    ]),
  );
  cy.interceptOdh(
    'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/pipelines',
    {
      path: { namespace: projectName, serviceName: 'dspa' },
    },
    buildMockPipelines([initialMockPipeline]),
  );
  cy.interceptOdh(
    'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/experiments',
    {
      path: { namespace: projectName, serviceName: 'dspa' },
    },
    { experiments: [mockExperiment], total_size: 1 },
  );
  cy.interceptOdh(
    'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/experiments/:experimentId',
    {
      path: {
        namespace: projectName,
        serviceName: 'dspa',
        experimentId: mockExperiment.experiment_id,
      },
    },
    mockExperiment,
  );

  cy.interceptOdh(
    'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/runs/:runId',
    {
      path: { namespace: projectName, serviceName: 'dspa', runId: mockRun.run_id },
    },
    mockRun,
  ).as('validRun');

  cy.interceptOdh(
    'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/runs/:runId',
    {
      path: { namespace: projectName, serviceName: 'dspa', runId: mockRun2.run_id },
    },
    mockRun2,
  );

  cy.interceptOdh(
    'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/runs/:runId',
    {
      path: { namespace: projectName, serviceName: 'dspa', runId: mockRun3.run_id },
    },
    mockRun3,
  );

  [mockRun, mockRun2, mockRun3].forEach((run) => {
    cy.intercept(
      {
        method: 'GET',
        pathname: `/api/service/pipelines/${projectName}/dspa/apis/v2beta1/runs/${run.run_id}/tasks`,
      },
      noMetrics ? { tasks: [] } : { tasks: compareMetricTasks(run.run_id) },
    );
  });

  if (!noMetrics) {
    // Download has no URL, so markdown compare iframes the render URL.
    cy.interceptOdh(
      'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/artifacts/:artifactId',
      {
        query: { view: 'DOWNLOAD' },
        path: { namespace: projectName, serviceName: 'dspa', artifactId: '16' },
      },
      mockArtifactStorage({ namespace: projectName, artifactId: '16', download_url: '' }),
    );
    cy.interceptOdh(
      'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/artifacts/:artifactId',
      {
        query: { view: 'RENDER' },
        path: { namespace: projectName, serviceName: 'dspa', artifactId: '16' },
      },
      mockArtifactStorage({ namespace: projectName, artifactId: '16' }),
    );
    cy.intercept(
      'GET',
      'https://test.s3.dualstack.us-east-1.amazonaws.com/metrics-visualization-pipeline/5e873c64-39fa-4dd4-83db-eff0cdd1e274/html-visualization/html_artifact?X-Amz-Algorithm=AWS4-HMAC-SHA256\u0026X-Amz-Credential=AKIAYQPE7PSILMBBLXMO%2F20240808%2Fus-east-1%2Fs3%2Faws4_request\u0026X-Amz-Date=20240808T070034Z\u0026X-Amz-Expires=15\u0026X-Amz-SignedHeaders=host\u0026response-content-disposition=attachment%3B%20filename%3D%22%22\u0026X-Amz-Signature=de39ee684dd606e75da3b07c1b9f0820f7442ea7a037ae1bffccea9e33610ea9',
      '<html>helloWorld',
    );
  }
};

const confidenceMetrics = {
  list: [
    { confidenceThreshold: 2, falsePositiveRate: 0, recall: 0 },
    { confidenceThreshold: 1, falsePositiveRate: 0, recall: 0.33962264150943394 },
    { confidenceThreshold: 0, falsePositiveRate: 0, recall: 0.6037735849056604 },
    { confidenceThreshold: 0.8, falsePositiveRate: 0, recall: 0.8490566037735849 },
    { confidenceThreshold: 0.6, falsePositiveRate: 0, recall: 0.8867924528301887 },
    { confidenceThreshold: 0.5, falsePositiveRate: 0.0125, recall: 0.9245283018867925 },
    { confidenceThreshold: 0.4, falsePositiveRate: 0.075, recall: 0.9622641509433962 },
    { confidenceThreshold: 0.3, falsePositiveRate: 0.0875, recall: 1 },
    { confidenceThreshold: 0.2, falsePositiveRate: 0.2375, recall: 1 },
    { confidenceThreshold: 0.1, falsePositiveRate: 0.475, recall: 1 },
    { confidenceThreshold: 0, falsePositiveRate: 1, recall: 1 },
  ],
};

const compareMetricTasks = (runId: string) => [
  {
    name: 'digit-classification',
    task_id: `${runId}-digit`,
    run_id: runId,
    outputs: {
      artifacts: [
        {
          type: 'OUTPUT',
          artifact_key: 'metrics',
          artifacts: [
            {
              artifact_id: '7',
              name: 'metrics',
              type: 'Metric',
              metadata: { accuracy: 92, displayName: 'metrics' },
            },
          ],
        },
      ],
    },
  },
  {
    name: 'iris-sgdclassifier',
    task_id: `${runId}-iris`,
    run_id: runId,
    outputs: {
      artifacts: [
        {
          type: 'OUTPUT',
          artifact_key: 'metrics',
          artifacts: [
            {
              artifact_id: '8',
              name: 'metrics',
              type: 'ClassificationMetric',
              metadata: {
                displayName: 'metrics',
                confusionMatrix: {
                  annotationSpecs: [
                    { displayName: 'Setosa' },
                    { displayName: 'Versicolour' },
                    { displayName: 'Virginica' },
                  ],
                  rows: [{ row: [38, 0, 0] }, { row: [2, 19, 9] }, { row: [1, 17, 19] }],
                },
              },
            },
          ],
        },
      ],
    },
  },
  {
    name: 'wine-classification',
    task_id: `${runId}-wine`,
    run_id: runId,
    outputs: {
      artifacts: [
        {
          type: 'OUTPUT',
          artifact_key: 'metrics',
          artifacts: [
            {
              artifact_id: '9',
              name: 'metrics',
              type: 'ClassificationMetric',
              metadata: { displayName: 'metrics', confidenceMetrics },
            },
          ],
        },
      ],
    },
  },
  {
    name: 'markdown-visualization',
    task_id: `${runId}-markdown`,
    run_id: runId,
    outputs: {
      artifacts: [
        {
          type: 'OUTPUT',
          artifact_key: 'markdown_artifact',
          artifacts: [
            {
              artifact_id: '16',
              name: 'markdown_artifact',
              type: 'Markdown',
              metadata: { displayName: 'markdown_artifact' },
            },
          ],
        },
      ],
    },
  },
];
