import type { Interception } from 'cypress/types/net-stubbing';
import YAML from 'js-yaml';
import { mockDashboardConfig } from '@odh-dashboard/k8s-core/__mocks__/mockDashboardConfig';
import { mockK8sResourceList } from '@odh-dashboard/k8s-core/__mocks__/mockK8sResourceList';
import { mock200Status } from '@odh-dashboard/k8s-core/__mocks__/mockK8sStatus';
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
import { mockLLMInferenceServiceConfigK8sResource } from '@odh-dashboard/llmd-serving/__mocks__/mockLLMInferenceServiceConfigK8sResource';
// eslint-disable-next-line import/no-extraneous-dependencies
import { ConfigType, TopologyType } from '@odh-dashboard/llmd-serving/types';
import { MODELS_AS_A_SERVICE_READY, isGeneratedSecretName } from '@odh-dashboard/k8s-core';
import { DataScienceStackComponent } from '@odh-dashboard/plugin-core/areas';
import { SecretModel } from '@odh-dashboard/k8s-core/api/models';
import { mockSelfSubjectAccessReview } from '@odh-dashboard/internal/__mocks__/mockSelfSubjectAccessReview';
import { asProductAdminUser } from '../../../utils/mockUsers';
import { ModelLocationSelectOption, ModelTypeLabel } from '../../../utils/modelServingConstants';
import { shouldUseBundledMonaco } from '../../../utils/monacoUtils';
import {
  modelServingGlobal,
  modelServingWizard,
  modelServingWizardEdit,
} from '../../../pages/modelServing';
import type { DeploymentWizardYaml } from '../../../pages/modelServing/DeploymentWizardYaml';
import { hardwareProfileSection } from '../../../pages/components/HardwareProfileSection';
import {
  initMockGatewayIntercepts,
  initMockModelAuthIntercepts,
} from '../../../utils/modelServingUtils';
import {
  HardwareProfileModel,
  InferenceServiceModel,
  LLMInferenceServiceConfigModel,
  LLMInferenceServiceModel,
  ProjectModel,
  SelfSubjectAccessReviewModel,
  ServingRuntimeModel,
  TemplateModel,
} from '../../../utils/models';

const MODEL_NAME = 'test-yaml-model';

/** The parts of the LLMInferenceService YAML that wizard fields read and write */
type WizardYamlResource = {
  metadata: {
    namespace?: string;
    annotations?: Record<string, string>;
    labels?: Record<string, string>;
  };
  spec: {
    replicas?: unknown;
    router?: { gateway?: { refs?: { name: string; namespace: string }[] } };
    template?: { containers?: { name: string; env?: { name: string; value?: string }[] }[] };
  };
};

type EnvVar = { name: string; value?: string };

const withAnnotations = (
  resource: WizardYamlResource,
  annotations: Record<string, string>,
): WizardYamlResource => ({
  ...resource,
  metadata: {
    ...resource.metadata,
    annotations: { ...resource.metadata.annotations, ...annotations },
  },
});

const withLabels = (
  resource: WizardYamlResource,
  labels: Record<string, string>,
): WizardYamlResource => ({
  ...resource,
  metadata: { ...resource.metadata, labels: { ...resource.metadata.labels, ...labels } },
});

const withSpec = (
  resource: WizardYamlResource,
  spec: Partial<WizardYamlResource['spec']>,
): WizardYamlResource => ({ ...resource, spec: { ...resource.spec, ...spec } });

/** The form reads environment variables and runtime arguments from the `main` container */
const getMainContainerEnv = (resource: WizardYamlResource): EnvVar[] =>
  resource.spec.template?.containers?.find((container) => container.name === 'main')?.env ?? [];

const withMainContainerEnv = (resource: WizardYamlResource, env: EnvVar[]): WizardYamlResource => {
  const containers = resource.spec.template?.containers ?? [];
  const hasMain = containers.some((container) => container.name === 'main');
  return withSpec(resource, {
    template: {
      ...resource.spec.template,
      containers: hasMain
        ? containers.map((container) =>
            container.name === 'main' ? { ...container, env } : container,
          )
        : [...containers, { name: 'main', env }],
    },
  });
};

describe('Deployment wizard YAML view', () => {
  const initIntercepts = () => {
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
      }),
    );
    initMockGatewayIntercepts({
      gateways: [
        { name: 'test-gateway', namespace: 'test-ns', listener: 'http', status: 'Ready' },
        { name: 'other-gateway', namespace: 'other-ns', listener: 'http', status: 'Ready' },
      ],
    });
    cy.interceptOdh('GET /api/components', null, []);
    cy.interceptK8sList(
      { model: HardwareProfileModel, ns: 'opendatahub' },
      mockK8sResourceList(mockGlobalScopedHardwareProfiles),
    );
    cy.interceptK8sList(
      { model: SecretModel, ns: 'test-project' },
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
    cy.interceptK8s(
      'POST',
      { model: LLMInferenceServiceModel, ns: 'test-project' },
      {
        statusCode: 200,
        body: mockLLMInferenceServiceK8sResource({
          name: MODEL_NAME,
          displayName: MODEL_NAME,
        }),
      },
    ).as('createLLMInferenceService');
  };

  /** Reach the deployment-details step with an LLMD method selected so form -> YAML generation works. */
  const setupWizardWithFormData = () => {
    modelServingGlobal.visit('test-project');
    modelServingGlobal.findDeployModelButton().click();
    modelServingWizard.findModelLocationSelectOption(ModelLocationSelectOption.EXISTING).click();
    modelServingWizard.findModelTypeSelectOption(ModelTypeLabel.GENERATIVE).click();
    modelServingWizard.findNextButton().click();
    modelServingWizard.findModelDeploymentNameInput().type(MODEL_NAME);
    modelServingWizard.selectDeploymentMethodByKey('llm-inference-service-llmd');
  };

  /** Configures a valid new URI location while opting out of saving a named connection. */
  const setupWizardWithUnsavedUriConnection = () => {
    const modelUri = 'https://unsaved-uri-model';
    modelServingGlobal.visit('test-project');
    modelServingGlobal.findDeployModelButton().click();

    modelServingWizard.findModelLocationSelectOption(ModelLocationSelectOption.URI).click();
    modelServingWizard.findUrilocationInput().type(modelUri);
    modelServingWizard.findSaveConnectionCheckbox().should('be.checked').click();

    modelServingWizard.findModelTypeSelectOption(ModelTypeLabel.GENERATIVE).click();
    modelServingWizard.findNextButton().click();

    modelServingWizard.findModelDeploymentNameInput().type(MODEL_NAME);
    modelServingWizard.selectDeploymentMethodByKey('llm-inference-service-llmd');
  };

  /**
   * With the GA flag on, the YAML toggle opens the editor directly in edit mode.
   * Rewrites the editor content so the exact quote style emitted by `stringify` does not matter.
   * `expectedText` must appear in the rewritten YAML; waiting for it confirms the app has applied
   * the edit before the test switches views (the editor is fed by an uploaded file, asynchronously).
   */
  const editYaml = (
    mutate: (yaml: string) => string,
    expectedText: string,
    yamlView: DeploymentWizardYaml = modelServingWizard.yaml,
  ) => {
    const editor = yamlView.findYAMLCodeEditor();
    editor.getValue().then((current) => {
      const updated = mutate(current);
      // Guards against a no-op edit silently passing the test
      expect(updated, 'editor content should change').to.not.equal(current);
      editor.setValue(updated);
      editor.shouldContainTextInModel(expectedText);
    });
  };

  const interceptConfigWithoutMaaS = () =>
    cy.interceptOdh(
      'GET /api/config',
      mockDashboardConfig({
        disableKServe: false,
        disableLLMd: false,
        deploymentWizardYAMLViewer: true,
        bidirectionalYamlWizardGa: true,
        modelAsService: false,
      }),
    );

  /**
   * Token authentication is editable when MaaS is off (MaaS manages authentication) and the user
   * can create role bindings; it then starts checked for llm-d.
   */
  const enableTokenAuthenticationField = () => {
    interceptConfigWithoutMaaS();
    // Product admins can't create role bindings in projects; allow only that review here and let
    // every other review fall through to the product admin mock
    cy.interceptK8s('POST', SelfSubjectAccessReviewModel, (req) => {
      const { resourceAttributes } = req.body.spec;
      if (resourceAttributes.resource === 'rolebindings') {
        req.reply(mockSelfSubjectAccessReview({ ...resourceAttributes, allowed: true }));
      }
    });
  };

  /** Edits the editor YAML as a parsed resource, so the editor's formatting does not matter. */
  const editYamlResource = (
    update: (resource: WizardYamlResource) => WizardYamlResource,
    expectedText: string,
    yamlView: DeploymentWizardYaml = modelServingWizard.yaml,
  ) =>
    editYaml(
      (current) => YAML.dump(update(YAML.load(current) as WizardYamlResource), { lineWidth: -1 }),
      expectedText,
      yamlView,
    );

  /** Asserts on the editor YAML as a parsed resource. */
  const expectYamlResource = (
    assert: (resource: WizardYamlResource) => void,
    yamlView: DeploymentWizardYaml = modelServingWizard.yaml,
  ) =>
    yamlView
      .findYAMLCodeEditor()
      .getValue()
      .then((current) => assert(YAML.load(current) as WizardYamlResource));

  /** A deployment without the annotation has token authentication on */
  const removeEnableAuthAnnotation = () => {
    const editor = modelServingWizard.yaml.findYAMLCodeEditor();
    editor.shouldContainTextInModel('security.opendatahub.io/enable-auth');
    editor.getValue().then((current) => {
      const resource = YAML.load(current) as WizardYamlResource;
      delete resource.metadata.annotations?.['security.opendatahub.io/enable-auth'];
      editor.setValue(YAML.dump(resource, { lineWidth: -1 }));
    });
    editor.shouldNotContainTextInModel('security.opendatahub.io/enable-auth');
  };

  const setDisplayName = (name: string) =>
    editYaml(
      (yaml) =>
        yaml.replace(
          /^(\s*).*openshift\.io\/display-name.*$/m,
          `$1openshift.io/display-name: ${name}`,
        ),
      name,
    );

  /**
   * The gateway field is an extension-backed (reducer) field, while replicas and the display name
   * are core field hooks. Re-initializing the form from YAML must repopulate both kinds.
   */
  const setGatewayRefOnYaml = (yaml: string, name: string, namespace: string) =>
    yaml.replace(
      /\n(\s*)gateway: \{\}/,
      `\n$1gateway:\n$1  refs:\n$1    - name: ${name}\n$1      namespace: ${namespace}`,
    );

  const setGatewayRef = (name: string, namespace: string) =>
    editYaml((yaml) => setGatewayRefOnYaml(yaml, name, namespace), name);

  const setReplicasOnYaml = (yaml: string, replicas: string) =>
    yaml.replace(/^(\s*)replicas: .*$/m, `$1replicas: ${replicas}`);

  /** Removing the connections annotation makes form extraction fail while the rest stays readable. */
  const removeConnectionAnnotation = (yaml: string) =>
    yaml.replace(/^\s*.*opendatahub\.io\/connections.*\n/m, '');

  beforeEach(() => {
    asProductAdminUser();
    initIntercepts();
  });

  it('regenerates YAML from the current form state when switching to YAML view', () => {
    setupWizardWithFormData();

    modelServingWizard.yaml.findYAMLViewerToggle('YAML').click();
    const editor = modelServingWizard.yaml.findYAMLCodeEditor();
    editor.waitForReady();
    editor.containsText('kind: LLMInferenceService');
    editor.containsText(`openshift.io/display-name: ${MODEL_NAME}`);

    // Change the form, re-enter YAML: the editor must reflect the new form state
    modelServingWizard.yaml.findYAMLViewerToggle('Form').click();
    modelServingWizard.findModelDeploymentNameInput().clear().type(`${MODEL_NAME}-2`);
    modelServingWizard.yaml.findYAMLViewerToggle('YAML').click();
    modelServingWizard.yaml
      .findYAMLCodeEditor()
      .containsText(`openshift.io/display-name: ${MODEL_NAME}-2`);
  });

  it('applies valid YAML edits to the form when switching back to Form', () => {
    setupWizardWithFormData();
    modelServingWizard.yaml.findYAMLViewerToggle('YAML').click();

    setGatewayRef('other-gateway', 'other-ns');

    modelServingWizard.yaml.findYAMLViewerToggle('Form').click();
    modelServingWizard.findNextButton().should('be.enabled').click();
    modelServingWizard.findGatewaySelect().should('contain.text', 'other-gateway | other-ns');
  });

  it('applies a YAML edit made from the review step and stays on the review step', () => {
    setupWizardWithFormData();
    modelServingWizard.findNextButton().click();
    modelServingWizard.findNextButton().click();
    modelServingWizard.findReviewStepModelDeploymentSection().should('contain.text', MODEL_NAME);

    modelServingWizard.yaml.findYAMLViewerToggle('YAML').click();
    setDisplayName('edited-on-review');
    modelServingWizard.yaml.findYAMLViewerToggle('Form').click();

    modelServingWizard
      .findReviewStepModelDeploymentSection()
      .should('contain.text', 'edited-on-review');
  });

  it('applies YAML edits to each model details and deployment field and keeps them', () => {
    setupWizardWithFormData();
    modelServingWizard.yaml.findYAMLViewerToggle('YAML').click();

    editYamlResource(
      (resource) =>
        withSpec(
          withAnnotations(resource, {
            'openshift.io/display-name': 'renamed-in-yaml',
            'openshift.io/description': 'described in yaml',
            'opendatahub.io/connections': 'other-s3-secret',
            'opendatahub.io/hardware-profile-name': 'large-profile',
          }),
          { replicas: 3 },
        ),
      'renamed-in-yaml',
    );
    // A second connection for the YAML to point at; the re-initialized form fetches it
    cy.interceptK8sList(
      { model: SecretModel, ns: 'test-project' },
      mockK8sResourceList([
        mockSecretK8sResource({ name: 'test-s3-secret', displayName: 'test-s3-secret' }),
        mockSecretK8sResource({ name: 'other-s3-secret', displayName: 'other-s3-secret' }),
      ]),
    );

    modelServingWizard.yaml.findYAMLViewerToggle('Form').click();

    // Model deployment step (the current step)
    modelServingWizard.findModelDeploymentNameInput().should('have.value', 'renamed-in-yaml');
    modelServingWizard
      .findModelDeploymentDescriptionInput()
      .should('have.value', 'described in yaml');
    modelServingWizard.findNumReplicasInputField().should('have.value', '3');
    hardwareProfileSection.findSelect().should('contain.text', 'Large Profile');

    // Model details step
    modelServingWizard.findBackButton().click();
    modelServingWizard.findExistingConnectionValue().should('have.value', 'other-s3-secret');

    // The form must not write its old values back into the YAML
    modelServingWizard.yaml.findYAMLViewerToggle('YAML').click();
    expectYamlResource((resource) => {
      expect(resource.spec.replicas).to.equal(3);
      expect(resource.metadata.annotations).to.containSubset({
        'openshift.io/display-name': 'renamed-in-yaml',
        'openshift.io/description': 'described in yaml',
        'opendatahub.io/connections': 'other-s3-secret',
        'opendatahub.io/hardware-profile-name': 'large-profile',
      });
    });
  });

  it('applies a YAML edit to the topology type and keeps it', () => {
    // The topology type field needs llm-d templates
    cy.interceptOdh(
      'GET /api/config',
      mockDashboardConfig({
        disableKServe: false,
        disableLLMd: false,
        deploymentWizardYAMLViewer: true,
        bidirectionalYamlWizardGa: true,
        llmdTemplates: true,
      }),
    );
    cy.interceptK8sList(
      { model: LLMInferenceServiceConfigModel, ns: 'opendatahub' },
      mockK8sResourceList([]),
    );
    setupWizardWithFormData();
    modelServingWizard.findTopologyTypeSelect().should('contain.text', 'Single node');

    // The form writes its topology type into the YAML
    modelServingWizard.yaml.findYAMLViewerToggle('YAML').click();
    modelServingWizard.yaml
      .findYAMLCodeEditor()
      .shouldContainTextInModel(`opendatahub.io/topology-type: ${TopologyType.SINGLE_NODE}`);

    editYamlResource(
      (resource) =>
        withAnnotations(resource, { 'opendatahub.io/topology-type': TopologyType.MULTI_NODE }),
      TopologyType.MULTI_NODE,
    );

    modelServingWizard.yaml.findYAMLViewerToggle('Form').click();
    modelServingWizard.findTopologyTypeSelect().should('contain.text', 'Multi-node');

    modelServingWizard.yaml.findYAMLViewerToggle('YAML').click();
    expectYamlResource((resource) => {
      expect(resource.metadata.annotations).to.containSubset({
        'opendatahub.io/topology-type': TopologyType.MULTI_NODE,
      });
    });
  });

  it('applies YAML edits to each advanced settings field and keeps them', () => {
    enableTokenAuthenticationField();
    setupWizardWithFormData();
    modelServingWizard.yaml.findYAMLViewerToggle('YAML').click();

    editYamlResource(
      (resource) =>
        withMainContainerEnv(
          withSpec(
            withLabels(
              withAnnotations(resource, {
                'security.opendatahub.io/enable-auth': 'false',
                'opendatahub.io/genai-use-case': 'chat-from-yaml',
              }),
              { 'opendatahub.io/genai-asset': 'true' },
            ),
            {
              router: {
                ...resource.spec.router,
                gateway: { refs: [{ name: 'other-gateway', namespace: 'other-ns' }] },
              },
            },
          ),
          [
            { name: 'FROM_YAML', value: 'yaml-value' },
            { name: 'VLLM_ADDITIONAL_ARGS', value: '--max-model-len=4096' },
          ],
        ),
      'chat-from-yaml',
    );

    modelServingWizard.yaml.findYAMLViewerToggle('Form').click();
    modelServingWizard.findNextButton().should('be.enabled').click();

    modelServingWizard.findTokenAuthenticationCheckbox().should('not.be.checked');
    // The text area keeps a trailing newline for the next argument
    modelServingWizard
      .findRuntimeArgsTextBox()
      .invoke('val')
      .should((value) => expect(String(value).trim()).to.equal('--max-model-len=4096'));
    modelServingWizard.findEnvVariablesCheckbox().should('be.checked');
    modelServingWizard.findEnvVariableName('0').should('have.value', 'FROM_YAML');
    modelServingWizard.findEnvVariableValue('0').should('have.value', 'yaml-value');
    modelServingWizard.findSaveAiAssetCheckbox().should('be.checked');
    modelServingWizard.findUseCaseInput().should('have.value', 'chat-from-yaml');
    modelServingWizard.findGatewaySelect().should('contain.text', 'other-gateway | other-ns');

    // The form must not write its old values back into the YAML
    modelServingWizard.yaml.findYAMLViewerToggle('YAML').click();
    expectYamlResource((resource) => {
      expect(resource.metadata.annotations).to.containSubset({
        'security.opendatahub.io/enable-auth': 'false',
        'opendatahub.io/genai-use-case': 'chat-from-yaml',
      });
      expect(resource.metadata.labels).to.containSubset({ 'opendatahub.io/genai-asset': 'true' });
      expect(resource.spec.router?.gateway?.refs).to.deep.equal([
        { name: 'other-gateway', namespace: 'other-ns' },
      ]);
      expect(getMainContainerEnv(resource)).to.deep.equal([
        { name: 'FROM_YAML', value: 'yaml-value' },
        { name: 'VLLM_ADDITIONAL_ARGS', value: '--max-model-len=4096' },
      ]);
    });
  });

  it('writes each form field into the YAML', () => {
    enableTokenAuthenticationField();
    setupWizardWithFormData();

    // Model deployment step
    modelServingWizard.findModelDeploymentDescriptionInput().type('described in form');
    modelServingWizard.findNumReplicasPlusButton().click();
    modelServingWizard.findNumReplicasInputField().should('have.value', '2');
    modelServingWizard.selectProfileContaining('Large Profile');
    modelServingWizard.findNextButton().should('be.enabled').click();

    // Advanced settings step
    modelServingWizard.findTokenAuthenticationCheckbox().should('be.checked').click();
    modelServingWizard.findTokenAuthenticationCheckbox().should('not.be.checked');
    modelServingWizard.findRuntimeArgsTextBox().type('--max-model-len=2048');
    modelServingWizard.findEnvVariablesCheckbox().click();
    modelServingWizard.findAddVariableButton().click();
    modelServingWizard.findEnvVariableName('0').clear().type('FROM_FORM');
    modelServingWizard.findEnvVariableValue('0').type('form-value');
    modelServingWizard.findSaveAiAssetCheckbox().should('be.checked');
    modelServingWizard.findUseCaseInput().type('chat-from-form');
    modelServingWizard.findGatewaySelectOption('other-gateway | other-ns').click();
    modelServingWizard.findGatewaySelect().closeSelectMenu();

    modelServingWizard.yaml.findYAMLViewerToggle('YAML').click();
    modelServingWizard.yaml.findYAMLCodeEditor().shouldContainTextInModel('chat-from-form');
    expectYamlResource((resource) => {
      expect(resource.spec.replicas).to.equal(2);
      expect(resource.metadata.annotations).to.containSubset({
        'openshift.io/display-name': MODEL_NAME,
        'openshift.io/description': 'described in form',
        'opendatahub.io/hardware-profile-name': 'large-profile',
        'security.opendatahub.io/enable-auth': 'false',
        'opendatahub.io/genai-use-case': 'chat-from-form',
      });
      expect(resource.metadata.labels).to.containSubset({ 'opendatahub.io/genai-asset': 'true' });
      expect(resource.spec.router?.gateway?.refs).to.deep.include({
        name: 'other-gateway',
        namespace: 'other-ns',
      });
      expect(getMainContainerEnv(resource)).to.deep.equal([
        { name: 'FROM_FORM', value: 'form-value' },
        { name: 'VLLM_ADDITIONAL_ARGS', value: '--max-model-len=2048' },
      ]);
    });
  });

  it('drops a form field with the wrong type when forcing continue to the form', () => {
    setupWizardWithFormData();
    modelServingWizard.yaml.findYAMLViewerToggle('YAML').click();

    editYaml((yaml) => setReplicasOnYaml(yaml, '"abc"'), 'replicas: "abc"');

    modelServingWizard.yaml.findYAMLViewerToggle('Form').click();
    modelServingWizard.yaml
      .findYamlErrorsModal()
      .should('contain.text', 'spec.replicas will be dropped: Expected number, received string');
    modelServingWizard.yaml.findForceContinueToFormButton().click();
    // The dropped replicas fall back to the form default
    modelServingWizard.findNumReplicasInputField().should('have.value', '1');
    modelServingWizard.findNextButton().should('be.enabled');
  });

  it('does not deploy YAML with a field of the wrong type, and says what is wrong with it', () => {
    setupWizardWithFormData();
    modelServingWizard.yaml.findYAMLViewerToggle('YAML').click();

    editYaml((yaml) => setReplicasOnYaml(yaml, '"abc"'), 'replicas: "abc"');

    modelServingWizard.findDeployButton().click();
    // Nothing is dropped on submit: the YAML is refused as written
    modelServingWizard
      .findErrorMessageAlert()
      .should('contain.text', 'spec.replicas: Expected number, received string')
      .and('not.contain.text', 'will be dropped');
    cy.get('@createLLMInferenceService.all').should('have.length', 0);
  });

  it('keeps the schema-aware YAML editor mounted for typed YAML edits', () => {
    setupWizardWithFormData();
    modelServingWizard.yaml.findYAMLViewerToggle('YAML').click();

    shouldUseBundledMonaco();

    const editor = modelServingWizard.yaml.findYAMLCodeEditor();
    editor.waitForReady();
    editor.shouldContainTextInModel('apiVersion: serving.kserve.io/v1alpha2');

    editYamlResource((resource) => withSpec(resource, { replicas: 'abc' }), 'replicas: abc');
    editor.shouldContainTextInModel('replicas: abc');
  });

  it('updates the YAML model when switching between deployment kinds', () => {
    setupWizardWithFormData();
    modelServingWizard.yaml.findYAMLViewerToggle('YAML').click();

    const editor = modelServingWizard.yaml.findYAMLCodeEditor();
    editor.waitForReady();

    editYaml(
      (yaml) =>
        yaml
          .replace(
            'apiVersion: serving.kserve.io/v1alpha2',
            'apiVersion: serving.kserve.io/v1beta1',
          )
          .replace('kind: LLMInferenceService', 'kind: InferenceService')
          .replace(/^spec:[\s\S]*$/m, 'spec:\n  predictor: {}'),
      'kind: InferenceService',
    );

    editor.shouldContainTextInModel('apiVersion: serving.kserve.io/v1beta1');
    editor.shouldContainTextInModel('kind: InferenceService');
  });

  it('preserves annotations added in YAML through form edits and submit', () => {
    // Plain llm-d deployment: turn MaaS off so submitting only updates the LLMInferenceService
    cy.interceptOdh(
      'GET /api/config',
      mockDashboardConfig({
        disableKServe: false,
        disableLLMd: false,
        deploymentWizardYAMLViewer: true,
        bidirectionalYamlWizardGa: true,
        modelAsService: false,
      }),
    );
    // Existing llm-d deployment, plus a connection so the form can read it
    cy.interceptK8sList(
      { model: LLMInferenceServiceModel, ns: 'test-project' },
      mockK8sResourceList([
        mockLLMInferenceServiceK8sResource({
          name: 'test-llm-inference-service',
          displayName: 'Test LLM Inference Service',
          secretName: 'test-s3-secret',
        }),
      ]),
    );
    cy.intercept('PUT', '**/llminferenceservices/**', (req) => {
      req.reply({ statusCode: 200, body: req.body });
    }).as('updateLLMInferenceService');

    modelServingGlobal.visit('test-project');
    modelServingGlobal.getModelRow('Test LLM Inference Service').findKebabAction('Edit').click();

    // A scheduler means llm-d, so the form selects it from the existing deployment
    modelServingWizardEdit.findNextButton().should('be.enabled').click();
    modelServingWizardEdit
      .findDeploymentMethodRadio('llm-inference-service-llmd')
      .should('be.checked');

    // Add a base resource annotation and a scheduler annotation in YAML
    modelServingWizardEdit.yaml.findYAMLViewerToggle('YAML').click();
    editYaml(
      (yaml) =>
        yaml
          .replace(/^(\s*)annotations:$/m, '$1annotations:\n$1  custom.example.com/hello: base')
          .replace(/^(\s*)scheduler:$/m, '$1scheduler:\n$1  annotations:\n$1    hello: hello'),
      'custom.example.com/hello: base',
    );

    // Back to the form: llm-d is still selected, and editing the form must not drop the annotations
    modelServingWizardEdit.yaml.findYAMLViewerToggle('Form').click();
    modelServingWizardEdit
      .findDeploymentMethodRadio('llm-inference-service-llmd')
      .should('be.checked');
    modelServingWizardEdit
      .findModelDeploymentDescriptionInput()
      .clear()
      .type('updated from the form');

    modelServingWizardEdit.yaml.findYAMLViewerToggle('YAML').click();
    modelServingWizardEdit.yaml
      .findYAMLCodeEditor()
      .shouldContainTextInModel('custom.example.com/hello: base');
    modelServingWizardEdit.yaml.findYAMLCodeEditor().shouldContainTextInModel('hello: hello');

    // Submit from the form and confirm the annotations survive into the update request
    modelServingWizardEdit.yaml.findYAMLViewerToggle('Form').click();
    modelServingWizardEdit.findNextButton().should('be.enabled').click();
    modelServingWizardEdit.findNextButton().should('be.enabled').click();
    modelServingWizardEdit.findSubmitButton().click();

    cy.wait('@updateLLMInferenceService'); // dry run
    cy.wait('@updateLLMInferenceService').then((interception) => {
      expect(interception.request.body.metadata.annotations['custom.example.com/hello']).to.equal(
        'base',
      );
      expect(interception.request.body.spec.router.scheduler.annotations).to.deep.equal({
        hello: 'hello',
      });
    });
  });

  it('uses the accelerator and resource name picked in the form after a YAML round-trip', () => {
    // Enable the accelerator field (needs vLLM-on-MaaS) without the MaaS side effects
    cy.interceptOdh(
      'GET /api/config',
      mockDashboardConfig({
        disableKServe: false,
        disableLLMd: false,
        deploymentWizardYAMLViewer: true,
        bidirectionalYamlWizardGa: true,
        vLLMDeploymentOnMaaS: true,
        modelAsService: false,
      }),
    );
    const acceleratorConfigs = [
      mockLLMInferenceServiceConfigK8sResource({
        name: 'vllm-rocm',
        displayName: 'vLLM ROCm',
        configType: ConfigType.ACCELERATOR,
        supportedTopologies: [TopologyType.SINGLE_NODE],
      }),
      mockLLMInferenceServiceConfigK8sResource({
        name: 'vllm-cuda',
        displayName: 'vLLM CUDA',
        configType: ConfigType.ACCELERATOR,
        supportedTopologies: [TopologyType.SINGLE_NODE],
      }),
    ];
    cy.interceptK8sList(
      { model: LLMInferenceServiceConfigModel, ns: 'opendatahub' },
      mockK8sResourceList(acceleratorConfigs),
    );
    cy.interceptK8sList(
      { model: LLMInferenceServiceConfigModel, ns: 'test-project' },
      mockK8sResourceList([]),
    );
    cy.interceptK8s(
      'POST',
      { model: LLMInferenceServiceConfigModel, ns: 'test-project' },
      (req) => {
        req.reply({ statusCode: 200, body: req.body });
      },
    ).as('createLLMInferenceServiceConfig');

    const RENAMED = 'renamed-after-yaml';
    setupWizardWithFormData();

    // Pick accelerator A
    modelServingWizard.findServingRuntimeTemplateSearchSelector().click();
    modelServingWizard.selectGlobalScopedTemplateOption('vLLM ROCm');
    modelServingWizard
      .findServingRuntimeTemplateSearchSelector()
      .should('contain.text', 'vLLM ROCm');

    // Make a YAML-only change (not represented in the form) and come back to the form
    modelServingWizard.yaml.findYAMLViewerToggle('YAML').click();
    editYaml(
      (yaml) =>
        yaml.replace(/(\n\s*)annotations:/, '$1annotations:\n$1  example.com/yaml-only: kept'),
      'example.com/yaml-only: kept',
    );
    modelServingWizard.yaml.findYAMLViewerToggle('Form').click();

    // The YAML edit remounted the form from the YAML; the new deployment's name stays editable
    modelServingWizard.findResourceNameButton().click();
    modelServingWizard.findResourceNameInput().should('be.enabled').clear().type(RENAMED);

    // Switch accelerator A -> B
    modelServingWizard.findServingRuntimeTemplateSearchSelector().click();
    modelServingWizard.selectGlobalScopedTemplateOption('vLLM CUDA');
    modelServingWizard
      .findServingRuntimeTemplateSearchSelector()
      .should('contain.text', 'vLLM CUDA');

    modelServingWizard.findNextButton().should('be.enabled').click();
    modelServingWizard.findNextButton().should('be.enabled').click();
    modelServingWizard.findSubmitButton().should('be.enabled').click();

    // Config copies are named after the resource, so they follow the rename
    const rocmRef = `${RENAMED}-vllm-rocm`;
    const cudaRef = `${RENAMED}-vllm-cuda`;

    cy.wait('@createLLMInferenceService').then((interception) => {
      expect(interception.request.body.metadata.name).to.equal(RENAMED);
      // The served model name followed the resource name, so it follows the rename too
      expect(interception.request.body.spec.model.name).to.equal(RENAMED);
      expect(interception.request.body.metadata.annotations).to.containSubset({
        'opendatahub.io/accelerator-config-ref': cudaRef,
      });
      expect(interception.request.body.spec.baseRefs).to.deep.equal([{ name: cudaRef }]);
    });

    // Only the accelerator chosen in the form gets copied into the project
    cy.get<Interception[]>('@createLLMInferenceServiceConfig.all').then((interceptions) => {
      const names = interceptions.map((i) => i.request.body.metadata.name);
      expect(names).to.include(cudaRef);
      expect(names).not.to.include(rocmRef);
      expect(names).not.to.include(`${MODEL_NAME}-vllm-cuda`);
    });
  });

  it('shows the YAML errors modal and stays in YAML when cancelled', () => {
    setupWizardWithFormData();
    modelServingWizard.yaml.findYAMLViewerToggle('YAML').click();

    // Break the YAML syntax entirely
    const editor = modelServingWizard.yaml.findYAMLCodeEditor();
    editor.setValue('::: not yaml [');
    editor.shouldContainTextInModel('::: not yaml [');

    modelServingWizard.yaml.findYAMLViewerToggle('Form').click();
    modelServingWizard.yaml.findYamlErrorsModal().should('exist');
    modelServingWizard.yaml.findCancelSwitchToFormButton().click();
    modelServingWizard.yaml.findYamlErrorsModal().should('not.exist');
    // Still in YAML view
    modelServingWizard.yaml.findYAMLCodeEditor().find().should('be.visible');
  });

  it('force continue applies the readable YAML values to the form', () => {
    setupWizardWithFormData();
    modelServingWizard.yaml.findYAMLViewerToggle('YAML').click();

    // Valid YAML and K8s resource, but the form cannot resolve the model location:
    // dropping the connections annotation fails extraction while the rest stays readable
    editYaml((yaml) => setReplicasOnYaml(removeConnectionAnnotation(yaml), '2'), 'replicas: 2');

    modelServingWizard.yaml.findYAMLViewerToggle('Form').click();
    modelServingWizard.yaml.findYamlErrorsModal().should('exist');
    modelServingWizard.yaml.findForceContinueToFormButton().click();
    // The readable values from YAML were applied to the form
    modelServingWizard.findNumReplicasInputField().should('have.value', '2');
    // The unreadable model location is not silently kept from before the YAML edit
    modelServingWizard.findNextButton().should('be.disabled');
  });

  it('use saved form inputs keeps the form values from before the YAML edits', () => {
    setupWizardWithFormData();
    modelServingWizard.yaml.findYAMLViewerToggle('YAML').click();

    editYaml(
      (yaml) => setGatewayRefOnYaml(removeConnectionAnnotation(yaml), 'other-gateway', 'other-ns'),
      'other-gateway',
    );

    modelServingWizard.yaml.findYAMLViewerToggle('Form').click();
    modelServingWizard.yaml.findYamlErrorsModal().should('exist');
    modelServingWizard.yaml.findUseSavedFormInputsButton().click();
    // YAML edits discarded; the saved form state is intact
    modelServingWizard.findModelDeploymentNameInput().should('have.value', MODEL_NAME);
    modelServingWizard.findNextButton().click();
    modelServingWizard.findGatewaySelect().should('not.contain.text', 'other-gateway');
  });

  it('creates and references the form-generated hidden connection when submitting YAML', () => {
    let realSecretName = '';
    cy.interceptK8s('POST', { model: SecretModel, ns: 'test-project' }, (req) => {
      req.reply({ statusCode: 200, body: req.body });
    }).as('createSecret');
    cy.intercept('GET', '**/namespaces/test-project/secrets/secret-*', (req) => {
      const secretName = (req.url.split('/').pop() ?? '').split('?')[0];
      req.reply(mockSecretK8sResource({ name: secretName }));
    }).as('getGeneratedSecret');

    setupWizardWithUnsavedUriConnection();
    modelServingWizard.yaml.findYAMLViewerToggle('YAML').click();

    // Generic URI locations are stored in the hidden Secret; the model resource itself may keep
    // an empty spec.model.uri and is populated by the serving controller from that Secret.
    expectYamlResource(({ metadata }) => {
      expect(metadata.annotations?.['opendatahub.io/connections']).to.equal('');
    });

    modelServingWizard.findDeployButton().click();

    cy.wait('@createSecret').then(({ request }) => {
      expect(request.url).to.include('?dryRun=All');
      expect(isGeneratedSecretName(request.body.metadata.name)).to.equal(true);
    });
    cy.wait('@createSecret').then(({ request }) => {
      realSecretName = request.body.metadata.name;
      expect(request.url).to.not.include('?dryRun=All');
      expect(isGeneratedSecretName(realSecretName)).to.equal(true);
      expect(request.body.stringData.URI).to.equal('https://unsaved-uri-model');
      expect(request.body.metadata.annotations['opendatahub.io/connection-hidden']).to.equal(
        'true',
      );
    });

    cy.wait('@createLLMInferenceService').then(({ request }) => {
      expect(request.url).to.include('?dryRun=All');
      expect(request.body.metadata.annotations).to.not.have.property('opendatahub.io/connections');
    });
    cy.wait('@createLLMInferenceService').then(({ request }) => {
      expect(request.url).to.not.include('?dryRun=All');
      expect(request.body.metadata.annotations?.['opendatahub.io/connections']).to.equal(
        realSecretName,
      );
    });
  });

  it('deploys YAML without an explicit namespace using the current project', () => {
    setupWizardWithFormData();
    modelServingWizard.yaml.findYAMLViewerToggle('YAML').click();

    editYamlResource((resource) => {
      const metadata = { ...resource.metadata };
      delete metadata.namespace;
      return { ...resource, metadata };
    }, `name: ${MODEL_NAME}`);

    modelServingWizard.findDeployButton().click();
    cy.wait('@createLLMInferenceService').then((interception) => {
      expect(interception.request.body.metadata.namespace).to.equal('test-project');
    });
    modelServingWizard.findErrorMessageAlert().should('not.exist');
  });

  it('shows a deployment error when YAML uses a namespace outside the current project', () => {
    setupWizardWithFormData();
    modelServingWizard.yaml.findYAMLViewerToggle('YAML').click();

    editYamlResource(
      (resource) => ({
        ...resource,
        metadata: { ...resource.metadata, namespace: 'test-project2' },
      }),
      'namespace: test-project2',
    );

    modelServingWizard.findDeployButton().click();
    modelServingWizard
      .findErrorMessageAlert()
      .should('contain.text', 'metadata.namespace must be test-project');
    cy.get('@createLLMInferenceService.all').should('have.length', 0);
  });

  it('shows a deployment error when no project is selected and YAML has no namespace', () => {
    modelServingWizard.visit();
    modelServingWizard.findPreconfigureStep().should('exist');

    modelServingWizard.yaml.findYAMLViewerToggle('YAML').click();
    const editor = modelServingWizard.yaml.findYAMLCodeEditor();
    editor.findStartFromScratchButton().click();
    editor.waitForReady();
    editor.setValue(`apiVersion: serving.kserve.io/v1alpha2
kind: LLMInferenceService
metadata:
  name: ${MODEL_NAME}
spec: {}
`);
    editor.shouldContainTextInModel(`name: ${MODEL_NAME}`);

    modelServingWizard.findDeployButton().click();
    modelServingWizard
      .findErrorMessageAlert()
      .should('contain.text', 'metadata.namespace: Required when no project is selected');
    cy.get('@createLLMInferenceService.all').should('have.length', 0);
  });

  it('submits the YAML-edited values when the last change was in the YAML editor', () => {
    setupWizardWithFormData();
    modelServingWizard.yaml.findYAMLViewerToggle('YAML').click();

    setDisplayName('submitted-from-yaml');

    modelServingWizard.findDeployButton().click();
    cy.wait('@createLLMInferenceService').then((interception) => {
      expect(interception.request.body.metadata.annotations['openshift.io/display-name']).to.equal(
        'submitted-from-yaml',
      );
    });
  });

  it('blocks switching to the form when YAML changes immutable deployment identity fields', () => {
    cy.interceptK8sList(
      LLMInferenceServiceModel,
      mockK8sResourceList([
        mockLLMInferenceServiceK8sResource({
          name: 'test-llm-inference-service',
          displayName: 'Test LLM Inference Service',
          secretName: 'test-s3-secret',
        }),
      ]),
    );

    modelServingGlobal.visit('test-project');
    modelServingGlobal.getModelRow('Test LLM Inference Service').findKebabAction('Edit').click();
    modelServingWizardEdit.yaml.findYAMLViewerToggle('YAML').click();
    editYamlResource(
      (resource) => ({
        ...resource,
        metadata: { ...resource.metadata, name: 'test-llm-inference-service-1' },
      }),
      'name: test-llm-inference-service-1',
      modelServingWizardEdit.yaml,
    );
    modelServingWizardEdit.yaml.findYAMLViewerToggle('Form').click();
    modelServingWizardEdit.yaml.findYamlErrorsModal().should('exist');
    modelServingWizardEdit.yaml
      .findYamlErrorsModal()
      .should(
        'contain.text',
        'YAML cannot change metadata.name when editing an existing deployment.',
      );
  });

  it('blocks submit when YAML changes immutable deployment identity fields', () => {
    cy.interceptK8sList(
      LLMInferenceServiceModel,
      mockK8sResourceList([
        mockLLMInferenceServiceK8sResource({
          name: 'test-llm-inference-service',
          displayName: 'Test LLM Inference Service',
          secretName: 'test-s3-secret',
        }),
      ]),
    );
    cy.intercept('PUT', '**/llminferenceservices/**', (req) => {
      req.reply({ statusCode: 200, body: req.body });
    }).as('updateLLMInferenceService');

    modelServingGlobal.visit('test-project');
    modelServingGlobal.getModelRow('Test LLM Inference Service').findKebabAction('Edit').click();
    modelServingWizardEdit.yaml.findYAMLViewerToggle('YAML').click();
    editYamlResource(
      (resource) => ({
        ...resource,
        metadata: { ...resource.metadata, name: 'test-llm-inference-service-1' },
      }),
      'name: test-llm-inference-service-1',
      modelServingWizardEdit.yaml,
    );

    modelServingWizardEdit.findDeployButton().should('be.enabled').click();
    modelServingWizardEdit
      .findErrorMessageAlert()
      .should(
        'contain.text',
        'YAML cannot change metadata.name when editing an existing deployment.',
      );
  });

  it('disables the Form toggle in YAML edit mode when the GA feature flag is off', () => {
    // Re-mock config without the GA flag
    cy.interceptOdh(
      'GET /api/config',
      mockDashboardConfig({
        disableKServe: false,
        disableLLMd: false,
        deploymentWizardYAMLViewer: true,
      }),
    );

    setupWizardWithFormData();
    // Without the GA flag, YAML opens in preview and requires the manual edit modal
    modelServingWizard.yaml.findYAMLViewerToggle('YAML').click();
    modelServingWizard.yaml.findManualEditModeButton().click();
    modelServingWizard.yaml.findSwitchToYAMLEditorConfirmButton().click();
    modelServingWizard.yaml.findYAMLCodeEditor().waitForReady();

    modelServingWizard.yaml.findYAMLViewerToggle('Form').should('be.disabled');
  });

  it('reports an unreadable spec instead of crashing the wizard', () => {
    setupWizardWithFormData();
    modelServingWizard.yaml.findYAMLViewerToggle('YAML').click();

    // Valid resource shell, but no spec: the platform extractors cannot read it
    const editor = modelServingWizard.yaml.findYAMLCodeEditor();
    editor.waitForReady();
    editor.setValue(`apiVersion: serving.kserve.io/v1alpha1
kind: LLMInferenceService
metadata:
  name: ${MODEL_NAME}
  namespace: test-project
spec: {}
`);
    editor.shouldContainTextInModel('spec: {}');

    modelServingWizard.yaml.findYAMLViewerToggle('Form').click();
    modelServingWizard.yaml.findYamlErrorsModal().should('exist');
    // No form data could be extracted, so force continue is not offered
    modelServingWizard.yaml.findForceContinueToFormButton().should('not.exist');
    modelServingWizard.yaml.findUseSavedFormInputsButton().click();
    // The wizard is still usable instead of being replaced by a runtime error
    modelServingWizard.findModelDeploymentNameInput().should('exist');
  });

  it('lists what an invalid shape drops and continues to the form without it', () => {
    setupWizardWithFormData();
    modelServingWizard.yaml.findYAMLViewerToggle('YAML').click();

    // Valid YAML, but refs must be a list: form fields would crash reading or applying it
    editYaml(
      (yaml) => yaml.replace(/\n(\s*)gateway: \{\}/, '\n$1gateway:\n$1  refs: invalid'),
      'refs: invalid',
    );

    modelServingWizard.yaml.findYAMLViewerToggle('Form').click();
    modelServingWizard.yaml
      .findYamlErrorsModal()
      .should(
        'contain.text',
        'spec.router.gateway.refs will be dropped: Expected array, received string',
      );
    modelServingWizard.yaml.findForceContinueToFormButton().click();
    modelServingWizard.findModelDeploymentNameInput().should('have.value', MODEL_NAME);
  });

  it('drops an annotation that is not a string and keeps the rest of the metadata', () => {
    setupWizardWithFormData();
    modelServingWizard.yaml.findYAMLViewerToggle('YAML').click();

    // An unquoted number: YAML doesn't read it as the string an annotation has to be
    editYaml(
      (yaml) =>
        yaml.replace(/^(\s*)(.*openshift\.io\/display-name.*)$/m, '$1$2\n$1example.com/retries: 3'),
      'example.com/retries: 3',
    );

    modelServingWizard.yaml.findYAMLViewerToggle('Form').click();
    modelServingWizard.yaml
      .findYamlErrorsModal()
      .should(
        'contain.text',
        'metadata.annotations.example.com/retries will be dropped: Expected string, received number',
      );
    modelServingWizard.yaml.findForceContinueToFormButton().click();
    modelServingWizard.findModelDeploymentNameInput().should('have.value', MODEL_NAME);

    modelServingWizard.yaml.findYAMLViewerToggle('YAML').click();
    expectYamlResource(({ metadata }) => {
      expect(metadata.annotations).to.not.have.property('example.com/retries');
      expect(metadata.annotations).to.have.property('openshift.io/display-name', MODEL_NAME);
    });
  });

  it('falls back to YAML edit mode when an existing deployment cannot be displayed in the form', () => {
    // Default mock has an hf:// uri and no connections annotation -> extraction fails validation
    cy.interceptK8sList(
      LLMInferenceServiceModel,
      mockK8sResourceList([mockLLMInferenceServiceK8sResource({})]),
    );

    modelServingGlobal.visit('test-project');
    modelServingGlobal.getModelRow('Test LLM Inference Service').findKebabAction('Edit').click();

    modelServingWizard.yaml.findYAMLEditFallbackAlert().should('be.visible');
    const editor = modelServingWizard.yaml.findYAMLCodeEditor();
    editor.waitForReady();
    editor.containsText('kind: LLMInferenceService');
    // Auto-fallback lands directly in editable YAML (upload is only enabled in yaml-edit mode)
    editor.upload().should('exist');
  });

  it('does not create a connection while saving an auto-fallback YAML deployment', () => {
    const existingDeployment = mockLLMInferenceServiceK8sResource({});
    cy.interceptK8sList(LLMInferenceServiceModel, mockK8sResourceList([existingDeployment]));
    cy.intercept('PUT', '**/llminferenceservices/test-llm-inference-service*', (req) => {
      req.reply({ statusCode: 200, body: req.body });
    }).as('validateLLMInferenceService');
    cy.interceptK8s('POST', { model: SecretModel, ns: 'test-project' }, (req) => {
      req.reply({ statusCode: 200, body: req.body });
    }).as('createSecret');

    modelServingGlobal.visit('test-project');
    modelServingGlobal.getModelRow('Test LLM Inference Service').findKebabAction('Edit').click();

    modelServingWizard.yaml.findYAMLEditFallbackAlert().should('be.visible');
    editYamlResource((resource) => withSpec(resource, { replicas: 2 }), 'replicas: 2');

    modelServingWizard.findDeployButton().click();

    // Connection creation runs during the save's validation request. Waiting for that request is
    // enough to catch the regression without coupling the test to the number of later update calls.
    cy.wait('@validateLLMInferenceService').then((interception) => {
      expect(interception.request.url).to.include('?dryRun=All');
      expect(interception.request.body.spec.replicas).to.equal(2);
      expect(interception.request.body.metadata.annotations).to.not.have.property(
        'opendatahub.io/connections',
      );
    });
    cy.get<Interception[]>('@createSecret.all').should('have.length', 0);
  });

  it('turns opted-out settings back on from a YAML edit', () => {
    enableTokenAuthenticationField();
    setupWizardWithFormData();
    modelServingWizard.findNextButton().should('be.enabled').click();

    // Both start on; opt out in the form
    modelServingWizard.findTokenAuthenticationCheckbox().should('be.checked').click();
    modelServingWizard.findSaveAiAssetCheckbox().should('be.checked').click();
    modelServingWizard.findTokenAuthenticationCheckbox().should('not.be.checked');
    modelServingWizard.findSaveAiAssetCheckbox().should('not.be.checked');

    modelServingWizard.yaml.findYAMLViewerToggle('YAML').click();
    expectYamlResource((resource) => {
      expect(resource.metadata.annotations).to.containSubset({
        'security.opendatahub.io/enable-auth': 'false',
      });
      expect(resource.metadata.labels).not.to.have.property('opendatahub.io/genai-asset');
    });
    editYamlResource((resource) => {
      const annotations: Record<string, string> = { ...resource.metadata.annotations };
      delete annotations['security.opendatahub.io/enable-auth'];
      return withLabels(
        { ...resource, metadata: { ...resource.metadata, annotations } },
        { 'opendatahub.io/genai-asset': 'true' },
      );
    }, 'opendatahub.io/genai-asset');

    modelServingWizard.yaml.findYAMLViewerToggle('Form').click();
    modelServingWizard.findTokenAuthenticationCheckbox().should('be.checked');
    modelServingWizard.findSaveAiAssetCheckbox().should('be.checked');
  });

  it('keeps token secrets renamed and added in the form through a YAML edit', () => {
    enableTokenAuthenticationField();
    // The service account, role and role binding already exist, so only the secrets are created
    initMockModelAuthIntercepts({ modelName: MODEL_NAME });
    cy.interceptK8s('POST', { model: SecretModel, ns: 'test-project' }, (req) => {
      req.reply({ statusCode: 200, body: req.body });
    }).as('createTokenSecret');
    setupWizardWithFormData();
    modelServingWizard.findNextButton().should('be.enabled').click();

    // llm-d starts with one default secret: rename it and add a second one
    modelServingWizard.findTokenAuthenticationCheckbox().should('be.checked');
    modelServingWizard.findSecretNameByIndex(0).clear().type('renamed-secret');
    modelServingWizard.findAddSecretButton().click();
    modelServingWizard.findSecretNameByIndex(1).clear().type('added-secret');

    // A YAML edit to an unrelated field re-initializes the form
    modelServingWizard.yaml.findYAMLViewerToggle('YAML').click();
    editYamlResource((resource) => withSpec(resource, { replicas: 2 }), 'replicas: 2');
    modelServingWizard.yaml.findYAMLViewerToggle('Form').click();

    modelServingWizard.findTokenAuthenticationCheckbox().should('be.checked');
    modelServingWizard.findAllSecretNameInputs().should('have.length', 2);
    modelServingWizard.findSecretNameByIndex(0).should('have.value', 'renamed-secret');
    modelServingWizard.findSecretNameByIndex(1).should('have.value', 'added-secret');

    // The secrets are still edited one at a time
    modelServingWizard.findSecretNameByIndex(1).clear().type('edited-after-yaml');
    modelServingWizard.findSecretNameByIndex(0).should('have.value', 'renamed-secret');

    modelServingWizard.findNextButton().should('be.enabled').click();
    modelServingWizard
      .findReviewTokenSecretsValue()
      .should('contain.text', 'renamed-secret')
      .and('contain.text', 'edited-after-yaml');
    modelServingWizard.findSubmitButton().click();

    // Dry run, then the real request, for each secret
    cy.wait([
      '@createTokenSecret',
      '@createTokenSecret',
      '@createTokenSecret',
      '@createTokenSecret',
    ]);
    cy.get<Interception[]>('@createTokenSecret.all').then((interceptions) => {
      const created = interceptions
        .filter(({ request }) => !request.url.includes('dryRun'))
        .map(({ request }) => request.body.metadata);
      expect(created.map(({ name }) => name)).to.have.members([
        `renamed-secret-${MODEL_NAME}-sa`,
        `edited-after-yaml-${MODEL_NAME}-sa`,
      ]);
      expect(
        created.map(({ annotations }) => annotations['openshift.io/display-name']),
      ).to.have.members(['renamed-secret', 'edited-after-yaml']);
    });
  });

  describe('editing a deployment with token secrets', () => {
    const deploymentName = 'test-llm-inference-service';
    const tokenSecretName = (displayName: string) => `${displayName}-${deploymentName}-sa`;
    const mockTokenSecret = (displayName: string) =>
      mockCustomSecretK8sResource({
        name: tokenSecretName(displayName),
        namespace: 'test-project',
        uid: `${displayName}-uid`,
        annotations: {
          'openshift.io/display-name': displayName,
          'kubernetes.io/service-account.name': `${deploymentName}-sa`,
        },
        type: 'kubernetes.io/service-account-token',
        data: { token: 'test-token' },
      });
    /** Aliased `@replace<Alias>Secret` and `@delete<Alias>Secret` */
    const interceptSavedTokenSecret = (displayName: string, alias: string) => {
      const secret = { model: SecretModel, ns: 'test-project', name: tokenSecretName(displayName) };
      cy.interceptK8s('PUT', secret, (req) => {
        req.reply({ statusCode: 200, body: req.body });
      }).as(`replace${alias}Secret`);
      cy.interceptK8s('DELETE', secret, mock200Status({})).as(`delete${alias}Secret`);
    };

    beforeEach(() => {
      enableTokenAuthenticationField();
      cy.interceptK8sList(
        { model: LLMInferenceServiceModel, ns: 'test-project' },
        mockK8sResourceList([
          mockLLMInferenceServiceK8sResource({
            name: deploymentName,
            secretName: 'test-s3-secret',
          }),
        ]),
      );
      // The deployment's connection and its two token secrets
      cy.interceptK8sList(
        { model: SecretModel, ns: 'test-project' },
        mockK8sResourceList([
          mockSecretK8sResource({ name: 'test-s3-secret', displayName: 'test-s3-secret' }),
          mockTokenSecret('kept-secret'),
          mockTokenSecret('removed-secret'),
        ]),
      );
      initMockModelAuthIntercepts({ modelName: deploymentName });
      cy.interceptK8s(
        'PUT',
        { model: LLMInferenceServiceModel, ns: 'test-project', name: deploymentName },
        (req) => {
          req.reply({ statusCode: 200, body: req.body });
        },
      ).as('updateLLMInferenceService');
      cy.interceptK8s('POST', { model: SecretModel, ns: 'test-project' }, (req) => {
        req.reply({ statusCode: 200, body: req.body });
      }).as('createTokenSecret');
      interceptSavedTokenSecret('kept-secret', 'Kept');
      interceptSavedTokenSecret('removed-secret', 'Removed');

      modelServingGlobal.visit('test-project');
      modelServingGlobal.getModelRow('Test LLM Inference Service').findKebabAction('Edit').click();
      modelServingWizardEdit.findNextButton().should('be.enabled').click();
      modelServingWizardEdit.findNextButton().should('be.enabled').click();

      // The form starts from the deployment's secrets
      modelServingWizardEdit.findSecretNameByIndex(0).should('have.value', 'kept-secret');
      modelServingWizardEdit.findSecretNameByIndex(1).should('have.value', 'removed-secret');
    });

    it('keeps token secrets removed and added in the form through a YAML edit', () => {
      modelServingWizardEdit.findRemoveSecretByIndex(1).click();
      modelServingWizardEdit.findAddSecretButton().click();
      modelServingWizardEdit.findSecretNameByIndex(1).clear().type('added-secret');

      // A YAML edit to an unrelated field re-initializes the form
      modelServingWizardEdit.yaml.findYAMLViewerToggle('YAML').click();
      editYamlResource((resource) => withSpec(resource, { replicas: 2 }), 'replicas: 2');
      modelServingWizardEdit.yaml.findYAMLViewerToggle('Form').click();

      modelServingWizardEdit.findAllSecretNameInputs().should('have.length', 2);
      modelServingWizardEdit.findSecretNameByIndex(0).should('have.value', 'kept-secret');
      modelServingWizardEdit.findSecretNameByIndex(1).should('have.value', 'added-secret');

      modelServingWizardEdit.findNextButton().should('be.enabled').click();
      modelServingWizardEdit.findSubmitButton().click();

      // The kept secret is still the deployment's secret, so it's replaced and not created again.
      // Each request is made twice: a dry run and the real one.
      cy.wait(['@replaceKeptSecret', '@replaceKeptSecret']);
      cy.wait(['@createTokenSecret', '@createTokenSecret']);
      cy.wait(['@deleteRemovedSecret', '@deleteRemovedSecret']);
      cy.get('@replaceKeptSecret.all').should('have.length', 2);
      cy.get('@replaceRemovedSecret.all').should('have.length', 0);
      cy.get<Interception[]>('@createTokenSecret.all').then((interceptions) => {
        expect(interceptions).to.have.length(2);
        interceptions.forEach(({ request }) => {
          expect(request.body.metadata.name).to.equal(tokenSecretName('added-secret'));
        });
      });
      cy.get('@deleteRemovedSecret.all').should('have.length', 2);
      cy.get('@deleteKeptSecret.all').should('have.length', 0);
    });

    it('removes the token secrets when the YAML turns token authentication off and is deployed', () => {
      modelServingWizardEdit.yaml.findYAMLViewerToggle('YAML').click();
      editYamlResource(
        (resource) => withAnnotations(resource, { 'security.opendatahub.io/enable-auth': 'false' }),
        'enable-auth',
      );
      modelServingWizardEdit.findDeployButton().click();

      cy.wait(['@updateLLMInferenceService', '@updateLLMInferenceService']).then(
        (interceptions) => {
          interceptions.forEach(({ request }) => {
            expect(
              request.body.metadata.annotations['security.opendatahub.io/enable-auth'],
            ).to.equal('false');
          });
        },
      );
      // The form still has both secrets, but they don't apply to a deployment without token
      // authentication: they're removed (dry run and the real request), and none is created or
      // replaced
      cy.wait([
        '@deleteKeptSecret',
        '@deleteKeptSecret',
        '@deleteRemovedSecret',
        '@deleteRemovedSecret',
      ]);
      cy.get('@deleteKeptSecret.all').should('have.length', 2);
      cy.get('@deleteRemovedSecret.all').should('have.length', 2);
      cy.get('@createTokenSecret.all').should('have.length', 0);
      cy.get('@replaceKeptSecret.all').should('have.length', 0);
      cy.get('@replaceRemovedSecret.all').should('have.length', 0);
    });

    it('keeps the token secrets when the form turns token authentication off, and the YAML turns it back on and is deployed', () => {
      modelServingWizardEdit.findTokenAuthenticationCheckbox().click();
      modelServingWizardEdit.findTokenAuthenticationCheckbox().should('not.be.checked');

      modelServingWizardEdit.yaml.findYAMLViewerToggle('YAML').click();
      removeEnableAuthAnnotation();
      modelServingWizardEdit.findDeployButton().click();

      cy.wait(['@updateLLMInferenceService', '@updateLLMInferenceService']).then(
        (interceptions) => {
          interceptions.forEach(({ request }) => {
            expect(request.body.metadata.annotations).not.to.have.property(
              'security.opendatahub.io/enable-auth',
            );
          });
        },
      );
      // The form has no secrets left, so the deployment keeps the ones it has: both are replaced
      // (dry run and the real request), and none is removed or created
      cy.wait([
        '@replaceKeptSecret',
        '@replaceKeptSecret',
        '@replaceRemovedSecret',
        '@replaceRemovedSecret',
      ]);
      cy.get('@replaceKeptSecret.all').should('have.length', 2);
      cy.get('@replaceRemovedSecret.all').should('have.length', 2);
      cy.get('@deleteKeptSecret.all').should('have.length', 0);
      cy.get('@deleteRemovedSecret.all').should('have.length', 0);
      cy.get('@createTokenSecret.all').should('have.length', 0);
    });
  });

  describe('editing a deployment without token authentication that the YAML turns on', () => {
    const deploymentName = 'test-llm-inference-service';

    beforeEach(() => {
      enableTokenAuthenticationField();
      cy.interceptK8sList(
        { model: LLMInferenceServiceModel, ns: 'test-project' },
        mockK8sResourceList([
          mockLLMInferenceServiceK8sResource({
            name: deploymentName,
            secretName: 'test-s3-secret',
            additionalAnnotations: { 'security.opendatahub.io/enable-auth': 'false' },
          }),
        ]),
      );
      // The deployment's connection: it has no token secrets
      cy.interceptK8sList(
        { model: SecretModel, ns: 'test-project' },
        mockK8sResourceList([
          mockSecretK8sResource({ name: 'test-s3-secret', displayName: 'test-s3-secret' }),
        ]),
      );

      modelServingGlobal.visit('test-project');
      modelServingGlobal.getModelRow('Test LLM Inference Service').findKebabAction('Edit').click();
      modelServingWizardEdit.findNextButton().should('be.enabled').click();
      modelServingWizardEdit.findNextButton().should('be.enabled').click();
      modelServingWizardEdit.findTokenAuthenticationCheckbox().should('not.be.checked');

      modelServingWizardEdit.yaml.findYAMLViewerToggle('YAML').click();
      removeEnableAuthAnnotation();
    });

    it('starts the form with a default secret', () => {
      modelServingWizardEdit.yaml.findYAMLViewerToggle('Form').click();

      modelServingWizardEdit.findTokenAuthenticationCheckbox().should('be.checked');
      modelServingWizardEdit.findAllSecretNameInputs().should('have.length', 1);
      modelServingWizardEdit.findSecretNameByIndex(0).should('have.value', 'default-name');
    });

    it('creates a default secret when the YAML is deployed', () => {
      // No token authentication resources exist yet
      initMockModelAuthIntercepts({ modelName: deploymentName, getResponse: 404 });
      cy.interceptK8s(
        'PUT',
        { model: LLMInferenceServiceModel, ns: 'test-project', name: deploymentName },
        (req) => {
          req.reply({ statusCode: 200, body: req.body });
        },
      ).as('updateLLMInferenceService');

      modelServingWizardEdit.findDeployButton().click();

      cy.wait(['@updateLLMInferenceService', '@updateLLMInferenceService']);
      // The form still has token authentication off, so the deployment gets what the form would
      // start with: a dry run and the real request
      cy.wait(['@createServiceAccountSecret', '@createServiceAccountSecret']).then(
        (interceptions) => {
          interceptions.forEach(({ request }) => {
            expect(request.body.metadata.name).to.equal(`default-name-${deploymentName}-sa`);
            expect(request.body.metadata.annotations).to.containSubset({
              'openshift.io/display-name': 'default-name',
              'kubernetes.io/service-account.name': `${deploymentName}-sa`,
            });
          });
        },
      );
      cy.get('@createServiceAccount.all').should('have.length', 2);
      cy.get('@createRole.all').should('have.length', 2);
    });
  });

  it('keeps the selected deployment method through a YAML edit', () => {
    // The simple vLLM method is offered with vLLM-on-MaaS
    cy.interceptOdh(
      'GET /api/config',
      mockDashboardConfig({
        disableKServe: false,
        disableLLMd: false,
        deploymentWizardYAMLViewer: true,
        bidirectionalYamlWizardGa: true,
        modelAsService: false,
        vLLMDeploymentOnMaaS: true,
      }),
    );
    setupWizardWithFormData();
    modelServingWizard.selectDeploymentMethodByKey('llm-inference-service-simple-vllm');
    modelServingWizard
      .findDeploymentMethodRadio('llm-inference-service-simple-vllm')
      .should('be.checked');

    modelServingWizard.yaml.findYAMLViewerToggle('YAML').click();
    editYamlResource((resource) => withSpec(resource, { replicas: 2 }), 'replicas: 2');
    modelServingWizard.yaml.findYAMLViewerToggle('Form').click();

    modelServingWizard.findNumReplicasInputField().should('have.value', '2');
    modelServingWizard
      .findDeploymentMethodRadio('llm-inference-service-simple-vllm')
      .should('be.checked');
  });
});
