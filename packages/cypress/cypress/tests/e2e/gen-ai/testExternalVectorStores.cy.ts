import * as yaml from 'js-yaml';
import { HTPASSWD_CLUSTER_ADMIN_USER } from '../../../utils/e2eUsers';
import { genAiPlayground } from '../../../pages/genAiPlayground';
import type { ExternalVectorStoreTestData, SharedE2EModel } from '../../../types';
import { createCleanProject } from '../../../utils/projectChecker';
import { retryableBefore } from '../../../utils/retryableHooks';
import { generateTestUUID } from '../../../utils/uuidGenerator';
import {
  deleteOpenShiftProject,
  waitForUserProjectAccess,
} from '../../../utils/oc_commands/project';
import { waitForOGXServerReady } from '../../../utils/oc_commands/ogxServer';
import {
  startPortForward,
  stopPortForward,
  type PortForwardHandle,
} from '../../../utils/oc_commands/baseCommands';
import {
  createExternalModelViaAPI,
  disableExternalProviders,
  enableExternalProviders,
  forceDashboardConfigRefresh,
  getExternalProviders,
} from '../../../utils/oc_commands/genAi';
import {
  provisionExternalVectorStoreFixture,
  seedExternalVectorStoreFixture,
} from '../../../utils/oc_commands/externalVectorStore';

describe('External vector store full lifecycle', () => {
  let testData: ExternalVectorStoreTestData;
  let externalProvidersBaseline: boolean | undefined;
  let portForwardHandle: PortForwardHandle | null = null;
  const projectName = `external-vs-e2e-${generateTestUUID()}`;
  const useSharedModel = Boolean(Cypress.env('SHARED_E2E_MODEL_FIXTURE'));
  const sharedModelDescriptor = useSharedModel
    ? (Cypress.env('SHARED_E2E_MODEL') as Partial<SharedE2EModel> | undefined)
    : undefined;
  const sharedModel =
    sharedModelDescriptor?.name &&
    sharedModelDescriptor.maas?.modelAlias &&
    sharedModelDescriptor.maas.subscriptionName
      ? { name: sharedModelDescriptor.name, maas: sharedModelDescriptor.maas }
      : undefined;

  retryableBefore(() => {
    cy.fixture('e2e/genAi/testExternalVectorStores.yaml', 'utf8').then((yamlContent: string) => {
      testData = yaml.load(yamlContent) as ExternalVectorStoreTestData;

      if (useSharedModel && !sharedModel) {
        throw new Error(
          'Run shared-e2e-model setup before Cypress to publish the shared model and MaaS subscription',
        );
      }

      const apiKey = useSharedModel
        ? undefined
        : (Cypress.env('GEMINI_API_KEY') as string | undefined);
      if (!useSharedModel) {
        if (!apiKey) {
          throw new Error(
            'GEMINI_API_KEY is not set in test-variables.yml — cannot run external vector store E2E tests',
          );
        }

        if (externalProvidersBaseline === undefined) {
          getExternalProviders().then((enabled) => {
            externalProvidersBaseline = enabled;
          });
        }

        cy.step('Enable external model providers');
        enableExternalProviders();
      }

      cy.step(`Create isolated project ${projectName}`);
      createCleanProject(projectName);
      waitForUserProjectAccess(projectName, HTPASSWD_CLUSTER_ADMIN_USER.USERNAME);

      cy.step('Log into the application with external vector stores enabled');
      cy.visitWithLogin(
        `/?${genAiPlayground.externalVectorStoreFeatureFlags(useSharedModel)}`,
        HTPASSWD_CLUSTER_ADMIN_USER,
      );
      forceDashboardConfigRefresh();

      if (apiKey) {
        cy.step('Create the inference endpoint used by the Playground');
        createExternalModelViaAPI(
          projectName,
          testData.model.id,
          testData.model.displayName,
          testData.model.endpointUrl,
          apiKey,
        )
          .its('status')
          .should('be.oneOf', [200, 201]);
      }

      cy.step('Provision the registered external vector store fixture before Playground install');
      provisionExternalVectorStoreFixture(projectName, testData);
    });
  });

  after(() => {
    stopPortForward(portForwardHandle);

    if (externalProvidersBaseline !== undefined) {
      cy.step('Restore the external providers setting');
      disableExternalProviders(externalProvidersBaseline);
    }
    deleteOpenShiftProject(projectName, { wait: false, ignoreNotFound: true });
  });

  it(
    'validates the registered store through a grounded Playground response',
    {
      tags: ['@GenAI', '@Featureflagged', '@NonConcurrent', '@Playground'],
    },
    () => {
      const modelId = sharedModel?.maas.modelAlias ?? testData.model.id;
      const responseTimeout = sharedModel ? 180000 : 120000;
      const question = sharedModel ? testData.seed.sharedModelQuestion : testData.seed.question;

      cy.step('Wait for the inference endpoint in AI assets');
      genAiPlayground.navigateToAssetsWithExternalVectorStores(projectName, useSharedModel);
      if (sharedModel) {
        genAiPlayground.findAiModelsNameFilter().clear().type(`${sharedModel.name}{enter}`);
      }
      genAiPlayground.findAiModelRow(modelId, { timeout: 120000 }).should('be.visible');

      cy.step('Open the Vector stores tab');
      genAiPlayground.findVectorStoresTab().click();

      cy.step('Add the vector store to the Playground');
      genAiPlayground.findVectorStoreAddToPlaygroundButton(testData.vectorStore.id).click();
      genAiPlayground.findCreateButtonInDialog().click();

      cy.step('Wait for the Playground runtime to be Ready');
      waitForOGXServerReady(projectName, { maxAttempts: 90, pollIntervalMs: 5000 });

      cy.step('Connect the local E2E BFF to the namespace Playground service');
      stopPortForward(portForwardHandle).then(() => {
        startPortForward(projectName, 'lsd-genai-playground-service', 8321).then((handle) => {
          portForwardHandle = handle;
        });
      });

      cy.step('Populate the provider table after LlamaStack registers the store');
      seedExternalVectorStoreFixture(projectName, testData);

      cy.step('Launch the registered store using Try in playground');
      genAiPlayground.navigateToAssetsWithExternalVectorStores(projectName, useSharedModel);
      genAiPlayground.findVectorStoresTab().click();
      genAiPlayground
        .findVectorStoreTryInPlaygroundButton(testData.vectorStore.id, { timeout: 120000 })
        .click();
      genAiPlayground
        .findExternalVectorStoreToggle({ timeout: 120000 })
        .should('contain.text', testData.vectorStore.name);
      genAiPlayground.findMessageInput({ timeout: 120000 }).should('be.visible');

      if (sharedModel) {
        cy.step('Select the shared MaaS model and subscription');
        genAiPlayground.findSettingsModelTab().click();
        genAiPlayground.selectModelFromDropdownById(modelId, { timeout: 120000 });
        genAiPlayground.verifyModelIsSelected(sharedModel.name);
        genAiPlayground.selectSubscription(sharedModel.maas.subscriptionName, { timeout: 30000 });
        genAiPlayground
          .findSubscriptionToggle()
          .should('contain.text', sharedModel.maas.subscriptionName);
      }

      cy.step('Ask a question grounded by the seeded external vector store');
      cy.intercept('POST', '**/api/v1/lsd/responses**').as('groundedResponse');
      genAiPlayground.sendMessage(question);
      genAiPlayground.findAllUserMessages().last().should('contain.text', question);
      cy.wait('@groundedResponse', { timeout: responseTimeout }).then(({ request, response }) => {
        expect(request.body.vector_store_ids).to.deep.equal([testData.vectorStore.id]);
        if (sharedModel) {
          expect(request.body.model).to.include(modelId);
          expect(request.body.model_source_type).to.eq('maas');
          expect(request.body.subscription).to.eq(sharedModel.maas.subscriptionName);
          const stream: unknown = response?.body;
          expect(
            typeof stream === 'string' && stream.includes('response.file_search_call.completed'),
            'the response stream completes file search',
          ).to.eq(true);
        }
      });

      cy.step('Verify the grounded answer');
      if (sharedModel) {
        genAiPlayground.findStopButton({ timeout: responseTimeout }).should('not.exist');
      }
      genAiPlayground
        .findAllAssistantMessages({ timeout: responseTimeout })
        .last()
        .should('contain.text', testData.seed.expectedContentFragment);
    },
  );
});
