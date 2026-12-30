/**
 * Setup, YAML editing and request assertions shared by the token authentication specs of the
 * deployment wizard (the always-on one and the offline permutations).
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

export const PROJECT = 'test-project';
export const CREATE_NAME = 'test-yaml-model';
export const EDIT_NAME = 'test-llm-inference-service';
export const EDIT_DISPLAY_NAME = 'Test LLM Inference Service';
export const ENABLE_AUTH = 'security.opendatahub.io/enable-auth';
export const MAAS_GATEWAY = { name: 'maas-default-gateway', namespace: 'openshift-ingress' };
const MAAS_DISABLED_TEXT =
  'Token authentication does not apply to models published for subscribed users';

type GatewayRef = { name: string; namespace: string };

/** The parts of the LLMInferenceService that token authentication and MaaS read and write */
type WizardYamlResource = {
  metadata: { name?: string; annotations?: Record<string, unknown> };
  spec: { replicas?: unknown; router?: { gateway?: { refs?: GatewayRef[] } } };
};

type DeployAlias = 'createLLMInferenceService' | 'updateLLMInferenceService';

export const tokenSecretName = (displayName: string, deploymentName: string): string =>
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

export const withAnnotations = (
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

export const initIntercepts = ({
  maas = false,
  canCreateRoleBindings = true,
}: { maas?: boolean; canCreateRoleBindings?: boolean } = {}): void => {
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
    cy.interceptOdh('POST /maas/api/v1/maasmodel', { data: maasModelRef }).as('createMaaSModelRef');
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
export const interceptDeployRequests = (
  deploymentName: string,
  { authResourcesExist }: { authResourcesExist: boolean },
): void => {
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
  cy.interceptK8s('POST', { model: SecretModel, ns: PROJECT }, echoRequest).as('createTokenSecret');
  cy.interceptK8s('PUT', { model: SecretModel, ns: PROJECT, name: '*' }, echoRequest).as(
    'replaceTokenSecret',
  );
  cy.interceptK8s('DELETE', { model: SecretModel, ns: PROJECT, name: '*' }, mock200Status({})).as(
    'deleteTokenSecret',
  );
};

/** Every secret create fails like the cluster does for a name that is already taken */
export const interceptTokenSecretAlreadyExists = (): Cypress.Chainable<null> =>
  cy
    .interceptK8s('POST', { model: SecretModel, ns: PROJECT }, replySecretAlreadyExists)
    .as('createTokenSecret');

/** The cluster takes the first create of a secret name and refuses the ones after it */
export const interceptTokenSecretCreatedOnce = (): void => {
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
export const interceptGeneratedConnectionSecret = (): void => {
  const replyWithSecret = (req: CyHttpMessages.IncomingHttpRequest) => {
    req.reply(mockSecretK8sResource({ name: resourceNameFromUrl(req.url), namespace: PROJECT }));
  };
  cy.interceptK8s('GET', { model: SecretModel, ns: PROJECT, name: 'secret-*' }, replyWithSecret);
  cy.interceptK8s('PATCH', { model: SecretModel, ns: PROJECT, name: 'secret-*' }, replyWithSecret);
};

/** New deployment on the advanced settings step, where llm-d starts with a `default-name` secret */
export const startCreate = (): void => {
  modelServingGlobal.visit(PROJECT);
  modelServingGlobal.findDeployModelButton().click();
  modelServingWizard.findModelLocationSelectOption(ModelLocationSelectOption.EXISTING).click();
  modelServingWizard.findModelTypeSelectOption(ModelTypeLabel.GENERATIVE).click();
  modelServingWizard.findNextButton().click();
  modelServingWizard.findModelDeploymentNameInput().type(CREATE_NAME);
  modelServingWizard.selectDeploymentMethodByKey('llm-inference-service-llmd');
  modelServingWizard.findNextButton().should('be.enabled').click();
};

export const interceptSavedDeployment = ({
  savedSecrets = [],
  isMaaS = false,
  annotations,
  hasConnection = true,
}: {
  savedSecrets?: string[];
  isMaaS?: boolean;
  annotations?: Record<string, string>;
  hasConnection?: boolean;
} = {}): void => {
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
export const startEdit = (options?: Parameters<typeof interceptSavedDeployment>[0]): void => {
  interceptSavedDeployment(options);
  modelServingGlobal.visit(PROJECT);
  modelServingGlobal.getModelRow(EDIT_DISPLAY_NAME).findKebabAction('Edit').click();
  modelServingWizard.findNextButton().should('be.enabled').click();
  modelServingWizard.findNextButton().should('be.enabled').click();
};

/**
 * Rewrites the editor YAML as a parsed resource. The editor is fed by an uploaded file, so wait
 * for the text the edit adds or removes before the test goes on.
 */
export const updateYaml = (
  update: (resource: WizardYamlResource) => WizardYamlResource,
  { added, removed }: { added?: string; removed?: string },
): void => {
  const editor = modelServingWizard.yaml.findYAMLCodeEditor();
  editor.shouldContainTextInModel(removed ?? 'kind: LLMInferenceService');
  editor.getValue().then((current) => {
    editor.setValue(YAML.dump(update(YAML.load(current) as WizardYamlResource), { lineWidth: -1 }));
  });
  if (added) {
    editor.shouldContainTextInModel(added);
  }
  if (removed) {
    editor.shouldNotContainTextInModel(removed);
  }
};

/** An edit to a field that has nothing to do with authentication */
export const setReplicasInYaml = (): void =>
  updateYaml((resource) => ({ ...resource, spec: { ...resource.spec, replicas: 2 } }), {
    added: 'replicas: 2',
  });

export const setEnableAuthInYaml = (value: 'true' | 'false'): void =>
  updateYaml((resource) => withAnnotations(resource, { [ENABLE_AUTH]: value }), {
    added: `${ENABLE_AUTH}: '${value}'`,
  });

export const removeEnableAuthFromYaml = (): void =>
  updateYaml(withoutEnableAuth, { removed: ENABLE_AUTH });

export const addMaaSGatewayInYaml = (): void =>
  updateYaml((resource) => withGatewayRefs(resource, [MAAS_GATEWAY]), {
    added: MAAS_GATEWAY.name,
  });

export const removeMaaSGatewayFromYaml = (): void =>
  updateYaml((resource) => withGatewayRefs(resource), { removed: MAAS_GATEWAY.name });

export const expectYaml = (assert: (resource: WizardYamlResource) => void): void => {
  const editor = modelServingWizard.yaml.findYAMLCodeEditor();
  editor.shouldContainTextInModel('kind: LLMInferenceService');
  editor.getValue().then((current) => assert(YAML.load(current) as WizardYamlResource));
};

export const waitForWizardExit = (): Cypress.Chainable<string> =>
  cy.location('pathname').should('not.match', /\/deploy$/);

export const deployFromForm = (): void => {
  modelServingWizard.findNextButton().should('be.enabled').click();
  modelServingWizard.findDeployButton().should('be.enabled').click();
};

export const deployFromYaml = (): Cypress.Chainable<JQuery<HTMLElement>> =>
  modelServingWizard.findDeployButton().should('be.enabled').click();

/** The requests that change the cluster: each one is also made as a dry run first */
export const realRequests = (alias: string): Cypress.Chainable<Interception[]> =>
  cy
    .get<Interception[]>(`@${alias}.all`)
    .then((interceptions) =>
      interceptions.filter(({ request }) => !request.url.includes('dryRun')),
    );

/** Secret creates other than token secrets (e.g. a generated connection) are left out */
export const createdTokenSecrets = (): Cypress.Chainable<Interception[]> =>
  realRequests('createTokenSecret').then((requests) =>
    requests.filter(({ request }) => request.body.type === 'kubernetes.io/service-account-token'),
  );

/** Exactly these token secrets are created, replaced and deleted; nothing else is touched */
export const expectTokenAuthRequests = ({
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
} = {}): void => {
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

export const expectSavedDeployment = (
  alias: DeployAlias,
  assert: (resource: WizardYamlResource) => void,
): Cypress.Chainable<Interception[]> =>
  realRequests(alias).then((requests) => {
    expect(requests, `${alias} requests`).to.have.length(1);
    assert(requests[0].request.body);
  });

/** `undefined`: the deployment is saved without the annotation, which means auth is on */
export const expectSavedEnableAuth = (
  alias: DeployAlias,
  value: 'false' | undefined,
): Cypress.Chainable<Interception[]> =>
  expectSavedDeployment(alias, ({ metadata }) => {
    expect(metadata.annotations?.[ENABLE_AUTH], 'saved enable-auth annotation').to.equal(value);
  });

export const expectMaaSGateway = (resource: WizardYamlResource): Chai.Assertion =>
  expect(resource.spec.router?.gateway?.refs).to.deep.include(MAAS_GATEWAY);

export const expectTokenAuthManagedByMaaS = (): void => {
  modelServingWizard.shouldHaveTokenAuthDisabled();
  modelServingWizard.findAuthenticationSection().should('contain.text', MAAS_DISABLED_TEXT);
};
