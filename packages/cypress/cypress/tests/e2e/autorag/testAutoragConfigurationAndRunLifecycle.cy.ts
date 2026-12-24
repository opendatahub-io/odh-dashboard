import yaml from 'js-yaml';
import { retryableBefore } from '../../../utils/retryableHooks';
import { generateTestUUID } from '../../../utils/uuidGenerator';
import type { AutoragTestData } from '../../../types';
import { HTPASSWD_CLUSTER_ADMIN_USER } from '../../../utils/e2eUsers';
import { autoragConfigurePage } from '../../../pages/autorag/configurePage';
import { autoragExperimentsPage } from '../../../pages/autorag/experimentsPage';
import { autoragResultsPage } from '../../../pages/autorag/resultsPage';
import {
  createAutoragEnvironment,
  destroyAutoragEnvironment,
  ensureAutoragEnvironmentReady,
  resetAutoragEnvironment,
  type AutoragEnvironment,
} from '../../../utils/autoragEnvironment';
import {
  checkAutoragMaaSReadiness,
  configureAutoragRun,
  getAutoragInputDataKey,
  openAutoragConfigureForInputData,
  resolveAutoragVectorDbFixture,
  submitAutoragRun,
  verifyAutoragRunTerminated,
  type AutoragMaaSFixture,
} from '../../../utils/autoragTestFlows';

describe(
  'AutoRAG configuration and run lifecycle',
  { retries: { runMode: 0, openMode: 0 } },
  () => {
    // Keep project identity deterministic for the spec/CI execution so a rerun can reclaim an
    // interrupted environment through createCleanProject.
    const suiteSuffix = generateTestUUID();
    let baseTestData: AutoragTestData;
    let environment: AutoragEnvironment;
    let maasFixture: AutoragMaaSFixture;

    const getMaaSFixture = (): AutoragMaaSFixture => maasFixture;

    const dataFor = (
      suffix: string,
      overrides: Partial<AutoragTestData> = {},
    ): AutoragTestData => ({
      ...baseTestData,
      runName: `${baseTestData.runName}-${suffix}`,
      ...overrides,
    });

    const configureAndSubmit = (
      testData: AutoragTestData,
      uuid: string,
      options: Parameters<typeof configureAutoragRun>[4] = {},
    ): Cypress.Chainable<string> => {
      configureAutoragRun(testData, environment.projectName, uuid, getMaaSFixture(), {
        ...options,
        createConnections: true,
        connectionOwnership: environment.connectionOwnership,
        environment,
      });
      return submitAutoragRun(
        testData,
        environment.projectName,
        getAutoragInputDataKey(testData, uuid),
        getMaaSFixture(),
        environment,
      );
    };

    const stopRun = (runId: string): void => {
      cy.intercept('POST', '**/autorag/api/v1/pipeline-runs/*/terminate*').as(
        'autoragTerminateRun',
      );
      autoragResultsPage.findStopRunButton().click();
      autoragResultsPage.findStopRunModal().should('be.visible');
      autoragResultsPage.findConfirmStopRunButton().click();
      cy.wait('@autoragTerminateRun').then(({ request, response }) => {
        expect(request.url).to.include(
          `/autorag/api/v1/pipeline-runs/${encodeURIComponent(runId)}/terminate`,
        );
        expect(response?.statusCode).to.equal(200);
      });
      verifyAutoragRunTerminated(environment.projectName, runId);
    };

    retryableBefore(() =>
      cy
        .fixture('e2e/autorag/testAutoragExperimentsAndRunManagement.yaml', 'utf8')
        .then((yamlContent: string) => {
          baseTestData = yaml.load(yamlContent) as AutoragTestData;
          environment = createAutoragEnvironment(
            baseTestData,
            `${baseTestData.projectNamePrefix}-${suiteSuffix}`,
          );
        })
        .then(() => checkAutoragMaaSReadiness(baseTestData))
        .then((fixture) => {
          maasFixture = fixture;
          ensureAutoragEnvironmentReady(environment);
        }),
    );

    // Setup can fail or be skipped before the retryable hook assigns the environment.
    afterEach(() => {
      const currentEnvironment = environment as AutoragEnvironment | undefined;
      if (!currentEnvironment?.projectProvisioned) {
        return;
      }
      return resetAutoragEnvironment(currentEnvironment);
    });

    after(() => {
      const currentEnvironment = environment as AutoragEnvironment | undefined;
      if (!currentEnvironment) {
        return;
      }
      return destroyAutoragEnvironment(currentEnvironment);
    });

    it(
      'shows the empty experiments state before shared environment activity',
      { tags: ['@AutoRAG', '@AutoRAGCI', '@AutoRAGRegression', '@Featureflagged'] },
      () => {
        cy.visitWithLogin(autoragExperimentsPage.pathWithDevFlags(), HTPASSWD_CLUSTER_ADMIN_USER);
        autoragExperimentsPage.visit(environment.projectName);
        autoragExperimentsPage.findEmptyState(120000).should('be.visible');
        autoragExperimentsPage.findCreateRunButton().should('be.visible');
        autoragExperimentsPage.findHeaderCreateRunButton().should('not.exist');
      },
    );

    it(
      'rejects unsupported knowledge files',
      { tags: ['@AutoRAG', '@AutoRAGCI', '@AutoRAGRegression', '@Featureflagged'] },
      () => {
        openAutoragConfigureForInputData(
          baseTestData,
          environment.projectName,
          getMaaSFixture(),
          environment,
        );
        autoragConfigurePage.findUploadFileToggle().click();
        autoragConfigurePage.findUploadFileInput().selectFile(
          {
            contents: Cypress.Buffer.from('unsupported', 'utf8'),
            fileName: `invalid-${suiteSuffix}.exe`,
          },
          { force: true },
        );
        autoragConfigurePage.findUploadedFileCell().should('not.exist');
      },
    );

    it(
      'rejects unsupported evaluation files',
      { tags: ['@AutoRAG', '@AutoRAGCI', '@AutoRAGRegression', '@Featureflagged'] },
      () => {
        openAutoragConfigureForInputData(
          baseTestData,
          environment.projectName,
          getMaaSFixture(),
          environment,
        );
        const validKnowledgeFileName = `valid-${suiteSuffix}.txt`;
        environment.ownedS3Prefixes.add(suiteSuffix);
        autoragConfigurePage.findUploadFileToggle().click();
        autoragConfigurePage.findUploadFileInput().selectFile(
          {
            contents: Cypress.Buffer.from('valid AutoRAG knowledge', 'utf8'),
            fileName: validKnowledgeFileName,
          },
          { force: true },
        );
        autoragConfigurePage.findUploadSpinner().should('not.exist');
        autoragConfigurePage.findUploadedFileCell().should('be.visible');
        autoragConfigurePage.findEvaluationFileInput().selectFile(
          {
            contents: Cypress.Buffer.from('[]', 'utf8'),
            fileName: `invalid-${suiteSuffix}.txt`,
          },
          { force: true },
        );
        autoragConfigurePage.findEvaluationFileValue().should('have.value', '');
      },
    );

    it(
      'selects pre-existing knowledge and evaluation objects',
      { tags: ['@AutoRAG', '@AutoRAGCI', '@AutoRAGRegression', '@Featureflagged'] },
      () => {
        const testData = dataFor('existing');
        const uuid = `${suiteSuffix}-existing`;
        cy.readFile(`resources/autorag/${testData.evaluationFile}`).then(
          (evaluationData: unknown) => {
            const inputDataKey = getAutoragInputDataKey(testData, uuid);
            const evaluationKey = `${testData.evaluationFile.replace('.json', '')}-${uuid}.json`;
            configureAndSubmit(testData, uuid, {
              existingInputDataFile: {
                key: inputDataKey,
                fileName: inputDataKey,
                contents: 'Pre-existing AutoRAG document.',
                contentType: 'text/plain',
              },
              existingEvaluationFile: {
                key: evaluationKey,
                fileName: evaluationKey,
                contents: JSON.stringify(evaluationData),
                contentType: 'application/json',
              },
            }).then(stopRun);
          },
        );
      },
    );

    it(
      'submits the Better quality preset and validates the pattern limit',
      { tags: ['@AutoRAG', '@AutoRAGCI', '@AutoRAGRegression', '@Featureflagged'] },
      () => {
        const testData = dataFor('options', {
          preset: 'balanced',
          optimizationMetric: 'ragas:faithfulness',
          maxRagPatterns: 4,
        });
        const uuid = `${suiteSuffix}-options`;
        configureAutoragRun(testData, environment.projectName, uuid, getMaaSFixture(), {
          createConnections: true,
          connectionOwnership: environment.connectionOwnership,
          environment,
        });
        autoragConfigurePage.findEditModelsButton().click();
        autoragConfigurePage.findExperimentSettingsModal().should('be.visible');
        autoragConfigurePage.findModelNameHeader('llm').click();
        autoragConfigurePage.findSelectAllModelsCheckbox('llm').click();
        autoragConfigurePage.findExperimentSettingsCancel().click();
        autoragConfigurePage.findPresetRadio('balanced').click();
        autoragConfigurePage.findOptimizationMetricSelect().click();
        autoragConfigurePage.findMetricOption('ragas:faithfulness').click();
        // PatternFly's controlled NumberInput ignores its transient empty value, so select the
        // current value after clearing before entering the validation value.
        autoragConfigurePage.findMaxRagPatternsInputField().clear().type('{selectall}3').blur();
        autoragConfigurePage.findCreateRunButton().should('be.disabled');
        autoragConfigurePage.findMaxRagPatternsInputField().clear().type('{selectall}4').blur();
        submitAutoragRun(
          testData,
          environment.projectName,
          getAutoragInputDataKey(testData, uuid),
          getMaaSFixture(),
          environment,
        ).then(stopRun);
      },
    );

    it(
      'uploads and stops a supported text input',
      { tags: ['@AutoRAG', '@AutoRAGCI', '@AutoRAGRegression', '@Featureflagged'] },
      () => {
        const testData = dataFor('text');
        configureAndSubmit(testData, `${suiteSuffix}-text`).then(stopRun);
      },
    );

    it(
      'uploads and stops a supported image input',
      { tags: ['@AutoRAG', '@AutoRAGCI', '@AutoRAGRegression', '@Featureflagged'] },
      () => {
        const testData = dataFor('image', {
          documentFile: 'autorag-test-image.png',
          evaluationFile: 'autorag-image-evaluation-data.json',
        });
        configureAndSubmit(testData, `${suiteSuffix}-image`).then(stopRun);
      },
    );

    it(
      'uploads and stops a supported audio input',
      { tags: ['@AutoRAG', '@AutoRAGCI', '@AutoRAGRegression', '@Featureflagged'] },
      () => {
        const testData = dataFor('audio', {
          documentFile: 'autorag-test-audio.wav',
          evaluationFile: 'autorag-audio-evaluation-data.json',
        });
        configureAndSubmit(testData, `${suiteSuffix}-audio`).then(stopRun);
      },
    );

    // Keep each variation as an explicit `it` registration so CI's static E2E inventory counts it.
    const submitMetricVariation = (label: string, metric: string): void => {
      const testData = dataFor(`metric-${label}`, { optimizationMetric: metric });
      const uuid = `${suiteSuffix}-metric-${label}`;
      configureAutoragRun(testData, environment.projectName, uuid, getMaaSFixture(), {
        createConnections: true,
        connectionOwnership: environment.connectionOwnership,
        environment,
      });
      autoragConfigurePage.findOptimizationMetricSelect().click();
      autoragConfigurePage.findMetricOption(metric).click();
      submitAutoragRun(
        testData,
        environment.projectName,
        getAutoragInputDataKey(testData, uuid),
        getMaaSFixture(),
        environment,
      ).then(stopRun);
    };

    it(
      'submits the answer-correctness metric variation',
      { tags: ['@AutoRAG', '@AutoRAGCI', '@AutoRAGRegression', '@Featureflagged'] },
      () => submitMetricVariation('answer-correctness', 'unitxt:answer_correctness'),
    );

    it(
      'submits the faithfulness metric variation',
      { tags: ['@AutoRAG', '@AutoRAGCI', '@AutoRAGRegression', '@Featureflagged'] },
      () => submitMetricVariation('faithfulness', 'unitxt:faithfulness'),
    );

    it(
      'submits the overall-score metric variation',
      { tags: ['@AutoRAG', '@AutoRAGCI', '@AutoRAGRegression', '@Featureflagged'] },
      () => submitMetricVariation('overall-score', 'custom:overall_score'),
    );

    it(
      'stops, retries, and cancels reconfigure for a run',
      { tags: ['@AutoRAG', '@AutoRAGCI', '@AutoRAGRegression', '@Featureflagged'] },
      () => {
        const testData = dataFor('management');
        const uuid = `${suiteSuffix}-management`;
        configureAndSubmit(testData, uuid).then((runId) => {
          stopRun(runId);
          autoragExperimentsPage.visit(environment.projectName);
          autoragResultsPage.findRunActionsToggle(runId).click();
          cy.intercept('POST', '**/autorag/api/v1/pipeline-runs/*/retry*').as('autoragRetryRun');
          autoragResultsPage.findRetryRunAction().click();
          cy.wait('@autoragRetryRun').then(({ request, response }) => {
            expect(request.url).to.include(
              `/autorag/api/v1/pipeline-runs/${encodeURIComponent(runId)}/retry`,
            );
            expect(response?.statusCode).to.be.within(200, 299);
          });
          autoragExperimentsPage.visit(environment.projectName);
          autoragResultsPage.findRunActionsToggle(runId).click();
          autoragResultsPage.findReconfigureRunAction().click();
          autoragConfigurePage.findNameInput({ timeout: 120000 }).should('be.visible');
          autoragConfigurePage.findCancelButton().click();
        });
      },
    );

    it(
      'submits an optimization configuration without waiting for completion',
      {
        tags: ['@AutoRAG', '@AutoRAGCI', '@AutoRAGRegression', '@Featureflagged'],
      },
      () => {
        const testData = dataFor('optimization-submit', {
          optimizationMetric: 'unitxt:faithfulness',
        });
        const uuid = `${suiteSuffix}-optimization-submit`;
        configureAutoragRun(testData, environment.projectName, uuid, getMaaSFixture(), {
          createConnections: true,
          connectionOwnership: environment.connectionOwnership,
          environment,
        });
        autoragConfigurePage.findOptimizationMetricSelect().click();
        autoragConfigurePage.findMetricOption('unitxt:faithfulness').click();
        submitAutoragRun(
          testData,
          environment.projectName,
          getAutoragInputDataKey(testData, uuid),
          getMaaSFixture(),
          environment,
        ).then(stopRun);
      },
    );

    const configureProvider = (provider: 'milvus' | 'neo4j', testContext: Mocha.Context): void => {
      const fixture = resolveAutoragVectorDbFixture(provider);
      if (!fixture) {
        testContext.skip();
        return;
      }
      const testData = dataFor(`provider-${provider}`);
      const uuid = `${suiteSuffix}-provider-${provider}`;
      configureAutoragRun(testData, environment.projectName, uuid, getMaaSFixture(), {
        createConnections: true,
        connectionOwnership: environment.connectionOwnership,
        databaseProvider: provider,
        vectorDbFixture: fixture,
        environment,
      });
      autoragConfigurePage
        .findDatabaseSelector()
        .find('input')
        .should('have.value', testData.vectorDbSecretName);
    };

    it(
      'creates and selects a milvus connection',
      { tags: ['@AutoRAG', '@AutoRAGCI', '@AutoRAGRegression', '@Featureflagged'] },
      function configureMilvusProvider() {
        configureProvider('milvus', this);
      },
    );

    it(
      'creates and selects a neo4j connection',
      { tags: ['@AutoRAG', '@AutoRAGCI', '@AutoRAGRegression', '@Featureflagged'] },
      function configureNeo4jProvider() {
        configureProvider('neo4j', this);
      },
    );
  },
);
