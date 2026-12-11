import yaml from 'js-yaml';
import { deleteOpenShiftProject } from '../../../utils/oc_commands/project';
import { retryableBefore } from '../../../utils/retryableHooks';
import { generateTestUUID } from '../../../utils/uuidGenerator';
import type { AutoragTestData } from '../../../types';
import { autoragConfigurePage } from '../../../pages/autorag/configurePage';
import { autoragResultsPage } from '../../../pages/autorag/resultsPage';
import {
  createAutoragEnvironment,
  destroyAutoragEnvironment,
  ensureAutoragEnvironmentReady,
  type AutoragEnvironment,
} from '../../../utils/autoragEnvironment';
import {
  checkAutoragMaaSReadiness,
  configureAutoragRun,
  getAutoragInputDataKey,
  resolveAutoragVectorDbFixture,
  submitAutoragRun,
  verifyAutoragResultsInteraction,
  waitForAutoragRunCompletion,
  type AutoragMaaSFixture,
  type AutoragVectorDbFixture,
} from '../../../utils/autoragTestFlows';

type CompletionProvider = 'pgvector' | 'milvus' | 'neo4j';

export const defineAutoragCompletionSuite = (
  provider: CompletionProvider,
  providerLabel: string,
  laneTag: string,
): void => {
  const providerFixture: AutoragVectorDbFixture | undefined =
    provider === 'pgvector' ? undefined : resolveAutoragVectorDbFixture(provider);

  describe(`AutoRAG ${providerLabel} completion/results`, () => {
    const suiteSuffix = `${generateTestUUID()}-${Date.now().toString(36).slice(-4)}`;
    let testData: AutoragTestData;
    let maasFixture: AutoragMaaSFixture | undefined;
    let environment: AutoragEnvironment | undefined;
    let ready = false;

    retryableBefore(() => {
      if (provider !== 'pgvector' && !providerFixture) {
        return;
      }

      return cy
        .fixture(
          provider === 'pgvector'
            ? 'e2e/autorag/testAutoragOptimization.yaml'
            : 'e2e/autorag/testAutoragVectorDatabaseProviders.yaml',
          'utf8',
        )
        .then((yamlContent: string) => {
          testData = yaml.load(yamlContent) as AutoragTestData;
          environment = createAutoragEnvironment(
            testData,
            `${testData.projectNamePrefix}-${provider}-${suiteSuffix}`,
            { provisionPgvector: provider === 'pgvector' },
          );
        })
        .then(() => checkAutoragMaaSReadiness(testData))
        .then((fixture) => {
          maasFixture = fixture;
          if (!fixture.supportsCompletionResults || !environment) {
            return;
          }
          ensureAutoragEnvironmentReady(environment);
          ready = true;
        });
    });

    after(() => {
      if (!environment) {
        return;
      }
      destroyAutoragEnvironment(environment);
      deleteOpenShiftProject(environment.projectName, {
        wait: false,
        ignoreNotFound: true,
      });
    });

    it(
      `completes a ${providerLabel} run and exercises the full results matrix`,
      {
        tags: [
          '@AutoRAG',
          '@AutoRAGOptimization',
          laneTag,
          '@AutoRAGRegression',
          '@Featureflagged',
        ],
        retries: { runMode: 0, openMode: 0 },
      },
      function completeRunAndVerifyResults() {
        if (!providerFixture && provider !== 'pgvector') {
          this.skip();
        }
        if (!ready || !environment || !maasFixture) {
          this.skip();
          return;
        }

        const runEnvironment = environment;
        const runMaaSFixture = maasFixture;
        const uuid = `${suiteSuffix}-completion`;
        const completionData: AutoragTestData = {
          ...testData,
          runName: `${testData.runName}-${provider}-completion`,
          optimizationMetric: 'unitxt:faithfulness',
        };

        configureAutoragRun(completionData, runEnvironment.projectName, uuid, runMaaSFixture, {
          createConnections: true,
          connectionOwnership: runEnvironment.connectionOwnership,
          databaseProvider: provider === 'pgvector' ? undefined : provider,
          vectorDbFixture: providerFixture,
          environment: runEnvironment,
        });
        autoragConfigurePage.findOptimizationMetricSelect().click();
        autoragConfigurePage.findMetricOption('unitxt:faithfulness').click();
        submitAutoragRun(
          completionData,
          runEnvironment.projectName,
          getAutoragInputDataKey(completionData, uuid),
          runMaaSFixture,
          runEnvironment,
        ).then(() => {
          waitForAutoragRunCompletion();
          verifyAutoragResultsInteraction();
          autoragResultsPage.findRunStatusLabel().should('not.match', /CANCEL|FAIL/i);
        });
      },
    );
  });
};
