import { act } from '@testing-library/react';
import { testHook } from '@odh-dashboard/jest-config/hooks';
import { stringify } from 'yaml';
import { mockCustomSecretK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockSecretK8sResource';
import type { WizardFormData } from '../../../../shared/types/form-data';
import type {
  Deployment,
  ModelLocationState,
  ModelResourceType,
} from '../../../../../extension-points';
import { ModelLocationType } from '../../../../shared/types/form-data';
import {
  DeploymentAssemblyResources,
  UncheckedAssemblyResources,
} from '../../../../../extension-points/deployment-wizard';
import { useFormToResourcesTransformer } from '../useFormToResourcesTransformer';
import { useFormYamlResources } from '../useYamlResourcesResult';
import { useWizardFieldApply } from '../../useWizardFieldApply';
import { useExtractFormDataFromDeployment } from '../../useExtractFormDataFromDeployment';
import { mockExtensions, mockDeploymentWizardState } from '../../../../__tests__/mockUtils';

jest.mock('@odh-dashboard/plugin-core');
jest.mock('../../useWizardFieldApply');
jest.mock('../../useExtractFormDataFromDeployment');

const mockUseWizardFieldApply = jest.mocked(useWizardFieldApply);
const mockUseExtractFormDataFromDeployment = jest.mocked(useExtractFormDataFromDeployment);

const mockModel: ModelResourceType = {
  apiVersion: 'serving.kserve.io/v1alpha2',
  kind: 'LLMInferenceService',
  metadata: {
    name: 'test-model',
    namespace: 'test-ns',
  },
  spec: { model: { uri: 'hf://test/model' } },
};

const mockDeployment: Deployment = {
  modelServingPlatformId: 'test-platform',
  model: mockModel,
};

const mockFormData: WizardFormData = mockDeploymentWizardState();

// Like llm-d's validator, returns only the model, so anything else passed in is dropped
const acceptModel = ({ model }: UncheckedAssemblyResources) => ({
  success: true,
  resources: { model },
});

const mockFormDataExtension = (
  validateResources?: (resources: UncheckedAssemblyResources) => unknown,
  platform = 'test-platform',
) => ({
  type: 'model-serving.deployment/form-data',
  pluginName: platform,
  uid: `${platform}-form-data`,
  properties: { platform, isActive: true, priority: 0, validateResources },
});

describe('useFormYamlResources', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockExtensions([mockFormDataExtension(acceptModel)]);
    mockUseExtractFormDataFromDeployment.mockReturnValue({
      formData: undefined,
      loaded: true,
      errors: [],
    });
  });

  it('should initialize yaml and resources from the existing deployment', () => {
    const renderResult = testHook(useFormYamlResources)({ existingDeployment: mockDeployment });
    expect(renderResult.result.current.yaml).toEqual({ yaml: stringify(mockModel) });
    expect(renderResult.result.current.resources).toEqual({ model: mockModel });
  });

  it('should start with no model when there is no existing deployment', () => {
    const renderResult = testHook(useFormYamlResources)();
    expect(renderResult.result.current.yaml?.yaml).toBeFalsy();
    expect(renderResult.result.current.resources.model).toBeUndefined();
  });

  it('should remove managedFields from form-derived YAML', () => {
    const renderResult = testHook(useFormYamlResources)();
    act(() => {
      renderResult.result.current.reinitYamlFromResources({
        model: {
          ...mockModel,
          metadata: { ...mockModel.metadata, managedFields: [{ manager: 'kubectl' }] },
        },
      });
    });

    expect(renderResult.result.current.yaml).toEqual({ yaml: stringify(mockModel) });
  });

  it('should remove managedFields from the initial editor YAML', () => {
    const renderResult = testHook(useFormYamlResources)({
      existingDeployment: {
        ...mockDeployment,
        model: {
          ...mockModel,
          metadata: { ...mockModel.metadata, managedFields: [{ manager: 'kubectl' }] },
        },
      },
    });

    expect(renderResult.result.current.yaml).toEqual({ yaml: stringify(mockModel) });
  });

  it('should preserve model-location state through a YAML edit', () => {
    const modelLocation: ModelLocationState = {
      form: {
        type: ModelLocationType.EXISTING,
        connection: 'existing-s3',
        fieldValues: {},
        additionalFields: { modelPath: 'existing/path' },
      },
      entryIdentity: 'existing:existing-s3',
    };
    const deploymentWithLocation: Deployment = { ...mockDeployment, modelLocation };
    const renderResult = testHook(useFormYamlResources)({
      existingDeployment: deploymentWithLocation,
    });
    const editedModel = { ...mockModel, metadata: { ...mockModel.metadata, name: 'edited' } };

    act(() => {
      renderResult.result.current.setYaml({ yaml: stringify(editedModel) });
    });

    expect(renderResult.result.current.resources).toStrictEqual({
      model: editedModel,
      server: undefined,
      modelLocation,
    });
  });

  it('should return yaml-parsed resources after setYaml is called', () => {
    const renderResult = testHook(useFormYamlResources)({ existingDeployment: mockDeployment });
    const editedModel = { ...mockModel, metadata: { ...mockModel.metadata, name: 'edited' } };
    act(() => {
      renderResult.result.current.setYaml({ yaml: stringify(editedModel) });
    });

    expect(renderResult.result.current.resources).toStrictEqual({
      model: editedModel,
      server: undefined,
    });
  });

  it('should apply the selected project namespace to YAML that omits it', () => {
    const renderResult = testHook(useFormYamlResources)({ defaultNamespace: 'project-ns' });
    const editedModel = {
      ...mockModel,
      metadata: { name: mockModel.metadata.name },
    };

    act(() => {
      renderResult.result.current.setYaml({ yaml: stringify(editedModel) });
    });

    const modelWithProjectNamespace = {
      ...mockModel,
      metadata: { ...mockModel.metadata, namespace: 'project-ns' },
    };
    expect(renderResult.result.current.resources).toStrictEqual({
      model: modelWithProjectNamespace,
    });
    expect(mockUseExtractFormDataFromDeployment).toHaveBeenLastCalledWith({
      modelServingPlatformId: 'test-platform',
      model: modelWithProjectNamespace,
      server: undefined,
    });
  });

  it('should preserve the form server for submission and extraction after editing yaml', () => {
    const server: DeploymentAssemblyResources['server'] = {
      apiVersion: 'serving.kserve.io/v1alpha2',
      kind: 'LLMInferenceServiceConfig',
      metadata: { name: 'test-server', namespace: 'test-ns' },
    };
    const renderResult = testHook(useFormYamlResources)();
    act(() => {
      renderResult.result.current.reinitYamlFromResources({ model: mockModel, server });
    });
    const editedModel = { ...mockModel, metadata: { ...mockModel.metadata, name: 'edited' } };
    act(() => {
      renderResult.result.current.setYaml({ yaml: stringify(editedModel) });
    });

    expect(renderResult.result.current.resources).toStrictEqual({
      model: editedModel,
      server,
    });
    expect(mockUseExtractFormDataFromDeployment).toHaveBeenLastCalledWith({
      modelServingPlatformId: 'test-platform',
      model: editedModel,
      server,
    });
  });

  it('should preserve the form token secrets for submission and extraction after editing yaml', () => {
    const authTokenSecrets = [
      mockCustomSecretK8sResource({
        name: 'my-token-test-model-sa',
        namespace: 'test-ns',
        data: {},
      }),
    ];
    const renderResult = testHook(useFormYamlResources)();
    act(() => {
      renderResult.result.current.reinitYamlFromResources({ model: mockModel, authTokenSecrets });
    });
    const editedModel = { ...mockModel, spec: { ...mockModel.spec, replicas: 2 } };
    act(() => {
      renderResult.result.current.setYaml({ yaml: stringify(editedModel) });
    });

    expect(renderResult.result.current.resources).toStrictEqual({
      model: editedModel,
      authTokenSecrets,
    });
    expect(mockUseExtractFormDataFromDeployment).toHaveBeenLastCalledWith({
      modelServingPlatformId: 'test-platform',
      model: editedModel,
      authTokenSecrets,
    });
  });

  it('should replace and clear the token secrets on reinitialization', () => {
    const authTokenSecrets = [
      mockCustomSecretK8sResource({
        name: 'my-token-test-model-sa',
        namespace: 'test-ns',
        data: {},
      }),
    ];
    const renderResult = testHook(useFormYamlResources)();
    act(() => {
      renderResult.result.current.reinitYamlFromResources({ model: mockModel, authTokenSecrets });
    });
    expect(renderResult.result.current.resources.authTokenSecrets).toBe(authTokenSecrets);

    act(() => {
      renderResult.result.current.reinitYamlFromResources({ model: mockModel });
    });
    expect(renderResult.result.current.resources).toStrictEqual({ model: mockModel });
    expect(mockUseExtractFormDataFromDeployment).toHaveBeenLastCalledWith({
      modelServingPlatformId: 'test-platform',
      model: mockModel,
    });
  });

  it('should preserve the existing server when initially opening a deployment in yaml', () => {
    const server: DeploymentAssemblyResources['server'] = {
      apiVersion: 'serving.kserve.io/v1alpha2',
      kind: 'LLMInferenceServiceConfig',
      metadata: { name: 'existing-server', namespace: 'test-ns' },
    };
    const renderResult = testHook(useFormYamlResources)({
      existingDeployment: { ...mockDeployment, server },
    });
    expect(renderResult.result.current.resources.server).toBe(server);
  });

  it('should replace and clear the server on reinitialization even when model yaml is unchanged', () => {
    const server: DeploymentAssemblyResources['server'] = {
      apiVersion: 'serving.kserve.io/v1alpha2',
      kind: 'LLMInferenceServiceConfig',
      metadata: { name: 'first-server', namespace: 'test-ns' },
    };
    const renderResult = testHook(useFormYamlResources)({
      existingDeployment: { ...mockDeployment, server },
    });
    const replacement = { ...server, metadata: { ...server.metadata, name: 'second-server' } };
    act(() => {
      renderResult.result.current.reinitYamlFromResources({
        model: mockModel,
        server: replacement,
      });
    });
    expect(renderResult.result.current.resources.server).toBe(replacement);

    act(() => {
      renderResult.result.current.reinitYamlFromResources({ model: mockModel });
    });
    expect(renderResult.result.current.resources).toStrictEqual({ model: mockModel });
  });

  it('should keep parse errors without restoring the saved model when yaml is invalid', () => {
    const server: DeploymentAssemblyResources['server'] = {
      apiVersion: 'serving.kserve.io/v1alpha2',
      kind: 'LLMInferenceServiceConfig',
      metadata: { name: 'test-server', namespace: 'test-ns' },
    };
    const renderResult = testHook(useFormYamlResources)({
      existingDeployment: { ...mockDeployment, server },
    });
    act(() => {
      renderResult.result.current.setYaml({ yaml: 'invalid: yaml:' });
    });

    expect(renderResult.result.current.resources).toStrictEqual({
      model: undefined,
      server,
    });
    expect(renderResult.result.current.yamlSubmitErrors).toEqual([expect.any(Error)]);
    expect(mockUseExtractFormDataFromDeployment).toHaveBeenLastCalledWith(null);
  });

  it('should report schema errors and pass nothing on when the YAML fails the platform check', () => {
    mockExtensions([
      mockFormDataExtension(() => ({
        success: false,
        errors: ['spec.router.gateway.refs: Expected array, received string'],
      })),
    ]);
    const renderResult = testHook(useFormYamlResources)({ existingDeployment: mockDeployment });

    const schemaError = new Error('spec.router.gateway.refs: Expected array, received string');
    expect(renderResult.result.current.resources).toStrictEqual({
      model: undefined,
      server: undefined,
    });
    expect(renderResult.result.current.yamlSubmitErrors).toStrictEqual([schemaError]);
    expect(renderResult.result.current.yamlToFormErrors).toStrictEqual([schemaError]);
    expect(mockUseExtractFormDataFromDeployment).toHaveBeenLastCalledWith(null);
  });

  it('should pass on the culled model, telling the form what is dropped and submit what is wrong', () => {
    const dropped = 'spec.router.gateway.refs will be dropped: Expected array, received string';
    const asWritten = 'spec.router.gateway.refs: Expected array, received string';
    mockExtensions([
      mockFormDataExtension(({ model }) => ({
        success: true,
        resources: { model },
        dropped: [dropped],
        errors: [asWritten],
      })),
    ]);
    const renderResult = testHook(useFormYamlResources)({ existingDeployment: mockDeployment });

    expect(renderResult.result.current.resources).toStrictEqual({
      model: mockModel,
      server: undefined,
    });
    expect(renderResult.result.current.yamlSubmitErrors).toStrictEqual([new Error(asWritten)]);
    expect(renderResult.result.current.yamlToFormErrors).toStrictEqual([new Error(dropped)]);
    expect(mockUseExtractFormDataFromDeployment).toHaveBeenLastCalledWith({
      modelServingPlatformId: 'test-platform',
      model: mockModel,
    });
  });

  it('should refuse the YAML when the platform check throws', () => {
    mockExtensions([
      mockFormDataExtension(() => {
        throw new RangeError('Maximum call stack size exceeded');
      }),
    ]);
    const renderResult = testHook(useFormYamlResources)({ existingDeployment: mockDeployment });

    const unchecked = new Error('This YAML could not be checked, so it cannot be used');
    expect(renderResult.result.current.resources).toStrictEqual({
      model: undefined,
      server: undefined,
    });
    expect(renderResult.result.current.yamlSubmitErrors).toStrictEqual([unchecked]);
    expect(renderResult.result.current.yamlToFormErrors).toStrictEqual([unchecked]);
    expect(mockUseExtractFormDataFromDeployment).toHaveBeenLastCalledWith(null);
  });

  it('should report not loaded while the platform check is still resolving', () => {
    const { mockUseResolvedExtensions } = mockExtensions([]);
    mockUseResolvedExtensions.mockReturnValue([[], false, []]);
    const renderResult = testHook(useFormYamlResources)({ existingDeployment: mockDeployment });

    expect(renderResult.result.current.initialData?.loaded).toBe(false);
    expect(renderResult.result.current.yamlToFormErrors).toStrictEqual([]);
    expect(mockUseExtractFormDataFromDeployment).toHaveBeenLastCalledWith(null);
  });

  it('should refuse the YAML when no platform check is available', () => {
    mockExtensions([mockFormDataExtension()]);
    const renderResult = testHook(useFormYamlResources)({ existingDeployment: mockDeployment });

    expect(renderResult.result.current.yamlSubmitErrors).toStrictEqual([
      new Error('This YAML could not be checked, so it cannot be used'),
    ]);
    expect(mockUseExtractFormDataFromDeployment).toHaveBeenLastCalledWith(null);
  });

  it('should give the deployment to the platform whose check accepts the YAML', () => {
    mockExtensions([
      mockFormDataExtension(() => ({ success: false, errors: ['kind: wrong kind'] }), 'other'),
      mockFormDataExtension(acceptModel, 'accepting'),
    ]);
    const renderResult = testHook(useFormYamlResources)({ existingDeployment: mockDeployment });

    expect(renderResult.result.current.yamlSubmitErrors).toStrictEqual([]);
    expect(mockUseExtractFormDataFromDeployment).toHaveBeenLastCalledWith({
      modelServingPlatformId: 'accepting',
      model: mockModel,
    });
  });

  it('should return a stable value on rerender with the same input', () => {
    const renderResult = testHook(useFormYamlResources)({ existingDeployment: mockDeployment });
    renderResult.rerender({ existingDeployment: mockDeployment });
    expect(renderResult).hookToBeStable();
  });

  it('should update yaml and resources when explicitly reinitialized from the form', () => {
    const renderResult = testHook(useFormYamlResources)({ existingDeployment: mockDeployment });
    const updatedModel = {
      ...mockModel,
      metadata: { ...mockModel.metadata, name: 'updated-model' },
    };
    act(() => {
      renderResult.result.current.reinitYamlFromResources({ model: updatedModel });
    });

    expect(renderResult.result.current.yaml).toEqual({ yaml: stringify(updatedModel) });
    expect(renderResult.result.current.resources).toEqual({ model: updatedModel });
  });

  it('should have no yaml snapshot when the editor is seeded from an existing deployment', () => {
    const renderResult = testHook(useFormYamlResources)({ existingDeployment: mockDeployment });
    expect(renderResult.result.current.yamlAtEntry).toBeUndefined();
  });

  it('should snapshot the generated yaml when reinitialized from the form and keep it while editing', () => {
    const renderResult = testHook(useFormYamlResources)();
    act(() => {
      renderResult.result.current.reinitYamlFromResources({ model: mockModel });
    });
    expect(renderResult.result.current.yamlAtEntry).toBe(stringify(mockModel));

    act(() => {
      renderResult.result.current.setYaml({ yaml: stringify({ ...mockModel, spec: {} }) });
    });
    expect(renderResult.result.current.yamlAtEntry).toBe(stringify(mockModel));
    expect(renderResult).hookToHaveUpdateCount(3);
  });

  it('should not replace edited yaml when the initial deployment prop changes', () => {
    const renderResult = testHook(useFormYamlResources)({ existingDeployment: mockDeployment });
    const customYaml = stringify({
      ...mockModel,
      metadata: { ...mockModel.metadata, name: 'custom' },
    });
    act(() => {
      renderResult.result.current.setYaml({ yaml: customYaml });
    });
    renderResult.rerender({
      existingDeployment: {
        ...mockDeployment,
        model: { ...mockModel, metadata: { ...mockModel.metadata, name: 'updated-model' } },
      },
    });

    expect(renderResult.result.current.yaml).toEqual({ yaml: customYaml });
  });
});

describe('useFormToResourcesTransformer', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should return empty resources when no assemble extension is available', () => {
    mockExtensions([]);
    mockUseWizardFieldApply.mockReturnValue({
      applyAllFieldDataFn: (d: Deployment) => d,
      applyExtensionsLoaded: true,
      applyExtensionErrors: [],
    });

    const renderResult = testHook(useFormToResourcesTransformer)(mockFormData);

    expect(renderResult).hookToStrictEqual({
      resources: {},
      loaded: true,
      errors: [],
    });
  });

  it('should return loaded false when assemble extensions are not loaded', () => {
    const { mockUseResolvedExtensions } = mockExtensions([]);
    mockUseResolvedExtensions.mockReturnValue([[], false, []]);
    mockUseWizardFieldApply.mockReturnValue({
      applyAllFieldDataFn: (d: Deployment) => d,
      applyExtensionsLoaded: true,
      applyExtensionErrors: [],
    });

    const renderResult = testHook(useFormToResourcesTransformer)(mockFormData);

    expect(renderResult.result.current.loaded).toBe(false);
  });

  it('should return loaded false when apply extensions are not loaded', () => {
    mockExtensions([]);
    mockUseWizardFieldApply.mockReturnValue({
      applyAllFieldDataFn: (d: Deployment) => d,
      applyExtensionsLoaded: false,
      applyExtensionErrors: [],
    });

    const renderResult = testHook(useFormToResourcesTransformer)(mockFormData);

    expect(renderResult.result.current.loaded).toBe(false);
  });

  it('should combine errors from assemble extensions and apply extensions', () => {
    const assembleError = new Error('assemble error');
    const applyError = new Error('apply error');

    const { mockUseResolvedExtensions } = mockExtensions([]);
    mockUseResolvedExtensions.mockReturnValue([[], true, [assembleError]]);
    mockUseWizardFieldApply.mockReturnValue({
      applyAllFieldDataFn: (d: Deployment) => d,
      applyExtensionsLoaded: true,
      applyExtensionErrors: [applyError],
    });

    const renderResult = testHook(useFormToResourcesTransformer)(mockFormData);

    expect(renderResult.result.current.errors).toEqual([assembleError, applyError]);
  });

  it('should assemble and apply field data when assemble extension is available', () => {
    const mockAssembleDeployment = jest.fn().mockReturnValue(mockDeployment);
    const mockApplyFieldData = jest.fn((d: Deployment) => d);

    mockExtensions([
      {
        type: 'model-serving.deployment/assemble-model-resource',
        pluginName: 'test',
        uid: 'test-uid',
        properties: {
          platform: 'test-platform',
          isActive: true,
          assemble: mockAssembleDeployment,
        },
      },
    ]);
    mockUseWizardFieldApply.mockReturnValue({
      applyAllFieldDataFn: mockApplyFieldData,
      applyExtensionsLoaded: true,
      applyExtensionErrors: [],
    });

    const renderResult = testHook(useFormToResourcesTransformer)(mockFormData);

    expect(mockAssembleDeployment).toHaveBeenCalledWith(mockFormData, undefined, undefined, '');
    expect(mockApplyFieldData).toHaveBeenCalledWith(mockDeployment);
    expect(renderResult).hookToStrictEqual({
      resources: {
        model: mockDeployment.model,
      },
      loaded: true,
      errors: [],
    });
  });

  it('should return model-location state and token secrets assembled by the platform', () => {
    const authTokenSecrets = [
      mockCustomSecretK8sResource({ name: 'token-test-model-sa', namespace: 'test-ns', data: {} }),
    ];
    const modelLocation: ModelLocationState = {
      form: {
        type: ModelLocationType.NEW,
        fieldValues: { AWS_S3_BUCKET: 'test-bucket' },
        additionalFields: { modelPath: 'test/path' },
      },
      entryIdentity: 'new-s3',
    };
    const deploymentWithLocation: Deployment = {
      ...mockDeployment,
      authTokenSecrets,
      modelLocation,
    };
    const mockAssembleDeployment = jest.fn().mockReturnValue(deploymentWithLocation);

    mockExtensions([
      {
        type: 'model-serving.deployment/assemble-model-resource',
        pluginName: 'test',
        uid: 'test-uid',
        properties: {
          platform: 'test-platform',
          isActive: true,
          assemble: mockAssembleDeployment,
        },
      },
    ]);
    mockUseWizardFieldApply.mockReturnValue({
      applyAllFieldDataFn: (d: Deployment) => d,
      applyExtensionsLoaded: true,
      applyExtensionErrors: [],
    });

    const renderResult = testHook(useFormToResourcesTransformer)(mockFormData);

    expect(renderResult.result.current.resources).toStrictEqual({
      model: mockDeployment.model,
      authTokenSecrets,
      modelLocation,
    });
  });

  it('should pass navSourceMetadata to useWizardFieldApply when initialData has metadata', () => {
    const navSourceMetadata = {
      labels: {
        'modelregistry.opendatahub.io/registered-model-id': '123',
        'modelregistry.opendatahub.io/model-version-id': '456',
        'modelregistry.opendatahub.io/name': 'test-registry',
      },
      annotations: {
        'some-annotation-key': 'some-annotation-value',
      },
    };

    const formDataWithMetadata: WizardFormData = {
      ...mockDeploymentWizardState(),
      initialData: { navSourceMetadata },
    };

    const deploymentWithMetadata: Deployment = {
      ...mockDeployment,
      model: {
        ...mockDeployment.model,
        metadata: {
          ...mockDeployment.model.metadata,
          labels: navSourceMetadata.labels,
          annotations: navSourceMetadata.annotations,
        },
      },
    };

    const mockAssembleDeployment = jest.fn().mockReturnValue(mockDeployment);
    const mockApplyFieldData = jest.fn().mockReturnValue(deploymentWithMetadata);

    mockExtensions([
      {
        type: 'model-serving.deployment/assemble-model-resource',
        pluginName: 'test',
        uid: 'test-uid',
        properties: {
          platform: 'test-platform',
          isActive: true,
          assemble: mockAssembleDeployment,
        },
      },
    ]);
    mockUseWizardFieldApply.mockReturnValue({
      applyAllFieldDataFn: mockApplyFieldData,
      applyExtensionsLoaded: true,
      applyExtensionErrors: [],
    });

    const renderResult = testHook(useFormToResourcesTransformer)(formDataWithMetadata);

    expect(mockUseWizardFieldApply).toHaveBeenCalledWith(
      formDataWithMetadata.state,
      navSourceMetadata,
    );
    expect(renderResult).hookToStrictEqual({
      resources: { model: deploymentWithMetadata.model },
      loaded: true,
      errors: [],
    });
  });

  it('should pass undefined navSourceMetadata when initialData has no metadata', () => {
    const formDataNoMetadata: WizardFormData = {
      ...mockDeploymentWizardState(),
      initialData: {},
    };

    mockExtensions([]);
    mockUseWizardFieldApply.mockReturnValue({
      applyAllFieldDataFn: (d: Deployment) => d,
      applyExtensionsLoaded: true,
      applyExtensionErrors: [],
    });

    testHook(useFormToResourcesTransformer)(formDataNoMetadata);

    expect(mockUseWizardFieldApply).toHaveBeenCalledWith(formDataNoMetadata.state, undefined);
  });

  it('should pass the merge base to assembleDeployment', () => {
    const existingDeployment: Deployment = {
      ...mockDeployment,
      model: {
        ...mockDeployment.model,
        metadata: {
          ...mockDeployment.model.metadata,
          name: 'existing-model',
        },
      },
    };
    const mockAssembleDeployment = jest.fn().mockReturnValue(mockDeployment);

    mockExtensions([
      {
        type: 'model-serving.deployment/assemble-model-resource',
        pluginName: 'test',
        uid: 'test-uid',
        properties: {
          platform: 'test-platform',
          isActive: true,
          assemble: mockAssembleDeployment,
        },
      },
    ]);
    mockUseWizardFieldApply.mockReturnValue({
      applyAllFieldDataFn: (d: Deployment) => d,
      applyExtensionsLoaded: true,
      applyExtensionErrors: [],
    });

    testHook(useFormToResourcesTransformer)(mockFormData, existingDeployment);

    expect(mockAssembleDeployment).toHaveBeenCalledWith(
      mockFormData,
      existingDeployment,
      undefined,
      '',
    );
  });

  it('should re-assemble onto a new merge base', () => {
    const server: DeploymentAssemblyResources['server'] = {
      apiVersion: 'serving.kserve.io/v1alpha2',
      kind: 'LLMInferenceServiceConfig',
      metadata: { name: 'existing-server', namespace: 'test-ns' },
    };
    const existingDeployment: Deployment = { ...mockDeployment, server };
    const yamlModel: ModelResourceType = {
      ...mockModel,
      metadata: { ...mockModel.metadata, name: 'from-yaml' },
    };
    const mockAssembleDeployment = jest.fn().mockReturnValue(mockDeployment);

    mockExtensions([
      {
        type: 'model-serving.deployment/assemble-model-resource',
        pluginName: 'test',
        uid: 'test-uid',
        properties: {
          platform: 'test-platform',
          isActive: true,
          assemble: mockAssembleDeployment,
        },
      },
    ]);
    mockUseWizardFieldApply.mockReturnValue({
      applyAllFieldDataFn: (d: Deployment) => d,
      applyExtensionsLoaded: true,
      applyExtensionErrors: [],
    });

    const renderResult = testHook(useFormToResourcesTransformer)(mockFormData, existingDeployment);
    const mergeBaseFromYaml = { ...existingDeployment, model: yamlModel };
    renderResult.rerender(mockFormData, mergeBaseFromYaml);

    expect(mockAssembleDeployment).toHaveBeenCalledTimes(2);
    expect(mockAssembleDeployment).toHaveBeenLastCalledWith(
      mockFormData,
      mergeBaseFromYaml,
      undefined,
      '',
    );
  });
});
