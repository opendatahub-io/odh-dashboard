import {
  checkMaaSAuthPolicyState,
  checkMaaSSubscriptionState,
  cleanupApiKeys,
  cleanupAuthPolicy,
  cleanupMaaSModelRef,
  cleanupSubscription,
  createLLMInferenceServiceWithMaaSEnabled,
  createMaaSAuthPolicy,
  createMaaSModelRef,
  createMaaSSubscription,
  modelsAsAServiceNamespace,
  waitForMaaSModelReady,
} from '../../../utils/oc_commands/maas';
import {
  checkLLMInferenceServiceState,
  cleanupLLMInferenceService,
} from '../../../utils/oc_commands/modelServing';
import { deleteOpenShiftProject } from '../../../utils/oc_commands/project';
import { ensureAdminOcSession } from '../../../utils/oc_commands/baseCommands';
import { isMaaSPortalManaged } from '../../../utils/oc_commands/dsc';
import { getEnabledOpenShiftMaaSPortalUrl } from '../../../utils/oc_commands/maasPortal';
import { createCleanProject } from '../../../utils/projectChecker';
import { retryableBefore } from '../../../utils/retryableHooks';
import { generateTestUUID } from '../../../utils/uuidGenerator';
import { HTPASSWD_CLUSTER_ADMIN_USER } from '../../../utils/e2eUsers';
import { loadMaaSFixture } from '../../../utils/dataLoader';
import type { ModelAsAServiceTestData } from '../../../types';
import { apiKeysPage } from '../../../pages/modelsAsAService';
import { maasPortalPage } from '../../../pages/maasPortal';
import {
  createMaaSApiKeyAndVerifyInference,
  revokeMaaSApiKeyAndVerifyRevoked,
} from '../../../utils/maasApiKeyFlow';

const uuid = generateTestUUID();
const clusterAdminOwnerReplacements = {
  OWNER_GROUPS: '[]',
  OWNER_USERS: JSON.stringify([HTPASSWD_CLUSTER_ADMIN_USER.USERNAME]),
};
let portalUrl: string | undefined;
let testResources:
  | {
      projectName: string;
      modelName: string;
      subscriptionName: string;
      policyName: string;
      apiKeyName: string;
    }
  | undefined;

describe('MaaS Portal API keys with htpasswd cluster-admin authentication', () => {
  let skipTest = false;

  retryableBefore(() => {
    cy.step('Check if the MaaS Portal is Managed in DSC');
    ensureAdminOcSession();
    isMaaSPortalManaged().then((managed) => {
      if (!managed) {
        cy.step('MaaS Portal is not Managed in DSC, skipping the test.');
        skipTest = true;
      }
    });

    cy.then(() => {
      if (skipTest) {
        return;
      }

      loadMaaSFixture('e2e/maas/testApiKeys.yaml').then((fixtureData: ModelAsAServiceTestData) => {
        testResources = {
          projectName: `${fixtureData.projectResourceName}-${uuid}`,
          modelName: `${fixtureData.singleModelName}-${uuid}`,
          subscriptionName: `${fixtureData.subscriptionName}-${uuid}`,
          policyName: `${fixtureData.policiesName}-${uuid}`,
          apiKeyName: `${fixtureData.apiKeyName}-${uuid}`,
        };
        const { projectName, modelName, subscriptionName, policyName, apiKeyName } = testResources;

        cleanupApiKeys(apiKeyName);

        cy.step('Confirm the RH-AI gateway MaaS Portal is already enabled');
        getEnabledOpenShiftMaaSPortalUrl().then((url) => {
          portalUrl = url;
        });

        createCleanProject(projectName);

        cy.step('Create the test MaaS model and subscription');
        createLLMInferenceServiceWithMaaSEnabled(
          projectName,
          modelName,
          'resources/maas/llmInferenceServiceSimulatorPremium.yaml',
        );
        checkLLMInferenceServiceState(modelName, projectName, { checkReady: true });
        createMaaSModelRef(projectName, modelName);
        createMaaSSubscription(
          subscriptionName,
          fixtureData.subscriptionDescription,
          projectName,
          modelName,
          'resources/maas/MaaSSubscription.yaml',
          clusterAdminOwnerReplacements,
        );
        checkMaaSSubscriptionState(subscriptionName, modelsAsAServiceNamespace, {
          phase: fixtureData.phase,
        });
        createMaaSAuthPolicy(
          policyName,
          projectName,
          modelName,
          'resources/maas/MaaSAuthPolicy.yaml',
          clusterAdminOwnerReplacements,
        );
        checkMaaSAuthPolicyState(policyName, modelsAsAServiceNamespace, {
          phase: fixtureData.phase,
        });
        waitForMaaSModelReady(projectName, modelName);
      });
    });
  });

  after(() => {
    if (!testResources) {
      cy.step('Skipping cleanup: Setup was not performed or tests were skipped');
      return;
    }
    const { projectName, modelName, subscriptionName, policyName, apiKeyName } = testResources;

    ensureAdminOcSession();
    cy.step('Clean up the API key and namespaced MaaS test resources');
    cleanupApiKeys(apiKeyName);
    cleanupSubscription(subscriptionName, modelsAsAServiceNamespace);
    cleanupAuthPolicy(policyName, modelsAsAServiceNamespace);
    cleanupMaaSModelRef(modelName, projectName);
    cleanupLLMInferenceService(modelName, projectName);
    deleteOpenShiftProject(projectName, { ignoreNotFound: true });
  });

  it(
    'creates, uses, and revokes an API key as an htpasswd cluster admin in the MaaS Portal',
    { tags: ['@Smoke', '@SmokeSet5', '@Dashboard', '@MaaS', '@MaaSPortal', '@MaaSCI'] },
    function apiKeyLifecycleAsClusterAdmin() {
      if (skipTest) {
        this.skip();
      }

      if (!testResources || !portalUrl) {
        throw new Error('MaaS Portal cluster-admin test resources were not initialized');
      }
      const activePortalUrl = portalUrl;
      const { projectName, modelName, subscriptionName, apiKeyName } = testResources;

      cy.step('Sign in to the RH-AI gateway MaaS Portal as the htpasswd cluster admin');
      cy.then(() =>
        maasPortalPage.visitWithOpenShiftLogin(activePortalUrl, HTPASSWD_CLUSTER_ADMIN_USER),
      );

      cy.step('Navigate to API keys from the Portal menu');
      maasPortalPage.findNavLink('API keys').should('be.visible').click();
      apiKeysPage.findTitle().should('contain.text', 'API keys');

      cy.step('Create an API key and use it to call the test model');
      createMaaSApiKeyAndVerifyInference(subscriptionName, apiKeyName, {
        projectName,
        modelName,
      });

      revokeMaaSApiKeyAndVerifyRevoked(apiKeyName);
    },
  );
});
