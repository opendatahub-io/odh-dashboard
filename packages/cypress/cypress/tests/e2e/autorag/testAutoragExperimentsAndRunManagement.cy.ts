import yaml from 'js-yaml';
import { deleteOpenShiftProject } from '../../../utils/oc_commands/project';
import { deleteAutoXS3TestFiles } from '../../../utils/oc_commands/autoXS3Cleanup';
import { provisionProjectForAutoX } from '../../../utils/autoXPipelines';
import { retryableBefore } from '../../../utils/retryableHooks';
import { generateTestUUID } from '../../../utils/uuidGenerator';
import type { AutoragTestData } from '../../../types';
import { autoragConfigurePage } from '../../../pages/autorag/configurePage';
import { autoragExperimentsPage } from '../../../pages/autorag/experimentsPage';
import { autoragResultsPage } from '../../../pages/autorag/resultsPage';
import {
  cleanupAutoragInfrastructure,
  provisionAutoragPgvector,
} from '../../../utils/oc_commands/autoragInfra';
import {
  configureAutoragRun,
  checkAutoragMaaSReadiness,
  submitAutoragRun,
  getAutoragInputDataKey,
  verifyAutoragRunTerminated,
  verifyAutoragRunListed,
} from '../../../utils/autoragTestFlows';
import type {
  AutoragConnectionOwnership,
  AutoragMaaSFixture,
} from '../../../utils/autoragTestFlows';

const uuid = generateTestUUID();

describe('AutoRAG Experiments List and Run Management E2E', () => {
  let testData: AutoragTestData;
  let projectName: string;
  let cleanupReady = false;
  let maasFixture: AutoragMaaSFixture | undefined;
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
      .fixture('e2e/autorag/testAutoragExperimentsAndRunManagement.yaml', 'utf8')
      .then((yamlContent: string) => {
        testData = yaml.load(yamlContent) as AutoragTestData;
        projectName = `${testData.projectNamePrefix}-${uuid}`;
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
    'Can submit a run, verify it in experiments list, and stop it',
    {
      tags: ['@AutoRAG', '@AutoRAGCI', '@AutoRAGRegression', '@Featureflagged'],
    },
    () => {
      configureAutoragRun(testData, projectName, uuid, getMaaSFixture(), {
        createConnections: true,
        connectionOwnership,
      });

      cy.step('Set max RAG patterns to minimize run time');
      autoragConfigurePage
        .findMaxRagPatternsInputField()
        .type(`{selectall}${testData.maxRagPatterns}`);

      submitAutoragRun(
        testData,
        projectName,
        getAutoragInputDataKey(testData, uuid),
        getMaaSFixture(),
      ).then((runId) => {
        cy.step('Terminate the submitted run and confirm');
        cy.intercept('POST', '**/pipeline-runs/*/terminate*').as('autoragTerminateRun');
        autoragResultsPage.findStopRunButton().click();
        autoragResultsPage.findStopRunModal().should('be.visible');
        autoragResultsPage.findConfirmStopRunButton().click();
        cy.wait('@autoragTerminateRun').then(({ request, response }) => {
          expect(request.url).to.include(`/pipeline-runs/${encodeURIComponent(runId)}/terminate`);
          expect(response?.statusCode).to.equal(200);
        });

        cy.step('Verify the submitted run reaches a terminal state');
        verifyAutoragRunTerminated(projectName, runId);
        verifyAutoragRunListed(projectName, testData.runName);
        cy.step('Retry the terminal run from the experiments list');
        autoragResultsPage.findRunActionsToggle(runId).click();
        autoragResultsPage.findRetryRunAction().click();
        autoragResultsPage.findRunLink(runId).click();
        autoragResultsPage.findRunInProgressMessage(120000).should('be.visible');
        cy.step('Open and cancel reconfigure from the experiments list');
        autoragExperimentsPage.visit(projectName);
        autoragResultsPage.findRunActionsToggle(runId).click();
        autoragResultsPage.findReconfigureRunAction().click();
        autoragConfigurePage.findNameInput({ timeout: 120000 }).should('be.visible');
        autoragConfigurePage.findCancelButton().click();
      });
    },
  );
});
