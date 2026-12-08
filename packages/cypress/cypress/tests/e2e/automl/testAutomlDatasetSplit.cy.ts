import yaml from 'js-yaml';
import type { AutomlTestData } from '../../../types';
import { automlConfigurePage } from '../../../pages/automl/configurePage';
import { provisionProjectForAutoX } from '../../../utils/autoXPipelines';
import {
  configureAutomlRun,
  submitAutomlRun,
  verifyAutomlRunSubmitted,
} from '../../../utils/automlTestFlows';
import { deleteAutoXS3TestFiles } from '../../../utils/oc_commands/autoXS3Cleanup';
import { deleteOpenShiftProject } from '../../../utils/oc_commands/project';
import { retryableBefore } from '../../../utils/retryableHooks';
import { generateTestUUID } from '../../../utils/uuidGenerator';

const uuid = generateTestUUID();

// RHAI-22660: exercise both dataset configurations against the real AutoML BFF.
describe('AutoML training and validation files E2E', () => {
  let testData: AutomlTestData;
  let projectName: string;

  retryableBefore(() =>
    cy
      .fixture('e2e/automl/testAutomlDatasetSplit.yaml', 'utf8')
      .then((yamlContent: string) => {
        testData = yaml.load(yamlContent) as AutomlTestData;
        projectName = `${testData.projectNamePrefix}-${uuid}`;
      })
      .then(() => {
        provisionProjectForAutoX(projectName, testData.dspaSecretName, testData.awsBucket);
      }),
  );

  after(() => {
    deleteAutoXS3TestFiles(projectName, testData.awsBucket, `*${uuid}*`);
    deleteOpenShiftProject(projectName, { wait: false, ignoreNotFound: true });
  });

  const scenarios = [
    { mode: 'auto', description: 'a single file for training and validation' },
    { mode: 'separate', description: 'different files for training and validation' },
  ] as const;

  scenarios.forEach(({ mode, description }) => {
    it(
      `Can submit an AutoML run using ${description}`,
      { tags: ['@AutoML', '@AutoMLCI', '@Featureflagged'] },
      () => {
        const scenarioUuid = `${uuid}-${mode}-${Cypress.currentRetry}`;
        const scenarioData = {
          ...testData,
          runName: `${testData.runName}-${scenarioUuid}`,
          validationDataFile: mode === 'separate' ? testData.validationDataFile : undefined,
        };
        configureAutomlRun(scenarioData, projectName, scenarioUuid);

        if (mode === 'auto') {
          cy.step('Verify a single dataset is sufficient in automatic split mode');
          automlConfigurePage.findAutoSplitRadio().should('be.checked');
          automlConfigurePage.findTestAccordion().should('not.exist');
        } else {
          automlConfigurePage.findSeparateDatasetsRadio().should('be.checked');
        }

        cy.step('Configure the prediction task');
        automlConfigurePage.findTargetColumnSelect().should('be.enabled').click();
        automlConfigurePage.findSelectOption(testData.labelColumn as string).click();
        automlConfigurePage.findTaskTypeCard(testData.taskType).click();
        automlConfigurePage
          .findTopNInputField()
          .type(`{selectall}${String(testData.topN)}`)
          .should('have.value', String(testData.topN));
        automlConfigurePage.findCreateRunButton().should('be.enabled');

        cy.step('Observe the submitted dataset parameters without stubbing the backend');
        cy.intercept('POST', '**/automl/api/v1/pipeline-runs?*').as('createDatasetSplitRun');
        submitAutomlRun();
        cy.wait('@createDatasetSplitRun').then(({ request, response }) => {
          const parameters: Record<string, unknown> = request.body;
          expect(response?.statusCode).to.be.oneOf([200, 201]);
          expect(parameters.train_data_file_key).to.equal(
            `${testData.trainingDataFile.replace('.csv', '')}-${scenarioUuid}.csv`,
          );
          expect(parameters.train_data_secret_name).to.equal(
            `aws-connection-${testData.secretName}`,
          );
          expect(parameters.train_data_bucket_name).to.be.a('string').and.not.equal('');

          if (mode === 'separate') {
            expect(parameters.test_data_file_key).to.equal(
              `${(testData.validationDataFile as string).replace('.csv', '')}-${scenarioUuid}.csv`,
            );
            expect(parameters.test_data_file_key).not.to.equal(parameters.train_data_file_key);
            expect(parameters.test_data_bucket_name).to.equal(parameters.train_data_bucket_name);
          } else {
            expect(parameters).not.to.have.property('test_data_file_key');
            expect(parameters).not.to.have.property('test_data_bucket_name');
          }
        });

        verifyAutomlRunSubmitted(projectName, scenarioData.runName);
      },
    );
  });
});
