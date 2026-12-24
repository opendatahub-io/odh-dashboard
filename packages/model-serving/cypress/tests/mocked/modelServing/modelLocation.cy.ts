import type { Interception } from 'cypress/types/net-stubbing';
import YAML from 'js-yaml';
import { mockDashboardConfig } from '@odh-dashboard/k8s-core/__mocks__/mockDashboardConfig';
import { mockDscStatus } from '@odh-dashboard/plugin-core/__mocks__/mockDscStatus';
import { mockK8sResourceList } from '@odh-dashboard/k8s-core/__mocks__/mockK8sResourceList';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import {
  mockCustomSecretK8sResource,
  mockSecretK8sResource,
  mockURISecretK8sResource,
} from '@odh-dashboard/k8s-core/__mocks__/mockSecretK8sResource';
import { mockPVCK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockPVCK8sResource';
import {
  mockConnectionTypeConfigMap,
  mockModelServingFields,
  mockOciConnectionTypeConfigMap,
} from '@odh-dashboard/k8s-core/__mocks__/mockConnectionType';
import {
  mockGlobalScopedHardwareProfiles,
  mockHardwareProfile,
} from '@odh-dashboard/hardware-profiles/__mocks__/mockHardwareProfile';
import { mockStandardModelServingTemplateK8sResources } from '@odh-dashboard/model-serving/__mocks__/mockServingRuntimeTemplateK8sResource';
import { mockInferenceServiceK8sResource } from '@odh-dashboard/model-serving/__mocks__/mockInferenceServiceK8sResource';
import { mockServingRuntimeK8sResource } from '@odh-dashboard/model-serving/__mocks__/mockServingRuntimeK8sResource';
import { mockLLMInferenceServiceK8sResource } from '@odh-dashboard/llmd-serving/__mocks__/mockLLMInferenceServiceK8sResource';
import { ServingRuntimeModelType } from '@odh-dashboard/model-serving/shared/types';
import {
  IdentifierResourceType,
  KnownLabels,
  isGeneratedSecretName,
} from '@odh-dashboard/k8s-core';
import { DataScienceStackComponent } from '@odh-dashboard/plugin-core/areas';
import { initMockModelAuthIntercepts } from '@odh-dashboard/cypress/cypress/utils/modelServingUtils';
import { SecretModel } from '@odh-dashboard/k8s-core/api/models';
import {
  HardwareProfileModel,
  InferenceServiceModel,
  LLMInferenceServiceModel,
  ProjectModel,
  PVCModel,
  ServingRuntimeModel,
  TemplateModel,
} from '@odh-dashboard/cypress/cypress/utils/models';
import {
  modelServingGlobal,
  modelServingWizard,
  modelServingWizardEdit,
} from '@odh-dashboard/cypress/cypress/pages/modelServing';
import {
  ModelLocationSelectOption,
  ModelTypeLabel,
} from '@odh-dashboard/cypress/cypress/utils/modelServingConstants';

const initIntercepts = ({
  modelLocationYaml = false,
}: {
  modelLocationYaml?: boolean;
} = {}) => {
  cy.interceptOdh(
    'GET /api/dsc/status',
    mockDscStatus({
      components: {
        [DataScienceStackComponent.K_SERVE]: { managementState: 'Managed' },
        [DataScienceStackComponent.OGX_OPERATOR]: { managementState: 'Managed' },
      },
    }),
  );
  cy.interceptOdh(
    'GET /api/config',
    mockDashboardConfig({
      disableNIMModelServing: true,
      disableKServe: false,
      disableLLMd: false,
      deploymentWizardYAMLViewer: true,
      bidirectionalYamlWizardGa: modelLocationYaml,
      genAiStudio: true,
    }),
  );
  cy.interceptOdh(
    'GET /api/namespaces/:namespace/:context',
    {
      path: { namespace: 'test-project', context: '*' },
    },
    { applied: true },
  );
  cy.interceptOdh('GET /api/components', null, []);
  cy.interceptOdh('GET /api/connection-types', [
    mockConnectionTypeConfigMap({
      displayName: 'URI - v1',
      name: 'uri-v1',
      category: ['existing-category'],
      fields: [
        {
          type: 'uri',
          name: 'URI',
          envVar: 'URI',
          required: true,
          properties: {},
        },
      ],
    }),
    mockConnectionTypeConfigMap({
      displayName: 'S3',
      name: 's3',
      category: ['existing-category'],
      fields: mockModelServingFields,
    }),
    mockOciConnectionTypeConfigMap(),
  ]).as('getConnectionTypes');

  cy.interceptK8sList(
    { model: HardwareProfileModel, ns: 'opendatahub' },
    mockK8sResourceList([
      mockGlobalScopedHardwareProfiles[0],
      mockGlobalScopedHardwareProfiles[1],
      mockHardwareProfile({
        name: 'nvidia-profile',
        displayName: 'NVIDIA GPU Profile',
        identifiers: [
          {
            displayName: 'CPU',
            identifier: 'cpu',
            minCount: '4',
            maxCount: '8',
            defaultCount: '4',
            resourceType: IdentifierResourceType.CPU,
          },
          {
            displayName: 'Memory',
            identifier: 'memory',
            minCount: '8Gi',
            maxCount: '16Gi',
            defaultCount: '8Gi',
            resourceType: IdentifierResourceType.MEMORY,
          },
          {
            displayName: 'GPU',
            identifier: 'gpu',
            minCount: 1,
            maxCount: 4,
            defaultCount: 1,
            resourceType: IdentifierResourceType.ACCELERATOR,
          },
        ],
      }),
    ]),
  );
  cy.interceptK8sList(
    { model: SecretModel, ns: 'test-project' },
    mockK8sResourceList([
      mockURISecretK8sResource({ namespace: 'test-project' }),
      mockURISecretK8sResource({
        namespace: 'test-project',
        name: 'test-uri-secret-2',
        displayName: 'Test URI Secret 2',
      }),
    ]),
  );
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
  cy.interceptK8sList(PVCModel, mockK8sResourceList([mockPVCK8sResource({})]));
  cy.interceptK8sList(LLMInferenceServiceModel, mockK8sResourceList([]));
  cy.interceptK8sList(InferenceServiceModel, mockK8sResourceList([]));
  cy.interceptK8sList(ServingRuntimeModel, mockK8sResourceList([]));
  cy.interceptK8s('POST', { model: LLMInferenceServiceModel, ns: 'test-project' }, (req) =>
    req.reply({ statusCode: 200, body: req.body }),
  ).as('createLLMInferenceService');

  if (!modelLocationYaml) {
    cy.interceptK8s(
      'POST',
      { model: SecretModel, ns: 'test-project' },
      {
        statusCode: 200,
        body: {
          apiVersion: 'v1',
          kind: 'Secret',
          metadata: { name: 'test-model-token', namespace: 'test-project' },
        },
      },
    ).as('createSecret');
  }
};

/** Initializes the bidirectional YAML editor and a generated connection Secret flow. */
const initModelLocationYamlIntercepts = (modelName: string) => {
  initIntercepts({ modelLocationYaml: true });
  initMockModelAuthIntercepts({ modelName, getResponse: 404 });
  cy.interceptK8s('POST', { model: SecretModel, ns: 'test-project' }, (req) => {
    req.reply({ statusCode: 200, body: req.body });
  }).as('createConnectionSecret');
  cy.intercept('GET', '**/namespaces/test-project/secrets/*', (req) => {
    const name = req.url.split('/secrets/')[1]?.split('?')[0] ?? 'generated-secret';
    req.reply({
      statusCode: 200,
      body: mockSecretK8sResource({ name, namespace: 'test-project' }),
    });
  }).as('getConnectionSecret');
};

type WizardYamlResource = {
  metadata: {
    annotations?: Record<string, string>;
    labels?: Record<string, string>;
  };
  spec: {
    model?: { uri?: string };
    replicas?: number;
  };
};

type WizardWithYaml = { yaml: typeof modelServingWizard.yaml };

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

/** Rewrites the YAML resource and waits for the app to consume the editor update. */
const editYamlResource = (
  wizard: WizardWithYaml,
  update: (resource: WizardYamlResource) => WizardYamlResource,
  expectedText: string,
) => {
  const editor = wizard.yaml.findYAMLCodeEditor();
  editor.getValue().then((current) => {
    const updated = YAML.dump(update(YAML.load(current) as WizardYamlResource), {
      lineWidth: -1,
    });
    expect(updated, 'editor content should change').to.not.equal(current);
    editor.setValue(updated);
    editor.shouldContainTextInModel(expectedText);
  });
};

const expectYamlResource = (
  wizard: WizardWithYaml,
  assert: (resource: WizardYamlResource) => void,
) =>
  wizard.yaml
    .findYAMLCodeEditor()
    .getValue()
    .then((current) => assert(YAML.load(current) as WizardYamlResource));

const YAML_EDIT_MARKER = 'location-yaml-round-trip-123';

/** Makes an unrelated YAML edit, then returns to the form so every field re-initializes. */
const roundTripThroughYaml = (
  wizard: WizardWithYaml,
  inspectOriginalResource?: (resource: WizardYamlResource) => void,
) => {
  wizard.yaml.findYAMLViewerToggle('YAML').click();
  editYamlResource(
    wizard,
    (resource) => {
      inspectOriginalResource?.(resource);
      return withAnnotations(resource, { 'openshift.io/display-name': YAML_EDIT_MARKER });
    },
    YAML_EDIT_MARKER,
  );
  wizard.yaml.findYAMLViewerToggle('Form').click();
};

const openCreateWizard = () => {
  modelServingGlobal.visit('test-project');
  modelServingGlobal.findDeployModelButton().click();
  modelServingWizard.findModelTypeSelectOption(ModelTypeLabel.GENERATIVE).click();
};

const setupDeploymentStep = (modelName: string) => {
  modelServingWizard.findNextButton().should('be.enabled').click();
  modelServingWizard.findModelDeploymentNameInput().type(modelName);
  modelServingWizard.selectDeploymentMethodByKey('llm-inference-service-llmd');
};

const goToModelSourceStep = (wizard: typeof modelServingWizard | typeof modelServingWizardEdit) => {
  wizard.findBackButton().click();
};

const makeS3Secret = (name: string, displayName: string) =>
  mockSecretK8sResource({
    name,
    namespace: 'test-project',
    displayName,
    connectionType: 's3',
    data: {
      AWS_ACCESS_KEY_ID: 'dGVzdC1rZXk=',
      AWS_SECRET_ACCESS_KEY: 'dGVzdC1zZWNyZXQ=',
      AWS_S3_ENDPOINT: 'aHR0cHM6Ly9zMy5hbWF6b25hd3MuY29tLw==',
      AWS_S3_BUCKET: 'dGVzdC1idWNrZXQ=',
      AWS_DEFAULT_REGION: 'dXMtZWFzdC0x',
    },
  });

const makeOCISecret = (name: string, displayName: string) =>
  mockCustomSecretK8sResource({
    name,
    namespace: 'test-project',
    type: 'kubernetes.io/dockerconfigjson',
    annotations: {
      'opendatahub.io/connection-type-protocol': 'oci',
      'opendatahub.io/connection-type-ref': 'oci-v1',
      'openshift.io/display-name': displayName,
    },
    data: {
      '.dockerconfigjson': 'eyJhdXRocyI6IHsidGVzdC5pbyI6IHsiYXV0aCI6ICJibGFoYmxhaGJsYWgifX19Cg==',
      OCI_HOST: 'dGVzdC5pby9vcmdhbml6YXRpb24K',
      ACCESS_TYPE: 'WyJQdWxsIl0=',
    },
  });

const makeURISecret = (name: string, displayName: string) =>
  mockSecretK8sResource({
    name,
    namespace: 'test-project',
    displayName,
    connectionType: 'uri',
    data: {
      URI: 'aHR0cHM6Ly90ZXN0LmlvL29yZ2FuaXphdGlvbi90ZXN0LW1vZGVsOmxhdGVzdA==',
    },
  });

describe('Model location data prefill', () => {
  beforeEach(() => {
    initIntercepts({});
  });

  it('should prefill model location data for saved S3, saved OCI, and saved URI', () => {
    const savedS3Secret = mockSecretK8sResource({
      name: 'saved-s3-secret',
      namespace: 'test-project',
      displayName: 'Saved S3 Secret',
      connectionType: 's3',
      data: {
        AWS_ACCESS_KEY_ID: 'dGVzdC1rZXk=',
        AWS_SECRET_ACCESS_KEY: 'dGVzdC1zZWNyZXQ=',
        AWS_S3_ENDPOINT: 'aHR0cHM6Ly9zMy5hbWF6b25hd3MuY29tLw==',
        AWS_S3_BUCKET: 'dGVzdC1idWNrZXQ=',
        AWS_DEFAULT_REGION: 'dXMtZWFzdC0x',
      },
    });

    const savedOCISecret = mockCustomSecretK8sResource({
      name: 'saved-oci-secret',
      namespace: 'test-project',
      type: 'kubernetes.io/dockerconfigjson',
      annotations: {
        'opendatahub.io/connection-type-protocol': 'oci',
        'opendatahub.io/connection-type-ref': 'oci-v1',
        'openshift.io/display-name': 'Saved OCI Secret',
      },
      data: {
        '.dockerconfigjson': 'eyJhdXRocyI6IHsidGVzdC5pbyI6IHsiYXV0aCI6ICJibGFoYmxhaGJsYWgifX19Cg==',
        OCI_HOST: 'dGVzdC5pby9vcmdhbml6YXRpb24K',
        ACCESS_TYPE: 'WyJQdWxsIl0=',
      },
    });

    const savedURISecret = mockSecretK8sResource({
      name: 'saved-uri-secret',
      namespace: 'test-project',
      displayName: 'Saved URI Secret',
      connectionType: 'uri',
      data: {
        URI: 'aHR0cHM6Ly90ZXN0LmlvL29yZ2FuaXphdGlvbi90ZXN0LW1vZGVsOmxhdGVzdA==',
      },
    });
    const savedURIModel = mockInferenceServiceK8sResource({
      name: 'saved-uri-model',
      displayName: 'Saved URI Model',
      modelType: ServingRuntimeModelType.PREDICTIVE,
      storageUri: 'https://test.io/organization/test-model:latest',
      secretName: 'saved-uri-secret',
    });

    const savedS3Model = mockInferenceServiceK8sResource({
      name: 'saved-s3-model',
      displayName: 'Saved S3 Model',
      secretName: 'saved-s3-secret',
      modelType: ServingRuntimeModelType.PREDICTIVE,
      path: 'path/to/model',
      predictorAnnotations: {
        'opendatahub.io/connection-path': 'test-model/',
      },
    });

    const savedOCIModel = mockInferenceServiceK8sResource({
      name: 'saved-oci-model',
      displayName: 'Saved OCI Model',
      modelType: ServingRuntimeModelType.PREDICTIVE,
      imagePullSecrets: [{ name: 'saved-oci-secret' }],
      storageUri: 'oci://test.io/organization/test-model:latest',
    });

    cy.interceptK8sList(
      { model: SecretModel, ns: 'test-project' },
      mockK8sResourceList([savedS3Secret, savedOCISecret, savedURISecret]),
    );

    cy.interceptK8sList(
      { model: InferenceServiceModel, ns: 'test-project' },
      mockK8sResourceList([savedS3Model, savedOCIModel, savedURIModel]),
    );

    cy.interceptK8sList(
      { model: ServingRuntimeModel, ns: 'test-project' },
      mockK8sResourceList([mockServingRuntimeK8sResource({})]),
    );

    modelServingGlobal.visit('test-project');

    // Saved S3 connection - should prefill 'existing connection', select it, and show model path
    modelServingGlobal.getModelRow('Saved S3 Model').findKebabAction('Edit').click();
    modelServingWizardEdit.findModelLocationSelectOption('Existing connection').should('exist');
    modelServingWizardEdit.findExistingConnectionValue().should('have.value', 'Saved S3 Secret');
    modelServingWizardEdit.findLocationPathInput().should('have.value', 'path/to/model');
    modelServingWizardEdit.findCancelButton().click();
    modelServingWizardEdit.findDiscardButton().click();

    // Saved OCI connection - should prefill existing connection, select it, and show model URI
    modelServingGlobal.getModelRow('Saved OCI Model').findKebabAction('Edit').click();
    modelServingWizardEdit.findModelLocationSelectOption('Existing connection').should('exist');
    modelServingWizardEdit.findExistingConnectionValue().should('have.value', 'Saved OCI Secret');
    modelServingWizardEdit
      .findOCIModelURI()
      .should('have.value', 'test.io/organization/test-model:latest');
    modelServingWizardEdit.findCancelButton().click();
    modelServingWizardEdit.findDiscardButton().click();

    // Saved URI connection - should prefill existing connection
    modelServingGlobal.getModelRow('Saved URI Model').findKebabAction('Edit').click();
    modelServingWizardEdit.findModelLocationSelectOption('Existing connection').should('exist');
    modelServingWizardEdit.findExistingConnectionValue().should('have.value', 'Saved URI Secret');
    modelServingWizardEdit.findCancelButton().click();
    modelServingWizardEdit.findDiscardButton().click();
  });

  it('should prefill model location data for unsaved S3, unsaved OCI, and unsaved URI', () => {
    const unsavedS3Secret = mockSecretK8sResource({
      name: 'secret-12345-unsaved-s3',
      namespace: 'test-project',
      displayName: 'Unsaved S3 Secret',
      connectionType: 's3',
      data: {
        AWS_ACCESS_KEY_ID: 'dW5zYXZlZC1rZXk=',
        AWS_SECRET_ACCESS_KEY: 'dW5zYXZlZC1zZWNyZXQ=',
        AWS_S3_ENDPOINT: 'aHR0cHM6Ly9zMy5hbWF6b25hd3MuY29tLw==',
        AWS_S3_BUCKET: 'dW5zYXZlZC1idWNrZXQ=',
      },
    });
    // Add ownerReferences to make it an unsaved connection
    unsavedS3Secret.metadata.ownerReferences = [
      {
        apiVersion: 'v1',
        kind: 'InferenceService',
        name: 'unsaved-s3-model',
        uid: 'test-uid',
      },
    ];

    const unsavedURISecret = mockSecretK8sResource({
      name: 'secret-12345-unsaved-uri',
      namespace: 'test-project',
      displayName: 'Unsaved URI Secret',
      connectionType: 'uri',
      data: {
        URI: 'aHR0cHM6Ly90ZXN0LmlvL29yZ2FuaXphdGlvbi90ZXN0LW1vZGVsOmxhdGVzdA==',
      },
    });
    // Add ownerReferences to make it an unsaved connection
    unsavedURISecret.metadata.ownerReferences = [
      {
        apiVersion: 'v1',
        kind: 'InferenceService',
        name: 'unsaved-uri-model',
        uid: 'test-uid',
      },
    ];

    const unsavedOCISecret = mockCustomSecretK8sResource({
      name: 'secret-12345-unsaved-oci',
      namespace: 'test-project',
      type: 'kubernetes.io/dockerconfigjson',
      annotations: {
        'opendatahub.io/connection-type-protocol': 'oci',
        'opendatahub.io/connection-type-ref': 'oci-v1',
        'openshift.io/display-name': 'Unsaved OCI Secret',
      },
      data: {
        '.dockerconfigjson': 'eyJhdXRocyI6IHsidGVzdC5pbyI6IHsiYXV0aCI6ICJibGFoYmxhaGJsYWgifX19Cg==',
        OCI_HOST: 'dGVzdC5pby9vcmdhbml6YXRpb24K',
        ACCESS_TYPE: 'WyJQdWxsIl0=',
      },
    });
    // Add ownerReferences to make it an unsaved connection
    unsavedOCISecret.metadata.ownerReferences = [
      {
        apiVersion: 'v1',
        kind: 'InferenceService',
        name: 'unsaved-oci-model',
        uid: 'test-uid',
      },
    ];
    const unsavedURIModel = mockInferenceServiceK8sResource({
      name: 'unsaved-uri-model',
      displayName: 'Unsaved URI Model',
      modelType: ServingRuntimeModelType.PREDICTIVE,
      storageUri: 'https://test.io/organization/test-model:latest',
      secretName: 'secret-12345-unsaved-uri',
    });

    const unsavedOCIModel = mockInferenceServiceK8sResource({
      name: 'unsaved-oci-model',
      displayName: 'Unsaved OCI Model',
      modelType: ServingRuntimeModelType.PREDICTIVE,
      imagePullSecrets: [{ name: 'secret-12345-unsaved-oci' }],
      storageUri: 'oci://test.io/organization/test-model:latest',
    });
    const unsavedS3Model = mockInferenceServiceK8sResource({
      name: 'unsaved-s3-model',
      displayName: 'Unsaved S3 Model',
      secretName: 'secret-12345-unsaved-s3',
      modelType: ServingRuntimeModelType.PREDICTIVE,
      path: 'path/to/model',
    });
    cy.interceptK8sList(
      { model: SecretModel, ns: 'test-project' },
      mockK8sResourceList([unsavedS3Secret, unsavedURISecret, unsavedOCISecret]),
    );
    cy.interceptK8sList(
      { model: InferenceServiceModel, ns: 'test-project' },
      mockK8sResourceList([unsavedS3Model, unsavedURIModel, unsavedOCIModel]),
    );
    cy.interceptK8sList(
      { model: ServingRuntimeModel, ns: 'test-project' },
      mockK8sResourceList([mockServingRuntimeK8sResource({})]),
    );

    modelServingGlobal.visit('test-project');
    // Unsaved S3 connection - should select S3 location type, select it, and prefill all fields
    modelServingGlobal.getModelRow('Unsaved S3 Model').findKebabAction('Edit').click();
    modelServingWizardEdit.findModelLocationSelectOption('S3 object storage').should('exist');
    modelServingWizardEdit.findLocationAccessKeyInput().should('have.value', 'unsaved-key');
    modelServingWizardEdit.findLocationSecretKeyInput().should('have.value', 'unsaved-secret');
    modelServingWizardEdit
      .findLocationEndpointInput()
      .should('have.value', 'https://s3.amazonaws.com/');
    modelServingWizardEdit.findLocationBucketInput().should('have.value', 'unsaved-bucket');
    modelServingWizardEdit.findLocationPathInput().should('have.value', 'path/to/model');
    modelServingWizardEdit.findCancelButton().click();
    modelServingWizardEdit.findDiscardButton().click();

    // Unsaved URI connection - should select URI location type, select it, and prefill all fields
    modelServingGlobal.getModelRow('Unsaved URI Model').findKebabAction('Edit').click();
    modelServingWizardEdit.findModelLocationSelectOption('URI').should('exist');
    modelServingWizardEdit
      .findUrilocationInput()
      .should('have.value', 'https://test.io/organization/test-model:latest');
    modelServingWizardEdit.findCancelButton().click();
    modelServingWizardEdit.findDiscardButton().click();

    // Unsaved OCI connection - should select OCI location type, select it, and prefill all fields
    modelServingGlobal.getModelRow('Unsaved OCI Model').findKebabAction('Edit').click();
    modelServingWizardEdit.findModelLocationSelectOption('OCI compliant registry').should('exist');
    modelServingWizardEdit
      .findOCIModelURI()
      .should('have.value', 'test.io/organization/test-model:latest');
    modelServingWizardEdit.findCancelButton().click();
    modelServingWizardEdit.findDiscardButton().click();
  });

  it('should prefill model location data for saved deleted S3 type, saved deleted OCI type, and saved deleted URI type', () => {
    // Saved OCI secret with a non-existent connection type
    const savedDeletedTypeOCISecret = mockCustomSecretK8sResource({
      name: 'saved-deleted-type-oci-secret',
      namespace: 'test-project',
      type: 'kubernetes.io/dockerconfigjson',
      annotations: {
        'opendatahub.io/connection-type': 'oci-deleted',
        'openshift.io/display-name': 'Saved Deleted Type OCI Secret',
        'opendatahub.io/connection-type-protocol': 'oci',
        'opendatahub.io/connection-type-ref': 'ct-deleted-oci',
      },
      data: {
        '.dockerconfigjson': 'eyJhdXRocyI6IHsidGVzdC5pbyI6IHsiYXV0aCI6ICJibGFoYmxhaGJsYWgifX19Cg==',
        OCI_HOST: 'dGVzdC5pby9vcmdhbml6YXRpb24K',
        ACCESS_TYPE: 'WyJQdWxsIl0=',
        CUSTOM_FIELD: 'Y3VzdG9tLXZhbHVl',
      },
    });
    const savedDeletedTypeURISecret = mockCustomSecretK8sResource({
      name: 'saved-deleted-type-uri-secret',
      namespace: 'test-project',
      annotations: {
        'opendatahub.io/connection-type': 'uri-deleted',
        'openshift.io/display-name': 'Saved Deleted Type URI Secret',
        'opendatahub.io/connection-type-protocol': 'uri',
        'opendatahub.io/connection-type-ref': 'ct-deleted-uri',
      },
      data: {
        URI: 'aHR0cHM6Ly90ZXN0LmlvL29yZ2FuaXphdGlvbi9zYXZlZC1kZWxldGVkLW1vZGVsOmxhdGVzdA==',
        CUSTOM_URI_FIELD: 'Y3VzdG9tLXZhbHVl',
      },
    });
    const savedDeletedTypeS3Secret = mockCustomSecretK8sResource({
      name: 'saved-deleted-type-s3-secret',
      namespace: 'test-project',
      type: 'Opaque',
      labels: {
        [KnownLabels.DATA_CONNECTION_AWS]: 'true',
      },
      annotations: {
        'opendatahub.io/connection-type': 's3',
        'openshift.io/display-name': 'Saved Deleted Type S3 Secret',
        'opendatahub.io/connection-type-protocol': 's3',
        'opendatahub.io/connection-type-ref': 'ct-deleted-s3',
      },
      data: {
        AWS_ACCESS_KEY_ID: 'dGVzdC1rZXk=',
        AWS_SECRET_ACCESS_KEY: 'dGVzdC1zZWNyZXQ=',
        AWS_S3_ENDPOINT: 'aHR0cHM6Ly9zMy5hbWF6b25hd3MuY29tLw==',
        AWS_S3_BUCKET: 'dGVzdC1idWNrZXQ=',
        AWS_DEFAULT_REGION: 'dXMtZWFzdC0x',
      },
    });
    const savedDeletedTypeS3Model = mockInferenceServiceK8sResource({
      name: 'saved-deleted-type-s3-model',
      displayName: 'Saved Deleted Type S3 Model',
      secretName: 'saved-deleted-type-s3-secret',
      modelType: ServingRuntimeModelType.PREDICTIVE,
      path: 'path/to/model',
    });
    const savedDeletedTypeURIModel = mockInferenceServiceK8sResource({
      name: 'saved-deleted-type-uri-model',
      displayName: 'Saved Deleted Type URI Model',
      secretName: 'saved-deleted-type-uri-secret',
      modelType: ServingRuntimeModelType.PREDICTIVE,
      storageUri: 'https://test.io/organization/saved-deleted-model:latest',
    });
    const savedDeletedTypeOCIModel = mockInferenceServiceK8sResource({
      name: 'saved-deleted-type-oci-model',
      displayName: 'Saved Deleted Type OCI Model',
      secretName: 'saved-deleted-type-oci-secret',
      modelType: ServingRuntimeModelType.PREDICTIVE,
      imagePullSecrets: [{ name: 'saved-deleted-type-oci-secret' }],
      storageUri: 'oci://test.io/organization/saved-deleted-model:latest',
    });

    cy.interceptK8sList(
      { model: SecretModel, ns: 'test-project' },
      mockK8sResourceList([
        savedDeletedTypeOCISecret,
        savedDeletedTypeURISecret,
        savedDeletedTypeS3Secret,
      ]),
    );
    cy.interceptK8sList(
      { model: InferenceServiceModel, ns: 'test-project' },
      mockK8sResourceList([
        savedDeletedTypeOCIModel,
        savedDeletedTypeURIModel,
        savedDeletedTypeS3Model,
      ]),
    );
    modelServingGlobal.visit('test-project');

    // Saved OCI connection with non-existent connection type - should select existing connection, select it, and prefill model URI
    modelServingGlobal.getModelRow('Saved Deleted Type OCI Model').findKebabAction('Edit').click();
    modelServingWizardEdit.findModelLocationSelectOption('Existing connection').should('exist');
    modelServingWizardEdit
      .findExistingConnectionValue()
      .should('have.value', 'Saved Deleted Type OCI Secret');
    modelServingWizardEdit
      .findOCIModelURI()
      .should('have.value', 'test.io/organization/saved-deleted-model:latest');
    modelServingWizardEdit.findCancelButton().click();
    modelServingWizardEdit.findDiscardButton().click();

    // Saved URI connection with non-existent connection type - should select existing connection, select it, and prefill model URI
    modelServingGlobal.getModelRow('Saved Deleted Type URI Model').findKebabAction('Edit').click();
    modelServingWizardEdit.findModelLocationSelectOption('Existing connection').should('exist');
    modelServingWizardEdit
      .findExistingConnectionValue()
      .should('have.value', 'Saved Deleted Type URI Secret');
    modelServingWizardEdit.findCancelButton().click();
    modelServingWizardEdit.findDiscardButton().click();

    // Saved S3 connection with non-existent connection type - should select existing connection, select it, and prefill model path
    modelServingGlobal.getModelRow('Saved Deleted Type S3 Model').findKebabAction('Edit').click();
    modelServingWizardEdit.findModelLocationSelectOption('Existing connection').should('exist');
    modelServingWizardEdit
      .findExistingConnectionValue()
      .should('have.value', 'Saved Deleted Type S3 Secret');
    modelServingWizardEdit.findLocationPathInput().should('have.value', 'path/to/model');
    modelServingWizardEdit.findCancelButton().click();
    modelServingWizardEdit.findDiscardButton().click();
  });

  it('should prefill model location data for unsaved deleted S3 type, unsaved deleted OCI type, and unsaved deleted URI type', () => {
    const unsavedDeletedTypeURISecret = mockCustomSecretK8sResource({
      name: 'unsaved-deleted-type-uri-secret',
      namespace: 'test-project',
      annotations: {
        'opendatahub.io/connection-type': 'uri-deleted',
        'openshift.io/display-name': 'Unsaved Deleted Type URI Secret',
        'opendatahub.io/connection-type-protocol': 'uri',
        'opendatahub.io/connection-type-ref': 'ct-deleted-uri',
      },
      data: {
        URI: 'aHR0cHM6Ly90ZXN0LmlvL29yZ2FuaXphdGlvbi91bnNhdmVkLWRlbGV0ZWQtbW9kZWw6bGF0ZXN0',
        CUSTOM_URI_FIELD: 'Y3VzdG9tLXZhbHVl',
      },
    });
    unsavedDeletedTypeURISecret.metadata.ownerReferences = [
      {
        apiVersion: 'v1',
        kind: 'InferenceService',
        name: 'unsaved-deleted-type-uri-model',
        uid: 'test-uid',
      },
    ];
    const unsavedDeletedTypeS3Secret = mockSecretK8sResource({
      name: 'unsaved-deleted-type-s3-secret',
      namespace: 'test-project',
      annotations: {
        'openshift.io/display-name': 'Unsaved Deleted Type S3 Secret',
        'opendatahub.io/connection-type-protocol': 's3',
        'opendatahub.io/connection-type-ref': 'ct-deleted-s3',
      },
      data: {
        AWS_ACCESS_KEY_ID: 'dGVzdC1rZXk=',
        AWS_SECRET_ACCESS_KEY: 'dGVzdC1zZWNyZXQ=',
        AWS_S3_ENDPOINT: 'aHR0cHM6Ly9zMy5hbWF6b25hd3MuY29tLw==',
        AWS_S3_BUCKET: 'dGVzdC1idWNrZXQ=',
        AWS_DEFAULT_REGION: 'dXMtZWFzdC0x',
      },
    });
    unsavedDeletedTypeS3Secret.metadata.ownerReferences = [
      {
        apiVersion: 'v1',
        kind: 'InferenceService',
        name: 'unsaved-deleted-type-s3-model',
        uid: 'test-uid',
      },
    ];
    const unsavedDeletedTypeS3Model = mockInferenceServiceK8sResource({
      name: 'unsaved-deleted-type-s3-model',
      displayName: 'Unsaved Deleted Type S3 Model',
      secretName: 'unsaved-deleted-type-s3-secret',
      modelType: ServingRuntimeModelType.PREDICTIVE,
      path: 'path/to/model',
    });
    const unsavedDeletedTypeURIModel = mockInferenceServiceK8sResource({
      name: 'unsaved-deleted-type-uri-model',
      displayName: 'Unsaved Deleted Type URI Model',
      secretName: 'unsaved-deleted-type-uri-secret',
      modelType: ServingRuntimeModelType.PREDICTIVE,
      storageUri: 'https://test.io/organization/unsaved-deleted-model:latest',
    });
    // OCI secret with non-existent connection type
    const unsavedDeletedTypeOCISecret = mockCustomSecretK8sResource({
      name: 'unsaved-deleted-type-oci-secret',
      namespace: 'test-project',
      type: 'kubernetes.io/dockerconfigjson',
      annotations: {
        'opendatahub.io/connection-type': 'oci-deleted',
        'openshift.io/display-name': 'Unsaved Deleted Type OCI Secret',
        'opendatahub.io/connection-type-protocol': 'oci',
        'opendatahub.io/connection-type-ref': 'oci-deleted',
      },
      data: {
        '.dockerconfigjson': 'eyJhdXRocyI6IHsidGVzdC5pbyI6IHsiYXV0aCI6ICJibGFoYmxhaGJsYWgifX19Cg==',
        OCI_HOST: 'dGVzdC5pby9vcmdhbml6YXRpb24K',
        ACCESS_TYPE: 'WyJQdWxsIl0=',
        // Custom field for testing rendering based on the secret data
        CUSTOM_FIELD: 'Y3VzdG9tLXZhbHVl',
      },
    });

    unsavedDeletedTypeOCISecret.metadata.ownerReferences = [
      {
        apiVersion: 'v1',
        kind: 'InferenceService',
        name: 'unsaved-deleted-type-oci-model',
        uid: 'test-uid',
      },
    ];
    const unsavedDeletedTypeOCIModel = mockInferenceServiceK8sResource({
      name: 'unsaved-deleted-type-oci-model',
      displayName: 'Unsaved Deleted Type OCI Model',
      modelType: ServingRuntimeModelType.PREDICTIVE,
      imagePullSecrets: [{ name: 'unsaved-deleted-type-oci-secret' }],
      storageUri: 'oci://test.io/organization/unsaved-deleted-model:latest',
    });
    cy.interceptK8sList(
      { model: SecretModel, ns: 'test-project' },
      mockK8sResourceList([
        unsavedDeletedTypeOCISecret,
        unsavedDeletedTypeURISecret,
        unsavedDeletedTypeS3Secret,
      ]),
    );
    cy.interceptK8sList(
      { model: InferenceServiceModel, ns: 'test-project' },
      mockK8sResourceList([
        unsavedDeletedTypeOCIModel,
        unsavedDeletedTypeURIModel,
        unsavedDeletedTypeS3Model,
      ]),
    );
    modelServingGlobal.visit('test-project');

    // Unsaved OCI connection with non-existent connection type - should select OCI location type, select it, and prefill fields
    modelServingGlobal
      .getModelRow('Unsaved Deleted Type OCI Model')
      .findKebabAction('Edit')
      .click();
    modelServingWizardEdit.findModelLocationSelectOption('OCI compliant registry').should('exist');
    // Checking the custom field is read from the secret and rendered in the UI
    cy.findByTestId('field CUSTOM_FIELD').should('have.value', 'custom-value');
    // Verify OCI fields are prefilled (connection type should be inferred as OCI compatible)
    modelServingWizardEdit
      .findOCIModelURI()
      .should('have.value', 'test.io/organization/unsaved-deleted-model:latest');
    modelServingWizardEdit.findCancelButton().click();
    modelServingWizardEdit.findDiscardButton().click();

    // Unsaved URI connection with non-existent connection type - should select URI location type, select it, and prefill fields
    modelServingGlobal
      .getModelRow('Unsaved Deleted Type URI Model')
      .findKebabAction('Edit')
      .click();
    modelServingWizardEdit.findModelLocationSelectOption('URI').should('exist');
    modelServingWizardEdit
      .findUrilocationInput()
      .should('have.value', 'https://test.io/organization/unsaved-deleted-model:latest');
    modelServingWizardEdit.findCancelButton().click();
    modelServingWizardEdit.findDiscardButton().click();

    // Unsaved S3 connection with non-existent connection type - should select S3 location type, select it, and prefill fields
    modelServingGlobal.getModelRow('Unsaved Deleted Type S3 Model').findKebabAction('Edit').click();
    modelServingWizardEdit.findModelLocationSelectOption('S3 object storage').should('exist');
    modelServingWizardEdit.findLocationAccessKeyInput().should('have.value', 'test-key');
    modelServingWizardEdit.findLocationSecretKeyInput().should('have.value', 'test-secret');
    modelServingWizardEdit
      .findLocationEndpointInput()
      .should('have.value', 'https://s3.amazonaws.com/');
    modelServingWizardEdit.findLocationBucketInput().should('have.value', 'test-bucket');
    modelServingWizardEdit.findLocationPathInput().should('have.value', 'path/to/model');
    modelServingWizardEdit.findCancelButton().click();
    modelServingWizardEdit.findDiscardButton().click();
  });

  it('should auto-select single connection (OCI) and prefill additional fields on edit', () => {
    const singleOCISecret = mockCustomSecretK8sResource({
      name: 'single-oci-secret',
      namespace: 'test-project',
      type: 'kubernetes.io/dockerconfigjson',
      annotations: {
        'opendatahub.io/connection-type': 'oci',
        'openshift.io/display-name': 'Single OCI Secret',
      },
      data: {
        '.dockerconfigjson': 'eyJhdXRocyI6IHsidGVzdC5pbyI6IHsiYXV0aCI6ICJibGFoYmxhaGJsYWgifX19Cg==',
        OCI_HOST: 'dGVzdC5pby9vcmdhbml6YXRpb24K',
        OCI_MODEL_URI: 'b2NpOi8vdGVzdC5pby9vcmdhbml6YXRpb24vc2luZ2xlLW1vZGVsOmxhdGVzdA==',
        ACCESS_TYPE: 'WyJQdWxsIl0=',
      },
    });

    const singleOCIModel = mockInferenceServiceK8sResource({
      name: 'single-oci-model',
      displayName: 'Single OCI Model',
      secretName: 'single-oci-secret',
      modelType: ServingRuntimeModelType.PREDICTIVE,
      imagePullSecrets: [{ name: 'single-oci-secret' }],
      storageUri: 'oci://test.io/organization/single-model:latest',
    });

    // Only one connection in the project
    cy.interceptK8sList(
      { model: SecretModel, ns: 'test-project' },
      mockK8sResourceList([singleOCISecret]),
    );

    cy.interceptK8sList(
      { model: InferenceServiceModel, ns: 'test-project' },
      mockK8sResourceList([singleOCIModel]),
    );

    cy.interceptK8sList(
      { model: ServingRuntimeModel, ns: 'test-project' },
      mockK8sResourceList([mockServingRuntimeK8sResource({})]),
    );

    modelServingGlobal.visit('test-project');
    modelServingGlobal.getModelRow('Single OCI Model').findKebabAction('Edit').click();

    // Verify existing connection is selected (auto-selected since it's the only one)
    modelServingWizardEdit.findModelLocationSelectOption('Existing connection').should('exist');
    modelServingWizardEdit.findExistingConnectionValue().should('have.value', 'Single OCI Secret');

    // Verify model URI is prefilled
    modelServingWizardEdit
      .findOCIModelURI()
      .should('have.value', 'test.io/organization/single-model:latest');
  });

  it('should auto-select single connection (S3) and prefill additional fields on edit', () => {
    const singleS3Secret = mockSecretK8sResource({
      name: 'single-s3-secret',
      displayName: 'Single S3 Secret',
      namespace: 'test-project',
      connectionType: 's3',
      data: {
        AWS_ACCESS_KEY_ID: 'dGVzdC1rZXk=',
        AWS_SECRET_ACCESS_KEY: 'dGVzdC1zZWNyZXQ=',
        AWS_S3_ENDPOINT: 'aHR0cHM6Ly9zMy5hbWF6b25hd3MuY29tLw==',
        AWS_S3_BUCKET: 'dGVzdC1idWNrZXQ=',
        AWS_DEFAULT_REGION: 'dXMtZWFzdC0x',
      },
    });

    const singleS3Model = mockInferenceServiceK8sResource({
      name: 'single-s3-model',
      displayName: 'Single S3 Model',
      secretName: 'single-s3-secret',
      modelType: ServingRuntimeModelType.PREDICTIVE,
      imagePullSecrets: [{ name: 'single-s3-secret' }],
      storageUri: 's3://test.io/single-model:latest',
      path: 'path/to/model',
    });

    // Only one connection in the project
    cy.interceptK8sList(
      { model: SecretModel, ns: 'test-project' },
      mockK8sResourceList([singleS3Secret]),
    );

    cy.interceptK8sList(
      { model: InferenceServiceModel, ns: 'test-project' },
      mockK8sResourceList([singleS3Model]),
    );

    cy.interceptK8sList(
      { model: ServingRuntimeModel, ns: 'test-project' },
      mockK8sResourceList([mockServingRuntimeK8sResource({})]),
    );

    modelServingGlobal.visit('test-project');
    modelServingGlobal.getModelRow('Single S3 Model').findKebabAction('Edit').click();

    // Verify existing connection is selected (auto-selected since it's the only one)
    modelServingWizardEdit.findModelLocationSelectOption('Existing connection').should('exist');
    modelServingWizardEdit.findExistingConnectionValue().should('have.value', 'Single S3 Secret');

    // Verify model path is prefilled
    modelServingWizardEdit.findLocationPathInput().should('have.value', 'path/to/model');
  });
  it('should auto-select single PVC and prefill additional fields on edit', () => {
    const singlePVC = mockPVCK8sResource({
      name: 'single-pvc',
      namespace: 'test-project',
      displayName: 'Single PVC',
      storageClassName: 'openshift-default-sc',
      annotations: {
        'dashboard.opendatahub.io/model-name': 'single-model',
        'dashboard.opendatahub.io/model-path': 'path/to/model',
      },
    });
    const singlePVCModel = mockInferenceServiceK8sResource({
      name: 'single-pvc-model',
      displayName: 'Single PVC Model',
      secretName: 'single-pvc-secret',
      modelType: ServingRuntimeModelType.PREDICTIVE,
      storageUri: 'pvc://single-pvc/path/to/model',
    });
    cy.interceptK8sList({ model: PVCModel, ns: 'test-project' }, mockK8sResourceList([singlePVC]));
    cy.interceptK8sList(
      { model: InferenceServiceModel, ns: 'test-project' },
      mockK8sResourceList([singlePVCModel]),
    );
    modelServingGlobal.visit('test-project');
    modelServingGlobal.getModelRow('Single PVC').findKebabAction('Edit').click();
    modelServingWizardEdit.findModelLocationSelectOption('Cluster storage').should('exist');
    modelServingWizardEdit.findPVCSelectValue().should('have.value', 'Single PVC');
    modelServingWizardEdit.findLocationPathInput().should('have.value', 'path/to/model');
  });
});

describe('Model location YAML round trips', () => {
  it('keeps an existing S3 connection and path through a YAML edit', () => {
    initModelLocationYamlIntercepts('existing-s3-model');
    const secret = makeS3Secret('existing-s3-secret', 'Existing S3 Secret');
    const model = mockLLMInferenceServiceK8sResource({
      name: 'existing-s3-model',
      displayName: 'Existing S3 Model',
      modelUri: '',
      secretName: 'existing-s3-secret',
      additionalAnnotations: { 'opendatahub.io/connection-path': 'existing-s3/path' },
    });
    cy.interceptK8sList({ model: SecretModel, ns: 'test-project' }, mockK8sResourceList([secret]));
    cy.interceptK8sList(
      { model: LLMInferenceServiceModel, ns: 'test-project' },
      mockK8sResourceList([model]),
    );

    modelServingGlobal.visit('test-project');
    modelServingGlobal.getModelRow('Existing S3 Model').findKebabAction('Edit').click();
    modelServingWizardEdit.findExistingConnectionValue().should('have.value', 'Existing S3 Secret');
    modelServingWizardEdit.findLocationPathInput().should('have.value', 'existing-s3/path');

    roundTripThroughYaml(modelServingWizardEdit);

    modelServingWizardEdit.findExistingConnectionValue().should('have.value', 'Existing S3 Secret');
    modelServingWizardEdit.findLocationPathInput().should('have.value', 'existing-s3/path');
    modelServingWizardEdit.findNextButton().should('be.enabled');
  });

  it('keeps an existing OCI connection and model URI through a YAML edit', () => {
    initModelLocationYamlIntercepts('existing-oci-model');
    const secret = makeOCISecret('existing-oci-secret', 'Existing OCI Secret');
    const model = mockLLMInferenceServiceK8sResource({
      name: 'existing-oci-model',
      displayName: 'Existing OCI Model',
      modelUri: 'oci://test.io/organization/existing-oci-model:latest',
      secretName: 'existing-oci-secret',
    });
    cy.interceptK8sList({ model: SecretModel, ns: 'test-project' }, mockK8sResourceList([secret]));
    cy.interceptK8sList(
      { model: LLMInferenceServiceModel, ns: 'test-project' },
      mockK8sResourceList([model]),
    );

    modelServingGlobal.visit('test-project');
    modelServingGlobal.getModelRow('Existing OCI Model').findKebabAction('Edit').click();
    modelServingWizardEdit
      .findExistingConnectionValue()
      .should('have.value', 'Existing OCI Secret');
    modelServingWizardEdit
      .findOCIModelURI()
      .should('have.value', 'test.io/organization/existing-oci-model:latest');

    roundTripThroughYaml(modelServingWizardEdit);

    modelServingWizardEdit
      .findExistingConnectionValue()
      .should('have.value', 'Existing OCI Secret');
    modelServingWizardEdit
      .findOCIModelURI()
      .should('have.value', 'test.io/organization/existing-oci-model:latest');
    modelServingWizardEdit.findNextButton().should('be.enabled');
  });

  it('keeps an existing URI connection and model URI through a YAML edit', () => {
    initModelLocationYamlIntercepts('existing-uri-model');
    const secret = makeURISecret('existing-uri-secret', 'Existing URI Secret');
    const model = mockLLMInferenceServiceK8sResource({
      name: 'existing-uri-model',
      displayName: 'Existing URI Model',
      modelUri: 'https://test.io/organization/existing-uri-model:latest',
      secretName: 'existing-uri-secret',
    });
    cy.interceptK8sList({ model: SecretModel, ns: 'test-project' }, mockK8sResourceList([secret]));
    cy.interceptK8sList(
      { model: LLMInferenceServiceModel, ns: 'test-project' },
      mockK8sResourceList([model]),
    );

    modelServingGlobal.visit('test-project');
    modelServingGlobal.getModelRow('Existing URI Model').findKebabAction('Edit').click();
    modelServingWizardEdit
      .findExistingConnectionValue()
      .should('have.value', 'Existing URI Secret');

    roundTripThroughYaml(modelServingWizardEdit);

    modelServingWizardEdit
      .findExistingConnectionValue()
      .should('have.value', 'Existing URI Secret');
    modelServingWizardEdit.findNextButton().should('be.enabled');
    modelServingWizardEdit.yaml.findYAMLViewerToggle('YAML').click();
    expectYamlResource(modelServingWizardEdit, (resource) => {
      expect(resource.spec.model?.uri).to.equal(
        'https://test.io/organization/existing-uri-model:latest',
      );
      expect(resource.metadata.annotations).to.containSubset({
        'opendatahub.io/connections': 'existing-uri-secret',
        'openshift.io/display-name': YAML_EDIT_MARKER,
      });
    });
  });

  it('keeps an existing hidden generated S3 connection through a YAML edit', () => {
    initModelLocationYamlIntercepts('existing-hidden-s3-model');
    const hiddenSecret = makeS3Secret('secret-abc123', 'Hidden S3 Secret');
    hiddenSecret.metadata.ownerReferences = [
      {
        apiVersion: 'serving.kserve.io/v1alpha2',
        kind: 'LLMInferenceService',
        name: 'existing-hidden-s3-model',
        uid: 'existing-hidden-s3-uid',
      },
    ];
    const model = mockLLMInferenceServiceK8sResource({
      name: 'existing-hidden-s3-model',
      displayName: 'Existing Hidden S3 Model',
      modelUri: '',
      secretName: 'secret-abc123',
      additionalAnnotations: { 'opendatahub.io/connection-path': 'hidden-s3/path' },
    });

    cy.interceptK8sList(
      { model: SecretModel, ns: 'test-project' },
      mockK8sResourceList([hiddenSecret]),
    );
    cy.interceptK8sList(
      { model: LLMInferenceServiceModel, ns: 'test-project' },
      mockK8sResourceList([model]),
    );

    modelServingGlobal.visit('test-project');
    modelServingGlobal.getModelRow('Existing Hidden S3 Model').findKebabAction('Edit').click();

    modelServingWizardEdit
      .findModelLocationSelect()
      .should('contain.text', ModelLocationSelectOption.S3);
    modelServingWizardEdit.findLocationAccessKeyInput().should('have.value', 'test-key');
    modelServingWizardEdit.findLocationSecretKeyInput().should('have.value', 'test-secret');
    modelServingWizardEdit.findSaveConnectionCheckbox().should('not.be.checked');
    modelServingWizardEdit.findLocationPathInput().should('have.value', 'hidden-s3/path');

    roundTripThroughYaml(modelServingWizardEdit, (resource) => {
      expect(resource.metadata.annotations).to.containSubset({
        'opendatahub.io/connections': 'secret-abc123',
      });
    });

    modelServingWizardEdit
      .findModelLocationSelect()
      .should('contain.text', ModelLocationSelectOption.S3);
    modelServingWizardEdit.findLocationAccessKeyInput().should('have.value', 'test-key');
    modelServingWizardEdit.findLocationSecretKeyInput().should('have.value', 'test-secret');
    modelServingWizardEdit.findSaveConnectionCheckbox().should('not.be.checked');
    modelServingWizardEdit.findLocationPathInput().should('have.value', 'hidden-s3/path');
  });

  it('keeps an existing hidden generated URI connection through a YAML edit', () => {
    initModelLocationYamlIntercepts('existing-hidden-uri-model');
    const hiddenSecret = makeURISecret('secret-abc123', 'Hidden URI Secret');
    hiddenSecret.metadata.ownerReferences = [
      {
        apiVersion: 'serving.kserve.io/v1alpha2',
        kind: 'LLMInferenceService',
        name: 'existing-hidden-uri-model',
        uid: 'existing-hidden-uri-uid',
      },
    ];
    const model = mockLLMInferenceServiceK8sResource({
      name: 'existing-hidden-uri-model',
      displayName: 'Existing Hidden URI Model',
      modelUri: '',
      secretName: 'secret-abc123',
    });

    cy.interceptK8sList(
      { model: SecretModel, ns: 'test-project' },
      mockK8sResourceList([hiddenSecret]),
    );
    cy.interceptK8sList(
      { model: LLMInferenceServiceModel, ns: 'test-project' },
      mockK8sResourceList([model]),
    );

    modelServingGlobal.visit('test-project');
    modelServingGlobal.getModelRow('Existing Hidden URI Model').findKebabAction('Edit').click();

    modelServingWizardEdit
      .findModelLocationSelect()
      .should('contain.text', ModelLocationSelectOption.URI);
    modelServingWizardEdit.findSaveConnectionCheckbox().should('not.be.checked');
    modelServingWizardEdit
      .findUrilocationInput()
      .should('have.value', 'https://test.io/organization/test-model:latest');

    roundTripThroughYaml(modelServingWizardEdit, (resource) => {
      expect(resource.metadata.annotations).to.containSubset({
        'opendatahub.io/connections': 'secret-abc123',
      });
    });

    modelServingWizardEdit
      .findModelLocationSelect()
      .should('contain.text', ModelLocationSelectOption.URI);
    modelServingWizardEdit.findSaveConnectionCheckbox().should('not.be.checked');
    modelServingWizardEdit
      .findUrilocationInput()
      .should('have.value', 'https://test.io/organization/test-model:latest');
  });

  it('keeps an existing hidden generated OCI connection through a YAML edit', () => {
    initModelLocationYamlIntercepts('existing-hidden-oci-model');
    const hiddenSecret = makeOCISecret('secret-abc123', 'Hidden OCI Secret');
    hiddenSecret.metadata.ownerReferences = [
      {
        apiVersion: 'serving.kserve.io/v1alpha2',
        kind: 'LLMInferenceService',
        name: 'existing-hidden-oci-model',
        uid: 'existing-hidden-oci-uid',
      },
    ];
    const model = mockLLMInferenceServiceK8sResource({
      name: 'existing-hidden-oci-model',
      displayName: 'Existing Hidden OCI Model',
      modelUri: 'oci://test.io/organization/existing-oci-model:latest',
      secretName: 'secret-abc123',
    });

    cy.interceptK8sList(
      { model: SecretModel, ns: 'test-project' },
      mockK8sResourceList([hiddenSecret]),
    );
    cy.interceptK8sList(
      { model: LLMInferenceServiceModel, ns: 'test-project' },
      mockK8sResourceList([model]),
    );

    modelServingGlobal.visit('test-project');
    modelServingGlobal.getModelRow('Existing Hidden OCI Model').findKebabAction('Edit').click();

    modelServingWizardEdit
      .findModelLocationSelect()
      .should('contain.text', ModelLocationSelectOption.OCI);
    modelServingWizardEdit.findSaveConnectionCheckbox().should('not.be.checked');
    modelServingWizardEdit
      .findDockerConfigJsonTextInput()
      .should('contain.text', '{"auths": {"test.io": {"auth": "blahblahblah"}}}');
    modelServingWizardEdit.findBaseURL().should('contain.value', 'test.io/organization');
    modelServingWizardEdit
      .findOCIModelURI()
      .should('contain.value', 'test.io/organization/existing-oci-model:latest');

    roundTripThroughYaml(modelServingWizardEdit, (resource) => {
      expect(resource.metadata.annotations).to.containSubset({
        'opendatahub.io/connections': 'secret-abc123',
      });
    });

    modelServingWizardEdit
      .findModelLocationSelect()
      .should('contain.text', ModelLocationSelectOption.OCI);
    modelServingWizardEdit.findSaveConnectionCheckbox().should('not.be.checked');
    modelServingWizardEdit
      .findDockerConfigJsonTextInput()
      .should('contain.text', '{"auths": {"test.io": {"auth": "blahblahblah"}}}');
    modelServingWizardEdit.findBaseURL().should('contain.value', 'test.io/organization');
    modelServingWizardEdit
      .findOCIModelURI()
      .should('contain.value', 'test.io/organization/existing-oci-model:latest');
  });

  it('keeps saved and unsaved new S3 connections through YAML edits and deploys the unsaved Secret', () => {
    initModelLocationYamlIntercepts('unsaved-s3-model');

    // Saved S3 connection
    openCreateWizard();
    modelServingWizard.findModelLocationSelectOption(ModelLocationSelectOption.S3).click();
    modelServingWizard.findLocationAccessKeyInput().type('saved-key');
    modelServingWizard.findLocationSecretKeyInput().type('saved-secret');
    modelServingWizard.findLocationEndpointInput().type('https://s3.amazonaws.com/');
    modelServingWizard.findLocationBucketInput().type('saved-bucket');
    modelServingWizard.findLocationPathInput().type('saved-s3/path');
    modelServingWizard.findSaveConnectionInput().type('saved-s3-secret');
    setupDeploymentStep('saved-s3-model');

    roundTripThroughYaml(modelServingWizard);
    goToModelSourceStep(modelServingWizard);

    modelServingWizard
      .findModelLocationSelect()
      .should('contain.text', ModelLocationSelectOption.S3);
    modelServingWizard.findLocationAccessKeyInput().should('have.value', 'saved-key');
    modelServingWizard.findLocationSecretKeyInput().should('have.value', 'saved-secret');
    modelServingWizard
      .findLocationEndpointInput()
      .should('have.value', 'https://s3.amazonaws.com/');
    modelServingWizard.findLocationBucketInput().should('have.value', 'saved-bucket');
    modelServingWizard.findLocationPathInput().should('have.value', 'saved-s3/path');
    modelServingWizard.findSaveConnectionCheckbox().should('be.checked');
    modelServingWizard.findSaveConnectionInput().should('have.value', 'saved-s3-secret');
    modelServingWizard.findCancelButton().click();
    modelServingWizard.findDiscardButton().click();

    // Unsaved S3 connection
    openCreateWizard();
    modelServingWizard.findModelLocationSelectOption(ModelLocationSelectOption.S3).click();
    modelServingWizard.findLocationAccessKeyInput().type('unsaved-key');
    modelServingWizard.findLocationSecretKeyInput().type('unsaved-secret');
    modelServingWizard.findLocationEndpointInput().type('https://s3.amazonaws.com/');
    modelServingWizard.findLocationBucketInput().type('unsaved-bucket');
    modelServingWizard.findLocationPathInput().type('unsaved-s3/path');
    modelServingWizard.findSaveConnectionCheckbox().click();
    modelServingWizard.findSaveConnectionCheckbox().should('not.be.checked');
    setupDeploymentStep('unsaved-s3-model');

    let reservedSecretName = '';
    roundTripThroughYaml(modelServingWizard, (resource) => {
      reservedSecretName = resource.metadata.annotations?.['opendatahub.io/connections'] ?? '';
      expect(reservedSecretName).to.satisfy(isGeneratedSecretName);
    });
    goToModelSourceStep(modelServingWizard);

    modelServingWizard
      .findModelLocationSelect()
      .should('contain.text', ModelLocationSelectOption.S3);
    modelServingWizard.findLocationAccessKeyInput().should('have.value', 'unsaved-key');
    modelServingWizard.findLocationSecretKeyInput().should('have.value', 'unsaved-secret');
    modelServingWizard
      .findLocationEndpointInput()
      .should('have.value', 'https://s3.amazonaws.com/');
    modelServingWizard.findLocationBucketInput().should('have.value', 'unsaved-bucket');
    modelServingWizard.findLocationPathInput().should('have.value', 'unsaved-s3/path');
    modelServingWizard.findSaveConnectionCheckbox().should('not.be.checked');
    modelServingWizard.findNextButton().should('be.enabled').click();

    modelServingWizard.findNextButton().should('be.enabled').click();
    modelServingWizard.findNextButton().should('be.enabled').click();
    modelServingWizard.findSubmitButton().should('be.enabled').click();

    cy.wait(['@createLLMInferenceService', '@createLLMInferenceService']).then(
      ([dryRunModel, actualModel]) => {
        expect(dryRunModel.request.url).to.include('?dryRun=All');
        expect(actualModel.request.url).not.to.include('?dryRun=All');

        cy.get<Interception[]>('@createConnectionSecret.all').then((allSecretRequests) => {
          const connectionSecretRequests = allSecretRequests.filter(
            ({ request }) =>
              !!request.body?.metadata?.annotations?.['opendatahub.io/connection-type-protocol'],
          );
          expect(connectionSecretRequests).to.have.length(2);
          const [dryRunSecret, actualSecret] = connectionSecretRequests;
          expect(dryRunSecret.request.url).to.include('?dryRun=All');
          expect(actualSecret.request.url).not.to.include('?dryRun=All');
          const generatedSecretName = actualSecret.request.body.metadata.name;
          expect(generatedSecretName).to.equal(reservedSecretName);
          expect(actualSecret.request.body.metadata.annotations).to.containSubset({
            'opendatahub.io/connection-hidden': 'true',
          });
          expect(actualModel.request.body.metadata.annotations).to.containSubset({
            'opendatahub.io/connections': generatedSecretName,
            'opendatahub.io/connection-path': 'unsaved-s3/path',
          });
        });
      },
    );
  });

  it('keeps saved and unsaved new URI connections through YAML edits', () => {
    initModelLocationYamlIntercepts('uri-model');

    // Saved URI connection
    openCreateWizard();
    modelServingWizard.findModelLocationSelectOption(ModelLocationSelectOption.URI).click();
    modelServingWizard.findUrilocationInput().type('https://test.io/saved-uri-model:latest');
    modelServingWizard.findSaveConnectionInput().type('saved-uri-secret');
    setupDeploymentStep('saved-uri-model');

    roundTripThroughYaml(modelServingWizard);
    goToModelSourceStep(modelServingWizard);

    modelServingWizard
      .findModelLocationSelect()
      .should('contain.text', ModelLocationSelectOption.URI);
    modelServingWizard
      .findUrilocationInput()
      .should('have.value', 'https://test.io/saved-uri-model:latest');
    modelServingWizard.findSaveConnectionCheckbox().should('be.checked');
    modelServingWizard.findSaveConnectionInput().should('have.value', 'saved-uri-secret');
    modelServingWizard.findCancelButton().click();
    modelServingWizard.findDiscardButton().click();

    // Unsaved URI connection
    openCreateWizard();
    modelServingWizard.findModelLocationSelectOption(ModelLocationSelectOption.URI).click();
    modelServingWizard.findUrilocationInput().type('https://test.io/unsaved-uri-model:latest');
    modelServingWizard.findSaveConnectionCheckbox().click();
    modelServingWizard.findSaveConnectionCheckbox().should('not.be.checked');
    setupDeploymentStep('unsaved-uri-model');

    roundTripThroughYaml(modelServingWizard, (resource) => {
      expect(resource.metadata.annotations?.['opendatahub.io/connections']).to.satisfy(
        isGeneratedSecretName,
      );
    });
    goToModelSourceStep(modelServingWizard);

    modelServingWizard
      .findModelLocationSelect()
      .should('contain.text', ModelLocationSelectOption.URI);
    modelServingWizard
      .findUrilocationInput()
      .should('have.value', 'https://test.io/unsaved-uri-model:latest');
    modelServingWizard.findSaveConnectionCheckbox().should('not.be.checked');
    modelServingWizard.findNextButton().should('be.enabled');
  });

  it('keeps saved and unsaved new OCI connections through YAML edits', () => {
    initModelLocationYamlIntercepts('oci-model');

    const fillOCIFields = () => {
      modelServingWizard.findDockerConfigJsonTextInput().clear().type('{}');
      modelServingWizard.findBaseURL().type('test.io/organization');
      modelServingWizard.findOCIModelURI().type('test.io/organization/oci-model:latest');
    };

    // Saved OCI connection
    openCreateWizard();
    modelServingWizard.findModelLocationSelectOption(ModelLocationSelectOption.OCI).click();
    fillOCIFields();
    modelServingWizard.findSaveConnectionInput().type('saved-oci-secret');
    setupDeploymentStep('saved-oci-model');

    roundTripThroughYaml(modelServingWizard);
    goToModelSourceStep(modelServingWizard);

    modelServingWizard
      .findModelLocationSelect()
      .should('contain.text', ModelLocationSelectOption.OCI);
    modelServingWizard.findDockerConfigJsonTextInput().should('have.value', '{}');
    modelServingWizard.findBaseURL().should('have.value', 'test.io/organization');
    modelServingWizard
      .findOCIModelURI()
      .should('have.value', 'test.io/organization/oci-model:latest');
    modelServingWizard.findSaveConnectionCheckbox().should('be.checked');
    modelServingWizard.findSaveConnectionInput().should('have.value', 'saved-oci-secret');
    modelServingWizard.findCancelButton().click();
    modelServingWizard.findDiscardButton().click();

    // Unsaved OCI connection
    openCreateWizard();
    modelServingWizard.findModelLocationSelectOption(ModelLocationSelectOption.OCI).click();
    fillOCIFields();
    modelServingWizard.findSaveConnectionCheckbox().click();
    modelServingWizard.findSaveConnectionCheckbox().should('not.be.checked');
    setupDeploymentStep('unsaved-oci-model');

    roundTripThroughYaml(modelServingWizard, (resource) => {
      expect(resource.metadata.annotations?.['opendatahub.io/connections']).to.satisfy(
        isGeneratedSecretName,
      );
    });
    goToModelSourceStep(modelServingWizard);

    modelServingWizard
      .findModelLocationSelect()
      .should('contain.text', ModelLocationSelectOption.OCI);
    modelServingWizard.findDockerConfigJsonTextInput().should('have.value', '{}');
    modelServingWizard.findBaseURL().should('have.value', 'test.io/organization');
    modelServingWizard
      .findOCIModelURI()
      .should('have.value', 'test.io/organization/oci-model:latest');
    modelServingWizard.findSaveConnectionCheckbox().should('not.be.checked');
    modelServingWizard.findNextButton().should('be.enabled');
  });

  it('keeps a PVC selection and path through a YAML edit', () => {
    initModelLocationYamlIntercepts('pvc-model');
    openCreateWizard();
    modelServingWizard.findModelLocationSelectOption(ModelLocationSelectOption.PVC).click();
    modelServingWizard.findPVCSelectValue().should('have.value', 'Test Storage');
    modelServingWizard.findLocationPathInput().clear().type('pvc-round-trip/path');
    setupDeploymentStep('pvc-model');

    roundTripThroughYaml(modelServingWizard);
    goToModelSourceStep(modelServingWizard);

    modelServingWizard
      .findModelLocationSelect()
      .should('contain.text', ModelLocationSelectOption.PVC);
    modelServingWizard.findPVCSelectValue().should('have.value', 'Test Storage');
    modelServingWizard.findPVCPathPrefix().should('contain.text', 'pvc://test-storage/');
    modelServingWizard.findLocationPathInput().should('have.value', 'pvc-round-trip/path');
    modelServingWizard.findNextButton().should('be.enabled');

    modelServingWizard.yaml.findYAMLViewerToggle('YAML').click();
    expectYamlResource(modelServingWizard, (resource) => {
      expect(resource.spec.model?.uri).to.equal('pvc://test-storage/pvc-round-trip/path');
      expect(resource.metadata.annotations).to.containSubset({
        'openshift.io/display-name': YAML_EDIT_MARKER,
      });
    });
  });
});
