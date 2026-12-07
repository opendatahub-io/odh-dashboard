import yaml from 'js-yaml';
import { deleteOpenShiftProject } from '../../../utils/oc_commands/project';
import { deleteAutoXS3TestFiles } from '../../../utils/oc_commands/autoXS3Cleanup';
import { provisionProjectForAutoX } from '../../../utils/autoXPipelines';
import { retryableBefore } from '../../../utils/retryableHooks';
import { generateTestUUID } from '../../../utils/uuidGenerator';
import type { AutomlTestData } from '../../../types';
import { automlConfigurePage } from '../../../pages/automl/configurePage';
import { automlResultsPage } from '../../../pages/automl/resultsPage';
import type { AutomlSourceRunState } from '../../../utils/automlTestFlows';
import {
  configureAutomlRun,
  submitAutomlRun,
  waitForAutomlRunCompletion,
  verifyAutomlLeaderboardColumns,
  verifyAutomlResultsInteraction,
  verifyAutomlReconfiguration,
  verifyAndChangeOptimizationMetric,
} from '../../../utils/automlTestFlows';

const uuid = generateTestUUID();

describe('AutoML Binary Classification E2E', { testIsolation: false }, () => {
  let testData: AutomlTestData;
  let projectName: string;
  const sourceRun: AutomlSourceRunState = {};
  let projectProvisioned = false;
  retryableBefore(() => {
    if (projectProvisioned) {
      return;
    }
    cy.fixture('e2e/automl/testAutomlBinaryClassification.yaml', 'utf8')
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
    'Can create and submit an AutoML binary classification run',
    { tags: ['@AutoML', '@AutoMLCI', '@Featureflagged'] },
    () => {
      configureAutomlRun(testData, projectName, uuid).then((resolvedKey) => {
        sourceRun.trainingDataKey = resolvedKey;
      });

      cy.step('Select target column');
      automlConfigurePage.findTargetColumnSelect().should('not.be.disabled').click();
      automlConfigurePage.findSelectOption(new RegExp(testData.labelColumn as string)).click();

      cy.step('Select Binary Classification prediction type');
      automlConfigurePage.findTaskTypeCard('binary').click();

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
    },
  );

  it(
    'Verify binary classification run completes with leaderboard',
    {
      tags: ['@AutoML', '@AutoMLRegression', '@Featureflagged'],
      retries: { runMode: 0, openMode: 0 },
    },
    () => {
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
      cy.step('Reset results page state so retries start with default columns and closed modals');
      automlResultsPage.reload();
      automlResultsPage.findLeaderboardTable().should('be.visible');
      automlResultsPage.findManageColumnsModal().should('not.exist');
      verifyAutomlLeaderboardColumns();
      verifyAutomlResultsInteraction('binary');
    },
  );

  it(
    'Can open register model modal from model details',
    { tags: ['@AutoML', '@AutoMLRegression', '@Featureflagged'] },
    () => {
      cy.step('Open model details for top-ranked model');
      automlResultsPage.findModelLink(1).click();
      automlResultsPage.findModelDetailsModal().should('be.visible');

      cy.step('Open actions menu and click register model');
      automlResultsPage.findModelDetailsActionsToggle().click();
      automlResultsPage.findRegisterModelAction().click();

      cy.step('Verify register model modal is visible');
      automlResultsPage.findRegisterModelModal().should('be.visible');
      automlResultsPage.findRegisterModelNameInput().should('be.visible');
      automlResultsPage.findRegisterModelDescriptionInput().should('be.visible');

      cy.step('Verify registry select or no-registries warning is shown');
      automlResultsPage
        .findRegisterModelModal()
        .should('be.visible')
        .and(($modal) => {
          const hasRegistrySelect =
            $modal.find('[data-testid="registry-select-toggle"]').length > 0;
          const hasNoRegistriesWarning = $modal
            .text()
            .includes('No model registries are available');
          // eslint-disable-next-line @typescript-eslint/no-unused-expressions
          expect(hasRegistrySelect || hasNoRegistriesWarning).to.be.true;
        });

      cy.step('Cancel register model modal');
      automlResultsPage.findRegisterModelCancelButton().click();
      automlResultsPage.findRegisterModelModal().should('not.exist');
    },
  );
  it(
    'Can restore saved run settings and discard reconfiguration changes',
    { tags: ['@AutoML', '@AutoMLRegression', '@Featureflagged'] },
    () => {
      verifyAutomlReconfiguration(testData, sourceRun, projectName, uuid);
    },
  );
});
