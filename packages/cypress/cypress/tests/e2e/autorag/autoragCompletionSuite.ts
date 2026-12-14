import yaml from 'js-yaml';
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

type AutoragCompletionTest = (this: Mocha.Context) => void;

export const setupAutoragCompletionSuite = (
  provider: CompletionProvider,
): AutoragCompletionTest => {
  const providerFixture: AutoragVectorDbFixture | undefined =
    provider === 'pgvector' ? undefined : resolveAutoragVectorDbFixture(provider);

  // User decision: keep project identity deterministic for the spec/CI execution so a rerun
  // can reclaim an interrupted environment through createCleanProject.
  const suiteSuffix = generateTestUUID();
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
    return destroyAutoragEnvironment(environment);
  });

  return function completeRunAndVerifyResults() {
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
      autoragResultsPage
        .findRunStatusLabel()
        .invoke('text')
        .should('not.match', /CANCEL|FAIL/i);
    });
  };
};
