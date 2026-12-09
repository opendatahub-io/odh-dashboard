import yaml from 'js-yaml';
import { deleteOpenShiftProject } from '../../../utils/oc_commands/project';
import { provisionProjectForAutoX } from '../../../utils/autoXPipelines';
import { retryableBefore } from '../../../utils/retryableHooks';
import { generateTestUUID } from '../../../utils/uuidGenerator';
import type { AutoragTestData } from '../../../types';
import { autoragConfigurePage } from '../../../pages/autorag/configurePage';
import { toastNotifications } from '../../../pages/components/ToastNotifications';
import { cleanupAutoragInfrastructure } from '../../../utils/oc_commands/autoragInfra';
import {
  checkAutoragMaaSReadiness,
  openAutoragConfigureForInputData,
  type AutoragConnectionOwnership,
  type AutoragMaaSFixture,
} from '../../../utils/autoragTestFlows';

describe('AutoRAG live input validation E2E', () => {
  const uuid = generateTestUUID();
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
      .fixture('e2e/autorag/testAutoragExperimentsAndRunManagement.yaml', 'utf8')
      .then((yamlContent: string) => {
        testData = yaml.load(yamlContent) as AutoragTestData;
        projectName = `${testData.projectNamePrefix}-validation-${uuid}`;
        cleanupReady = true;
      })
      .then(() => checkAutoragMaaSReadiness(testData))
      .then((fixture) => {
        maasFixture = fixture;
        provisionProjectForAutoX(projectName, testData.dspaSecretName, testData.awsBucket);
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
    deleteOpenShiftProject(projectName, { wait: false, ignoreNotFound: true });
  });

  it(
    'rejects unsupported knowledge files without submitting a run',
    { tags: ['@AutoRAG', '@AutoRAGRegression', '@Featureflagged'] },
    () => {
      openAutoragConfigureForInputData(
        testData,
        projectName,
        getMaaSFixture(),
        connectionOwnership,
      );
      autoragConfigurePage.findUploadFileToggle().click();
      autoragConfigurePage
        .findUploadFileInput()
        .selectFile(
          { contents: 'unsupported', fileName: `unsupported-${uuid}.exe` },
          { force: true },
        );
      toastNotifications.findToastNotification(0).should('be.visible');
      autoragConfigurePage.findUploadedFileCell().should('not.exist');
    },
  );

  it(
    'rejects unsupported evaluation files through the live selector',
    { tags: ['@AutoRAG', '@AutoRAGRegression', '@Featureflagged'] },
    () => {
      openAutoragConfigureForInputData(
        testData,
        projectName,
        getMaaSFixture(),
        connectionOwnership,
      );
      autoragConfigurePage.findEvaluationFileInput().selectFile(
        {
          contents: '{}',
          fileName: `unsupported-${uuid}.txt`,
        },
        { force: true },
      );
      toastNotifications.findToastNotification(0).should('be.visible');
      autoragConfigurePage.findEvaluationFileValue().should('have.value', '');
    },
  );

  it(
    'removes and replaces an uploaded knowledge file',
    { tags: ['@AutoRAG', '@AutoRAGRegression', '@Featureflagged'] },
    () => {
      openAutoragConfigureForInputData(
        testData,
        projectName,
        getMaaSFixture(),
        connectionOwnership,
      );
      autoragConfigurePage.findUploadFileToggle().click();
      autoragConfigurePage
        .findUploadFileInput()
        .selectFile({ contents: 'first upload', fileName: `first-${uuid}.txt` }, { force: true });
      autoragConfigurePage.findUploadSpinner().should('not.exist');
      autoragConfigurePage.findUploadedFileCell().should('be.visible');
      autoragConfigurePage.findUploadedFileActionsToggle().click();
      autoragConfigurePage.findRemoveUploadedFileAction().click();
      autoragConfigurePage.findUploadedFileCell().should('not.exist');

      autoragConfigurePage
        .findUploadFileInput()
        .selectFile({ contents: 'second upload', fileName: `second-${uuid}.txt` }, { force: true });
      autoragConfigurePage.findUploadSpinner().should('not.exist');
      autoragConfigurePage.findUploadedFileCell().should('contain.text', `second-${uuid}.txt`);
      autoragConfigurePage.findUploadedFileActionsToggle().click();
      autoragConfigurePage.findReplaceUploadedFileAction().click();
      autoragConfigurePage
        .findUploadFileInput()
        .selectFile(
          { contents: 'replacement upload', fileName: `replacement-${uuid}.txt` },
          { force: true },
        );
      autoragConfigurePage.findUploadSpinner().should('not.exist');
      autoragConfigurePage.findUploadedFileCell().should('contain.text', `replacement-${uuid}.txt`);
    },
  );
});
