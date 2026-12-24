import { act, renderHook } from '@testing-library/react';
import { useTrackEvent } from '@odh-dashboard/analytics/react';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { MetadataAnnotation } from '@odh-dashboard/k8s-core';
import type { WizardFormState } from '../../../components/deploymentWizard/useDeploymentWizardReducer';
import {
  getBaseModelDeployedTrackingProperties,
  useModelDeployedTracking,
} from '../useModelDeployedTracking';
import { useWizardTrackingProperties } from '../useWizardTrackingProperties';

jest.mock('react-router-dom', () => ({ useLocation: () => ({ state: null }) }));
jest.mock('@odh-dashboard/analytics/react', () => ({ useTrackEvent: jest.fn() }));
jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core/areas'),
  useIsAreaAvailable: jest.fn(),
}));
jest.mock('../useWizardTrackingProperties');

const createMinimalFormState = (
  overrides: {
    templateLabels?: Record<string, string>;
    templateAnnotations?: Record<string, string>;
  } = {},
): WizardFormState =>
  ({
    modelServer: {
      data: {
        selection: {
          name: 'test-template',
          label: 'Test Template',
          template: {
            apiVersion: 'template.openshift.io/v1',
            kind: 'Template',
            metadata: {
              name: 'test-template',
              labels: overrides.templateLabels ?? {},
              annotations: overrides.templateAnnotations ?? {},
            },
          },
        },
      },
    },
    modelType: { data: { type: 'generative' } },
    numReplicas: { data: 1 },
    modelFormatState: { modelFormat: { name: 'vLLM' } },
    modelLocationData: { data: { type: 's3' } },
    validatedConfigurationSelection: { selectedValidatedConfigurations: {} },
    runtimeArgs: {},
  } as unknown as WizardFormState);

describe('useModelDeployedTracking', () => {
  const trackEvent = jest.fn();
  const getTrackingProperties = jest.fn();
  const fastFields = {
    runtimeResourceType: 'serving-runtime-template',
    supportStatus: 'unsupported',
    isFastRhaiisBuild: true,
    rhaiisVersion: '0.11.0+rhai5',
  };
  const setup = (
    platform: string,
    isEdit = false,
    source?: 'form' | 'yaml',
    state = createMinimalFormState({
      templateAnnotations: {
        'opendatahub.io/support-status': 'unsupported',
        'opendatahub.io/fast-version': '2',
        'opendatahub.io/runtime-version': '0.11.0+rhai5',
      },
    }),
  ) =>
    renderHook(() =>
      useModelDeployedTracking(state, undefined, platform, isEdit, undefined, undefined, source),
    );

  beforeEach(() => {
    trackEvent.mockClear();
    getTrackingProperties.mockReset().mockResolvedValue({});
    jest.mocked(useTrackEvent).mockReturnValue(trackEvent);
    jest
      .mocked(useIsAreaAvailable)
      .mockReturnValue({ status: false } as ReturnType<typeof useIsAreaAvailable>);
    jest.mocked(useWizardTrackingProperties).mockReturnValue({ getTrackingProperties });
  });

  it.each([
    [true, false, 'Model Deployed'],
    [false, false, 'Model Deployed'],
  ] as const)(
    'should report selected KServe metadata on submit (success=%s, edit=%s)',
    async (success, edit, event) => {
      const { result } = setup(SupportedArea.K_SERVE, edit);
      await act(() => result.current.fireModelDeployedTracking('submit', success));
      expect(trackEvent).toHaveBeenCalledWith(
        event,
        expect.objectContaining({ ...fastFields, outcome: 'submit', success }),
      );
      for (const key of ['runtime', 'servingRuntimeName', 'error', 'errorMessage']) {
        expect(trackEvent.mock.calls[0][1]).not.toHaveProperty(key);
      }
    },
  );

  it.each([SupportedArea.K_SERVE, SupportedArea.LLMD_SERVING])(
    'should not infer the effective runtime from the edit form on %s',
    async (platform) => {
      if (platform === SupportedArea.LLMD_SERVING) {
        getTrackingProperties.mockResolvedValue({
          ...fastFields,
          runtimeResourceType: 'llm-inference-service-config',
        });
      }
      const { result } = setup(platform, true);
      await act(() => result.current.fireModelDeployedTracking('submit', true));
      expect(trackEvent).toHaveBeenCalledWith(
        'Model Updated',
        expect.objectContaining({ outcome: 'submit', success: true }),
      );
      for (const key of Object.keys(fastFields)) {
        expect(trackEvent.mock.calls[0][1]).not.toHaveProperty(key);
      }
    },
  );

  it('should omit visual runtime metadata on YAML submit and preserve other platform properties', async () => {
    getTrackingProperties.mockResolvedValue({
      ...fastFields,
      runtimeResourceType: 'llm-inference-service-config',
      isDefaultAccelerator: false,
    });
    const { result } = setup(SupportedArea.LLMD_SERVING, false, 'yaml');
    await act(() => result.current.fireModelDeployedTracking('submit', true));
    expect(trackEvent).toHaveBeenCalledWith(
      'Model Deployed',
      expect.objectContaining({ outcome: 'submit', success: true, isDefaultAccelerator: false }),
    );
    for (const key of Object.keys(fastFields)) {
      expect(trackEvent.mock.calls[0][1]).not.toHaveProperty(key);
    }
  });

  it('should not classify a KServe deployment without a selected Template', async () => {
    const state = createMinimalFormState();
    delete state.modelServer?.data?.selection;
    const { result } = setup(SupportedArea.K_SERVE, false, 'form', state);
    await act(() => result.current.fireModelDeployedTracking('submit', true));
    expect(trackEvent).toHaveBeenCalledTimes(1);
    for (const key of Object.keys(fastFields)) {
      expect(trackEvent.mock.calls[0][1]).not.toHaveProperty(key);
    }
  });
});

describe('getBaseModelDeployedTrackingProperties', () => {
  it.each([
    'legacy',
    'llm-inference-service-llmd',
    'llm-inference-service-simple-vllm',
    'another-platform-method',
  ])('should report the selected platform method %s without interpreting it', (method) => {
    const state = createMinimalFormState();
    state.deploymentMethod = { method };
    expect(getBaseModelDeployedTrackingProperties(state).deploymentMethod).toBe(method);
  });
  it('should leave deploymentMethod undefined before selection', () => {
    expect(
      getBaseModelDeployedTrackingProperties(createMinimalFormState()).deploymentMethod,
    ).toBeUndefined();
  });

  it('should omit an empty deployment method from tracking properties', () => {
    const state = createMinimalFormState();
    state.deploymentMethod = { method: '' };
    expect(getBaseModelDeployedTrackingProperties(state).deploymentMethod).toBeUndefined();
  });
  it('should emit servingRuntimeSource "preinstalled" when platform.opendatahub.io/part-of label is present', () => {
    const formState = createMinimalFormState({
      templateLabels: { 'platform.opendatahub.io/part-of': 'modelcontroller' },
    });
    const result = getBaseModelDeployedTrackingProperties(formState);
    expect(result.servingRuntimeSource).toBe('preinstalled');
  });

  it('should emit servingRuntimeSource "created-from-catalog" when installed-from-catalog annotation is present', () => {
    const formState = createMinimalFormState({
      templateAnnotations: { [MetadataAnnotation.InstalledFromCatalog]: 'true' },
    });
    const result = getBaseModelDeployedTrackingProperties(formState);
    expect(result.servingRuntimeSource).toBe('created-from-catalog');
  });

  it('should prefer "preinstalled" over "created-from-catalog" when both markers are present', () => {
    const formState = createMinimalFormState({
      templateLabels: { 'platform.opendatahub.io/part-of': 'modelcontroller' },
      templateAnnotations: { [MetadataAnnotation.InstalledFromCatalog]: 'true' },
    });
    const result = getBaseModelDeployedTrackingProperties(formState);
    expect(result.servingRuntimeSource).toBe('preinstalled');
  });

  it('should omit servingRuntimeSource when neither marker is present (custom runtime)', () => {
    const formState = createMinimalFormState();
    const result = getBaseModelDeployedTrackingProperties(formState);
    expect(result.servingRuntimeSource).toBeUndefined();
  });
});
