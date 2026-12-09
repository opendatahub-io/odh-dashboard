import yaml from 'js-yaml';
import { deleteOpenShiftProject } from '../../../utils/oc_commands/project';
import { deleteAutoXS3TestFiles } from '../../../utils/oc_commands/autoXS3Cleanup';
import { provisionProjectForAutoX } from '../../../utils/autoXPipelines';
import { retryableBefore } from '../../../utils/retryableHooks';
import { generateTestUUID } from '../../../utils/uuidGenerator';
import type { AutoragTestData } from '../../../types';
import { autoragConfigurePage } from '../../../pages/autorag/configurePage';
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

describe('AutoRAG configure options E2E', () => {
  const uuid = generateTestUUID();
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
      .fixture('e2e/autorag/testAutoragOptimization.yaml', 'utf8')
      .then((yamlContent: string) => {
        testData = yaml.load(yamlContent) as AutoragTestData;
        projectName = `${testData.projectNamePrefix}-options-${uuid}`;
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
    'submits the Better quality preset, evaluator-qualified metric, and valid pattern limit',
    { tags: ['@AutoRAG', '@AutoRAGRegression', '@Featureflagged'] },
    () => {
      const optionsData: AutoragTestData = {
        ...testData,
        preset: 'balanced',
        optimizationMetric: 'ragas:faithfulness',
      };

      configureAutoragRun(optionsData, projectName, uuid, getMaaSFixture(), {
        createConnections: true,
        connectionOwnership,
      });

      autoragConfigurePage.findSelectModelsButton().click();
      autoragConfigurePage.findExperimentSettingsModal().should('be.visible');
      autoragConfigurePage.findFoundationModelsTab().click();
      autoragConfigurePage.findModelNameHeader('llm').click();
      autoragConfigurePage.findSelectAllModelsCheckbox('llm').click();
      autoragConfigurePage.findExperimentSettingsCancel().click();
      autoragConfigurePage.findExperimentSettingsModal().should('not.exist');

      autoragConfigurePage.findPresetRadio('balanced').click();
      autoragConfigurePage.findPresetRadio('balanced').should('be.checked');
      autoragConfigurePage.findOptimizationMetricSelect().click();
      autoragConfigurePage.findMetricOption('ragas:faithfulness').click();
      autoragConfigurePage.findMaxRagPatternsInputField().clear().type('3').blur();
      autoragConfigurePage.findMaxRagPatternsError().should('be.visible');
      autoragConfigurePage.findMaxRagPatternsInputField().clear().type('4');

      submitAutoragRun(
        optionsData,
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
