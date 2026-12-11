/**
 * The token authentication field of the deployment wizard with the bidirectional YAML editor and
 * MaaS: the flows that run on every pull request. Every other permutation is in
 * `deploymentWizardYamlTokenAuth.cy.ts`, which only runs locally.
 */
import { maasWizardField } from '@odh-dashboard/cypress/cypress/pages/modelsAsAService';
import { modelServingWizard } from '@odh-dashboard/cypress/cypress/pages/modelServing';
import {
  CREATE_NAME,
  EDIT_NAME,
  ENABLE_AUTH,
  tokenSecretName,
  initIntercepts,
  interceptDeployRequests,
  startCreate,
  startEdit,
  setReplicasInYaml,
  setEnableAuthInYaml,
  removeEnableAuthFromYaml,
  addMaaSGatewayInYaml,
  expectYaml,
  waitForWizardExit,
  deployFromForm,
  realRequests,
  expectTokenAuthRequests,
  expectSavedDeployment,
  expectSavedEnableAuth,
  expectMaaSGateway,
  expectTokenAuthManagedByMaaS,
} from '../../../utils/deploymentWizardTokenAuth';

describe('Deployment wizard token authentication with YAML and MaaS', () => {
  describe('creating a deployment', () => {
    const created = (...displayNames: string[]) =>
      displayNames.map((displayName) => tokenSecretName(displayName, CREATE_NAME));

    beforeEach(() => {
      initIntercepts();
      interceptDeployRequests(CREATE_NAME, { authResourcesExist: false });
    });

    it('keeps renamed and added secrets through an unrelated YAML edit and creates them', () => {
      startCreate();
      modelServingWizard.shouldHaveTokenSecrets(['default-name']);
      modelServingWizard.findSecretNameByIndex(0).clear().type('renamed-secret');
      modelServingWizard.findAddSecretButton().click();
      modelServingWizard.findSecretNameByIndex(1).clear().type('added-secret');

      modelServingWizard.yaml.switchToYAML();
      setReplicasInYaml();
      modelServingWizard.yaml.switchToForm();
      modelServingWizard.shouldHaveTokenSecrets(['renamed-secret', 'added-secret']);

      deployFromForm();
      waitForWizardExit();
      expectTokenAuthRequests({
        created: created('renamed-secret', 'added-secret'),
        authResourcesCreated: true,
      });
      expectSavedEnableAuth('createLLMInferenceService', undefined);
    });

    it('follows enable-auth in the YAML: unchecked for false, a default secret once it is removed', () => {
      startCreate();
      modelServingWizard.shouldHaveTokenSecrets(['default-name']);

      modelServingWizard.yaml.switchToYAML();
      setEnableAuthInYaml('false');
      modelServingWizard.yaml.switchToForm();
      modelServingWizard.shouldHaveTokenAuthUnchecked();

      modelServingWizard.yaml.switchToYAML();
      removeEnableAuthFromYaml();
      modelServingWizard.yaml.switchToForm();
      modelServingWizard.shouldHaveTokenSecrets(['default-name']);

      deployFromForm();
      waitForWizardExit();
      expectTokenAuthRequests({ created: created('default-name'), authResourcesCreated: true });
      expectSavedEnableAuth('createLLMInferenceService', undefined);
    });
  });

  describe('editing a deployment with saved token secrets', () => {
    const saved = (...displayNames: string[]) =>
      displayNames.map((displayName) => tokenSecretName(displayName, EDIT_NAME));
    const savedSecrets = ['kept-secret', 'removed-secret'];

    beforeEach(() => {
      initIntercepts();
      interceptDeployRequests(EDIT_NAME, { authResourcesExist: true });
    });

    it('keeps secrets removed and added in the form through an unrelated YAML edit', () => {
      startEdit({ savedSecrets });
      modelServingWizard.shouldHaveTokenSecrets(savedSecrets);
      modelServingWizard.findRemoveSecretByIndex(1).click();
      modelServingWizard.findAddSecretButton().click();
      modelServingWizard.findSecretNameByIndex(1).clear().type('added-secret');

      modelServingWizard.yaml.switchToYAML();
      setReplicasInYaml();
      modelServingWizard.yaml.switchToForm();
      modelServingWizard.shouldHaveTokenSecrets(['kept-secret', 'added-secret']);

      deployFromForm();
      waitForWizardExit();
      expectTokenAuthRequests({
        replaced: saved('kept-secret'),
        created: saved('added-secret'),
        deleted: saved('removed-secret'),
      });
      expectSavedEnableAuth('updateLLMInferenceService', undefined);
    });

    it('unchecks token authentication when the YAML sets enable-auth to false, and deletes the saved secrets', () => {
      startEdit({ savedSecrets });
      modelServingWizard.shouldHaveTokenSecrets(savedSecrets);

      modelServingWizard.yaml.switchToYAML();
      setEnableAuthInYaml('false');
      modelServingWizard.yaml.switchToForm();
      modelServingWizard.shouldHaveTokenAuthUnchecked();

      deployFromForm();
      waitForWizardExit();
      expectTokenAuthRequests({ deleted: saved(...savedSecrets) });
      expectSavedEnableAuth('updateLLMInferenceService', 'false');
    });
  });

  describe('with MaaS', () => {
    beforeEach(() => {
      initIntercepts({ maas: true });
    });

    it('creates no token secrets for a new MaaS deployment deployed from the form', () => {
      interceptDeployRequests(CREATE_NAME, { authResourcesExist: false });
      startCreate();
      modelServingWizard.shouldHaveTokenSecrets(['default-name']);
      maasWizardField.selectSubscribedUsers();
      expectTokenAuthManagedByMaaS();

      // MaaS deployments are written without the annotation
      modelServingWizard.yaml.switchToYAML();
      expectYaml((resource) => {
        expect(resource.metadata.annotations).to.not.have.property(ENABLE_AUTH);
        expectMaaSGateway(resource);
      });
      modelServingWizard.yaml.switchToForm();
      expectTokenAuthManagedByMaaS();

      deployFromForm();
      waitForWizardExit();
      expectTokenAuthRequests();
      expectSavedDeployment('createLLMInferenceService', (resource) => {
        expect(resource.metadata.annotations).to.not.have.property(ENABLE_AUTH);
        expectMaaSGateway(resource);
      });
      realRequests('createMaaSModelRef').should('have.length', 1);
    });

    it('selects MaaS and deletes the saved secrets when the YAML adds the MaaS gateway', () => {
      const savedSecrets = ['kept-secret', 'removed-secret'];
      interceptDeployRequests(EDIT_NAME, { authResourcesExist: true });
      startEdit({ savedSecrets });
      modelServingWizard.shouldHaveTokenSecrets(savedSecrets);

      modelServingWizard.yaml.switchToYAML();
      addMaaSGatewayInYaml();
      modelServingWizard.yaml.switchToForm();
      maasWizardField.findSubscribedUsersRadio().should('be.checked');
      expectTokenAuthManagedByMaaS();

      deployFromForm();
      waitForWizardExit();
      expectTokenAuthRequests({
        deleted: savedSecrets.map((displayName) => tokenSecretName(displayName, EDIT_NAME)),
      });
      realRequests('updateMaaSModelRef').should('have.length', 1);
    });
  });

  describe('without permission to create role bindings', () => {
    beforeEach(() => {
      initIntercepts({ canCreateRoleBindings: false });
    });

    it('leaves the saved secrets alone when the YAML sets enable-auth to false', () => {
      const savedSecrets = ['kept-secret', 'removed-secret'];
      interceptDeployRequests(EDIT_NAME, { authResourcesExist: true });
      startEdit({ savedSecrets });
      modelServingWizard.findTokenAuthenticationCheckbox().should('be.disabled');
      modelServingWizard.shouldHaveTokenSecrets(savedSecrets);
      modelServingWizard.findSecretNameByIndex(0).should('be.disabled');

      modelServingWizard.yaml.switchToYAML();
      setEnableAuthInYaml('false');
      modelServingWizard.yaml.switchToForm();
      modelServingWizard.shouldHaveTokenAuthDisabled();

      deployFromForm();
      waitForWizardExit();
      expectSavedEnableAuth('updateLLMInferenceService', 'false');
      expectTokenAuthRequests();
      cy.get('@getServiceAccount.all').should('have.length', 0);
    });
  });
});
