import { testHook } from '@odh-dashboard/jest-config/hooks';
import {
  KnownLabels,
  parseConnectionSecretValues,
  S3ConnectionTypeKeys,
  URIConnectionTypeKeys,
} from '@odh-dashboard/k8s-core';
import type { ContainerResources, PodSpec } from '@odh-dashboard/k8s-core';
import { mockConnectionTypeConfigMapObj } from '@odh-dashboard/k8s-core/__mocks__/mockConnectionType';
import { useDashboardNamespace } from '@odh-dashboard/plugin-core';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import type {
  HardwareProfileBinding,
  HardwareProfileConfig,
} from '@odh-dashboard/hardware-profiles/shared';
import { useHardwareProfileConfig } from '@odh-dashboard/hardware-profiles/shared/useHardwareProfileConfig';
import { useResourceClaimTemplateNames } from '@odh-dashboard/hardware-profiles/shared/useResourceClaimTemplateNames';
import { mockHardwareProfile } from '@odh-dashboard/hardware-profiles/__mocks__/mockHardwareProfile';
import { useHardwareProfilesByFeatureVisibility } from '@odh-dashboard/hardware-profiles/pages/useHardwareProfilesByFeatureVisibility';
import {
  ModelLocationType,
  type WizardFormData,
} from '@odh-dashboard/model-serving/shared/types/form-data';
import { mockLLMInferenceServiceK8sResource } from '../../__mocks__/mockLLMInferenceServiceK8sResource';
import {
  createLLMInferenceService,
  updateLLMInferenceService,
} from '../../api/LLMInferenceService';
import { resolveHfTokenSecretName } from '../../hfTokenSecret';
import type { LLMdDeployment, LLMInferenceServiceKind } from '../../types';
import { assembleLLMdDeployment, deployLLMdDeployment } from '../deploy';
import { extractHardwareProfileConfig } from '../hardware';
import { applyModelLocation } from '../model';

jest.mock('@odh-dashboard/plugin-core', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core'),
  useDashboardNamespace: jest.fn(),
}));
jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core/areas'),
  useIsAreaAvailable: jest.fn(),
}));
jest.mock('@odh-dashboard/hardware-profiles/pages/useHardwareProfilesByFeatureVisibility');
jest.mock('@odh-dashboard/hardware-profiles/shared/useResourceClaimTemplateNames', () => ({
  useResourceClaimTemplateNames: jest.fn(),
}));
jest.mock('../../api/LLMInferenceService');
jest.mock('../../hfTokenSecret', () => ({
  ...jest.requireActual('../../hfTokenSecret'),
  resolveHfTokenSecretName: jest.fn(),
}));

const mockUseDashboardNamespace = jest.mocked(useDashboardNamespace);
const mockUseIsAreaAvailable = jest.mocked(useIsAreaAvailable);
const mockUseHardwareProfiles = jest.mocked(useHardwareProfilesByFeatureVisibility);
const mockUseResourceClaimTemplateNames = jest.mocked(useResourceClaimTemplateNames);

const resourceClaims: PodSpec['resourceClaims'] = [
  { name: 'hwp-dra', resourceClaimTemplateName: 'single-gpu' },
];

const draResources: ContainerResources = {
  requests: { cpu: '1', memory: '2Gi' },
  limits: { cpu: '1', memory: '2Gi' },
  claims: [{ name: 'hwp-dra' }],
};

const draHardwareProfileConfig = (namespace = 'opendatahub'): HardwareProfileConfig => ({
  selectedProfile: mockHardwareProfile({
    name: 'dra-profile',
    namespace,
    resourceVersion: '2000',
    dra: { resourceClaimTemplateName: 'single-gpu' },
  }),
  useExistingSettings: false,
  resources: draResources,
});

const wizardData = (
  hardwareProfile: HardwareProfileConfig,
  existingBinding?: HardwareProfileBinding,
) =>
  ({
    state: {
      project: { projectName: 'test-project' },
      k8sNameDesc: {
        data: {
          name: 'Test LLM Inference Service',
          description: '',
          k8sName: { value: 'test-llm-inference-service' },
        },
      },
      hardwareProfileConfig: { formData: hardwareProfile, existingBinding },
      modelLocationData: {
        data: { type: ModelLocationType.NEW, fieldValues: {}, additionalFields: {} },
      },
      createConnectionData: { data: {} },
      numReplicas: { data: 1 },
      runtimeArgs: { data: undefined },
      environmentVariables: { data: undefined },
      modelAvailability: { data: undefined },
      tokenAuthentication: { data: [] },
      huggingFaceApiKey: { data: undefined },
      modelServer: { data: undefined },
      deploymentMethod: undefined,
    },
  } as unknown as WizardFormData);

const existingDRADeployment = (annotations: Record<string, string>): LLMdDeployment => {
  const model: LLMInferenceServiceKind = mockLLMInferenceServiceK8sResource({
    additionalAnnotations: annotations,
    resourceClaims,
  });
  if (model.spec.template?.containers?.[0]) {
    model.spec.template.containers[0].resources = draResources;
  }
  return { modelServingPlatformId: 'llmd-serving', model };
};

describe('deployLLMdDeployment', () => {
  const stateWithExistingConnection = (fields: string[]) => {
    const { state } = wizardData(draHardwareProfileConfig());
    state.modelLocationData.data = {
      type: ModelLocationType.EXISTING,
      connection: 'model-connection',
      connectionTypeObject: mockConnectionTypeConfigMapObj({
        fields: fields.map((envVar) => ({
          type: 'short-text',
          name: envVar,
          envVar,
          required: true,
          properties: {},
        })),
      }),
      fieldValues: {},
      additionalFields: {},
    };
    return state;
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it.each([
    [ModelLocationType.NEW, 'https://user:example@models.test/model'],
    [ModelLocationType.EXISTING, 'https://models.test/model?signature=example'],
    [ModelLocationType.EXISTING, 'https://models.test/model#token=example'],
  ])(
    'should reject an unsafe URI from a %s connection before writing the deployment',
    async (type, uri) => {
      const state = stateWithExistingConnection(URIConnectionTypeKeys);
      const location = {
        type,
        connection: 'model-connection',
        connectionTypeObject: state.modelLocationData.data?.connectionTypeObject,
        additionalFields: {},
        fieldValues:
          type === ModelLocationType.NEW
            ? { URI: uri }
            : parseConnectionSecretValues({
                apiVersion: 'v1',
                kind: 'Secret',
                metadata: {
                  name: 'model-connection',
                  namespace: 'test-project',
                  annotations: {},
                  labels: { [KnownLabels.DASHBOARD_RESOURCE]: 'true' },
                },
                data: { URI: btoa(uri) },
              }),
      };
      state.modelLocationData.data = location;
      const model = applyModelLocation(
        mockLLMInferenceServiceK8sResource({ modelUri: '' }),
        location,
      );

      await expect(
        deployLLMdDeployment(state, {}, 'test-project', undefined, model),
      ).rejects.toThrow('Use a model URI without credentials');
      expect(createLLMInferenceService).not.toHaveBeenCalled();
    },
  );

  it('should allow a credential-free Hugging Face URI from a connection', async () => {
    const state = stateWithExistingConnection(URIConnectionTypeKeys);
    const model = mockLLMInferenceServiceK8sResource({ modelUri: 'hf://facebook/opt-125m' });
    jest.mocked(createLLMInferenceService).mockResolvedValue(model);

    await expect(
      deployLLMdDeployment(state, {}, 'test-project', undefined, model),
    ).resolves.toMatchObject({ model });
  });

  it('should allow unrelated edits to a deployment with an unchanged legacy URI', async () => {
    const state = stateWithExistingConnection(URIConnectionTypeKeys);
    const model = mockLLMInferenceServiceK8sResource({
      modelUri: 'https://models.test/model?legacy=example',
    });
    const existingDeployment = { modelServingPlatformId: 'llmd-serving', model };
    jest.mocked(updateLLMInferenceService).mockResolvedValue(model);

    await expect(
      deployLLMdDeployment(state, {}, 'test-project', existingDeployment, model),
    ).resolves.toMatchObject({ model });
  });

  it.each([
    [URIConnectionTypeKeys, 'The selected connection has no model URI'],
    [S3ConnectionTypeKeys, 'The selected S3 location requires a bucket and model path'],
    [
      [...S3ConnectionTypeKeys, ...URIConnectionTypeKeys],
      'The selected S3 location requires a bucket and model path',
    ],
  ])(
    'rejects a missing model URI for %j before accessing credentials or updating',
    async (fields, message) => {
      const state = stateWithExistingConnection(fields);
      const existingDeployment = {
        modelServingPlatformId: 'llmd-serving',
        model: mockLLMInferenceServiceK8sResource({ modelUri: 'hf://original/model' }),
      };
      const model = mockLLMInferenceServiceK8sResource({ modelUri: '' });

      await expect(
        deployLLMdDeployment(state, {}, 'test-project', existingDeployment, model),
      ).rejects.toThrow(message);
      expect(resolveHfTokenSecretName).not.toHaveBeenCalled();
      expect(updateLLMInferenceService).not.toHaveBeenCalled();
    },
  );

  it('allows annotation-based S3 creation from an existing connection that also supports URI', async () => {
    const state = stateWithExistingConnection([...S3ConnectionTypeKeys, ...URIConnectionTypeKeys]);
    const model = mockLLMInferenceServiceK8sResource({
      isExistingResource: false,
      modelUri: '',
      additionalAnnotations: { 'opendatahub.io/connection-path': 'model' },
    });
    jest.mocked(createLLMInferenceService).mockResolvedValue(model);

    await expect(
      deployLLMdDeployment(state, {}, 'test-project', undefined, model, undefined, undefined, true),
    ).resolves.toMatchObject({ model });
    expect(createLLMInferenceService).toHaveBeenCalledWith(model, { dryRun: true });
  });

  it('passes an existing S3 model URI through to the dry-run update', async () => {
    const state = stateWithExistingConnection(S3ConnectionTypeKeys);
    const model = mockLLMInferenceServiceK8sResource({ modelUri: 's3://bucket/model' });
    const existingDeployment = { modelServingPlatformId: 'llmd-serving', model };
    jest.mocked(updateLLMInferenceService).mockResolvedValue(model);

    await expect(
      deployLLMdDeployment(
        state,
        {},
        'test-project',
        existingDeployment,
        model,
        undefined,
        undefined,
        true,
      ),
    ).resolves.toEqual(existingDeployment);
    expect(updateLLMInferenceService).toHaveBeenCalledWith(model, { dryRun: true });
  });
});

describe('assembleLLMdDeployment', () => {
  it('should keep the resource claims and the resource version when the same DRA hardware profile stays selected', () => {
    const existingDeployment = existingDRADeployment({
      'opendatahub.io/hardware-profile-name': 'dra-profile',
      'opendatahub.io/hardware-profile-namespace': 'opendatahub',
      'opendatahub.io/hardware-profile-resource-version': '1000',
    });

    const { model } = assembleLLMdDeployment(
      wizardData(draHardwareProfileConfig()),
      existingDeployment,
    );

    expect(model.metadata.annotations).toMatchObject({
      'opendatahub.io/hardware-profile-name': 'dra-profile',
      'opendatahub.io/hardware-profile-namespace': 'opendatahub',
      'opendatahub.io/hardware-profile-resource-version': '1000',
    });
    expect(model.spec.template?.resourceClaims).toStrictEqual(resourceClaims);
    expect(model.spec.template?.containers?.[0].resources?.claims).toStrictEqual(
      draResources.claims,
    );
  });

  it('should write the resource version and keep the resource claims when a DRA hardware profile is newly selected', () => {
    const existingDeployment = existingDRADeployment({
      'opendatahub.io/hardware-profile-resource-version': '1000',
    });

    const { model } = assembleLLMdDeployment(
      wizardData(draHardwareProfileConfig()),
      existingDeployment,
    );

    expect(model.metadata.annotations).toMatchObject({
      'opendatahub.io/hardware-profile-name': 'dra-profile',
      'opendatahub.io/hardware-profile-namespace': 'opendatahub',
      'opendatahub.io/hardware-profile-resource-version': '2000',
    });
    expect(model.spec.template?.resourceClaims).toStrictEqual(resourceClaims);
    expect(model.spec.template?.containers?.[0].resources).toStrictEqual(draResources);
  });

  it('should keep the resource version when a deployment bound by name only keeps its DRA hardware profile', () => {
    const existingDeployment = existingDRADeployment({
      'opendatahub.io/hardware-profile-name': 'dra-profile',
      'opendatahub.io/hardware-profile-resource-version': '1000',
    });
    delete existingDeployment.model.metadata.annotations?.[
      'opendatahub.io/hardware-profile-namespace'
    ];

    const { model } = assembleLLMdDeployment(
      wizardData(draHardwareProfileConfig('test-project'), {
        name: 'dra-profile',
        namespace: 'test-project',
      }),
      existingDeployment,
    );

    expect(model.metadata.annotations).toMatchObject({
      'opendatahub.io/hardware-profile-name': 'dra-profile',
      'opendatahub.io/hardware-profile-namespace': 'test-project',
      'opendatahub.io/hardware-profile-resource-version': '1000',
    });
  });

  it('should keep the hardware profile annotations and resource claims of a deployment bound to a DRA hardware profile by name only when saved without changes', () => {
    const projectDRAProfile = mockHardwareProfile({
      name: 'dra-profile',
      namespace: 'test-project',
      dra: { resourceClaimTemplateName: 'single-gpu' },
    });
    mockUseDashboardNamespace.mockReturnValue({ dashboardNamespace: 'opendatahub' });
    mockUseIsAreaAvailable.mockReturnValue({
      status: true,
      devFlags: {},
      featureFlags: {},
      reliantAreas: {},
      requiredComponents: {},
      requiredCapabilities: {},
    });
    mockUseHardwareProfiles.mockReturnValue({
      projectProfiles: [[projectDRAProfile], true, undefined],
      globalProfiles: [[], true, undefined],
    });
    mockUseResourceClaimTemplateNames.mockReturnValue({ status: 'unavailable' });
    const existingDeployment = existingDRADeployment({
      'opendatahub.io/hardware-profile-name': 'dra-profile',
      'opendatahub.io/hardware-profile-resource-version': '1000',
    });
    delete existingDeployment.model.metadata.annotations?.[
      'opendatahub.io/hardware-profile-namespace'
    ];
    const [
      hardwareProfileName,
      resources,
      tolerations,
      nodeSelector,
      visibleIn,
      resourceNamespace,
      hardwareProfileNamespace,
    ] = extractHardwareProfileConfig(existingDeployment).data;

    const { formData, existingBinding } = testHook(useHardwareProfileConfig)(
      hardwareProfileName,
      resources,
      tolerations,
      nodeSelector,
      visibleIn,
      resourceNamespace,
      hardwareProfileNamespace,
      { allowDRAProfiles: true, project: 'test-project' },
    ).result.current;
    const { model } = assembleLLMdDeployment(
      wizardData(formData, existingBinding),
      existingDeployment,
    );

    expect(formData.selectedProfile).toBe(projectDRAProfile);
    expect(model.metadata.annotations).toMatchObject({
      'opendatahub.io/hardware-profile-name': 'dra-profile',
      'opendatahub.io/hardware-profile-namespace': 'test-project',
      'opendatahub.io/hardware-profile-resource-version': '1000',
    });
    expect(model.spec.template?.resourceClaims).toStrictEqual(resourceClaims);
    expect(model.spec.template?.containers?.[0].resources).toStrictEqual(draResources);
  });

  it('should name a deployment that does not exist yet from the form, not the YAML it is assembled onto', () => {
    // After a YAML round-trip the form is assembled onto the YAML model, which has no resource version
    const yamlModel = mockLLMInferenceServiceK8sResource({
      name: 'name-from-yaml',
      namespace: 'namespace-from-yaml',
      modelName: 'name-from-yaml',
      isExistingResource: false,
    });

    const { model } = assembleLLMdDeployment(wizardData(draHardwareProfileConfig()), {
      model: yamlModel,
    });

    expect(model.metadata.name).toBe('test-llm-inference-service');
    expect(model.metadata.namespace).toBe('test-project');
    expect(model.spec.model.name).toBe('test-llm-inference-service');
  });

  it('should write the resource version when a new deployment uses a DRA hardware profile', () => {
    const { model } = assembleLLMdDeployment(wizardData(draHardwareProfileConfig()));

    expect(model.metadata.annotations).toMatchObject({
      'opendatahub.io/hardware-profile-name': 'dra-profile',
      'opendatahub.io/hardware-profile-namespace': 'opendatahub',
      'opendatahub.io/hardware-profile-resource-version': '2000',
    });
    expect(model.spec.template?.containers?.[0].resources).toStrictEqual(draResources);
  });
});
