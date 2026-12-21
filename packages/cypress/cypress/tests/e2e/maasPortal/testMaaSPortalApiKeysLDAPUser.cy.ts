// Uses TEST_USER_3 and discovers the Portal URL from Dashboard.status.maasPortalUrl.
// By default the Portal must already be enabled; this spec does not mutate the DataScienceCluster.
// It is skipped when the Portal is not Managed there.
// When ENABLE_MAAS_PORTAL_ONLY_E2E is enabled, this spec temporarily configures the DSC
// for portal-only operation and restores the captured state during cleanup.
// The cluster needs MaaS, model serving, TEST_USER_3 in rhods-users, Dashboard.spec.gateway.domain,
// and an operator/image capable of deploying the Portal.
// In CI, the cluster URL serves its installed Portal build. The local E2E proxy serves the PR's
// main dashboard and BFFs, not the cluster Portal.
import {
  checkLLMInferenceServiceState,
  cleanupLLMInferenceService,
} from '../../../utils/oc_commands/modelServing';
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
  captureMaaSPortalDscSnapshot,
  configureMaaSPortalOnly,
  getRequiredApplicationsNamespace,
  restoreDsc,
  verifyMaaSPortalOnlyLaneMarker,
  waitForMaaSPortalOnlyInstall,
  type MaaSPortalDscSnapshot,
} from '../../../utils/oc_commands/dsc';
import {
  getEnabledOpenShiftMaaSPortalUrl,
  isMaaSPortalManaged,
} from '../../../utils/oc_commands/maasPortal';
import {
  addUserToProject,
  deleteOpenShiftProjectBestEffort,
} from '../../../utils/oc_commands/project';
import { ensureAdminOcSession } from '../../../utils/oc_commands/baseCommands';
import { createAndVerifyProject } from '../../../utils/projectChecker';
import { generateTestUUID } from '../../../utils/uuidGenerator';
import { LDAP_CONTRIBUTOR_USER } from '../../../utils/e2eUsers';
import { apiKeysPage } from '../../../pages/modelsAsAService';
import { maasPortalPage } from '../../../pages/maasPortal';
import {
  createMaaSApiKeyAndVerifyInference,
  revokeMaaSApiKeyAndVerifyRevoked,
} from '../../../utils/maasApiKeyFlow';

const suffix = `${generateTestUUID()}-${Date.now().toString(36).slice(-5)}`;
const projectName = `portal-oc-project-${suffix}`;
const modelName = `portal-oc-model-${suffix}`;
const subscriptionName = `portal-oc-sub-${suffix}`;
const policyName = `portal-oc-policy-${suffix}`;
const apiKeyName = `portal-oc-key-${suffix}`;
const ldapUserOwnerReplacements = {
  OWNER_GROUPS: '[]',
  OWNER_USERS: JSON.stringify([LDAP_CONTRIBUTOR_USER.USERNAME]),
};
const runPortalOnlyE2E =
  Cypress.env('ENABLE_MAAS_PORTAL_ONLY_E2E') === true ||
  Cypress.env('ENABLE_MAAS_PORTAL_ONLY_E2E') === 'true';
const configuredClusterAuth = Cypress.env('CLUSTER_AUTH') as string | undefined;

describe('MaaS Portal API keys with an LDAP OpenShift user', () => {
  let dscSnapshot: MaaSPortalDscSnapshot | undefined;
  let portalUrl: string;
  let skipTest = false;
  before(() => {
    Cypress.env('CLUSTER_AUTH', 'openshift');
    if (runPortalOnlyE2E) {
      const applicationsNamespace = getRequiredApplicationsNamespace();

      cy.step('Check that this cluster is marked as a dedicated portal-only lane');
      ensureAdminOcSession();
      verifyMaaSPortalOnlyLaneMarker(applicationsNamespace);

      cy.step('Configure and verify the RHOAI portal-only DSC install');
      captureMaaSPortalDscSnapshot()
        .then((snapshot) => {
          dscSnapshot = snapshot;
          return configureMaaSPortalOnly(snapshot);
        })
        .then((snapshot) => waitForMaaSPortalOnlyInstall(applicationsNamespace, snapshot))
        .then((url) => {
          portalUrl = url;
        });
    } else {
      cy.step('Verify the gateway MaaS Portal is already enabled and available');
      ensureAdminOcSession();
      isMaaSPortalManaged().then((managed) => {
        if (!managed) {
          cy.log('MaaS Portal is not Managed in DSC, skipping the test.');
          skipTest = true;
        }
      });
      cy.then(() => {
        if (skipTest) {
          return;
        }

        getEnabledOpenShiftMaaSPortalUrl().then((url) => {
          portalUrl = url;
        });
      });
    }

    cy.then(() => {
      if (skipTest) {
        return;
      }

      cy.step('Create a temporary LLMInferenceService for the Portal test');
      createAndVerifyProject(projectName);
      addUserToProject(projectName, LDAP_CONTRIBUTOR_USER.USERNAME, 'admin');
      createLLMInferenceServiceWithMaaSEnabled(
        projectName,
        modelName,
        'resources/maas/llmInferenceServiceSimulatorPremium.yaml',
      );
      checkLLMInferenceServiceState(modelName, projectName, { checkReady: true });
      createMaaSModelRef(projectName, modelName);
      createMaaSSubscription(
        subscriptionName,
        'Cypress OpenShift MaaS Portal subscription',
        projectName,
        modelName,
        'resources/maas/MaaSSubscription.yaml',
        ldapUserOwnerReplacements,
      );
      createMaaSAuthPolicy(
        policyName,
        projectName,
        modelName,
        'resources/maas/MaaSAuthPolicy.yaml',
        ldapUserOwnerReplacements,
      );
      checkMaaSSubscriptionState(subscriptionName, modelsAsAServiceNamespace, {
        phase: 'Active',
        models: [modelName],
      });
      checkMaaSAuthPolicyState(policyName, modelsAsAServiceNamespace, { phase: 'Active' });
      waitForMaaSModelReady(projectName, modelName);
    });
  });

  after(() => {
    let restoreError: string | null = null;
    Cypress.env('CLUSTER_AUTH', configuredClusterAuth ?? '');
    if (skipTest) {
      cy.log('Skipping cleanup: the test was skipped');
      return;
    }

    ensureAdminOcSession();
    if (dscSnapshot) {
      cy.step('Restore the DSC dashboard state captured before the portal-only switch');
      restoreDsc(dscSnapshot, getRequiredApplicationsNamespace()).then((error) => {
        restoreError = error;
      });
    }

    cy.step('Remove only the MaaS resources created by this test');
    cleanupSubscription(subscriptionName, modelsAsAServiceNamespace);
    cleanupAuthPolicy(policyName, modelsAsAServiceNamespace);
    cleanupMaaSModelRef(modelName, projectName);
    cleanupLLMInferenceService(modelName, projectName);
    deleteOpenShiftProjectBestEffort(projectName);
    cleanupApiKeys(apiKeyName);

    // Fail only after the other cleanups ran, so a failed restore leaves no test resources behind.
    cy.then(() => {
      if (restoreError) {
        throw new Error(restoreError);
      }
    });
  });

  it(
    'creates an API key as an LDAP contributor, gets HTTP 200, then revokes it and gets HTTP 403',
    { tags: ['@Smoke', '@SmokeSet5', '@Dashboard', '@MaaS', '@MaaSPortal', '@MaaSCI'] },
    function apiKeyLifecycleAsLdapContributor() {
      if (skipTest) {
        this.skip();
      }

      cy.step('Sign in to the gateway MaaS Portal as the LDAP contributor');
      cy.then(() => maasPortalPage.visitWithOpenShiftLogin(portalUrl, LDAP_CONTRIBUTOR_USER));

      cy.step('Verify the generated model appears in Model endpoints');
      maasPortalPage.findNavLink('Model endpoints').should('be.visible').click();
      maasPortalPage.ensureModelEndpointsLoaded();
      maasPortalPage.findModelEndpointRow(modelName).should('be.visible');

      cy.step('Create an API key for the generated subscription');
      maasPortalPage.findNavLink('API keys').should('be.visible').click();
      apiKeysPage.findTitle().should('contain.text', 'API keys');

      createMaaSApiKeyAndVerifyInference(subscriptionName, apiKeyName, {
        projectName,
        modelName,
      });

      revokeMaaSApiKeyAndVerifyRevoked(apiKeyName);
    },
  );
});
