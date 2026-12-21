import {
  checkMaaSAuthPolicyState,
  checkMaaSModelRefExists,
  checkMaaSSubscriptionState,
  createMaaSAuthPolicy,
  createExternalModel,
  createExternalProvider,
  createExternalProviderSecret,
  createMaaSModelRefForExternalModel,
  createPortalInferenceSimulator,
  createPortalProviderCASecret,
  createMaaSSubscription,
  waitForMaaSModelReady,
  setMaaSPortalE2EKubeconfig,
} from '../../../utils/oc_commands/maas';
import { generateTestUUID } from '../../../utils/uuidGenerator';
import { getBooleanEnv } from '../../../utils/cypressEnvHelpers';
import {
  apiKeysPage,
  copyApiKeyModal,
  createApiKeyModal,
  revokeAPIKeyModal,
  subscriptionsTab,
} from '../../../pages/modelsAsAService';
import { maasPortalPage } from '../../../pages/maasPortal';
import { getClipboardContent, stubClipboard } from '../../../utils/clipboardUtils';
import {
  executeMaaSUsageExample,
  parseMaaSUsageExample,
  verifyMaaSApiKeyRevoked,
} from '../../../utils/maasApiKeyRevocation';
import { verifyPortalSubscriptionVisible } from '../../../utils/maasPortalSubscriptions';
import type { MaaSPortalSetupResult } from '../../../types';

const testSuffix = `${generateTestUUID()}-${Date.now().toString(36).slice(-5)}`;
let projectName: string;
const modelName = `portal-e2e-model-${testSuffix}`;
const subscriptionName = `portal-e2e-sub-${testSuffix}`;
const policyName = `portal-e2e-policy-${testSuffix}`;
const apiKeyName = `portal-e2e-key-${testSuffix}`;
const externalModelFixture = 'resources/maas/ExternalModelPortal.yaml';
const providerFixture = 'resources/maas/ExternalProviderPortal.yaml';
const subscriptionFixture = 'resources/maas/MaaSSubscriptionPortal.yaml';
const authPolicyFixture = 'resources/maas/MaaSAuthPolicyPortal.yaml';
const configuredClusterAuth = Cypress.env('CLUSTER_AUTH') as string | undefined;

describe('MaaS Portal role access and API-key lifecycle', () => {
  let portalDetails: MaaSPortalSetupResult | undefined;
  let keyCreationAttempted = false;
  let skipTest = false;

  before(() => {
    // Setup mode creates a temporary Keycloak and changes the tenant. Without it, the spec uses
    // the realm the tenant already has and changes nothing on the tenant.
    const portalTask = getBooleanEnv('ENABLE_MAAS_PORTAL_E2E', false)
      ? 'maasPortalSetup'
      : 'maasPortalExisting';
    Cypress.env('CLUSTER_AUTH', 'oidc');
    cy.step('Prepare MaaS Portal OIDC and cluster access');
    cy.task<MaaSPortalSetupResult | { skipReason: string }>(portalTask, null, {
      timeout: 1200000,
      log: false,
    }).then((details) => {
      if ('skipReason' in details) {
        cy.log(`Skipping the test: ${details.skipReason}`);
        skipTest = true;
        return;
      }
      portalDetails = details;
      setMaaSPortalE2EKubeconfig(details.kubeconfig);
      projectName = details.tenantNamespace;
      const accessReplacements = {
        MAAS_NAMESPACE: projectName,
        ORGANIZATION_ID: details.organizationId,
        USER_GROUPS: JSON.stringify(details.userGroups.map((name) => ({ name }))),
      };

      cy.step('Create an isolated ExternalModel simulator stack for the portal test');
      createPortalInferenceSimulator(projectName, modelName);
      createExternalProviderSecret(projectName, modelName);
      createPortalProviderCASecret(details.apiGatewayNamespace, `${modelName}-ca`);
      createExternalProvider(projectName, modelName, providerFixture, {
        PROVIDER_ENDPOINT: `${modelName}-backend.${projectName}.svc.cluster.local`,
        PROVIDER_CA_SECRET_NAME: `${modelName}-ca`,
      });
      createExternalModel(projectName, modelName, externalModelFixture, {
        TARGET_MODEL: modelName,
        API_GATEWAY_NAME: details.apiGatewayName,
        API_GATEWAY_NAMESPACE: details.apiGatewayNamespace,
      });
      createMaaSModelRefForExternalModel(projectName, modelName);
      checkMaaSModelRefExists(projectName, modelName, {
        modelRef: { kind: 'ExternalModel', name: modelName },
      });
      createMaaSSubscription(
        subscriptionName,
        'Cypress MaaS Portal test subscription',
        projectName,
        modelName,
        subscriptionFixture,
        accessReplacements,
      );
      createMaaSAuthPolicy(
        policyName,
        projectName,
        modelName,
        authPolicyFixture,
        accessReplacements,
      );
      waitForMaaSModelReady(projectName, modelName);
      checkMaaSSubscriptionState(subscriptionName, projectName, {
        phase: 'Active',
        models: [modelName],
      });
      checkMaaSAuthPolicyState(policyName, projectName, { phase: 'Active' });
    });
  });

  after(() => {
    setMaaSPortalE2EKubeconfig(undefined);
    Cypress.env('CLUSTER_AUTH', configuredClusterAuth ?? '');
    if (!portalDetails) {
      return;
    }
    const { portalUrl, portalUser } = portalDetails;
    cy.step('Clean up test resources and the MaaS Portal setup');
    cy.task<string[]>(
      'maasPortalResourceCleanup',
      {
        modelName,
        subscriptionName,
        policyName,
        apiKeyName,
        keyCreationAttempted,
        tenantName: portalDetails.tenantName,
        tenantControlPlaneNamespace: portalDetails.tenantControlPlaneNamespace,
        tenantNamespace: projectName,
        gatewayNamespace: portalDetails.apiGatewayNamespace,
        portalUrl,
        username: portalUser.USERNAME,
        password: portalUser.PASSWORD,
      },
      { timeout: 300000, log: false },
    ).then((errors) => {
      cy.task('maasPortalCleanup', null, { timeout: 1200000 }).then(() => {
        if (errors.length) {
          throw new Error(`MaaS Portal resource cleanup failed: ${errors.join('; ')}`);
        }
      });
    });
  });

  it(
    'validates role access, API-key creation and revocation, and revoked-key authorization',
    {
      tags: [
        '@Smoke',
        '@Dashboard',
        '@MaaS',
        '@MaaSPortal',
        '@MaaSAccess',
        '@Maintain',
        '@NonConcurrent',
      ],
    },
    function validateMaaSPortal() {
      if (skipTest) {
        this.skip();
      }
      if (!portalDetails) {
        throw new Error('MaaS Portal setup did not complete');
      }
      const { portalUrl, adminUser, portalUser } = portalDetails;

      cy.step('Log into the MaaS Portal as an administrator');
      maasPortalPage.loginWithCachedSession(portalUrl, adminUser, testSuffix);

      cy.step('Open Model Access and verify that subscriptions are available');
      maasPortalPage
        .findNavLink(/model access/i)
        .should('be.visible')
        .click();
      maasPortalPage.shouldShowPageTitle('Model access');
      subscriptionsTab.findSubscriptionsTable().should('be.visible');
      subscriptionsTab.findSubscriptionRows().should('have.length.greaterThan', 0);

      cy.step('Switch to the regular-user MaaS Portal session');
      maasPortalPage.loginWithCachedSession(portalUrl, portalUser, testSuffix);

      cy.step('Verify that Model Access is not available to the regular user');
      maasPortalPage.findNavLink(/model access/i).should('not.exist');

      cy.step('Wait for the generated subscription to be visible to the regular user');
      verifyPortalSubscriptionVisible(portalUrl, subscriptionName);

      cy.step('Open API keys for the regular user');
      maasPortalPage.findNavLink('API keys').should('be.visible').click();
      maasPortalPage.reload();
      apiKeysPage.findTitle().should('contain.text', 'API keys');

      cy.step('Create an API key using an available subscription');
      apiKeysPage.findCreateApiKeyButton().click();
      createApiKeyModal.shouldBeOpen();
      createApiKeyModal.findSubscriptionToggle().click();
      createApiKeyModal.findSubscriptionOption(subscriptionName).should('be.visible').click();
      createApiKeyModal.findSubscriptionCombobox().should('have.value', subscriptionName);
      createApiKeyModal.findNameInput().type(apiKeyName);
      cy.then(() => {
        keyCreationAttempted = true;
      });
      createApiKeyModal.findSubmitButton().should('be.enabled').click();

      cy.step('Verify the API key details modal without asserting secret values');
      copyApiKeyModal.shouldBeOpen();
      copyApiKeyModal.findApiKeyName().should('contain.text', apiKeyName);
      copyApiKeyModal.findSubscriptionName().should('not.be.empty');
      copyApiKeyModal.findApiKeyTokenInput().should('exist');
      copyApiKeyModal.findApiKeyExpirationDate().should('not.be.empty');
      copyApiKeyModal.expandAccessDetails();
      copyApiKeyModal.findBaseURL().invoke('val').should('not.be.empty');
      copyApiKeyModal.findModelID().invoke('val').should('not.be.empty');
      // Assert in a callback so a failure prints a boolean instead of the usage example, which can contain the API key.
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

      cy.step('Run the copied usage example with the newly created API key');
      stubClipboard('copiedPortalValues', { log: false });
      copyApiKeyModal.findApiKeyTokenCopyButton().click();
      getClipboardContent('copiedPortalValues', { log: false }).then((copiedValues) => {
        const apiKey = copiedValues[0];
        expect(typeof apiKey, 'created API key type').to.equal('string');
        expect(apiKey.length, 'created API key length').to.be.greaterThan(0);
        cy.wrap(apiKey, { log: false }).as('storedApiKey');
      });
      copyApiKeyModal
        .findModelID()
        .invoke('val')
        .then((model) => {
          const modelId = String(model ?? '');
          expect(modelId.length, 'created model ID length').to.be.greaterThan(0);
          cy.wrap(modelId).as('createdModelId');
        });
      copyApiKeyModal.findUsageExampleCopyButton().click();
      getClipboardContent('copiedPortalValues', { log: false })
        .should('have.length.at.least', 2)
        .then((copiedValues) => {
          const usageExample = copiedValues[1];
          const { requestBody } = parseMaaSUsageExample(usageExample);
          executeMaaSUsageExample(usageExample, undefined, {
            ...requestBody,
            model: modelName,
          }).then(({ status }) => {
            expect(status, 'MaaS inference response').to.equal(200);
          });
        });

      cy.step('Acknowledge the API key was copied and close the modal');
      copyApiKeyModal.acknowledgeKeyCopiedCheckbox();
      copyApiKeyModal.findCloseButton().should('be.enabled').click();
      copyApiKeyModal.shouldBeOpen(false);

      cy.step('Switch to the administrator MaaS Portal session and revoke the created API key');
      maasPortalPage.loginWithCachedSession(portalUrl, adminUser, testSuffix);
      maasPortalPage.findNavLink('API keys').should('be.visible').click();
      maasPortalPage
        .findPageTitleOrAlert()
        .should('be.visible')
        .then(($element) => {
          if ($element.hasClass('pf-v6-c-alert')) {
            throw new Error(`Administrator API keys page failed: ${$element.text()}`);
          }
        });
      apiKeysPage.findTitle().should('contain.text', 'API keys');
      apiKeysPage.findSubscriptionFilterToggle().click();
      apiKeysPage.findSubscriptionFilterOption(subscriptionName).click();
      apiKeysPage.filterByUsername(portalUser.USERNAME);

      const createdApiKeyRow = apiKeysPage.getRow(apiKeyName);
      createdApiKeyRow.findName().should('contain.text', apiKeyName);
      createdApiKeyRow.findOwner().should('contain.text', portalUser.USERNAME);
      createdApiKeyRow
        .findName()
        .invoke('text')
        .then((createdApiKeyName) => {
          createdApiKeyRow.findRevokeButton().click();
          revokeAPIKeyModal.shouldBeOpen();
          revokeAPIKeyModal.findRevokeConfirmationInput().clear().type(createdApiKeyName.trim());
          revokeAPIKeyModal.findRevokeButton().should('be.enabled').click();
          revokeAPIKeyModal.shouldBeOpen(false);
        });
      apiKeysPage.findRows().should('not.contain.text', apiKeyName);

      cy.step('Switch back to the regular-user MaaS Portal session');
      maasPortalPage.loginWithCachedSession(portalUrl, portalUser, testSuffix);

      cy.step("Open the created model's endpoint and copy its usage example");
      maasPortalPage.findNavLink('Model endpoints').should('be.visible').click();
      maasPortalPage.findModelEndpointsPage().should('be.visible');
      maasPortalPage.ensureModelEndpointsLoaded();
      maasPortalPage.getCreatedModelId().then((modelId) => {
        maasPortalPage.openModelEndpointDetailsFor(modelId);
        maasPortalPage.findEndpointDetailsModal().should('be.visible');
        stubClipboard('revokedUsageExample');
        maasPortalPage.findEndpointUsageExampleCopyButton().click();
      });

      cy.step('Verify the revoked API key is unauthorized for the model endpoint');
      getClipboardContent('revokedUsageExample').then((usageExamples) => {
        const usageExample = usageExamples[0];
        const { endpoint, requestBody } = parseMaaSUsageExample(usageExample);

        maasPortalPage.getStoredApiKey().then((apiKey) => {
          return verifyMaaSApiKeyRevoked(endpoint, apiKey, { ...requestBody, model: modelName });
        });
      });
    },
  );
});
