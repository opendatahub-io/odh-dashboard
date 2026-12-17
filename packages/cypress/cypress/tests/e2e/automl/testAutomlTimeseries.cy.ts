import yaml from 'js-yaml';
import { deleteOpenShiftProject } from '../../../utils/oc_commands/project';
import { deleteAutoXS3TestFiles } from '../../../utils/oc_commands/autoXS3Cleanup';
import { provisionProjectForAutoX } from '../../../utils/autoXPipelines';
import { retryableBefore } from '../../../utils/retryableHooks';
import { generateAutoXTestId } from '../../../utils/autoXTestId';
import type { AutomlTestData } from '../../../types';
import { automlConfigurePage } from '../../../pages/automl/configurePage';
import type { AutomlSourceRunState } from '../../../utils/automlTestFlows';
import {
  configureAutomlRun,
  ensureCompletedAutomlRun,
  submitAutomlRun,
  waitForAutomlRunCompletion,
  verifyAutomlResultsInteraction,
  verifyAutomlReconfiguration,
  verifyAndChangeOptimizationMetric,
} from '../../../utils/automlTestFlows';

const uuid = generateAutoXTestId();

describe('AutoML Time Series Forecasting E2E', { testIsolation: false }, () => {
  let testData: AutomlTestData;
  let projectName: string;
  const sourceRun: AutomlSourceRunState = {};
  let projectProvisioned = false;
  retryableBefore(() => {
    if (projectProvisioned) {
      return;
    }
    cy.fixture('e2e/automl/testAutomlTimeseries.yaml', 'utf8')
      .then((yamlContent: string) => {
        testData = yaml.load(yamlContent) as AutomlTestData;
        projectName = `${testData.projectNamePrefix}-${uuid}`;
      })
      .then(() => {
        provisionProjectForAutoX(projectName, testData.dspaSecretName, testData.awsBucket);
      })
      .then(() => {
        projectProvisioned = true;
      });
  });

  after(() => {
    deleteAutoXS3TestFiles(projectName, testData.awsBucket, `*${uuid}*`);
    deleteOpenShiftProject(projectName, { wait: false, ignoreNotFound: true });
  });

  it(
    'Can create and submit an AutoML time series forecasting run',
    {
      tags: ['@AutoML', '@AutoMLRegression', '@Featureflagged'],
      retries: { runMode: 0, openMode: 0 },
    },
    () => {
      configureAutomlRun(testData, projectName, uuid).then((resolvedKey) => {
        sourceRun.trainingDataKey = resolvedKey;
      });

      cy.step('Select target column');
      automlConfigurePage.findTargetColumnSelect().should('not.be.disabled').click();
      automlConfigurePage.findSelectOption(new RegExp(testData.targetColumn as string)).click();

      cy.step('Select Time Series Forecasting prediction type');
      automlConfigurePage.findTaskTypeCard('timeseries').click();

      cy.step('Select timestamp column');
      automlConfigurePage.findTimestampColumnSelect().should('not.be.disabled').click();
      automlConfigurePage.findSelectOption(new RegExp(testData.timestampColumn as string)).click();

      cy.step('Select ID column');
      automlConfigurePage.findIdColumnSelect().should('not.be.disabled').click();
      automlConfigurePage.findSelectOption(new RegExp(testData.idColumn as string)).click();

      cy.step('Verify run preset defaults to Faster');
      automlConfigurePage.findPresetRadio('speed').should('be.checked');

      cy.step('Set top N models to minimize run time');
      automlConfigurePage.findTopNInputField().type(`{selectall}${testData.topN as number}`);

      verifyAndChangeOptimizationMetric(
        testData.defaultMetricLabel as string,
        testData.changedMetricKey as string,
        testData.changedMetricLabel as string,
      );

      submitAutomlRun();

      cy.step('Wait for run to complete and verify leaderboard');
      waitForAutomlRunCompletion();
      cy.url().then((resultsUrl) => {
        sourceRun.resultsUrl = resultsUrl;
      });
    },
  );

  it(
    'Can interact with results page (leaderboard, model details, download)',
    { tags: ['@AutoML', '@AutoMLRegression', '@Featureflagged'] },
    () => {
      ensureCompletedAutomlRun(testData, sourceRun, projectName, uuid);
      verifyAutomlResultsInteraction('timeseries');
    },
  );
  it(
    'Can discard draft edits and submit a reconfigured run without changing the source',
    { tags: ['@AutoML', '@AutoMLRegression', '@Featureflagged'] },
    () => {
      verifyAutomlReconfiguration(testData, sourceRun, projectName, uuid);
    },
  );
});
