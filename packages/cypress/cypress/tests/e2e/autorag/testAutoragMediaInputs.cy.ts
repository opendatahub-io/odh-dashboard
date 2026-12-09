import yaml from 'js-yaml';
import { deleteOpenShiftProject } from '../../../utils/oc_commands/project';
import { deleteAutoXS3TestFiles } from '../../../utils/oc_commands/autoXS3Cleanup';
import { provisionProjectForAutoX } from '../../../utils/autoXPipelines';
import { retryableBefore } from '../../../utils/retryableHooks';
import { generateTestUUID } from '../../../utils/uuidGenerator';
import type { AutoragTestData } from '../../../types';
import { autoragResultsPage } from '../../../pages/autorag/resultsPage';
import {
  cleanupAutoragInfrastructure,
  provisionAutoragPgvector,
} from '../../../utils/oc_commands/autoragInfra';
import {
  checkAutoragMaaSReadiness,
  configureAutoragRun,
  getAutoragInputDataKey,
  submitAutoragRun,
  type AutoragConnectionOwnership,
  type AutoragMaaSFixture,
} from '../../../utils/autoragTestFlows';

const createMediaSuite = (
  media: 'image' | 'audio',
  documentFile: string,
  evaluationFile: string,
): void => {
  const uuid = generateTestUUID();

  describe(`AutoRAG ${media} input E2E`, () => {
    let baseTestData: AutoragTestData;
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
          baseTestData = yaml.load(yamlContent) as AutoragTestData;
          testData = {
            ...baseTestData,
            documentFile,
            evaluationFile,
            runName: `${baseTestData.runName}-${media}`,
          };
          projectName = `${baseTestData.projectNamePrefix}-${media}-${uuid}`;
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
      `uploads and submits a supported ${media} knowledge input`,
      { tags: ['@AutoRAG', '@AutoRAGRegression', '@Featureflagged'] },
      () => {
        configureAutoragRun(testData, projectName, uuid, getMaaSFixture(), {
          createConnections: true,
          connectionOwnership,
        });

        submitAutoragRun(
          testData,
          projectName,
          getAutoragInputDataKey(testData, uuid),
          getMaaSFixture(),
        ).then(() => {
          autoragResultsPage.findStopRunButton().click();
          autoragResultsPage.findStopRunModal().should('be.visible');
          autoragResultsPage.findConfirmStopRunButton().click();
        });
      },
    );
  });
};

createMediaSuite('image', 'autorag-test-image.png', 'autorag-image-evaluation-data.json');
createMediaSuite('audio', 'autorag-test-audio.wav', 'autorag-audio-evaluation-data.json');
