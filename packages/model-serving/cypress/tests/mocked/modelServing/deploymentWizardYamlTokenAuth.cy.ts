/**
 * DRAFT: every permutation of the token authentication field with the bidirectional YAML editor and
 * MaaS. Each test asserts what the wizard does today, not what it should do.
 */
import type { CyHttpMessages, Interception } from 'cypress/types/net-stubbing';
import YAML from 'js-yaml';
import { mockDashboardConfig } from '@odh-dashboard/k8s-core/__mocks__/mockDashboardConfig';
import { mockK8sResourceList } from '@odh-dashboard/k8s-core/__mocks__/mockK8sResourceList';
import { mock200Status, mock409Error } from '@odh-dashboard/k8s-core/__mocks__/mockK8sStatus';
import {
  mockCustomSecretK8sResource,
  mockSecretK8sResource,
} from '@odh-dashboard/k8s-core/__mocks__/mockSecretK8sResource';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { mockDscStatus } from '@odh-dashboard/plugin-core/__mocks__/mockDscStatus';
import { mockGlobalScopedHardwareProfiles } from '@odh-dashboard/hardware-profiles/__mocks__/mockHardwareProfile';
import { mockStandardModelServingTemplateK8sResources } from '@odh-dashboard/model-serving/__mocks__/mockServingRuntimeTemplateK8sResource';
import { mockConnectionTypeConfigMap } from '@odh-dashboard/k8s-core/__mocks__/mockConnectionType';
import { mockLLMInferenceServiceK8sResource } from '@odh-dashboard/llmd-serving/__mocks__/mockLLMInferenceServiceK8sResource';
import { mockMaaSModelRef } from '@odh-dashboard/internal/__mocks__/mockMaaSModelRefResource';
import { MODELS_AS_A_SERVICE_READY } from '@odh-dashboard/k8s-core';
import { DataScienceStackComponent } from '@odh-dashboard/plugin-core/areas';
import { SecretModel } from '@odh-dashboard/k8s-core/api/models';
import { mockSelfSubjectAccessReview } from '@odh-dashboard/internal/__mocks__/mockSelfSubjectAccessReview';
import { asProductAdminUser } from '@odh-dashboard/cypress/cypress/utils/mockUsers';
import {
  ModelLocationSelectOption,
  ModelTypeLabel,
} from '@odh-dashboard/cypress/cypress/utils/modelServingConstants';
import { maasWizardField } from '@odh-dashboard/cypress/cypress/pages/modelsAsAService';
import {
  modelServingGlobal,
  modelServingWizard,
} from '@odh-dashboard/cypress/cypress/pages/modelServing';
import {
  initMockGatewayIntercepts,
  initMockModelAuthIntercepts,
} from '@odh-dashboard/cypress/cypress/utils/modelServingUtils';
import {
  HardwareProfileModel,
  InferenceServiceModel,
  LLMInferenceServiceModel,
  ProjectModel,
  SelfSubjectAccessReviewModel,
  ServingRuntimeModel,
  TemplateModel,
} from '@odh-dashboard/cypress/cypress/utils/models';

const PROJECT = 'test-project';
const CREATE_NAME = 'test-yaml-model';
const EDIT_NAME = 'test-llm-inference-service';
const EDIT_DISPLAY_NAME = 'Test LLM Inference Service';
const ENABLE_AUTH = 'security.opendatahub.io/enable-auth';
const MAAS_GATEWAY = { name: 'maas-default-gateway', namespace: 'openshift-ingress' };
const MAAS_DISABLED_TEXT =
  'Token authentication does not apply to models published for subscribed users';

type GatewayRef = { name: string; namespace: string };

/** The parts of the LLMInferenceService that token authentication and MaaS read and write */
type WizardYamlResource = {
  metadata: { name?: string; annotations?: Record<string, unknown> };
  spec: { replicas?: unknown; router?: { gateway?: { refs?: GatewayRef[] } } };
};

type DeployAlias = 'createLLMInferenceService' | 'updateLLMInferenceService';

const tokenSecretName = (displayName: string, deploymentName: string) =>
  `${displayName}-${deploymentName}-sa`;

const mockTokenSecret = (displayName: string) =>
  mockCustomSecretK8sResource({
    name: tokenSecretName(displayName, EDIT_NAME),
    namespace: PROJECT,
    uid: `${displayName}-uid`,
    annotations: {
      'openshift.io/display-name': displayName,
      'kubernetes.io/service-account.name': `${EDIT_NAME}-sa`,
    },
    type: 'kubernetes.io/service-account-token',
    data: { token: 'test-token' },
  });

const withAnnotations = (
  resource: WizardYamlResource,
  annotations: Record<string, unknown>,
): WizardYamlResource => ({
  ...resource,
  metadata: {
    ...resource.metadata,
    annotations: { ...resource.metadata.annotations, ...annotations },
  },
});

const withoutEnableAuth = (resource: WizardYamlResource): WizardYamlResource => {
  const annotations = { ...resource.metadata.annotations };
  delete annotations[ENABLE_AUTH];
  return { ...resource, metadata: { ...resource.metadata, annotations } };
};

const withGatewayRefs = (
  resource: WizardYamlResource,
  refs?: GatewayRef[],
): WizardYamlResource => ({
  ...resource,
  spec: { ...resource.spec, router: { ...resource.spec.router, gateway: refs ? { refs } : {} } },
});

const sorted = (names: string[]) => [...names].toSorted();

const resourceNameFromUrl = (url: string) => new URL(url).pathname.split('/').pop() ?? '';

const echoRequest = (req: CyHttpMessages.IncomingHttpRequest) => {
  req.reply({ statusCode: 200, body: req.body });
};

/** What the cluster answers when a secret with that name is already there */
const replySecretAlreadyExists = (req: CyHttpMessages.IncomingHttpRequest) => {
  const { name } = req.body.metadata;
  req.reply({
    statusCode: 409,
    body: {
      ...mock409Error({ message: `secrets "${name}" already exists` }),
      details: { name, kind: 'secrets' },
    },
  });
};

describe('Deployment wizard token authentication with YAML and MaaS (draft permutations)', () => {
  const initIntercepts = ({
    maas = false,
    canCreateRoleBindings = true,
  }: { maas?: boolean; canCreateRoleBindings?: boolean } = {}) => {
    asProductAdminUser();
    if (canCreateRoleBindings) {
      // Product admins can't create role bindings in projects; allow only that review here and
      // let every other review fall through to the product admin mock
      cy.interceptK8s('POST', SelfSubjectAccessReviewModel, (req) => {
        const { resourceAttributes } = req.body.spec;
        if (resourceAttributes.resource === 'rolebindings') {
          req.reply(mockSelfSubjectAccessReview({ ...resourceAttributes, allowed: true }));
        }
      });
    }
    cy.interceptOdh(
      'GET /api/dsc/status',
      mockDscStatus({
        components: {
          [DataScienceStackComponent.K_SERVE]: { managementState: 'Managed' },
          [DataScienceStackComponent.OGX_OPERATOR]: { managementState: 'Managed' },
        },
        conditions: [{ type: MODELS_AS_A_SERVICE_READY, status: 'True', reason: 'Ready' }],
      }),
    );
    cy.interceptOdh(
      'GET /api/config',
      mockDashboardConfig({
        disableKServe: false,
        disableLLMd: false,
        deploymentWizardYAMLViewer: true,
        bidirectionalYamlWizardGa: true,
        modelAsService: maas,
      }),
    );
    initMockGatewayIntercepts({
      gateways: [
        { ...MAAS_GATEWAY, listener: 'http', status: 'Ready' },
        { name: 'test-gateway', namespace: 'test-ns', listener: 'http', status: 'Ready' },
      ],
    });
    cy.interceptOdh('GET /api/components', null, []);
    cy.interceptK8sList(
      { model: HardwareProfileModel, ns: 'opendatahub' },
      mockK8sResourceList(mockGlobalScopedHardwareProfiles),
    );
    cy.interceptK8sList(
      { model: SecretModel, ns: PROJECT },
      mockK8sResourceList([
        mockSecretK8sResource({ name: 'test-s3-secret', displayName: 'test-s3-secret' }),
      ]),
    );
    cy.interceptOdh('GET /api/connection-types', [
      mockConnectionTypeConfigMap({
        displayName: 'URI - v1',
        name: 'uri-v1',
        category: ['existing-category'],
        fields: [{ type: 'uri', name: 'URI', envVar: 'URI', required: true, properties: {} }],
      }),
    ]);
    cy.interceptK8sList(
      TemplateModel,
      mockK8sResourceList(mockStandardModelServingTemplateK8sResources(), {
        namespace: 'opendatahub',
      }),
    );
    cy.interceptK8sList(
      ProjectModel,
      mockK8sResourceList([mockProjectK8sResource({ enableKServe: true })]),
    );
    cy.interceptK8sList(LLMInferenceServiceModel, mockK8sResourceList([]));
    cy.interceptK8sList(InferenceServiceModel, mockK8sResourceList([]));
    cy.interceptK8sList(ServingRuntimeModel, mockK8sResourceList([]));
    if (maas) {
      const maasModelRef = mockMaaSModelRef({
        name: EDIT_NAME,
        namespace: PROJECT,
        modelRef: { name: EDIT_NAME, kind: 'LLMInferenceService' },
      });
      cy.interceptOdh('POST /maas/api/v1/maasmodel', { data: maasModelRef }).as(
        'createMaaSModelRef',
      );
      cy.interceptOdh(
        'PUT /maas/api/v1/maasmodel/:namespace/:name',
        { path: { namespace: '*', name: '*' } },
        { data: maasModelRef },
      ).as('updateMaaSModelRef');
      cy.interceptOdh(
        'DELETE /maas/api/v1/maasmodel/:namespace/:name',
        { path: { namespace: '*', name: '*' } },
        { data: { message: 'Deleted successfully' } },
      ).as('deleteMaaSModelRef');
    }
  };

  /**
   * Records what a deploy sends. Aliases: `@createLLMInferenceService`, `@updateLLMInferenceService`,
   * `@createServiceAccount`, `@createRole`, `@createRoleBinding`, `@createTokenSecret`,
   * `@replaceTokenSecret` and `@deleteTokenSecret`.
   */
  const interceptDeployRequests = (
    deploymentName: string,
    { authResourcesExist }: { authResourcesExist: boolean },
  ) => {
    initMockModelAuthIntercepts({
      modelName: deploymentName,
      getResponse: authResourcesExist ? 200 : 404,
    });
    cy.interceptK8s('POST', { model: LLMInferenceServiceModel, ns: PROJECT }, (req) => {
      req.reply({
        statusCode: 200,
        body: {
          ...req.body,
          metadata: { ...req.body.metadata, uid: 'created-uid', resourceVersion: '1' },
        },
      });
    }).as('createLLMInferenceService');
    cy.interceptK8s(
      'PUT',
      { model: LLMInferenceServiceModel, ns: PROJECT, name: deploymentName },
      echoRequest,
    ).as('updateLLMInferenceService');
    // Registered after the default-name secret intercepts above, so these take every request
    cy.interceptK8s('POST', { model: SecretModel, ns: PROJECT }, echoRequest).as(
      'createTokenSecret',
    );
    cy.interceptK8s('PUT', { model: SecretModel, ns: PROJECT, name: '*' }, echoRequest).as(
      'replaceTokenSecret',
    );
    cy.interceptK8s('DELETE', { model: SecretModel, ns: PROJECT, name: '*' }, mock200Status({})).as(
      'deleteTokenSecret',
    );
  };

  /** Every secret create fails like the cluster does for a name that is already taken */
  const interceptTokenSecretAlreadyExists = () =>
    cy
      .interceptK8s('POST', { model: SecretModel, ns: PROJECT }, replySecretAlreadyExists)
      .as('createTokenSecret');

  /** The cluster takes the first create of a secret name and refuses the ones after it */
  const interceptTokenSecretCreatedOnce = () => {
    let realCreates = 0;
    cy.interceptK8s('POST', { model: SecretModel, ns: PROJECT }, (req) => {
      if (!req.url.includes('dryRun')) {
        realCreates += 1;
      }
      if (realCreates > 1) {
        replySecretAlreadyExists(req);
      } else {
        echoRequest(req);
      }
    }).as('createTokenSecret');
  };

  /**
   * A deployment that opens in YAML has a model location the form reads as new, so deploying it
   * also creates a generated connection secret, reads it back and patches its owner
   */
  const interceptGeneratedConnectionSecret = () => {
    const replyWithSecret = (req: CyHttpMessages.IncomingHttpRequest) => {
      req.reply(mockSecretK8sResource({ name: resourceNameFromUrl(req.url), namespace: PROJECT }));
    };
    cy.interceptK8s('GET', { model: SecretModel, ns: PROJECT, name: 'secret-*' }, replyWithSecret);
    cy.interceptK8s(
      'PATCH',
      { model: SecretModel, ns: PROJECT, name: 'secret-*' },
      replyWithSecret,
    );
  };

  /** New deployment on the advanced settings step, where llm-d starts with a `default-name` secret */
  const startCreate = () => {
    modelServingGlobal.visit(PROJECT);
    modelServingGlobal.findDeployModelButton().click();
    modelServingWizard.findModelLocationSelectOption(ModelLocationSelectOption.EXISTING).click();
    modelServingWizard.findModelTypeSelectOption(ModelTypeLabel.GENERATIVE).click();
    modelServingWizard.findNextButton().click();
    modelServingWizard.findModelDeploymentNameInput().type(CREATE_NAME);
    modelServingWizard.selectDeploymentMethodByKey('llm-inference-service-llmd');
    modelServingWizard.findNextButton().should('be.enabled').click();
  };

  const interceptSavedDeployment = ({
    savedSecrets = [],
    isMaaS = false,
    annotations,
    hasConnection = true,
  }: {
    savedSecrets?: string[];
    isMaaS?: boolean;
    annotations?: Record<string, string>;
    hasConnection?: boolean;
  } = {}) => {
    cy.interceptK8sList(
      { model: LLMInferenceServiceModel, ns: PROJECT },
      mockK8sResourceList([
        mockLLMInferenceServiceK8sResource({
          name: EDIT_NAME,
          // The connection lets the form read the deployment instead of falling back to YAML
          ...(hasConnection ? { secretName: 'test-s3-secret' } : {}),
          isMaaS,
          additionalAnnotations: annotations,
        }),
      ]),
    );
    cy.interceptK8sList(
      { model: SecretModel, ns: PROJECT },
      mockK8sResourceList([
        mockSecretK8sResource({ name: 'test-s3-secret', displayName: 'test-s3-secret' }),
        ...savedSecrets.map(mockTokenSecret),
      ]),
    );
  };

  /** Saved deployment on the advanced settings step */
  const startEdit = (options?: Parameters<typeof interceptSavedDeployment>[0]) => {
    interceptSavedDeployment(options);
    modelServingGlobal.visit(PROJECT);
    modelServingGlobal.getModelRow(EDIT_DISPLAY_NAME).findKebabAction('Edit').click();
    modelServingWizard.findNextButton().should('be.enabled').click();
    modelServingWizard.findNextButton().should('be.enabled').click();
  };

  const openYaml = () => modelServingWizard.yaml.findYAMLViewerToggle('YAML').click();
  const openForm = () => modelServingWizard.yaml.findYAMLViewerToggle('Form').click();

  /**
   * Rewrites the editor YAML as a parsed resource. The editor is fed by an uploaded file, so wait
   * for the text the edit adds or removes before the test goes on.
   */
  const updateYaml = (
    update: (resource: WizardYamlResource) => WizardYamlResource,
    { added, removed }: { added?: string; removed?: string },
  ) => {
    const editor = modelServingWizard.yaml.findYAMLCodeEditor();
    editor.shouldContainTextInModel(removed ?? 'kind: LLMInferenceService');
    editor.getValue().then((current) => {
      editor.setValue(
        YAML.dump(update(YAML.load(current) as WizardYamlResource), { lineWidth: -1 }),
      );
    });
    if (added) {
      editor.shouldContainTextInModel(added);
    }
    if (removed) {
      editor.shouldNotContainTextInModel(removed);
    }
  };

  /** An edit to a field that has nothing to do with authentication */
  const setReplicasInYaml = () =>
    updateYaml((resource) => ({ ...resource, spec: { ...resource.spec, replicas: 2 } }), {
      added: 'replicas: 2',
    });

  const setEnableAuthInYaml = (value: 'true' | 'false') =>
    updateYaml((resource) => withAnnotations(resource, { [ENABLE_AUTH]: value }), {
      added: `${ENABLE_AUTH}: '${value}'`,
    });

  const removeEnableAuthFromYaml = () => updateYaml(withoutEnableAuth, { removed: ENABLE_AUTH });

  const addMaaSGatewayInYaml = () =>
    updateYaml((resource) => withGatewayRefs(resource, [MAAS_GATEWAY]), {
      added: MAAS_GATEWAY.name,
    });

  const removeMaaSGatewayFromYaml = () =>
    updateYaml((resource) => withGatewayRefs(resource), { removed: MAAS_GATEWAY.name });

  const expectYaml = (assert: (resource: WizardYamlResource) => void) => {
    const editor = modelServingWizard.yaml.findYAMLCodeEditor();
    editor.shouldContainTextInModel('kind: LLMInferenceService');
    editor.getValue().then((current) => assert(YAML.load(current) as WizardYamlResource));
  };

  const expectTokenSecrets = (names: string[]) => {
    modelServingWizard.findTokenAuthenticationCheckbox().should('be.checked');
    modelServingWizard.findAllSecretNameInputs().should('have.length', names.length);
    names.forEach((name, index) =>
      modelServingWizard.findSecretNameByIndex(index).should('have.value', name),
    );
  };

  const expectTokenAuthUnchecked = () => {
    modelServingWizard.findTokenAuthenticationCheckbox().should('not.be.checked');
    modelServingWizard.findAllSecretNameInputs().should('not.exist');
  };

  const expectTokenAuthDisabled = () => {
    modelServingWizard.findTokenAuthenticationCheckbox().should('be.disabled');
    expectTokenAuthUnchecked();
  };

  const selectSubscribedUsers = () => {
    maasWizardField.findSubscribedUsersCard().click();
    maasWizardField.findSubscribedUsersRadio().should('be.checked');
  };

  const selectProjectMembers = () => {
    maasWizardField.findProjectMembersCard().click();
    maasWizardField.findProjectMembersRadio().should('be.checked');
  };

  const waitForWizardExit = () => cy.location('pathname').should('not.match', /\/deploy$/);

  const deployFromForm = () => {
    modelServingWizard.findNextButton().should('be.enabled').click();
    modelServingWizard.findDeployButton().should('be.enabled').click();
  };

  const deployFromYaml = () => modelServingWizard.findDeployButton().should('be.enabled').click();

  /** The requests that change the cluster: each one is also made as a dry run first */
  const realRequests = (alias: string) =>
    cy
      .get<Interception[]>(`@${alias}.all`)
      .then((interceptions) =>
        interceptions.filter(({ request }) => !request.url.includes('dryRun')),
      );

  /** Secret creates other than token secrets (e.g. a generated connection) are left out */
  const createdTokenSecrets = () =>
    realRequests('createTokenSecret').then((requests) =>
      requests.filter(({ request }) => request.body.type === 'kubernetes.io/service-account-token'),
    );

  const findForceUpdateLink = () =>
    modelServingWizard.findErrorMessageAlert().findByRole('button', { name: 'Force update' });

  /** Exactly these token secrets are created, replaced and deleted; nothing else is touched */
  const expectTokenAuthRequests = ({
    created = [],
    replaced = [],
    deleted = [],
    authResourcesCreated = false,
  }: {
    created?: string[];
    replaced?: string[];
    deleted?: string[];
    /** The service account, role and role binding */
    authResourcesCreated?: boolean;
  } = {}) => {
    createdTokenSecrets().then((requests) => {
      expect(
        sorted(requests.map(({ request }) => request.body.metadata.name)),
        'created token secrets',
      ).to.deep.equal(sorted(created));
    });
    realRequests('replaceTokenSecret').then((requests) => {
      expect(
        sorted(requests.map(({ request }) => resourceNameFromUrl(request.url))),
        'replaced token secrets',
      ).to.deep.equal(sorted(replaced));
    });
    realRequests('deleteTokenSecret').then((requests) => {
      expect(
        sorted(requests.map(({ request }) => resourceNameFromUrl(request.url))),
        'deleted token secrets',
      ).to.deep.equal(sorted(deleted));
    });
    ['createServiceAccount', 'createRole', 'createRoleBinding'].forEach((alias) =>
      realRequests(alias).should('have.length', authResourcesCreated ? 1 : 0),
    );
  };

  const expectSavedDeployment = (
    alias: DeployAlias,
    assert: (resource: WizardYamlResource) => void,
  ) =>
    realRequests(alias).then((requests) => {
      expect(requests, `${alias} requests`).to.have.length(1);
      assert(requests[0].request.body);
    });

  /** `undefined`: the deployment is saved without the annotation, which means auth is on */
  const expectSavedEnableAuth = (alias: DeployAlias, value: 'false' | undefined) =>
    expectSavedDeployment(alias, ({ metadata }) => {
      expect(metadata.annotations?.[ENABLE_AUTH], 'saved enable-auth annotation').to.equal(value);
    });

  describe('creating a deployment', () => {
    const created = (...displayNames: string[]) =>
      displayNames.map((displayName) => tokenSecretName(displayName, CREATE_NAME));

    beforeEach(() => {
      initIntercepts();
      interceptDeployRequests(CREATE_NAME, { authResourcesExist: false });
    });

    it('keeps renamed and added secrets through an unrelated YAML edit and creates them', () => {
      startCreate();
      expectTokenSecrets(['default-name']);
      modelServingWizard.findSecretNameByIndex(0).clear().type('renamed-secret');
      modelServingWizard.findAddSecretButton().click();
      modelServingWizard.findSecretNameByIndex(1).clear().type('added-secret');

      openYaml();
      setReplicasInYaml();
      openForm();
      expectTokenSecrets(['renamed-secret', 'added-secret']);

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

      openYaml();
      modelServingWizard.yaml.findYAMLCodeEditor().shouldContainTextInModel('kind:');
      openForm();

      expectTokenSecrets(['my-secret', '']);
      modelServingWizard.findAuthenticationSection().should('contain.text', 'Required');
      modelServingWizard.findNextButton().should('be.disabled');
    });

    it('unchecks token authentication when the YAML sets enable-auth to false, and deploys without tokens', () => {
      startCreate();
      expectTokenSecrets(['default-name']);

      openYaml();
      expectYaml(({ metadata }) => expect(metadata.annotations).to.not.have.property(ENABLE_AUTH));
      setEnableAuthInYaml('false');
      openForm();
      expectTokenAuthUnchecked();

      deployFromForm();
      waitForWizardExit();
      expectTokenAuthRequests();
      expectSavedEnableAuth('createLLMInferenceService', 'false');
    });

    it('checks token authentication with a default secret when the YAML removes enable-auth', () => {
      startCreate();
      modelServingWizard.findTokenAuthenticationCheckbox().click();
      expectTokenAuthUnchecked();

      openYaml();
      expectYaml(({ metadata }) =>
        expect(metadata.annotations).to.have.property(ENABLE_AUTH, 'false'),
      );
      removeEnableAuthFromYaml();
      openForm();
      expectTokenSecrets(['default-name']);

      deployFromForm();
      waitForWizardExit();
      expectTokenAuthRequests({ created: created('default-name'), authResourcesCreated: true });
      expectSavedEnableAuth('createLLMInferenceService', undefined);
    });

    it('reads enable-auth true like a removed annotation and does not keep it', () => {
      startCreate();
      modelServingWizard.findTokenAuthenticationCheckbox().click();

      openYaml();
      setEnableAuthInYaml('true');
      openForm();
      expectTokenSecrets(['default-name']);

      // The form writes token authentication as "no annotation"
      openYaml();
      expectYaml(({ metadata }) => expect(metadata.annotations).to.not.have.property(ENABLE_AUTH));
    });

    // Bug: YAML needs to reinitialize wizard on submit
    it('🚨creates the form secrets when YAML with enable-auth false is deployed', () => {
      startCreate();
      expectTokenSecrets(['default-name']);

      openYaml();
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
      expectTokenAuthUnchecked();

      openYaml();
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
      findForceUpdateLink().should('not.exist');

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

    // bug: two display names that hyphenate to the same resource name are accepted, then fail or
    // act as one row
    it('🚨edits and removes two secrets with the same resource name together after a YAML edit', () => {
      startCreate();
      modelServingWizard.findAddSecretButton().click();
      modelServingWizard.findSecretNameByIndex(1).clear().type('default name');

      openYaml();
      setReplicasInYaml();
      openForm();
      expectTokenSecrets(['default-name', 'default name']);

      // Both rows are identified by the resource name they share
      modelServingWizard.findSecretNameByIndex(1).clear().type('other');
      expectTokenSecrets(['other', 'other']);
      modelServingWizard.findRemoveSecretByIndex(0).click();
      expectTokenAuthUnchecked();
    });

    it('keeps an empty secret name empty and invalid after a YAML edit', () => {
      startCreate();
      modelServingWizard.findSecretNameByIndex(0).clear();
      modelServingWizard.findAuthenticationSection().should('contain.text', 'Required');
      modelServingWizard.findNextButton().should('be.disabled');

      openYaml();
      setReplicasInYaml();
      openForm();

      expectTokenSecrets(['']);
      modelServingWizard.findAuthenticationSection().should('contain.text', 'Required');
      modelServingWizard.findNextButton().should('be.disabled');
    });

    it('names the secret after the new deployment name when the deployment is renamed after a YAML edit', () => {
      interceptDeployRequests('renamed-model', { authResourcesExist: false });
      startCreate();
      expectTokenSecrets(['default-name']);

      openYaml();
      setReplicasInYaml();
      openForm();

      modelServingWizard.findBackButton().click();
      modelServingWizard.findModelDeploymentNameInput().clear().type('renamed-model');
      modelServingWizard.findNextButton().should('be.enabled').click();
      expectTokenSecrets(['default-name']);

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
      expectTokenSecrets(['default-name']);

      openYaml();
      updateYaml(
        (resource) => ({ ...resource, metadata: { ...resource.metadata, name: 'renamed-model' } }),
        { added: 'name: renamed-model' },
      );
      openForm();
      expectTokenSecrets(['default-name']);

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
      expectTokenSecrets(['default-name']);

      openYaml();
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
      expectTokenSecrets(['default-name']);

      openYaml();
      setEnableAuthFalseWithInvalidAnnotation();
      openForm();
      modelServingWizard.yaml.findUseSavedFormInputsButton().click();
      expectTokenSecrets(['default-name']);

      openYaml();
      setEnableAuthFalseWithInvalidAnnotation();
      openForm();
      modelServingWizard.yaml.findForceContinueToFormButton().click();
      expectTokenAuthUnchecked();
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
      expectTokenSecrets(savedSecrets);
      modelServingWizard.findRemoveSecretByIndex(1).click();
      modelServingWizard.findAddSecretButton().click();
      modelServingWizard.findSecretNameByIndex(1).clear().type('added-secret');

      openYaml();
      setReplicasInYaml();
      openForm();
      expectTokenSecrets(['kept-secret', 'added-secret']);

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

      openYaml();
      setReplicasInYaml();
      openForm();
      expectTokenSecrets(['renamed-secret', 'removed-secret']);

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
      expectTokenSecrets(savedSecrets);

      openYaml();
      setEnableAuthInYaml('false');
      openForm();
      expectTokenAuthUnchecked();

      deployFromForm();
      waitForWizardExit();
      expectTokenAuthRequests({ deleted: saved(...savedSecrets) });
      expectSavedEnableAuth('updateLLMInferenceService', 'false');
    });

    // bug: deploying from YAML ignores what the YAML says about auth; the secrets still follow the
    // form
    it('🚨keeps the saved secrets when YAML with enable-auth false is deployed without going back to the form', () => {
      startEdit({ savedSecrets });
      expectTokenSecrets(savedSecrets);

      openYaml();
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
      expectTokenAuthUnchecked();

      openYaml();
      removeEnableAuthFromYaml();
      openForm();
      expectTokenSecrets(savedSecrets);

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
      expectTokenAuthUnchecked();

      openYaml();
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
      expectTokenSecrets(['removed-secret', 'kept-secret']);

      deployFromForm();
      waitForWizardExit();
      expectTokenAuthRequests({ replaced: saved(...savedSecrets) });
    });

    it('replaces a saved default secret after unchecking and checking token authentication', () => {
      interceptTokenSecretAlreadyExists();
      startEdit({ savedSecrets: ['default-name'] });
      expectTokenSecrets(['default-name']);
      modelServingWizard.findTokenAuthenticationCheckbox().click();
      expectTokenAuthUnchecked();
      modelServingWizard.findTokenAuthenticationCheckbox().click();
      expectTokenSecrets(['default-name']);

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

      openYaml();
      setReplicasInYaml();
      openForm();
      expectTokenSecrets(['removed-secret', 'kept-secret']);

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
      expectTokenAuthUnchecked();

      deployFromForm();
      waitForWizardExit();
      expectTokenAuthRequests({ deleted: saved(...savedSecrets) });
      expectSavedEnableAuth('updateLLMInferenceService', 'false');
    });

    it('brings the leftover secrets of a deployment saved with enable-auth false back when the YAML removes it', () => {
      startEdit({ savedSecrets, annotations: { [ENABLE_AUTH]: 'false' } });
      expectTokenAuthUnchecked();

      openYaml();
      removeEnableAuthFromYaml();
      openForm();
      expectTokenSecrets(savedSecrets);

      deployFromForm();
      waitForWizardExit();
      expectTokenAuthRequests({ replaced: saved(...savedSecrets) });
      expectSavedEnableAuth('updateLLMInferenceService', undefined);
    });

    it('replaces a saved default secret when token authentication is checked again after the YAML turned it off', () => {
      interceptTokenSecretAlreadyExists();
      startEdit({ savedSecrets: ['default-name'] });
      expectTokenSecrets(['default-name']);

      openYaml();
      setEnableAuthInYaml('false');
      openForm();
      expectTokenAuthUnchecked();
      modelServingWizard.findTokenAuthenticationCheckbox().click();
      expectTokenSecrets(['default-name']);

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
      expectTokenAuthUnchecked();

      openYaml();
      removeEnableAuthFromYaml();
      openForm();
      expectTokenSecrets(['default-name']);

      deployFromForm();
      waitForWizardExit();
      expectTokenAuthRequests({ created: defaultSecret, authResourcesCreated: true });
      expectSavedEnableAuth('updateLLMInferenceService', undefined);
    });

    // bug: deploying from YAML ignores what the YAML says about auth; the secrets still follow the
    // form
    it('🚨creates no token secret when YAML without enable-auth is deployed and the form has auth off', () => {
      startEdit({ annotations: { [ENABLE_AUTH]: 'false' } });
      expectTokenAuthUnchecked();

      openYaml();
      removeEnableAuthFromYaml();
      deployFromYaml();
      waitForWizardExit();

      expectSavedEnableAuth('updateLLMInferenceService', undefined);
      expectTokenAuthRequests();
    });

    it('opens a deployment that has auth on but no token secrets with a default secret', () => {
      startEdit();
      expectTokenSecrets(['default-name']);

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
      expectTokenSecrets(['default-name']);
      modelServingWizard.findAddSecretButton().click();
      modelServingWizard.findSecretNameByIndex(1).clear().type('default name');
      modelServingWizard.findSecretNameAlert().should('not.exist');
      // A change to the deployment itself, so that the forced update has something to patch
      openYaml();
      setReplicasInYaml();
      openForm();
      expectTokenSecrets(['default-name', 'default name']);

      deployFromForm();
      modelServingWizard.findErrorMessageAlert().should('contain.text', 'has been modified');
      // The dry run stops everything: nothing is saved yet
      realRequests('updateLLMInferenceService').should('have.length', 0);
      createdTokenSecrets().should('have.length', 0);

      // A forced update has no dry run of the deploy
      findForceUpdateLink().click();
      modelServingWizard.findErrorMessageAlert().should('contain.text', 'already exists');
      findForceUpdateLink().should('not.exist');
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
    const expectMaaSGateway = (resource: WizardYamlResource) =>
      expect(resource.spec.router?.gateway?.refs).to.deep.include(MAAS_GATEWAY);

    const expectTokenAuthManagedByMaaS = () => {
      expectTokenAuthDisabled();
      modelServingWizard.findAuthenticationSection().should('contain.text', MAAS_DISABLED_TEXT);
    };

    beforeEach(() => {
      initIntercepts({ maas: true });
    });

    it('creates no token secrets for a new MaaS deployment deployed from the form', () => {
      interceptDeployRequests(CREATE_NAME, { authResourcesExist: false });
      startCreate();
      expectTokenSecrets(['default-name']);
      selectSubscribedUsers();
      expectTokenAuthManagedByMaaS();

      // MaaS deployments are written without the annotation
      openYaml();
      expectYaml((resource) => {
        expect(resource.metadata.annotations).to.not.have.property(ENABLE_AUTH);
        expectMaaSGateway(resource);
      });
      openForm();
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
      selectSubscribedUsers();

      openYaml();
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
      expectTokenSecrets(savedSecrets);
      selectSubscribedUsers();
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
      selectSubscribedUsers();

      openYaml();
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

      openYaml();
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

    it('gives a saved MaaS deployment a default secret when MaaS is turned off in the form', () => {
      interceptDeployRequests(EDIT_NAME, { authResourcesExist: false });
      startEdit({ isMaaS: true });
      maasWizardField.findSubscribedUsersRadio().should('be.checked');
      expectTokenAuthManagedByMaaS();

      selectProjectMembers();
      expectTokenSecrets(['default-name']);

      deployFromForm();
      waitForWizardExit();
      expectTokenAuthRequests({
        created: [tokenSecretName('default-name', EDIT_NAME)],
        authResourcesCreated: true,
      });
      realRequests('deleteMaaSModelRef').should('have.length', 1);
    });

    it('gives a saved MaaS deployment a default secret when the YAML removes the MaaS gateway', () => {
      interceptDeployRequests(EDIT_NAME, { authResourcesExist: false });
      startEdit({ isMaaS: true });
      expectTokenAuthManagedByMaaS();

      openYaml();
      removeMaaSGatewayFromYaml();
      openForm();
      maasWizardField.findProjectMembersRadio().should('be.checked');
      expectTokenSecrets(['default-name']);

      deployFromForm();
      waitForWizardExit();
      expectTokenAuthRequests({
        created: [tokenSecretName('default-name', EDIT_NAME)],
        authResourcesCreated: true,
      });
      realRequests('deleteMaaSModelRef').should('have.length', 1);
    });

    // bug: a customized secret is forgotten after a YAML edit while MaaS is selected
    it('🚨forgets the secrets set before MaaS was selected once a YAML edit re-initializes the form', () => {
      startCreate();
      modelServingWizard.findSecretNameByIndex(0).clear().type('custom-secret');

      // Without a YAML edit the form remembers them while MaaS is selected
      selectSubscribedUsers();
      expectTokenAuthManagedByMaaS();
      selectProjectMembers();
      expectTokenSecrets(['custom-secret']);

      selectSubscribedUsers();
      openYaml();
      setReplicasInYaml();
      openForm();
      maasWizardField.findSubscribedUsersRadio().should('be.checked');
      expectTokenAuthManagedByMaaS();

      selectProjectMembers();
      expectTokenSecrets(['default-name']);
    });

    it('checks token authentication with a default secret when the YAML removes the MaaS gateway from a new deployment', () => {
      startCreate();
      // Opted out before MaaS was selected
      modelServingWizard.findTokenAuthenticationCheckbox().click();
      selectSubscribedUsers();

      openYaml();
      removeMaaSGatewayFromYaml();
      openForm();
      maasWizardField.findProjectMembersRadio().should('be.checked');
      expectTokenSecrets(['default-name']);
    });

    it('selects MaaS and deletes the saved secrets when the YAML adds the MaaS gateway', () => {
      const savedSecrets = ['kept-secret', 'removed-secret'];
      interceptDeployRequests(EDIT_NAME, { authResourcesExist: true });
      startEdit({ savedSecrets });
      expectTokenSecrets(savedSecrets);

      openYaml();
      addMaaSGatewayInYaml();
      openForm();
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
      expectTokenSecrets(['default-name']);

      openYaml();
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
      selectSubscribedUsers();

      openYaml();
      setEnableAuthInYaml('false');
      openForm();
      maasWizardField.findSubscribedUsersRadio().should('be.checked');
      expectTokenAuthManagedByMaaS();

      openYaml();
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
      expectTokenAuthDisabled();

      openYaml();
      removeEnableAuthFromYaml();
      openForm();
      expectTokenAuthDisabled();

      // The form writes the annotation again
      openYaml();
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
      expectTokenSecrets(savedSecrets);
      modelServingWizard.findSecretNameByIndex(0).should('be.disabled');

      openYaml();
      setEnableAuthInYaml('false');
      openForm();
      expectTokenAuthDisabled();

      deployFromForm();
      waitForWizardExit();
      expectSavedEnableAuth('updateLLMInferenceService', 'false');
      expectTokenAuthRequests();
      cy.get('@getServiceAccount.all').should('have.length', 0);
    });
  });
});
