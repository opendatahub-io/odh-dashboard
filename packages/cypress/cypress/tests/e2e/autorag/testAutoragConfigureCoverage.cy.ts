import yaml from 'js-yaml';
import { deleteOpenShiftProject } from '../../../utils/oc_commands/project';
import { deleteAutoXS3TestFiles } from '../../../utils/oc_commands/autoXS3Cleanup';
import { provisionProjectForAutoX } from '../../../utils/autoXPipelines';
import { retryableBefore } from '../../../utils/retryableHooks';
import { generateTestUUID } from '../../../utils/uuidGenerator';
import type { AutoragTestData } from '../../../types';
import { autoragExperimentsPage } from '../../../pages/autorag/experimentsPage';
import { autoragResultsPage } from '../../../pages/autorag/resultsPage';
import {
  cleanupAutoragInfrastructure,
  provisionAutoragPgvector,
} from '../../../utils/oc_commands/autoragInfra';
import {
  checkAutoragMaaSReadiness,
  configureAutoragRun,
  submitAutoragRun,
  type AutoragConnectionOwnership,
  type AutoragMaaSFixture,
} from '../../../utils/autoragTestFlows';

describe('AutoRAG experiments empty state E2E', () => {
  const uuid = generateTestUUID();
  let testData: AutoragTestData;
  let projectName: string;
  let cleanupReady = false;

  retryableBefore(() =>
    cy
      .fixture('e2e/autorag/testAutoragExperimentsAndRunManagement.yaml', 'utf8')
      .then((yamlContent: string) => {
        testData = yaml.load(yamlContent) as AutoragTestData;
        projectName = `${testData.projectNamePrefix}-empty-${uuid}`;
        cleanupReady = true;
      })
      .then(() =>
        provisionProjectForAutoX(projectName, testData.dspaSecretName, testData.awsBucket),
      ),
  );

  after(() => {
    if (!cleanupReady) {
      return;
    }
    deleteOpenShiftProject(projectName, { wait: false, ignoreNotFound: true });
  });

  it(
    'shows the empty experiments state before any run is submitted',
    { tags: ['@AutoRAG', '@AutoRAGRegression', '@Featureflagged'] },
    () => {
      autoragExperimentsPage.visit(projectName);
      autoragExperimentsPage.findEmptyState(120000).should('be.visible');
      autoragExperimentsPage.findCreateRunButton().should('be.visible');
      autoragExperimentsPage.findHeaderCreateRunButton().should('not.exist');
    },
  );
});

describe('AutoRAG direct existing data selection E2E', () => {
  const uuid = generateTestUUID();
  let testData: AutoragTestData;
  let projectName: string;
  let maasFixture: AutoragMaaSFixture | undefined;
  let cleanupReady = false;
  const connectionOwnership: AutoragConnectionOwnership = {
    maasSecretCreated: false,
    vectorDbSecretCreated: false,
  };

  const getMaaSFixture = (): AutoragMaaSFixture => {
    if (!maasFixture) {
      throw new Error('AutoRAG MaaS fixture was not resolved.');
    }
    return maasFixture;
  };

  retryableBefore(() =>
    cy
      .fixture('e2e/autorag/testAutoragOptimization.yaml', 'utf8')
      .then((yamlContent: string) => {
        testData = yaml.load(yamlContent) as AutoragTestData;
        projectName = `${testData.projectNamePrefix}-existing-${uuid}`;
        cleanupReady = true;
      })
      .then(() => checkAutoragMaaSReadiness(testData))
      .then((fixture) => {
        maasFixture = fixture;
        provisionProjectForAutoX(projectName, testData.dspaSecretName, testData.awsBucket);
        provisionAutoragPgvector(projectName);
      }),
  );

  after(() => {
    if (!cleanupReady) {
      return;
    }
    cleanupAutoragInfrastructure(
      projectName,
      testData.maasSecretName,
      testData.vectorDbSecretName,
      connectionOwnership,
    );
    deleteAutoXS3TestFiles(projectName, testData.awsBucket, `*${uuid}*`);
    deleteOpenShiftProject(projectName, { wait: false, ignoreNotFound: true });
  });

  it(
    'selects pre-existing knowledge and evaluation objects without upload-first configuration',
    { tags: ['@AutoRAG', '@AutoRAGRegression', '@Featureflagged'] },
    () => {
      cy.readFile('resources/autorag/autorag-evaluation-data.json', 'utf8').then(
        (evaluationContents: string) => {
          configureAutoragRun(testData, projectName, uuid, getMaaSFixture(), {
            createConnections: true,
            connectionOwnership,
            existingInputDataFile: {
              key: testData.documentFile,
              fileName: testData.documentFile,
              contents: 'Pre-existing AutoRAG document.',
              contentType: 'text/plain',
            },
            existingEvaluationFile: {
              key: testData.evaluationFile,
              fileName: testData.evaluationFile,
              contents: evaluationContents,
              contentType: 'application/json',
            },
          });

          submitAutoragRun(testData, projectName, testData.documentFile, getMaaSFixture()).then(
            (runId) => {
              autoragResultsPage.findStopRunButton().click();
              autoragResultsPage.findStopRunModal().should('be.visible');
              autoragResultsPage.findConfirmStopRunButton().click();
              autoragResultsPage.findRunStatusLabel(120000).should('exist');
              cy.wrap(runId).should('be.a', 'string');
            },
          );
        },
      );
    },
  );
});
