import { testHook } from '@odh-dashboard/jest-config/hooks';
import { mockConnectionTypeConfigMapObj } from '@odh-dashboard/k8s-core/__mocks__/mockConnectionType';
import { useDashboardNamespace } from '@odh-dashboard/plugin-core';
import useFetch from '@odh-dashboard/ui-core/hooks/useFetch';
import type { SecretKind } from '@odh-dashboard/k8s-core';
import { mockCustomSecretK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockSecretK8sResource';
import type { Deployment, ModelLocationState } from '../../../../extension-points';
import { isDeploymentAuthEnabled, useDeploymentAuthTokens } from '../../../concepts/auth';
import { ModelLocationType } from '../../../shared/types/form-data';
import { useResolvedDeploymentExtension } from '../../../concepts/extensionUtils';
import {
  useExtractFormDataFromDeployment,
  UseExtractFormDataFromDeploymentReturn,
} from '../useExtractFormDataFromDeployment';
import { useWizardFieldExtractors } from '../useWizardFieldExtractors';

jest.mock('@odh-dashboard/plugin-core', () => ({
  useDashboardNamespace: jest.fn(),
}));
jest.mock('@odh-dashboard/ui-core/hooks/useFetch', () => ({
  __esModule: true,
  default: jest.fn(),
  NotReadyError: class NotReadyError extends Error {},
}));
jest.mock('../../../concepts/extensionUtils');
jest.mock('../../../concepts/auth');
jest.mock('../useWizardFieldExtractors');

const mockUseDashboardNamespace = jest.mocked(useDashboardNamespace);
const mockUseFetch = jest.mocked(useFetch);
const mockUseResolvedDeploymentExtension = jest.mocked(useResolvedDeploymentExtension);
const mockUseDeploymentAuthTokens = jest.mocked(useDeploymentAuthTokens);
const mockIsDeploymentAuthEnabled = jest.mocked(isDeploymentAuthEnabled);
const mockUseWizardFieldExtractors = jest.mocked(useWizardFieldExtractors);

const mockDeployment: Deployment = {
  modelServingPlatformId: 'llmd-serving',
  model: {
    apiVersion: 'llmd.ai/v1alpha1',
    kind: 'LLMInferenceService',
    metadata: { name: 'test-model', namespace: 'test-ns' },
    spec: { model: { uri: 'hf://test/model' } },
  },
} as unknown as Deployment;

describe('useExtractFormDataFromDeployment', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseDashboardNamespace.mockReturnValue({ dashboardNamespace: 'test-ns' });
    mockUseFetch.mockReturnValue({
      data: null,
      loaded: true,
      error: undefined,
    } as unknown as ReturnType<typeof useFetch<never>>);
    mockUseResolvedDeploymentExtension.mockReturnValue([
      {
        properties: {
          extractHardwareProfileConfig: () => ({ data: undefined }),
          extractReplicas: () => ({ data: undefined }),
          extractModelLocationData: () => undefined,
          extractRuntimeArgs: () => undefined,
          extractEnvironmentVariables: () => undefined,
          extractModelAvailabilityData: () => undefined,
          extractModelServerTemplate: () => undefined,
        },
      },
      true,
      [],
    ] as unknown as ReturnType<typeof useResolvedDeploymentExtension>);
    mockUseDeploymentAuthTokens.mockReturnValue({
      data: [],
      loaded: true,
      error: undefined,
    } as unknown as ReturnType<typeof useDeploymentAuthTokens>);
    mockUseWizardFieldExtractors.mockReturnValue({
      extractedFieldData: {},
      fieldExtractionErrors: [],
      extractorsLoaded: true,
      extractorErrors: [],
    });
  });

  it('should report loaded with no errors when there is no deployment', () => {
    const renderResult = testHook(useExtractFormDataFromDeployment)(undefined);
    expect(renderResult).hookToStrictEqual({
      formData: undefined,
      loaded: true,
      errors: [],
    } satisfies UseExtractFormDataFromDeploymentReturn);
  });

  describe('token secrets', () => {
    // Assembled from the form and not saved yet: no resource version
    const unsavedSecret = (name: string): SecretKind => ({
      apiVersion: 'v1',
      kind: 'Secret',
      metadata: {
        name: `${name}-test-model-sa`,
        namespace: 'test-ns',
        annotations: { 'openshift.io/display-name': name },
      },
      type: 'kubernetes.io/service-account-token',
    });
    const savedSecrets = [
      mockCustomSecretK8sResource({
        name: 'kept-test-model-sa',
        namespace: 'test-ns',
        uid: 'uid-kept',
        annotations: { 'openshift.io/display-name': 'kept' },
        data: {},
      }),
      mockCustomSecretK8sResource({
        name: 'removed-test-model-sa',
        namespace: 'test-ns',
        uid: 'uid-removed',
        annotations: { 'openshift.io/display-name': 'removed' },
        data: {},
      }),
    ];

    beforeEach(() => {
      mockIsDeploymentAuthEnabled.mockReturnValue(true);
      mockUseDeploymentAuthTokens.mockReturnValue({
        data: savedSecrets,
        loaded: true,
        error: undefined,
      } as unknown as ReturnType<typeof useDeploymentAuthTokens>);
    });

    afterEach(() => {
      mockIsDeploymentAuthEnabled.mockReset();
    });

    it('should read the token secrets on the deployment instead of the saved ones', () => {
      const deployment: Deployment = {
        ...mockDeployment,
        authTokenSecrets: [savedSecrets[0], unsavedSecret('added')],
      };

      const renderResult = testHook(useExtractFormDataFromDeployment)(deployment);

      expect(renderResult.result.current.formData?.tokenAuthentication).toStrictEqual([
        { uuid: '0', k8sName: 'kept-test-model-sa', displayName: 'kept', error: '' },
        {
          uuid: '1',
          displayName: 'added',
          error: '',
        },
      ]);
      // What's saved is still what a deploy compares against
      expect(renderResult.result.current.formData?.existingAuthTokens).toBe(savedSecrets);
    });

    it.each([
      ['does not hold any', undefined],
      ['has none from the form', []],
    ])('should read the saved token secrets when the deployment %s', (_, authTokenSecrets) => {
      const deployment: Deployment = { ...mockDeployment, authTokenSecrets };

      const renderResult = testHook(useExtractFormDataFromDeployment)(deployment);

      expect(renderResult.result.current.formData?.tokenAuthentication).toStrictEqual([
        { uuid: '0', k8sName: 'kept-test-model-sa', displayName: 'kept', error: '' },
        {
          uuid: '1',
          k8sName: 'removed-test-model-sa',
          displayName: 'removed',
          error: '',
        },
      ]);
    });
  });

  it('should report not loaded while deployment data is still fetching', () => {
    mockUseDeploymentAuthTokens.mockReturnValue({
      data: [],
      loaded: false,
      error: undefined,
    } as unknown as ReturnType<typeof useDeploymentAuthTokens>);

    const renderResult = testHook(useExtractFormDataFromDeployment)(mockDeployment);
    expect(renderResult.result.current.loaded).toBe(false);
    expect(renderResult.result.current.formData).toBeUndefined();
    expect(renderResult.result.current.errors).toStrictEqual([]);
  });

  it('should report settled (loaded) when a fetch fails terminally, so consumers are not stuck pending', () => {
    mockUseDeploymentAuthTokens.mockReturnValue({
      data: [],
      loaded: false,
      error: new Error('failed to load deployment secrets'),
    } as unknown as ReturnType<typeof useDeploymentAuthTokens>);

    const renderResult = testHook(useExtractFormDataFromDeployment)(mockDeployment);
    expect(renderResult.result.current.loaded).toBe(true);
    expect(renderResult.result.current.formData).toBeUndefined();
    expect(renderResult.result.current.errors?.[0]?.message).toBe(
      'failed to load deployment secrets',
    );
    expect(renderResult).hookToHaveUpdateCount(1);
  });

  it('should report loaded with extracted form data on success', () => {
    const renderResult = testHook(useExtractFormDataFromDeployment)(mockDeployment);
    expect(renderResult.result.current.loaded).toBe(true);
    expect(renderResult.result.current.errors).toStrictEqual([]);
    expect(renderResult.result.current.formData).toBeDefined();
  });

  it('should extract availability settings without loading Secrets when access is denied', () => {
    mockUseDeploymentAuthTokens.mockReturnValue({
      data: [],
      loaded: false,
    } as unknown as ReturnType<typeof useDeploymentAuthTokens>);

    const { result } = testHook(useExtractFormDataFromDeployment)(mockDeployment, {
      availabilityOnly: true,
      canListSecrets: false,
    });

    expect(mockUseDeploymentAuthTokens).toHaveBeenCalledWith(undefined);
    expect(result.current).toMatchObject({ loaded: true, errors: [], authTokensAvailable: false });
    expect(result.current.formData?.accessEditorDeployment).toEqual({
      name: 'test-model',
      namespace: 'test-ns',
    });
  });

  it('should keep availability settings usable when loading Secrets fails', () => {
    mockUseDeploymentAuthTokens.mockReturnValue({
      data: [],
      loaded: false,
      error: new Error('Forbidden'),
    } as unknown as ReturnType<typeof useDeploymentAuthTokens>);

    const { result } = testHook(useExtractFormDataFromDeployment)(mockDeployment, {
      availabilityOnly: true,
    });

    expect(result.current).toMatchObject({ loaded: true, errors: [], authTokensAvailable: false });
    expect(result.current.formData).toBeDefined();
  });

  it('should restore form-only model-location state from the YAML sidecar', () => {
    const connectionType = mockConnectionTypeConfigMapObj({ name: 's3', fields: [] });
    const modelLocation: ModelLocationState = {
      form: {
        type: ModelLocationType.EXISTING,
        connectionTypeObject: connectionType,
        connection: 's3-connection',
        fieldValues: {},
        additionalFields: { modelPath: 'form/path' },
      },
      entryIdentity: 'existing:s3-connection',
      createConnectionData: { saveConnection: false },
    };
    const deploymentWithLocation = structuredClone(mockDeployment) as Deployment;
    deploymentWithLocation.modelLocation = modelLocation;

    mockUseResolvedDeploymentExtension.mockReturnValue([
      {
        properties: {
          extractHardwareProfileConfig: () => ({ data: undefined }),
          extractReplicas: () => ({ data: undefined }),
          extractModelLocationData: () => ({
            type: ModelLocationType.EXISTING,
            connection: 's3-connection',
            fieldValues: {},
            additionalFields: { modelPath: 'yaml/path' },
          }),
          extractRuntimeArgs: () => undefined,
          extractEnvironmentVariables: () => undefined,
          extractModelAvailabilityData: () => undefined,
          extractModelServerTemplate: () => undefined,
        },
      },
      true,
      [],
    ] as unknown as ReturnType<typeof useResolvedDeploymentExtension>);

    const renderResult = testHook(useExtractFormDataFromDeployment)(deploymentWithLocation);

    expect(renderResult.result.current.formData?.modelLocationData).toStrictEqual({
      type: ModelLocationType.EXISTING,
      connectionTypeObject: connectionType,
      connection: 's3-connection',
      fieldValues: {},
      additionalFields: { modelPath: 'yaml/path' },
    });
    expect(renderResult.result.current.formData?.createConnectionData).toStrictEqual({
      saveConnection: false,
    });
  });

  it('should report a failed wizard field extractor without form data, so it cannot be applied', () => {
    mockUseWizardFieldExtractors.mockReturnValue({
      extractedFieldData: { 'other/field': 'value' },
      fieldExtractionErrors: ['Could not read the "maas/field" field'],
      extractorsLoaded: true,
      extractorErrors: [],
    });

    const renderResult = testHook(useExtractFormDataFromDeployment)(mockDeployment);
    expect(renderResult).hookToStrictEqual({
      formData: undefined,
      loaded: true,
      errors: [new Error('Could not read the "maas/field" field')],
    } satisfies UseExtractFormDataFromDeploymentReturn);
  });

  it('should leave the Hugging Face key requirement unset when the deployment has no key', () => {
    // No key on the deployment does not mean the model is not gated, so callers keep their value
    const renderResult = testHook(useExtractFormDataFromDeployment)(mockDeployment);
    expect(renderResult.result.current.formData).not.toHaveProperty('requiresHuggingFaceApiKey');
  });

  it.each([
    { token: '', configuredSecretName: 'test-model-hf-secret' },
    // The deployment's Hugging Face service account exists but its secret is missing
    { token: '' },
  ])('should require a Hugging Face key when the deployment has one: %j', (huggingFaceApiKey) => {
    mockUseFetch.mockReturnValue({
      data: huggingFaceApiKey,
      loaded: true,
      error: undefined,
    } as unknown as ReturnType<typeof useFetch<never>>);

    const renderResult = testHook(useExtractFormDataFromDeployment)(mockDeployment);
    expect(renderResult.result.current.formData).toMatchObject({
      huggingFaceApiKey,
      requiresHuggingFaceApiKey: true,
    });
  });

  it.each([
    { resourceVersion: undefined, immutable: false, isEditing: false },
    { resourceVersion: '1', immutable: true, isEditing: true },
  ])(
    'should only lock the resource name of a resource that exists: %j',
    ({ resourceVersion, immutable, isEditing }) => {
      // A deployment without a resource version comes from YAML for a resource not created yet
      const deployment = structuredClone(mockDeployment);
      deployment.model.metadata.resourceVersion = resourceVersion;

      const renderResult = testHook(useExtractFormDataFromDeployment)(deployment);
      expect(renderResult.result.current.formData?.k8sNameDesc?.k8sName).toMatchObject({
        value: 'test-model',
        state: { immutable },
      });
      expect(renderResult.result.current.formData?.isEditing).toBe(isEditing);
    },
  );
});
