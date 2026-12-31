/**
 * The token authentication field of the deployment wizard with the bidirectional YAML editor and
 * MaaS. The first suite is the flows that run on every pull request. The second is every other
 * permutation (DRAFT: each test asserts what the wizard does today, not what it should do); it
 * only runs locally.
 */
import { mock409Error } from '@odh-dashboard/k8s-core/__mocks__/mockK8sStatus';
import { mockLLMInferenceServiceK8sResource } from '@odh-dashboard/llmd-serving/__mocks__/mockLLMInferenceServiceK8sResource';
import { maasWizardField } from '@odh-dashboard/cypress/cypress/pages/modelsAsAService';
import {
  modelServingGlobal,
  modelServingWizard,
} from '@odh-dashboard/cypress/cypress/pages/modelServing';
import { LLMInferenceServiceModel } from '@odh-dashboard/cypress/cypress/utils/models';
import {
  PROJECT,
  CREATE_NAME,
  EDIT_NAME,
  EDIT_DISPLAY_NAME,
  ENABLE_AUTH,
  MAAS_GATEWAY,
  tokenSecretName,
  withAnnotations,
  initIntercepts,
  interceptDeployRequests,
  interceptTokenSecretAlreadyExists,
  interceptTokenSecretCreatedOnce,
  interceptGeneratedConnectionSecret,
  startCreate,
  interceptSavedDeployment,
  startEdit,
  updateYaml,
  setReplicasInYaml,
  setEnableAuthInYaml,
  removeEnableAuthFromYaml,
  addMaaSGatewayInYaml,
  removeMaaSGatewayFromYaml,
  expectYaml,
  waitForWizardExit,
  deployFromForm,
  deployFromYaml,
  realRequests,
  createdTokenSecrets,
  expectTokenAuthRequests,
  expectSavedDeployment,
  expectSavedEnableAuth,
  expectMaaSGateway,
  expectTokenAuthManagedByMaaS,
} from '../../../utils/deploymentWizardTokenAuth';
import { describeOffline } from '../../../utils/describeOffline';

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

const SUITE = 'Deployment wizard token authentication with YAML and MaaS (draft permutations)';

describeOffline(SUITE, () => {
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

    it('keeps the form as it is when the YAML is opened but not changed', () => {
      startCreate();
      modelServingWizard.findSecretNameByIndex(0).clear().type('my-secret');
      modelServingWizard.findAddSecretButton().click();
      // The added secret starts as `default-name`; clear it to leave a validation error
      modelServingWizard.findSecretNameByIndex(1).clear();

      modelServingWizard.yaml.switchToYAML();
      modelServingWizard.yaml.findYAMLCodeEditor().shouldContainTextInModel('kind:');
      modelServingWizard.yaml.switchToForm();

      modelServingWizard.shouldHaveTokenSecrets(['my-secret', '']);
      modelServingWizard.findAuthenticationSection().should('contain.text', 'Required');
      modelServingWizard.findNextButton().should('be.disabled');
    });

    it('unchecks token authentication when the YAML sets enable-auth to false, and deploys without tokens', () => {
      startCreate();
      modelServingWizard.shouldHaveTokenSecrets(['default-name']);

      modelServingWizard.yaml.switchToYAML();
      expectYaml(({ metadata }) => expect(metadata.annotations).to.not.have.property(ENABLE_AUTH));
      setEnableAuthInYaml('false');
      modelServingWizard.yaml.switchToForm();
      modelServingWizard.shouldHaveTokenAuthUnchecked();

      deployFromForm();
      waitForWizardExit();
      expectTokenAuthRequests();
      expectSavedEnableAuth('createLLMInferenceService', 'false');
    });

    it('checks token authentication with a default secret when the YAML removes enable-auth', () => {
      startCreate();
      modelServingWizard.findTokenAuthenticationCheckbox().click();
      modelServingWizard.shouldHaveTokenAuthUnchecked();

      modelServingWizard.yaml.switchToYAML();
      expectYaml(({ metadata }) =>
        expect(metadata.annotations).to.have.property(ENABLE_AUTH, 'false'),
      );
      removeEnableAuthFromYaml();
      modelServingWizard.yaml.switchToForm();
      modelServingWizard.shouldHaveTokenSecrets(['default-name']);

      deployFromForm();
      waitForWizardExit();
      expectTokenAuthRequests({ created: created('default-name'), authResourcesCreated: true });
      expectSavedEnableAuth('createLLMInferenceService', undefined);
    });

    it('reads enable-auth true like a removed annotation and does not keep it', () => {
      startCreate();
      modelServingWizard.findTokenAuthenticationCheckbox().click();

      modelServingWizard.yaml.switchToYAML();
      setEnableAuthInYaml('true');
      modelServingWizard.yaml.switchToForm();
      modelServingWizard.shouldHaveTokenSecrets(['default-name']);

      // The form writes token authentication as "no annotation"
      modelServingWizard.yaml.switchToYAML();
      expectYaml(({ metadata }) => expect(metadata.annotations).to.not.have.property(ENABLE_AUTH));
    });

    // Bug: YAML needs to reinitialize wizard on submit
    it('🚨creates the form secrets when YAML with enable-auth false is deployed', () => {
      startCreate();
      modelServingWizard.shouldHaveTokenSecrets(['default-name']);

      modelServingWizard.yaml.switchToYAML();
      setEnableAuthInYaml('false');
      deployFromYaml();
      waitForWizardExit();

      // The deployment is saved as written, the token secrets still come from the form
      expectSavedEnableAuth('createLLMInferenceService', 'false');
      expectTokenAuthRequests({ created: created('default-name'), authResourcesCreated: true });
    });

    // Bug: YAML needs to reinitialize wizard on submit
    it('🚨creates no token secret when YAML without enable-auth is deployed and the form has auth off', () => {
      startCreate();
      modelServingWizard.findTokenAuthenticationCheckbox().click();
      modelServingWizard.shouldHaveTokenAuthUnchecked();

      modelServingWizard.yaml.switchToYAML();
      removeEnableAuthFromYaml();
      deployFromYaml();
      waitForWizardExit();

      // Auth is on for the deployment, but nothing can authenticate against it
      expectSavedEnableAuth('createLLMInferenceService', undefined);
      expectTokenAuthRequests();
    });

    // Bug: UI doesn't surface secret resouce name, only display name
    it('🚨accepts two secrets that get the same resource name and sends both', () => {
      interceptTokenSecretCreatedOnce();

      startCreate();
      modelServingWizard.findAddSecretButton().click();
      modelServingWizard.findSecretNameByIndex(1).clear().type('default name');
      // Only identical display names are refused in the form
      modelServingWizard.findSecretNameAlert().should('not.exist');

      deployFromForm();
      modelServingWizard.findErrorMessageAlert().should('contain.text', 'already exists');
      modelServingWizard.findForceUpdateLink().should('not.exist');

      // The dry runs pass (nothing is saved by them), so the deployment is already created
      expectSavedEnableAuth('createLLMInferenceService', undefined);
      createdTokenSecrets().then((requests) => {
        expect(requests.map(({ request }) => request.body.metadata.name)).to.deep.equal(
          created('default-name', 'default-name'),
        );
        expect(
          requests.map(
            ({ request }) => request.body.metadata.annotations['openshift.io/display-name'],
          ),
        ).to.have.members(['default-name', 'default name']);
      });
    });

    it('edits and removes two secrets with the same resource name separately after a YAML edit', () => {
      startCreate();
      modelServingWizard.findAddSecretButton().click();
      modelServingWizard.findSecretNameByIndex(1).clear().type('default name');

      modelServingWizard.yaml.switchToYAML();
      setReplicasInYaml();
      modelServingWizard.yaml.switchToForm();
      modelServingWizard.shouldHaveTokenSecrets(['default-name', 'default name']);

      // The rows share a resource name, and are still two rows
      modelServingWizard.findSecretNameByIndex(1).clear().type('other');
      modelServingWizard.shouldHaveTokenSecrets(['default-name', 'other']);
      modelServingWizard.findRemoveSecretByIndex(0).click();
      modelServingWizard.shouldHaveTokenSecrets(['other']);
    });

    it('keeps an empty secret name empty and invalid after a YAML edit', () => {
      startCreate();
      modelServingWizard.findSecretNameByIndex(0).clear();
      modelServingWizard.findAuthenticationSection().should('contain.text', 'Required');
      modelServingWizard.findNextButton().should('be.disabled');

      modelServingWizard.yaml.switchToYAML();
      setReplicasInYaml();
      modelServingWizard.yaml.switchToForm();

      modelServingWizard.shouldHaveTokenSecrets(['']);
      modelServingWizard.findAuthenticationSection().should('contain.text', 'Required');
      modelServingWizard.findNextButton().should('be.disabled');
    });

    it('names the secret after the new deployment name when the deployment is renamed after a YAML edit', () => {
      interceptDeployRequests('renamed-model', { authResourcesExist: false });
      startCreate();
      modelServingWizard.shouldHaveTokenSecrets(['default-name']);

      modelServingWizard.yaml.switchToYAML();
      setReplicasInYaml();
      modelServingWizard.yaml.switchToForm();

      modelServingWizard.findBackButton().click();
      modelServingWizard.findModelDeploymentNameInput().clear().type('renamed-model');
      modelServingWizard.findNextButton().should('be.enabled').click();
      modelServingWizard.shouldHaveTokenSecrets(['default-name']);

      deployFromForm();
      waitForWizardExit();
      expectSavedDeployment('createLLMInferenceService', ({ metadata }) =>
        expect(metadata.name).to.equal('renamed-model'),
      );
      createdTokenSecrets().then((requests) => {
        expect(requests).to.have.length(1);
        const { metadata } = requests[0].request.body;
        expect(metadata.name).to.equal(tokenSecretName('default-name', 'renamed-model'));
        expect(metadata.annotations['kubernetes.io/service-account.name']).to.equal(
          'renamed-model-sa',
        );
      });
    });

    it('names the secret after the YAML deployment name when the YAML renames the deployment and the form deploys', () => {
      interceptDeployRequests('renamed-model', { authResourcesExist: false });
      startCreate();
      modelServingWizard.shouldHaveTokenSecrets(['default-name']);

      modelServingWizard.yaml.switchToYAML();
      updateYaml(
        (resource) => ({ ...resource, metadata: { ...resource.metadata, name: 'renamed-model' } }),
        { added: 'name: renamed-model' },
      );
      modelServingWizard.yaml.switchToForm();
      modelServingWizard.shouldHaveTokenSecrets(['default-name']);

      deployFromForm();
      waitForWizardExit();
      expectSavedDeployment('createLLMInferenceService', ({ metadata }) =>
        expect(metadata.name).to.equal('renamed-model'),
      );
      createdTokenSecrets().then((requests) => {
        expect(requests).to.have.length(1);
        const { metadata } = requests[0].request.body;
        expect(metadata.name).to.equal(tokenSecretName('default-name', 'renamed-model'));
        expect(metadata.annotations['kubernetes.io/service-account.name']).to.equal(
          'renamed-model-sa',
        );
      });
    });

    it('names the secret after the YAML deployment name when the renamed YAML is deployed without going back to the form', () => {
      interceptDeployRequests('renamed-model', { authResourcesExist: false });
      startCreate();
      modelServingWizard.shouldHaveTokenSecrets(['default-name']);

      modelServingWizard.yaml.switchToYAML();
      updateYaml(
        (resource) => ({ ...resource, metadata: { ...resource.metadata, name: 'renamed-model' } }),
        { added: 'name: renamed-model' },
      );
      deployFromYaml();
      waitForWizardExit();

      expectSavedDeployment('createLLMInferenceService', ({ metadata }) =>
        expect(metadata.name).to.equal('renamed-model'),
      );
      expectTokenAuthRequests({
        created: [tokenSecretName('default-name', 'renamed-model')],
        authResourcesCreated: true,
      });
    });

    it('keeps the form when YAML errors are dismissed with saved form inputs, and follows the YAML on force continue', () => {
      const setEnableAuthFalseWithInvalidAnnotation = () =>
        updateYaml(
          (resource) =>
            withAnnotations(resource, { [ENABLE_AUTH]: 'false', 'example.com/retries': 3 }),
          { added: 'example.com/retries: 3' },
        );

      startCreate();
      modelServingWizard.shouldHaveTokenSecrets(['default-name']);

      modelServingWizard.yaml.switchToYAML();
      setEnableAuthFalseWithInvalidAnnotation();
      modelServingWizard.yaml.switchToForm();
      modelServingWizard.yaml.findUseSavedFormInputsButton().click();
      modelServingWizard.shouldHaveTokenSecrets(['default-name']);

      modelServingWizard.yaml.switchToYAML();
      setEnableAuthFalseWithInvalidAnnotation();
      modelServingWizard.yaml.switchToForm();
      modelServingWizard.yaml.findForceContinueToFormButton().click();
      modelServingWizard.shouldHaveTokenAuthUnchecked();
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

    it('creates a renamed saved secret under the new name and deletes the old one', () => {
      startEdit({ savedSecrets });
      modelServingWizard.findSecretNameByIndex(0).clear().type('renamed-secret');

      modelServingWizard.yaml.switchToYAML();
      setReplicasInYaml();
      modelServingWizard.yaml.switchToForm();
      modelServingWizard.shouldHaveTokenSecrets(['renamed-secret', 'removed-secret']);

      deployFromForm();
      waitForWizardExit();
      expectTokenAuthRequests({
        created: saved('renamed-secret'),
        replaced: saved('removed-secret'),
        deleted: saved('kept-secret'),
      });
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

    // bug: deploying from YAML ignores what the YAML says about auth; the secrets still follow the
    // form
    it('🚨keeps the saved secrets when YAML with enable-auth false is deployed without going back to the form', () => {
      startEdit({ savedSecrets });
      modelServingWizard.shouldHaveTokenSecrets(savedSecrets);

      modelServingWizard.yaml.switchToYAML();
      setEnableAuthInYaml('false');
      deployFromYaml();
      waitForWizardExit();

      // The deployment is saved with auth off, the secrets are still replaced from the form
      expectSavedEnableAuth('updateLLMInferenceService', 'false');
      expectTokenAuthRequests({ replaced: saved(...savedSecrets) });
    });

    it('brings the saved secrets back when the YAML removes enable-auth after the form unchecked it', () => {
      startEdit({ savedSecrets });
      modelServingWizard.findTokenAuthenticationCheckbox().click();
      modelServingWizard.shouldHaveTokenAuthUnchecked();

      modelServingWizard.yaml.switchToYAML();
      removeEnableAuthFromYaml();
      modelServingWizard.yaml.switchToForm();
      modelServingWizard.shouldHaveTokenSecrets(savedSecrets);

      deployFromForm();
      waitForWizardExit();
      expectTokenAuthRequests({ replaced: saved(...savedSecrets) });
      expectSavedEnableAuth('updateLLMInferenceService', undefined);
    });

    // bug: deploying from YAML ignores what the YAML says about auth; the secrets still follow the
    // form
    it('🚨deletes the saved secrets when YAML without enable-auth is deployed and the form has auth off', () => {
      startEdit({ savedSecrets });
      modelServingWizard.findTokenAuthenticationCheckbox().click();
      modelServingWizard.shouldHaveTokenAuthUnchecked();

      modelServingWizard.yaml.switchToYAML();
      removeEnableAuthFromYaml();
      deployFromYaml();
      waitForWizardExit();

      // Auth is on for the deployment, but its token secrets are gone
      expectSavedEnableAuth('updateLLMInferenceService', undefined);
      expectTokenAuthRequests({ deleted: saved(...savedSecrets) });
    });

    it('replaces a saved secret that is removed and added again with the same name', () => {
      // Any create would fail: the added secret takes the saved one of that name
      interceptTokenSecretAlreadyExists();
      startEdit({ savedSecrets });
      modelServingWizard.findRemoveSecretByIndex(0).click();
      modelServingWizard.findAddSecretButton().click();
      modelServingWizard.findSecretNameByIndex(1).clear().type('kept-secret');
      modelServingWizard.shouldHaveTokenSecrets(['removed-secret', 'kept-secret']);

      deployFromForm();
      waitForWizardExit();
      expectTokenAuthRequests({ replaced: saved(...savedSecrets) });
    });

    it('replaces a saved default secret after unchecking and checking token authentication', () => {
      interceptTokenSecretAlreadyExists();
      startEdit({ savedSecrets: ['default-name'] });
      modelServingWizard.shouldHaveTokenSecrets(['default-name']);
      modelServingWizard.findTokenAuthenticationCheckbox().click();
      modelServingWizard.shouldHaveTokenAuthUnchecked();
      modelServingWizard.findTokenAuthenticationCheckbox().click();
      modelServingWizard.shouldHaveTokenSecrets(['default-name']);

      deployFromForm();
      waitForWizardExit();
      expectTokenAuthRequests({ replaced: saved('default-name') });
    });

    // bug: we should preserve secrets when possible
    it('🚨replaces a saved secret that is removed and added again when a YAML edit follows', () => {
      // Any create would fail: the secret is replaced after the YAML edit
      interceptTokenSecretAlreadyExists();
      startEdit({ savedSecrets });
      modelServingWizard.findRemoveSecretByIndex(0).click();
      modelServingWizard.findAddSecretButton().click();
      modelServingWizard.findSecretNameByIndex(1).clear().type('kept-secret');

      modelServingWizard.yaml.switchToYAML();
      setReplicasInYaml();
      modelServingWizard.yaml.switchToForm();
      modelServingWizard.shouldHaveTokenSecrets(['removed-secret', 'kept-secret']);

      deployFromForm();
      waitForWizardExit();
      expectTokenAuthRequests({ replaced: saved(...savedSecrets) });
    });

    // bug: deploying from YAML ignores what the YAML says about auth; the secrets still follow the
    // form
    it('🚨replaces the saved secrets when a deployment that opens in YAML is deployed', () => {
      // No connection: the form can't display the deployment, so the edit opens in YAML
      interceptGeneratedConnectionSecret();
      interceptSavedDeployment({ savedSecrets, hasConnection: false });
      modelServingGlobal.visit(PROJECT);
      modelServingGlobal.getModelRow(EDIT_DISPLAY_NAME).findKebabAction('Edit').click();
      modelServingWizard.yaml.findYAMLEditFallbackAlert().should('be.visible');

      setEnableAuthInYaml('false');
      deployFromYaml();
      waitForWizardExit();

      expectSavedEnableAuth('updateLLMInferenceService', 'false');
      expectTokenAuthRequests({ replaced: saved(...savedSecrets) });
    });

    it('opens a deployment saved with enable-auth false unchecked and deletes its leftover secrets', () => {
      // What deploying YAML with enable-auth false leaves behind: auth off, secrets still there
      startEdit({ savedSecrets, annotations: { [ENABLE_AUTH]: 'false' } });
      modelServingWizard.shouldHaveTokenAuthUnchecked();

      deployFromForm();
      waitForWizardExit();
      expectTokenAuthRequests({ deleted: saved(...savedSecrets) });
      expectSavedEnableAuth('updateLLMInferenceService', 'false');
    });

    it('brings the leftover secrets of a deployment saved with enable-auth false back when the YAML removes it', () => {
      startEdit({ savedSecrets, annotations: { [ENABLE_AUTH]: 'false' } });
      modelServingWizard.shouldHaveTokenAuthUnchecked();

      modelServingWizard.yaml.switchToYAML();
      removeEnableAuthFromYaml();
      modelServingWizard.yaml.switchToForm();
      modelServingWizard.shouldHaveTokenSecrets(savedSecrets);

      deployFromForm();
      waitForWizardExit();
      expectTokenAuthRequests({ replaced: saved(...savedSecrets) });
      expectSavedEnableAuth('updateLLMInferenceService', undefined);
    });

    it('replaces a saved default secret when token authentication is checked again after the YAML turned it off', () => {
      interceptTokenSecretAlreadyExists();
      startEdit({ savedSecrets: ['default-name'] });
      modelServingWizard.shouldHaveTokenSecrets(['default-name']);

      modelServingWizard.yaml.switchToYAML();
      setEnableAuthInYaml('false');
      modelServingWizard.yaml.switchToForm();
      modelServingWizard.shouldHaveTokenAuthUnchecked();
      modelServingWizard.findTokenAuthenticationCheckbox().click();
      modelServingWizard.shouldHaveTokenSecrets(['default-name']);

      deployFromForm();
      waitForWizardExit();
      expectTokenAuthRequests({ replaced: saved('default-name') });
    });
  });

  describe('editing a deployment without token secrets', () => {
    const defaultSecret = [tokenSecretName('default-name', EDIT_NAME)];

    beforeEach(() => {
      initIntercepts();
      interceptDeployRequests(EDIT_NAME, { authResourcesExist: false });
    });

    it('starts the form with a default secret when the YAML removes enable-auth', () => {
      startEdit({ annotations: { [ENABLE_AUTH]: 'false' } });
      modelServingWizard.shouldHaveTokenAuthUnchecked();

      modelServingWizard.yaml.switchToYAML();
      removeEnableAuthFromYaml();
      modelServingWizard.yaml.switchToForm();
      modelServingWizard.shouldHaveTokenSecrets(['default-name']);

      deployFromForm();
      waitForWizardExit();
      expectTokenAuthRequests({ created: defaultSecret, authResourcesCreated: true });
      expectSavedEnableAuth('updateLLMInferenceService', undefined);
    });

    // bug: deploying from YAML ignores what the YAML says about auth; the secrets still follow the
    // form
    it('🚨creates no token secret when YAML without enable-auth is deployed and the form has auth off', () => {
      startEdit({ annotations: { [ENABLE_AUTH]: 'false' } });
      modelServingWizard.shouldHaveTokenAuthUnchecked();

      modelServingWizard.yaml.switchToYAML();
      removeEnableAuthFromYaml();
      deployFromYaml();
      waitForWizardExit();

      expectSavedEnableAuth('updateLLMInferenceService', undefined);
      expectTokenAuthRequests();
    });

    it('opens a deployment that has auth on but no token secrets with a default secret', () => {
      startEdit();
      modelServingWizard.shouldHaveTokenSecrets(['default-name']);

      deployFromForm();
      waitForWizardExit();
      expectTokenAuthRequests({ created: defaultSecret, authResourcesCreated: true });
    });

    // bug: two display names that hyphenate to the same resource name are accepted, then fail or
    // act as one row
    it('🚨updates the deployment on Force update before the second secret with the same resource name fails', () => {
      interceptTokenSecretCreatedOnce();
      // Someone else changed the deployment: the update is refused until it's forced
      cy.interceptK8s(
        'PUT',
        { model: LLMInferenceServiceModel, ns: PROJECT, name: EDIT_NAME },
        (req) => {
          req.reply({
            statusCode: 409,
            body: {
              ...mock409Error({ message: 'the object has been modified' }),
              reason: 'Conflict',
              details: { name: EDIT_NAME, kind: 'llminferenceservices' },
            },
          });
        },
      ).as('updateLLMInferenceService');
      cy.interceptK8s(
        'PATCH',
        { model: LLMInferenceServiceModel, ns: PROJECT, name: EDIT_NAME },
        mockLLMInferenceServiceK8sResource({ name: EDIT_NAME, secretName: 'test-s3-secret' }),
      ).as('patchLLMInferenceService');

      startEdit();
      modelServingWizard.shouldHaveTokenSecrets(['default-name']);
      modelServingWizard.findAddSecretButton().click();
      modelServingWizard.findSecretNameByIndex(1).clear().type('default name');
      modelServingWizard.findSecretNameAlert().should('not.exist');
      // A change to the deployment itself, so that the forced update has something to patch
      modelServingWizard.yaml.switchToYAML();
      setReplicasInYaml();
      modelServingWizard.yaml.switchToForm();
      modelServingWizard.shouldHaveTokenSecrets(['default-name', 'default name']);

      deployFromForm();
      modelServingWizard.findErrorMessageAlert().should('contain.text', 'has been modified');
      // The dry run stops everything: nothing is saved yet
      realRequests('updateLLMInferenceService').should('have.length', 0);
      createdTokenSecrets().should('have.length', 0);

      // A forced update has no dry run of the deploy
      modelServingWizard.findForceUpdateLink().click();
      modelServingWizard.findErrorMessageAlert().should('contain.text', 'already exists');
      modelServingWizard.findForceUpdateLink().should('not.exist');
      realRequests('patchLLMInferenceService').should('have.length', 1);
      createdTokenSecrets().then((requests) => {
        expect(requests.map(({ request }) => request.body.metadata.name)).to.deep.equal([
          ...defaultSecret,
          ...defaultSecret,
        ]);
      });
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

    it('creates no token secrets for a new MaaS deployment deployed from YAML', () => {
      interceptDeployRequests(CREATE_NAME, { authResourcesExist: false });
      startCreate();
      maasWizardField.selectSubscribedUsers();

      modelServingWizard.yaml.switchToYAML();
      setReplicasInYaml();
      deployFromYaml();
      waitForWizardExit();

      expectTokenAuthRequests();
      expectSavedDeployment('createLLMInferenceService', expectMaaSGateway);
      realRequests('createMaaSModelRef').should('have.length', 1);
    });

    it('deletes the saved secrets when MaaS is selected for a saved deployment', () => {
      const savedSecrets = ['kept-secret', 'removed-secret'];
      interceptDeployRequests(EDIT_NAME, { authResourcesExist: true });
      startEdit({ savedSecrets });
      modelServingWizard.shouldHaveTokenSecrets(savedSecrets);
      maasWizardField.selectSubscribedUsers();
      expectTokenAuthManagedByMaaS();

      deployFromForm();
      waitForWizardExit();
      expectTokenAuthRequests({
        deleted: savedSecrets.map((displayName) => tokenSecretName(displayName, EDIT_NAME)),
      });
      expectSavedDeployment('updateLLMInferenceService', (resource) => {
        expect(resource.metadata.annotations).to.not.have.property(ENABLE_AUTH);
        expectMaaSGateway(resource);
      });
    });

    it('deletes the saved secrets when MaaS is selected and the YAML is deployed', () => {
      const savedSecrets = ['kept-secret', 'removed-secret'];
      interceptDeployRequests(EDIT_NAME, { authResourcesExist: true });
      startEdit({ savedSecrets });
      maasWizardField.selectSubscribedUsers();

      modelServingWizard.yaml.switchToYAML();
      setReplicasInYaml();
      deployFromYaml();
      waitForWizardExit();

      expectTokenAuthRequests({
        deleted: savedSecrets.map((displayName) => tokenSecretName(displayName, EDIT_NAME)),
      });
      expectSavedDeployment('updateLLMInferenceService', expectMaaSGateway);
      realRequests('updateMaaSModelRef').should('have.length', 1);
    });

    // bug: deploying from YAML ignores the MaaS gateway in the YAML; the MaaSModelRef and the token
    // secrets still follow the form
    it('🚨keeps the MaaSModelRef and creates no token secret when YAML without the MaaS gateway is deployed without going back to the form', () => {
      interceptDeployRequests(EDIT_NAME, { authResourcesExist: false });
      startEdit({ isMaaS: true });
      expectTokenAuthManagedByMaaS();

      modelServingWizard.yaml.switchToYAML();
      removeMaaSGatewayFromYaml();
      deployFromYaml();
      waitForWizardExit();

      // The deployment is saved as written, MaaS and the token secrets still come from the form
      expectSavedDeployment('updateLLMInferenceService', (resource) => {
        expect(resource.spec.router?.gateway?.refs ?? []).to.not.deep.include(MAAS_GATEWAY);
        expect(resource.metadata.annotations).to.not.have.property(ENABLE_AUTH);
      });
      expectTokenAuthRequests();
      realRequests('updateMaaSModelRef').should('have.length', 1);
      cy.get('@deleteMaaSModelRef.all').should('have.length', 0);
    });

    it('requires confirmation to save without token auth when MaaS is turned off in the form', () => {
      interceptDeployRequests(EDIT_NAME, { authResourcesExist: false });
      startEdit({ isMaaS: true });
      maasWizardField.findSubscribedUsersRadio().should('be.checked');
      expectTokenAuthManagedByMaaS();

      maasWizardField.selectProjectMembers();
      modelServingWizard.shouldHaveTokenAuthUnchecked();
      modelServingWizard.findNextButton().should('be.disabled');
      modelServingWizard.findConfirmTokenAuthOffCheckbox().should('not.be.checked').check();

      deployFromForm();
      waitForWizardExit();
      expectTokenAuthRequests();
      expectSavedEnableAuth('updateLLMInferenceService', 'false');
      realRequests('deleteMaaSModelRef').should('have.length', 1);
    });

    it('requires confirmation to save without token auth after the YAML removes the MaaS gateway', () => {
      interceptDeployRequests(EDIT_NAME, { authResourcesExist: false });
      startEdit({ isMaaS: true });
      expectTokenAuthManagedByMaaS();

      modelServingWizard.yaml.switchToYAML();
      removeMaaSGatewayFromYaml();
      modelServingWizard.yaml.switchToForm();
      maasWizardField.findProjectMembersRadio().should('be.checked');
      modelServingWizard.shouldHaveTokenAuthUnchecked();
      modelServingWizard.findNextButton().should('be.disabled');
      modelServingWizard.findConfirmTokenAuthOffCheckbox().should('not.be.checked').check();

      deployFromForm();
      waitForWizardExit();
      expectTokenAuthRequests();
      expectSavedEnableAuth('updateLLMInferenceService', 'false');
      realRequests('deleteMaaSModelRef').should('have.length', 1);
    });

    // bug: a customized secret is forgotten after a YAML edit while MaaS is selected
    it('🚨forgets the secrets set before MaaS was selected once a YAML edit re-initializes the form', () => {
      startCreate();
      modelServingWizard.findSecretNameByIndex(0).clear().type('custom-secret');

      // Without a YAML edit the form remembers them while MaaS is selected
      maasWizardField.selectSubscribedUsers();
      expectTokenAuthManagedByMaaS();
      maasWizardField.selectProjectMembers();
      modelServingWizard.shouldHaveTokenSecrets(['custom-secret']);

      maasWizardField.selectSubscribedUsers();
      modelServingWizard.yaml.switchToYAML();
      setReplicasInYaml();
      modelServingWizard.yaml.switchToForm();
      maasWizardField.findSubscribedUsersRadio().should('be.checked');
      expectTokenAuthManagedByMaaS();

      maasWizardField.selectProjectMembers();
      modelServingWizard.shouldHaveTokenSecrets(['default-name']);
    });

    it('checks token authentication with a default secret when the YAML removes the MaaS gateway from a new deployment', () => {
      startCreate();
      // Opted out before MaaS was selected
      modelServingWizard.findTokenAuthenticationCheckbox().click();
      maasWizardField.selectSubscribedUsers();

      modelServingWizard.yaml.switchToYAML();
      removeMaaSGatewayFromYaml();
      modelServingWizard.yaml.switchToForm();
      maasWizardField.findProjectMembersRadio().should('be.checked');
      modelServingWizard.shouldHaveTokenSecrets(['default-name']);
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

    // bug: deploying from YAML ignores the MaaS gateway in the YAML; the MaaSModelRef and the token
    // secrets still follow the form
    it('🚨creates the form secrets and no MaaSModelRef when YAML with the MaaS gateway is deployed without going back to the form', () => {
      interceptDeployRequests(CREATE_NAME, { authResourcesExist: false });
      startCreate();
      modelServingWizard.shouldHaveTokenSecrets(['default-name']);

      modelServingWizard.yaml.switchToYAML();
      addMaaSGatewayInYaml();
      deployFromYaml();
      waitForWizardExit();

      expectSavedDeployment('createLLMInferenceService', expectMaaSGateway);
      expectTokenAuthRequests({
        created: [tokenSecretName('default-name', CREATE_NAME)],
        authResourcesCreated: true,
      });
      cy.get('@createMaaSModelRef.all').should('have.length', 0);
    });

    it('drops enable-auth false from the YAML of a MaaS deployment once the form takes it', () => {
      startCreate();
      maasWizardField.selectSubscribedUsers();

      modelServingWizard.yaml.switchToYAML();
      setEnableAuthInYaml('false');
      modelServingWizard.yaml.switchToForm();
      maasWizardField.findSubscribedUsersRadio().should('be.checked');
      expectTokenAuthManagedByMaaS();

      modelServingWizard.yaml.switchToYAML();
      expectYaml((resource) => {
        expect(resource.metadata.annotations).to.not.have.property(ENABLE_AUTH);
        expectMaaSGateway(resource);
      });
    });
  });

  describe('without permission to create role bindings', () => {
    beforeEach(() => {
      initIntercepts({ canCreateRoleBindings: false });
    });

    // bug: deploying from YAML ignores what the YAML says about auth; the secrets still follow the
    // form
    it('🚨keeps token authentication off for a new deployment whatever the YAML says', () => {
      interceptDeployRequests(CREATE_NAME, { authResourcesExist: false });
      startCreate();
      modelServingWizard.shouldHaveTokenAuthDisabled();

      modelServingWizard.yaml.switchToYAML();
      removeEnableAuthFromYaml();
      modelServingWizard.yaml.switchToForm();
      modelServingWizard.shouldHaveTokenAuthDisabled();

      // The form writes the annotation again
      modelServingWizard.yaml.switchToYAML();
      expectYaml(({ metadata }) =>
        expect(metadata.annotations).to.have.property(ENABLE_AUTH, 'false'),
      );
      removeEnableAuthFromYaml();
      deployFromYaml();
      waitForWizardExit();

      expectSavedEnableAuth('createLLMInferenceService', undefined);
      expectTokenAuthRequests();
      cy.get('@getServiceAccount.all').should('have.length', 0);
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
