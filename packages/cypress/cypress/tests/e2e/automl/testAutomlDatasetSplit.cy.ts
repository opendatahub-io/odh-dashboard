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
import { deleteOpenShiftProjectBestEffort } from '../../../utils/oc_commands/project';
import { retryableBefore } from '../../../utils/retryableHooks';
import { generateAutoXTestId } from '../../../utils/autoXTestId';
import { stopAutomlRun } from '../../../utils/automlRunCleanup';

const uuid = generateAutoXTestId();

// RHAI-22660: exercise both dataset configurations against the real AutoML BFF.
describe('AutoML training and validation files E2E', () => {
  let testData: AutomlTestData;
  let projectName = '';
  let projectProvisioned = false;
  let projectCreated = false;
  let activeRunId: string | undefined;
  let submissionPending = false;

  retryableBefore(() => {
    // Do not retry provisioning or submit another run while its predecessor is unresolved.
    if (activeRunId || submissionPending) {
      throw new Error('Cannot reprovision the AutoML project while a run may still be active.');
    }
    if (projectProvisioned) {
      return;
    }
    return cy
      .fixture('e2e/automl/testAutomlDatasetSplit.yaml', 'utf8')
      .then((yamlContent: string) => {
        testData = yaml.load(yamlContent) as AutomlTestData;
        projectName = `${testData.projectNamePrefix}-${uuid}`;
      })
      .then(() => {
        provisionProjectForAutoX(projectName, testData.dspaSecretName, testData.awsBucket, {
          // A setup retry may replace only the project created by this execution.
          replaceExistingProject: projectCreated,
          onProjectCreated: () => {
            projectCreated = true;
          },
        });
      })
      .then(() => {
        projectProvisioned = true;
      });
  });

  afterEach(function stopSubmittedRun() {
    const testFailed = this.currentTest?.state === 'failed';
    if (activeRunId) {
      stopAutomlRun(projectName, activeRunId).then((stopped) => {
        if (stopped) {
          activeRunId = undefined;
        } else {
          cy.log('WARNING: Could not confirm run termination; retaining its project and inputs.');
          if (!testFailed) {
            throw new Error('AutoML run did not reach a terminal state during cleanup.');
          }
        }
      });
    }
  });

  after(() => {
    if (!projectName || !projectCreated) {
      return;
    }
    if (activeRunId || submissionPending) {
      cy.log(
        `WARNING: Retaining ${projectName} and its S3 inputs because a run may still be active.`,
      );
      return;
    }
    if (projectProvisioned) {
      deleteAutoXS3TestFiles(projectName, testData.awsBucket, `*${uuid}*`);
    }
    deleteOpenShiftProjectBestEffort(projectName);
  });

  const scenarios = [
    { mode: 'auto', description: 'a single file for training and validation' },
    { mode: 'separate', description: 'different files for training and validation' },
  ] as const;

  scenarios.forEach(({ mode, description }) => {
    it(
      `Can submit an AutoML run using ${description}`,
      { tags: ['@AutoML', '@Featureflagged'] },
      () => {
        // Do not launch another run if the previous attempt could not be stopped.
        expect(activeRunId, 'previous run was stopped').to.equal(undefined);
        expect(submissionPending, 'previous submission was accounted for').to.equal(false);
        const scenarioUuid = `${uuid}-${mode}-${Cypress.currentRetry}`;
        const scenarioData = {
          ...testData,
          runName: `${testData.runName}-${scenarioUuid}`,
          validationDataFile: mode === 'separate' ? testData.validationDataFile : undefined,
        };
        let trainingDataKey: string;
        let validationDataKey: string | undefined;
        configureAutomlRun(scenarioData, projectName, scenarioUuid, {
          onValidationDataUploaded: (key) => {
            validationDataKey = key;
          },
        }).then((key) => {
          trainingDataKey = key;
        });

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
        cy.intercept('POST', '**/automl/api/v1/pipeline-runs?*', (request) => {
          submissionPending = true;
          // Record the run before UI assertions, so failed redirects can still be cleaned up.
          request.on('response', (response) => {
            const runId = response.body?.data?.run_id;
            if (typeof runId === 'string' && runId) {
              activeRunId = runId;
              submissionPending = false;
            } else if ([400, 401, 403, 413, 422].includes(response.statusCode)) {
              // Validation/auth rejections did not create a run. Keep ambiguous
              // outcomes (including timeouts, 5xx, and missing responses) pending.
              submissionPending = false;
            }
          });
        }).as('createDatasetSplitRun');
        submitAutomlRun();
        cy.wait('@createDatasetSplitRun').then(({ request, response }) => {
          const parameters: Record<string, unknown> = request.body;
          expect(response?.statusCode).to.be.oneOf([200, 201]);
          expect(trainingDataKey).to.be.a('string').and.not.equal('');
          expect(parameters.train_data_file_key).to.equal(trainingDataKey);
          expect(parameters.train_data_secret_name).to.equal(
            `aws-connection-${testData.secretName}`,
          );
          expect(parameters.train_data_bucket_name).to.be.a('string').and.not.equal('');

          if (mode === 'separate') {
            expect(validationDataKey).to.be.a('string').and.not.equal('');
            expect(parameters.test_data_file_key).to.equal(validationDataKey);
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
