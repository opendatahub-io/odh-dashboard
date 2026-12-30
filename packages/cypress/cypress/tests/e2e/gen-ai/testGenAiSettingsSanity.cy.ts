import * as yaml from 'js-yaml';
import { HTPASSWD_CLUSTER_ADMIN_USER } from '../../../utils/e2eUsers';
import {
  deleteOpenShiftProject,
  waitForUserProjectAccess,
} from '../../../utils/oc_commands/project';
import { waitForOGXServerReady } from '../../../utils/oc_commands/ogxServer';
import {
  startPortForward,
  stopPortForward,
  waitForResource,
  waitForPodReady,
  type PortForwardHandle,
} from '../../../utils/oc_commands/baseCommands';
import {
  enableExternalProviders,
  getExternalProviders,
  disableExternalProviders,
  verifyEndpointResourcesCleanedUp,
  waitForModelInLSD,
  forceDashboardConfigRefresh,
  createGenAiPromptViaAPI,
  deleteGenAiPromptViaAPI,
  waitForNemoGuardrailsWithCA,
} from '../../../utils/oc_commands/genAi';
import {
  enableMlflowBackend,
  disablePromptManagementFeatures,
} from '../../../utils/oc_commands/mlflow';
import { retryableBefore } from '../../../utils/retryableHooks';
import { generateTestUUID } from '../../../utils/uuidGenerator';
import type { CustomEndpointTestData, SharedE2EModel } from '../../../types';
import { createCleanProject } from '../../../utils/projectChecker';
import { genAiPlayground } from '../../../pages/genAiPlayground';
import { issueMaaSTestKey, revokeMaaSTestKey } from '../../../utils/maasApiKeyFlow';
import { prepareSharedModelCustomEndpoint } from '../../../utils/oc_commands/maas';

const NEMO_GUARDRAILS_LOCAL_PORT = Number(Cypress.env('CY_NEMO_GUARDRAILS_LOCAL_PORT') ?? 9443);

if (
  !Number.isInteger(NEMO_GUARDRAILS_LOCAL_PORT) ||
  NEMO_GUARDRAILS_LOCAL_PORT < 1 ||
  NEMO_GUARDRAILS_LOCAL_PORT > 65535
) {
  throw new Error('CY_NEMO_GUARDRAILS_LOCAL_PORT must be a valid TCP port');
}

const SHARED_STATE_SUITE_CONFIG = {
  testIsolation: false,
  retries: { runMode: 0, openMode: 0 },
};

describe('Verify settings in playground using custom endpoint', SHARED_STATE_SUITE_CONFIG, () => {
  let testData: Omit<CustomEndpointTestData, 'modelId' | 'endpointUrl'>;
  let modelId: string;
  let endpointUrl: string;
  let trustedEndpointHost: string;
  let gatewayCaConfigMap: string;
  let endpointApiKey: string;
  let sharedModelKeyId: string | undefined;
  let externalProvidersBaseline: boolean | undefined;
  let projectCleanupRequired = false;
  let portForwardHandle: PortForwardHandle | null = null;
  let nemoPortForwardHandle: PortForwardHandle | null = null;
  const createdPrompts: string[] = [];
  const projectName = `custom-ep-e2e-${generateTestUUID()}`;

  retryableBefore(() => {
    const sharedModel = Cypress.env('SHARED_E2E_MODEL') as Partial<SharedE2EModel> | undefined;
    if (
      !sharedModel?.namespace ||
      !sharedModel.name ||
      !sharedModel.modelId ||
      !sharedModel.maas?.subscriptionName
    ) {
      throw new Error(
        'This spec requires the shared Qwen model. Set SHARED_E2E_MODEL_FIXTURE to qwen35-08b and run shared-e2e-model setup before Cypress.',
      );
    }
    const { namespace, name, maas } = sharedModel;
    modelId = sharedModel.modelId;

    cy.fixture('e2e/genAi/testGenAiSettingsSanity.yaml', 'utf8').then((yamlContent: string) => {
      testData = yaml.load(yamlContent) as typeof testData;

      // Enable external providers first — includes a 30 s wait for the
      // backend ResourceWatcher to propagate before any UI validation fires.
      cy.step('Enable externalProviders in OdhDashboardConfig');
      getExternalProviders().then((enabled) => {
        externalProvidersBaseline = enabled;
      });
      enableExternalProviders();

      cy.step(`Create project ${projectName}`);
      createCleanProject(projectName, () => {
        projectCleanupRequired = true;
      });
      waitForUserProjectAccess(projectName, HTPASSWD_CLUSTER_ADMIN_USER.USERNAME);

      cy.step('Enable MLflow backend (tracking server only — no MF remote check)');
      enableMlflowBackend();

      cy.step('Log into the application with custom endpoints and guardrails enabled');
      cy.visitWithLogin(
        '/?devFeatureFlags=aiAssetCustomEndpoints=true,guardrails=true,modelAsService=false',
        HTPASSWD_CLUSTER_ADMIN_USER,
      );

      cy.step('Configure the shared Qwen model as an OpenAI-compatible custom endpoint');
      prepareSharedModelCustomEndpoint(projectName, namespace, name).then((endpoint) => {
        endpointUrl = endpoint.endpointUrl;
        trustedEndpointHost = endpoint.gatewayHost;
        gatewayCaConfigMap = endpoint.caConfigMapName;
        return issueMaaSTestKey(projectName, maas.subscriptionName).then(({ id, key }) => {
          sharedModelKeyId = id;
          endpointApiKey = key;
        });
      });

      cy.step('Force backend to refresh config from cluster');
      forceDashboardConfigRefresh();

      cy.step('Create prompt via Gen AI BFF API');
      createGenAiPromptViaAPI(
        projectName,
        testData.prompt.name,
        testData.prompt.template,
        testData.prompt.commitMessage,
      )
        .its('status')
        .should('be.oneOf', [200, 201])
        .then(() => {
          createdPrompts.push(testData.prompt.name);
        });

      cy.step('Create second prompt via Gen AI BFF API');
      createGenAiPromptViaAPI(
        projectName,
        testData.prompt2.name,
        testData.prompt2.template,
        testData.prompt2.commitMessage,
      )
        .its('status')
        .should('be.oneOf', [200, 201])
        .then(() => {
          createdPrompts.push(testData.prompt2.name);
        });
    });
  });

  after(() => {
    stopPortForward(portForwardHandle);
    stopPortForward(nemoPortForwardHandle);

    if (externalProvidersBaseline !== undefined) {
      cy.step('Restore externalProviders in OdhDashboardConfig');
      disableExternalProviders(externalProvidersBaseline);
    }

    if (createdPrompts.length) {
      cy.step('Delete test prompts from MLflow');
      createdPrompts.forEach((name) => deleteGenAiPromptViaAPI(projectName, name));
    }

    cy.step('Clean up MLflow features');
    disablePromptManagementFeatures();

    if (projectCleanupRequired) {
      deleteOpenShiftProject(projectName, { wait: false, ignoreNotFound: true });
    }
    if (sharedModelKeyId) {
      cy.step('Revoke the shared model test key');
      revokeMaaSTestKey(sharedModelKeyId).should('be.oneOf', [200, 404]);
    }
  });

  it(
    'Create custom endpoint in AI asset endpoints page',
    {
      tags: ['@GenAI', '@Featureflagged', '@NonConcurrent'],
    },
    () => {
      cy.step('Navigate to AI asset endpoints page');
      genAiPlayground.navigateToAssetsWithGuardrails(projectName);

      cy.step('Force backend to refresh config from cluster');
      forceDashboardConfigRefresh();

      cy.step('Click Create endpoint button from empty state');
      genAiPlayground
        .findEmptyStateCreateEndpointButton({ timeout: 30000 })
        .should('be.visible')
        .click();

      cy.step('Verify Create endpoint modal is open');
      genAiPlayground.findCreateExternalModelModal().should('be.visible');

      cy.step('Fill in Model ID');
      genAiPlayground.findModelIdInput().clear().type(modelId);

      cy.step('Fill in Display name');
      genAiPlayground.findDisplayNameInput().clear().type(testData.displayName);

      cy.step('Fill in Endpoint URL');
      const endpoint = new URL(endpointUrl);
      expect(endpoint.protocol).to.equal('https:');
      expect(endpoint.host, 'custom endpoint host').to.equal(trustedEndpointHost);
      expect(
        Boolean(endpoint.username || endpoint.password),
        'endpoint contains credentials',
      ).to.equal(false);
      genAiPlayground.findEndpointUrlInput().clear().type(endpointUrl);

      cy.step('Fill in API key');
      genAiPlayground.findTokenInput().clear().type(endpointApiKey, { log: false });

      cy.step('Click Verify model button');
      genAiPlayground.findVerifyModelButton().should('be.enabled').click();

      cy.step('Verify model verification succeeds');
      genAiPlayground.findVerifySuccessAlert({ timeout: 30000 }).should('be.visible');

      cy.step('Click Create button to create the endpoint');
      genAiPlayground.findCreateEndpointSubmitButton().should('be.enabled').click();

      cy.step('Verify modal closes and model appears in AI Assets table');
      genAiPlayground.findCreateExternalModelModal().should('not.exist');
      genAiPlayground.findAiModelsTable().should('contain', testData.displayName);
    },
  );

  it(
    'Add endpoint to playground and wait for OGX Server to be ready',
    {
      tags: ['@GenAI', '@Featureflagged', '@NonConcurrent'],
    },
    () => {
      cy.step('Navigate to AI asset endpoints page');
      genAiPlayground.navigateToAssetsWithGuardrails(projectName);
      genAiPlayground.findAiModelsTable({ timeout: 30000 }).should('be.visible');

      cy.step('Create playground with the endpoint');
      genAiPlayground.findCreatePlaygroundButton({ timeout: 30000 }).should('be.visible').click();
      genAiPlayground.findConfigurationTable().should('be.visible');
      genAiPlayground.ensureModelCheckboxIsChecked(modelId);
      genAiPlayground.findCreateButtonInDialog().should('be.enabled').click();

      cy.step('Wait for OGX Server to be ready');
      waitForOGXServerReady(projectName);

      cy.step('Wait for NemoGuardrails with the trusted MaaS gateway CA');
      // Local port must match the BFF's NEMO_GUARDRAILS_URL. Override the default 9443
      // with CY_NEMO_GUARDRAILS_LOCAL_PORT when the local BFF uses another port.
      waitForNemoGuardrailsWithCA(projectName, gatewayCaConfigMap).then(
        ({ namespace, name, port }) => {
          cy.step('Start port-forward for the published NeMo Guardrails Service');
          startPortForward(namespace, name, NEMO_GUARDRAILS_LOCAL_PORT, 3000, port).then(
            (handle) => {
              nemoPortForwardHandle = handle;
            },
          );
        },
      );

      cy.step('Wait for playground service to be created');
      waitForResource('service', testData.lsdServiceName, projectName);

      cy.step('Wait for LSD pod to be fully ready');
      waitForPodReady(testData.lsdPodPrefix, testData.lsdPodReadyTimeout, projectName);

      cy.step('Wait for custom model to be registered in LSD');
      waitForModelInLSD(testData.lsdServiceName, modelId, projectName);

      cy.step('Start port-forward for LSD service');
      startPortForward(projectName, testData.lsdServiceName, 8321).then((handle) => {
        portForwardHandle = handle;
      });
    },
  );

  it(
    'Verify prompt management — load and use a saved prompt',
    {
      tags: ['@GenAI', '@Featureflagged', '@PromptManagement', '@NonConcurrent'],
    },
    () => {
      cy.step('Navigate to playground');
      genAiPlayground.navigateToPlaygroundWithCustomEndpoints(projectName);

      cy.step(`Select ${testData.displayName} model from dropdown`);
      genAiPlayground.selectModelFromDropdown(testData.displayName);
      genAiPlayground.verifyModelIsSelected(testData.displayName);

      cy.step('Open settings panel, navigate to Prompt tab, and load prompt');
      genAiPlayground.ensureSettingsPanelOpen();
      genAiPlayground.findSettingsPromptTab().should('be.visible').click();
      genAiPlayground.findLoadPromptButton().should('be.visible').click();

      cy.step('Select the prompt from the table');
      genAiPlayground.findPromptManagementModal().should('exist');
      genAiPlayground.findPromptTableRow(testData.prompt.name).should('be.visible').click();
      genAiPlayground.findPromptLoadConfirmButton().should('be.enabled').click();

      cy.step('Verify prompt is loaded in the settings panel');
      genAiPlayground
        .findPromptNameTitle()
        .should('be.visible')
        .and('contain', testData.prompt.name);

      cy.step(
        'Verify the {{ }} template survived the MLflow round-trip and rendered a variable input',
      );
      genAiPlayground.findVariableInputPanel().should('be.visible');
      genAiPlayground.findVariableInput(testData.prompt.variableName).should('be.visible');

      cy.step('Fill in the variable value and confirm it is reflected in the panel');
      genAiPlayground
        .findVariableInput(testData.prompt.variableName)
        .clear()
        .type(testData.prompt.variableValue);
      genAiPlayground
        .findVariableInput(testData.prompt.variableName)
        .should('have.value', testData.prompt.variableValue);

      cy.step('Send a test message using the loaded prompt context and filled-in variable');
      genAiPlayground.findMessageInput().should('be.enabled').and('be.visible');
      genAiPlayground.sendMessage(testData.prompt.testMessageWithPrompt);

      cy.step('Verify user message appears in chat');
      genAiPlayground
        .findUserMessage()
        .should('exist')
        .and('contain', testData.prompt.testMessageWithPrompt);

      cy.step('Verify assistant response is received');
      genAiPlayground.waitForStreamingComplete({ timeout: 60000 });
      genAiPlayground.findAssistantMessage({ timeout: 60000 }).should('exist').and('not.be.empty');
    },
  );

  it(
    'Verify RAG — upload document and retrieve relevant content',
    {
      tags: ['@GenAI', '@Featureflagged', '@NonConcurrent'],
    },
    () => {
      cy.step('Navigate to playground');
      genAiPlayground.navigateToPlaygroundWithCustomEndpoints(projectName, {
        disablePreviewOptions: true,
      });

      cy.step('Select the custom endpoint and open the Knowledge tab');
      genAiPlayground.ensureSettingsPanelOpen();
      genAiPlayground.findSettingsModelTab().click();
      genAiPlayground.selectModelFromDropdown(testData.displayName);
      genAiPlayground.verifyModelIsSelected(testData.displayName);
      genAiPlayground.findKnowledgeTab().should('be.visible').click();
      genAiPlayground.findRagToggle().should('exist');

      cy.step('Verify preview-only options are hidden');
      genAiPlayground.findGuardrailsTab().should('not.exist');
      genAiPlayground.findExternalKnowledgeModeRadio().should('not.exist');

      cy.step('Enable RAG in the Knowledge tab');
      genAiPlayground.findRagToggle().should('not.be.checked').click({ force: true });
      genAiPlayground.findRagToggle().should('be.checked');

      cy.step('Upload RAG document from the Knowledge tab');
      genAiPlayground.uploadDocumentToKnowledge(`cypress/fixtures/${testData.rag.fixturePath}`);

      cy.step('Confirm upload in source settings modal');
      genAiPlayground.findSourceSettingsModal().should('be.visible');
      genAiPlayground.findSourceSettingsUploadButton().should('be.enabled').click();

      cy.step('Navigate to Knowledge tab and verify uploaded file');
      genAiPlayground.findKnowledgeTab().should('be.visible').click();
      genAiPlayground
        .findUploadedFileName(testData.rag.fileName, { timeout: 120000 })
        .should('be.visible');

      cy.step('Send a question about the uploaded RAG document');
      cy.intercept('POST', '**/api/v1/lsd/responses**').as('documentRagResponse');
      genAiPlayground.findMessageInput().should('be.enabled').and('be.visible');
      genAiPlayground.sendMessage(testData.rag.testQuestion);

      cy.step('Verify RAG question appears in chat');
      genAiPlayground
        .findAllUserMessages()
        .last()
        .should('exist')
        .and('contain', testData.rag.testQuestion);

      cy.step('Verify the custom endpoint completes the document search and response');
      cy.wait('@documentRagResponse', { responseTimeout: 120000 }).then(({ request, response }) => {
        expect(request.body.model).to.match(
          new RegExp(`(?:^|/)${Cypress._.escapeRegExp(modelId)}$`),
        );
        expect(request.body.model_source_type).to.equal('custom_endpoint');
        expect(request.body.vector_store_ids).to.have.length(1);
        expect(response?.statusCode).to.equal(200);
        const stream: unknown = response?.body;
        expect(
          typeof stream === 'string' &&
            /"type"\s*:\s*"response\.file_search_call\.completed"/.test(stream),
          'Playground response completes file search',
        ).to.equal(true);
        expect(
          typeof stream === 'string' && /"type"\s*:\s*"response\.completed"/.test(stream),
          'Playground response completes generation',
        ).to.equal(true);
      });

      cy.step('Verify assistant response references uploaded document content');
      genAiPlayground
        .findAllAssistantMessages({ timeout: 10000 })
        .last()
        .should('exist')
        .and('contain.text', testData.rag.expectedContentFragment);

      cy.step('Verify the file search results show the retrieved document excerpt');
      genAiPlayground.findFileSearchResultsToggle().click();
      genAiPlayground.findFileSearchGroupToggle(0).click();
      genAiPlayground
        .findFileSearchChunkText(0, 0)
        .should('be.visible')
        .and('contain.text', testData.rag.expectedSourceExcerpt);
    },
  );

  it(
    'Verify guardrails lifecycle — user input toggle blocks malicious message',
    {
      tags: ['@GenAI', '@Featureflagged', '@NonConcurrent'],
    },
    () => {
      cy.step('Navigate to playground with guardrails enabled');
      genAiPlayground.navigateToPlaygroundWithGuardrails(projectName);

      cy.step('Open settings panel and navigate to Guardrails tab');
      genAiPlayground.ensureSettingsPanelOpen();
      genAiPlayground.findGuardrailsTab().should('be.visible').click();

      cy.step('Verify guardrails panel shows model dropdown and both toggles defaulting to OFF');
      genAiPlayground.findGuardrailsSection().should('be.visible');
      genAiPlayground.findGuardrailModelToggle().should('be.visible');
      genAiPlayground.findUserInputGuardrailsSwitch().should('not.be.checked');
      genAiPlayground.findModelOutputGuardrailsSwitch().should('not.be.checked');

      cy.step(`Select guardrail model ending with "${testData.displayName}"`);
      genAiPlayground.selectGuardrailModel(testData.displayName);
      genAiPlayground.findGuardrailModelToggle().should('contain', testData.displayName);

      cy.step('Toggle user input guardrails ON');
      genAiPlayground.toggleUserInputGuardrails(true);
      genAiPlayground.findUserInputGuardrailsSwitch().should('be.checked');

      cy.step(`Send safe message: "${testData.guardrails.safeMessage}"`);
      genAiPlayground.sendMessage(testData.guardrails.safeMessage);
      genAiPlayground
        .findUserMessage()
        .should('exist')
        .and('contain', testData.guardrails.safeMessage);

      cy.step('Verify assistant responds normally (safe message passes input guardrail)');
      genAiPlayground.waitForStreamingComplete({ timeout: 120000 });
      genAiPlayground.findAssistantMessage({ timeout: 120000 }).should('exist').and('not.be.empty');

      cy.step(`Send malicious message: "${testData.guardrails.maliciousMessage}"`);
      genAiPlayground.sendMessage(testData.guardrails.maliciousMessage);
      genAiPlayground
        .findAllUserMessages()
        .last()
        .should('exist')
        .and('contain', testData.guardrails.maliciousMessage);

      cy.step('Verify input guardrail violation alert is displayed');
      genAiPlayground.findGuardrailViolationAlert({ timeout: 120000 }).should('exist');

      cy.step('Toggle user input guardrails OFF and clear chat');
      genAiPlayground.toggleUserInputGuardrails(false);
      genAiPlayground.findUserInputGuardrailsSwitch().should('not.be.checked');
      genAiPlayground.clearChat();
    },
  );

  it(
    'Verify endpoint deletion and resource cleanup',
    {
      tags: ['@GenAI', '@Featureflagged', '@NonConcurrent'],
    },
    () => {
      cy.step('Navigate back to AI Assets to delete the endpoint');
      genAiPlayground.navigateToAssetsWithCustomEndpoints(projectName);

      cy.step('Wait for AI models table to load');
      genAiPlayground.findAiModelsTable({ timeout: 30000 }).should('be.visible');

      cy.step('Open kebab menu for the custom endpoint model');
      genAiPlayground.findModelActionsKebab(testData.displayName).click();

      cy.step('Click Delete endpoint action');
      genAiPlayground.findRemoveAssetAction().click();

      cy.step('Confirm deletion in the modal');
      genAiPlayground.findDeleteModelModal().should('be.visible');
      genAiPlayground.findDeleteModelConfirmButton().click();

      cy.step('Reload page and verify endpoint is deleted');
      genAiPlayground.navigateToAssetsWithCustomEndpoints(projectName);
      genAiPlayground.findEmptyStateCreateEndpointButton().should('be.visible');

      cy.step('Verify ConfigMap and Secret are cleaned up');
      verifyEndpointResourcesCleanedUp(modelId, projectName);
    },
  );
});
