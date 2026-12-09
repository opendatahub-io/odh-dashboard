import yaml from 'js-yaml';
import { deleteOpenShiftProject } from '../../../utils/oc_commands/project';
import { deleteAutoXS3TestFiles } from '../../../utils/oc_commands/autoXS3Cleanup';
import { provisionProjectForAutoX } from '../../../utils/autoXPipelines';
import { retryableBefore } from '../../../utils/retryableHooks';
import { generateTestUUID } from '../../../utils/uuidGenerator';
import type { AutoragTestData } from '../../../types';
import { autoragConfigurePage } from '../../../pages/autorag/configurePage';
import { cleanupAutoragInfrastructure } from '../../../utils/oc_commands/autoragInfra';
import {
  checkAutoragMaaSReadiness,
  configureAutoragRun,
  getAutoragInputDataKey,
  resolveAutoragVectorDbFixture,
  submitAutoragRun,
  verifyAutoragResultsInteraction,
  waitForAutoragRunCompletion,
} from '../../../utils/autoragTestFlows';
import type {
  AutoragConnectionOwnership,
  AutoragMaaSFixture,
  AutoragVectorDbFixture,
} from '../../../utils/autoragTestFlows';

const createProviderSuite = (
  provider: AutoragVectorDbFixture['provider'],
  providerLabel: string,
): void => {
  const providerFixture = resolveAutoragVectorDbFixture(provider);
  const uuid = generateTestUUID();

  describe(`AutoRAG ${providerLabel} provider E2E`, () => {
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

    retryableBefore(() => {
      if (!providerFixture) {
        return;
      }

      return cy
        .fixture('e2e/autorag/testAutoragVectorDatabaseProviders.yaml', 'utf8')
        .then((yamlContent: string) => {
          testData = yaml.load(yamlContent) as AutoragTestData;
          projectName = `${testData.projectNamePrefix}-${provider}-${uuid}`;
          cleanupReady = true;
        })
        .then(() => checkAutoragMaaSReadiness(testData))
        .then((fixture) => {
          maasFixture = fixture;
          provisionProjectForAutoX(projectName, testData.dspaSecretName, testData.awsBucket);
        });
    });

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
      `Can create and select a ${providerLabel} connection through the dashboard`,
      { tags: ['@AutoRAG', '@AutoRAGCI', '@AutoRAGRegression', '@Featureflagged'] },
      function configureProvider() {
        if (!providerFixture) {
          Cypress.log({
            name: 'skip',
            message: `${providerLabel} coverage requires AUTORAG_${provider.toUpperCase()}_* test variables.`,
          });
          this.skip();
        }

        configureAutoragRun(testData, projectName, uuid, getMaaSFixture(), {
          createConnections: true,
          connectionOwnership,
          databaseProvider: provider,
          vectorDbFixture: providerFixture,
        });

        autoragConfigurePage
          .findDatabaseSelector()
          .find('input')
          .should('have.value', testData.vectorDbSecretName);
        autoragConfigurePage.findCreateRunButton({ timeout: 120000 }).should('be.enabled');
      },
    );

    it(
      `Can complete an AutoRAG run with ${providerLabel}`,
      {
        tags: ['@AutoRAG', '@AutoRAGCI', '@AutoRAGRegression', '@Featureflagged'],
        retries: { runMode: 0, openMode: 0 },
      },
      function completeProviderRun() {
        if (!providerFixture) {
          Cypress.log({
            name: 'skip',
            message: `${providerLabel} completion requires its test variables.`,
          });
          this.skip();
        }

        const fixture = getMaaSFixture();
        if (!fixture.supportsCompletionResults) {
          Cypress.log({
            name: 'skip',
            message: `${providerLabel} completion requires live MaaS, S3, and the externally managed provider.`,
          });
          this.skip();
        }

        configureAutoragRun(testData, projectName, `${uuid}-completion`, fixture, {
          createConnections: true,
          connectionOwnership,
          databaseProvider: provider,
          vectorDbFixture: providerFixture,
        });

        submitAutoragRun(
          testData,
          projectName,
          getAutoragInputDataKey(testData, `${uuid}-completion`),
          fixture,
        ).then(() => {
          waitForAutoragRunCompletion();
          verifyAutoragResultsInteraction();
        });
      },
    );
  });
};

createProviderSuite('milvus', 'Milvus');
createProviderSuite('neo4j', 'Neo4j');
