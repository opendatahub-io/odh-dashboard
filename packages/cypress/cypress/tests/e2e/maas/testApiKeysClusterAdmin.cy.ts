import {
  checkMaaSAuthPolicyState,
  checkMaaSSubscriptionState,
  cleanupAuthPolicy,
  cleanupApiKeys,
  cleanupSubscription,
  createLLMInferenceServiceWithMaaSEnabled,
  createMaaSAuthPolicy,
  createMaaSModelRef,
  createMaaSSubscription,
  modelsAsAServiceNamespace,
  waitForMaaSModelReady,
} from '../../../utils/oc_commands/maas';
import { checkLLMInferenceServiceState } from '../../../utils/oc_commands/modelServing';
import { deleteOpenShiftProject } from '../../../utils/oc_commands/project';
import { ensureAdminOcSession } from '../../../utils/oc_commands/baseCommands';
import { createCleanProject } from '../../../utils/projectChecker';
import { retryableBefore } from '../../../utils/retryableHooks';
import { generateTestUUID } from '../../../utils/uuidGenerator';
import { HTPASSWD_CLUSTER_ADMIN_USER } from '../../../utils/e2eUsers';
import { loadMaaSFixture } from '../../../utils/dataLoader';
import type { ModelAsAServiceTestData, SharedE2EModel } from '../../../types';
import { apiKeysPage } from '../../../pages/modelsAsAService';
import {
  createMaaSApiKeyAndVerifyInference,
  revokeMaaSApiKeyAndVerifyRevoked,
} from '../../../utils/maasApiKeyFlow';

const uuid = generateTestUUID();
const clusterAdminOwnerReplacements = {
  OWNER_GROUPS: '[]',
  OWNER_USERS: JSON.stringify([HTPASSWD_CLUSTER_ADMIN_USER.USERNAME]),
};
let testResources:
  | {
      projectName: string;
      modelName: string;
      subscriptionName: string;
      policyName?: string;
      apiKeyName: string;
    }
  | undefined;

describe('MaaS API keys with htpasswd cluster-admin authentication', () => {
  retryableBefore(() =>
    loadMaaSFixture('e2e/maas/testApiKeys.yaml').then((fixtureData: ModelAsAServiceTestData) => {
      const apiKeyName = `${fixtureData.apiKeyName}-${uuid}`;
      if (Cypress.env('SHARED_E2E_MODEL_FIXTURE')) {
        const sharedModel = Cypress.env('SHARED_E2E_MODEL') as Partial<SharedE2EModel> | undefined;
        if (!sharedModel?.namespace || !sharedModel.name || !sharedModel.maas?.subscriptionName) {
          throw new Error('The selected shared E2E model fixture is missing its MaaS descriptor');
        }
        testResources = {
          projectName: sharedModel.namespace,
          modelName: sharedModel.name,
          subscriptionName: sharedModel.maas.subscriptionName,
          apiKeyName,
        };
      } else {
        testResources = {
          projectName: `${fixtureData.projectResourceName}-${uuid}`,
          modelName: `${fixtureData.singleModelName}-${uuid}`,
          subscriptionName: `${fixtureData.subscriptionName}-${uuid}`,
          policyName: `${fixtureData.policiesName}-${uuid}`,
          apiKeyName,
        };
      }
      const { projectName, modelName, subscriptionName, policyName } = testResources;

      ensureAdminOcSession();
      cleanupApiKeys(apiKeyName);
      if (policyName === undefined) {
        return;
      }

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
    }),
  );

  after(() => {
    if (!testResources) {
      return;
    }
    const { projectName, subscriptionName, policyName, apiKeyName } = testResources;

    ensureAdminOcSession();
    cy.step('Clean up the test API key');
    cleanupApiKeys(apiKeyName);
    if (policyName === undefined) {
      return;
    }

    cy.step('Clean up the MaaS resources created by this test');
    cleanupSubscription(subscriptionName, modelsAsAServiceNamespace);
    cleanupAuthPolicy(policyName, modelsAsAServiceNamespace);
    deleteOpenShiftProject(projectName, { ignoreNotFound: true });
  });

  it(
    'creates, uses, and revokes an API key as an htpasswd cluster admin',
    { tags: ['@Smoke', '@SmokeSet5', '@Dashboard', '@MaaS', '@MaaSCI'] },
    () => {
      if (!testResources) {
        throw new Error('MaaS cluster-admin test resources were not initialized');
      }
      const { projectName, modelName, subscriptionName, apiKeyName, policyName } = testResources;
      const useSharedModel = policyName === undefined;

      cy.step('Sign in to the dashboard as the htpasswd cluster admin');
      cy.visitWithLogin('/', HTPASSWD_CLUSTER_ADMIN_USER);

      cy.step('Navigate to API keys from the Gen AI studio menu');
      apiKeysPage.findNavItem().should('be.visible').click();
      cy.location('pathname').should('eq', '/maas/keys-and-subs');
      apiKeysPage.findTitle().should('contain.text', 'API keys');

      cy.step('Create an API key and use it to call the test model');
      createMaaSApiKeyAndVerifyInference(subscriptionName, apiKeyName, {
        projectName,
        modelName,
        requireGeneratedReply: useSharedModel,
      });

      revokeMaaSApiKeyAndVerifyRevoked(apiKeyName, useSharedModel);
    },
  );
});
