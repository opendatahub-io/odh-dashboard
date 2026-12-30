import { getClipboardContent, stubClipboard } from './clipboardUtils';
import {
  parseMaaSUsageExample,
  requestMaaSCompletion,
  verifyCreatedMaaSApiKeyRevoked,
} from './maasApiKeyRevocation';
import { buildMaaSInferenceUrl } from './oc_commands/maas';
import {
  apiKeysPage,
  copyApiKeyModal,
  createApiKeyModal,
  revokeAPIKeyModal,
} from '../pages/modelsAsAService';

const SHARED_MODEL_COMPLETION_TIMEOUT_MS = 90_000;

const MAAS_API_KEYS_PATH = '/maas/api/v1/api-keys';

export const issueMaaSTestKey = (
  name: string,
  subscription: string,
): Cypress.Chainable<{ id: string; key: string }> =>
  cy
    .request<{ data?: { id?: string; key?: string } }>({
      method: 'POST',
      url: MAAS_API_KEYS_PATH,
      body: { data: { name, subscription, ephemeral: true, expiresIn: '30m' } },
      log: false,
      failOnStatusCode: false,
      retryOnNetworkFailure: false,
    })
    .then(({ status, body }) => {
      expect(status, 'MaaS test key creation status').to.equal(201);
      const id = body.data?.id;
      const key = body.data?.key;
      if (!id || !key) {
        throw new Error('MaaS did not return the test key and its ID');
      }
      return { id, key };
    });

export const revokeMaaSTestKey = (id: string): Cypress.Chainable<number> =>
  cy
    .request({
      method: 'DELETE',
      url: `${MAAS_API_KEYS_PATH}/${encodeURIComponent(id)}`,
      log: false,
      failOnStatusCode: false,
    })
    .then(({ status }) => status);

const waitForMaaSSubscription = (subscriptionName: string): void => {
  const timeoutMs = 60_000;
  const timeoutError = (): never => {
    throw new Error(
      `The MaaS app did not expose subscription ${subscriptionName} within ${
        timeoutMs / 1000
      } seconds`,
    );
  };
  const verifySubscription = (deadline: number): Cypress.Chainable<void> => {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      timeoutError();
    }

    return cy.reload({ timeout: remainingMs }).then(() => {
      const responseWaitMs = deadline - Date.now();
      if (responseWaitMs <= 0) {
        timeoutError();
      }

      return cy
        .wait('@maasSubscriptions', {
          timeout: responseWaitMs,
          requestTimeout: responseWaitMs,
          responseTimeout: responseWaitMs,
        })
        .then(({ response }) => {
          if (Date.now() >= deadline) {
            timeoutError();
          }
          expect(response?.statusCode, 'MaaS subscriptions HTTP status').to.equal(200);
          const body = response?.body as {
            data?: Array<{
              subscription_id_header?: string;
              subscription_description?: string;
              model_refs?: unknown;
            }>;
          };
          const subscription = body.data?.find(
            (item) => item.subscription_id_header === subscriptionName,
          );
          if (subscription) {
            expect(subscription.subscription_description, 'subscription description').to.be.a(
              'string',
            );
            expect(subscription.model_refs, 'subscription model references').to.be.an('array');
            return cy.wrap(undefined as void);
          }
          return verifySubscription(deadline);
        });
    });
  };

  cy.intercept({ method: 'GET', url: '**/maas/api/v1/subscriptions*' }).as('maasSubscriptions');
  cy.step(`Wait up to ${timeoutMs / 1000} seconds for the generated subscription to be available`);
  cy.then(() => verifySubscription(Date.now() + timeoutMs));
};

/** Create a key for this test's subscription and verify inference with it. */
export const createMaaSApiKeyAndVerifyInference = (
  subscriptionName: string,
  apiKeyName: string,
  modelRoute: { projectName: string; modelName: string; requireGeneratedReply?: boolean },
): void => {
  waitForMaaSSubscription(subscriptionName);

  cy.step('Create an API key for the generated subscription');
  apiKeysPage.findCreateApiKeyButton().click();
  createApiKeyModal.shouldBeOpen();
  createApiKeyModal.findSubscriptionToggle().click();
  createApiKeyModal
    .findSubscriptionOption(subscriptionName)
    .scrollIntoView()
    .should('be.visible')
    .click();
  createApiKeyModal.findSubscriptionCombobox().should('have.value', subscriptionName);
  createApiKeyModal.findNameInput().type(apiKeyName);
  createApiKeyModal.findSubmitButton().should('be.enabled').click();

  cy.step('Verify the API key details and copied usage example');
  copyApiKeyModal.shouldBeOpen();
  copyApiKeyModal.findApiKeyName().should('contain.text', apiKeyName);
  copyApiKeyModal.findSubscriptionName().should('contain.text', subscriptionName);
  copyApiKeyModal.findApiKeyTokenInput().should('exist');
  copyApiKeyModal.findApiKeyExpirationDate().should('not.be.empty');
  copyApiKeyModal.expandAccessDetails();
  copyApiKeyModal.findBaseURL().invoke('val').should('not.be.empty');
  copyApiKeyModal.findModelID().invoke('val').should('not.be.empty');
  // Assert in a callback: a failure then prints true/false, not the text (it can hold the key).
  copyApiKeyModal.findUsageExample().should(($usageExample) => {
    expect(
      $usageExample.text().includes('/v1/chat/completions'),
      'usage example contains /v1/chat/completions',
    ).to.equal(true);
  });
  copyApiKeyModal
    .findEndpointCompatibilityAlert()
    .scrollIntoView()
    .should('be.visible')
    .and('contain.text', 'Endpoint compatibility');

  stubClipboard('copiedMaaSApiKey', { log: false });
  copyApiKeyModal.findApiKeyTokenCopyButton().click();
  getClipboardContent('copiedMaaSApiKey', { log: false }).then(([apiKey]) => {
    expect(typeof apiKey, 'copied API key type').to.equal('string');
    expect(apiKey.length, 'copied API key length').to.be.greaterThan(0);
    cy.wrap(apiKey, { log: false }).as('storedApiKey');
  });

  cy.step('Verify inference with the copied API key');
  copyApiKeyModal.findUsageExampleCopyButton().click();
  getClipboardContent('copiedMaaSApiKey', { log: false })
    .should((copiedValues) => {
      // Check the count only: a failed have.length assertion prints the copied array, which
      // shows a short key in full.
      expect(copiedValues.length, 'number of copied values').to.be.at.least(2);
    })
    .then((copiedValues) => {
      const usageExample = copiedValues[1];
      const {
        endpoint: usageEndpoint,
        apiKey: usageExampleApiKey,
        requestBody: usageExampleBody,
      } = parseMaaSUsageExample(usageExample);
      const copiedApiKey = copiedValues[0];
      // Compare booleans so a failed assertion never prints either token.
      expect(copiedApiKey === usageExampleApiKey, 'copied API key matches usage example').to.equal(
        true,
      );
      const endpoint = buildMaaSInferenceUrl(
        new URL(usageEndpoint).host,
        modelRoute.projectName,
        modelRoute.modelName,
      );
      const requestBody = {
        ...usageExampleBody,
        model: modelRoute.modelName,
        ...(modelRoute.requireGeneratedReply
          ? {
              messages: [{ role: 'user', content: 'Reply with exactly the word READY.' }],
              // eslint-disable-next-line camelcase -- OpenAI-compatible request fields
              max_tokens: 32,
              temperature: 0,
              // eslint-disable-next-line camelcase -- vLLM request fields
              chat_template_kwargs: { enable_thinking: false },
            }
          : {}),
      };
      cy.wrap(endpoint).as('createdEndpoint');
      cy.wrap(requestBody).as('createdRequestBody');
      copyApiKeyModal
        .findModelID()
        .invoke('val')
        .then((modelId) =>
          expect(usageExampleBody.model, 'usage example model').to.equal(String(modelId)),
        );
      // A shared CPU model can queue requests from other shards before generating a reply.
      const timeout = modelRoute.requireGeneratedReply
        ? SHARED_MODEL_COMPLETION_TIMEOUT_MS
        : undefined;
      requestMaaSCompletion(endpoint, copiedApiKey, requestBody, timeout).then(
        ({ status, body }) => {
          expect(status, 'MaaS inference response').to.equal(200);
          if (modelRoute.requireGeneratedReply) {
            const completion = body as { choices?: { message?: { content?: unknown } }[] } | null;
            const content = completion?.choices?.[0]?.message?.content;
            expect(
              typeof content === 'string' && content.trim().length > 0,
              'the shared model generated a chat reply',
            ).to.equal(true);
          }
        },
      );
    });

  copyApiKeyModal.acknowledgeKeyCopiedCheckbox();
  copyApiKeyModal.findCloseButton().should('be.enabled').click();
  copyApiKeyModal.shouldBeOpen(false);
};

/** Revoke the created key in the UI, then verify that its inference request returns HTTP 403. */
export const revokeMaaSApiKeyAndVerifyRevoked = (
  apiKeyName: string,
  useSharedModel = false,
): void => {
  cy.step('Revoke the test API key');
  apiKeysPage.getRow(apiKeyName).findRevokeButton().click();
  revokeAPIKeyModal.shouldBeOpen();
  revokeAPIKeyModal.findRevokeConfirmationInput().clear().type(apiKeyName);
  revokeAPIKeyModal.findRevokeButton().should('be.enabled').click();
  revokeAPIKeyModal.shouldBeOpen(false);
  apiKeysPage.findRows().should('not.contain.text', apiKeyName);

  cy.step('Verify the revoked key returns HTTP 403');
  verifyCreatedMaaSApiKeyRevoked(useSharedModel ? SHARED_MODEL_COMPLETION_TIMEOUT_MS : undefined);
};
