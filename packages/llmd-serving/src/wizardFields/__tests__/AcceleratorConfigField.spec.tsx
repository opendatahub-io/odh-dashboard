import * as React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { testHook } from '@odh-dashboard/jest-config/hooks';
import { IdentifierResourceType } from '@odh-dashboard/k8s-core';
import { mockHardwareProfile } from '@odh-dashboard/hardware-profiles/__mocks__/mockHardwareProfile';
import {
  AcceleratorConfigFieldWizardField,
  AcceleratorConfigFieldComponent,
  useAcceleratorConfigData,
} from '../AcceleratorConfigField';
import {
  LLMD_DEPLOYMENT_METHOD_KEY,
  SIMPLE_VLLM_DEPLOYMENT_METHOD_KEY,
} from '../deploymentMethodField';
import { ACCELERATOR_CONFIG_DEFAULT } from '../../const';
import { TopologyType, type LLMInferenceServiceConfigKind } from '../../types';
import {
  useFetchLLMInferenceServiceConfig,
  useFetchLLMInferenceServiceConfigs,
} from '../../api/LLMInferenceServiceConfigs';

jest.mock('@odh-dashboard/plugin-core/host-api', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core/host-api'),
  useDashboardNamespace: jest.fn(() => ({ dashboardNamespace: 'opendatahub' })),
}));

jest.mock('../../api/LLMInferenceServiceConfigs', () => ({
  useFetchLLMInferenceServiceConfigs: jest.fn(),
  useFetchLLMInferenceServiceConfig: jest.fn(),
}));

const mockUseFetchLLMInferenceServiceConfigs = jest.mocked(useFetchLLMInferenceServiceConfigs);
const mockUseFetchLLMInferenceServiceConfig = jest.mocked(useFetchLLMInferenceServiceConfig);

const { isActive, reducerFunctions } = AcceleratorConfigFieldWizardField;

const state = (method: string, topologyType?: TopologyType) => ({
  deploymentMethod: { method },
  'llmd-serving/topology-type': topologyType ? { topologyType } : undefined,
});

describe('AcceleratorConfigFieldWizardField.isActive', () => {
  it('is active for llm-d + single node', () => {
    expect(isActive(state(LLMD_DEPLOYMENT_METHOD_KEY, TopologyType.SINGLE_NODE) as never)).toBe(
      true,
    );
  });

  it('is inactive for the simple vLLM method', () => {
    expect(
      isActive(state(SIMPLE_VLLM_DEPLOYMENT_METHOD_KEY, TopologyType.SINGLE_NODE) as never),
    ).toBe(false);
  });

  it('is inactive for llm-d + multi-node (no supporting configs known at isActive time)', () => {
    expect(isActive(state(LLMD_DEPLOYMENT_METHOD_KEY, TopologyType.MULTI_NODE) as never)).toBe(
      false,
    );
  });

  it('is active for llm-d with no topology field present (llmdTemplates off → implicitly single node)', () => {
    // VLLM_ON_MAAS gates the field, not LLMD_TOPOLOGY_CONFIGS; when the topology field is absent
    // the deployment is implicitly single node and the accelerator field should still show.
    expect(isActive(state(LLMD_DEPLOYMENT_METHOD_KEY) as never)).toBe(true);
  });
});

const makeConfig = (
  name: string,
  recommendedAccelerators?: string,
): LLMInferenceServiceConfigKind => ({
  apiVersion: 'serving.kserve.io/v1alpha2',
  kind: 'LLMInferenceServiceConfig',
  metadata: {
    name,
    namespace: 'dashboard',
    labels: {},
    annotations: recommendedAccelerators
      ? { 'opendatahub.io/recommended-accelerators': recommendedAccelerators }
      : {},
  },
});

describe('AcceleratorConfigFieldWizardField.resolveEffectiveValue', () => {
  const { resolveEffectiveValue } = reducerFunctions;
  type Context = Parameters<NonNullable<typeof resolveEffectiveValue>>[0];
  const resolveLoaded = (
    existingFieldData: Context['existingFieldData'],
    data: NonNullable<Context['externalData']>['data'],
    dependencies: Context['dependencies'] = {},
  ) => {
    const value = resolveEffectiveValue?.({
      existingFieldData,
      dependencies,
      externalData: { data, loaded: true },
    });
    if (!value) throw new Error('Expected a resolved accelerator field value');
    return value;
  };

  it('returns existing field data unchanged when already set (edit flow)', () => {
    const existing = { selectedConfig: makeConfig('rocm', '["amd.com/gpu"]') };
    const result = resolveLoaded(existing, { configs: [] }, {});
    expect(result).toBe(existing);
  });

  it.each([false, true])(
    'matches later accelerators and preserves config order (NVIDIA config present: %s)',
    (includeNvidia) => {
      const amd = makeConfig('amd', '["amd.com/gpu"]');
      const nvidia = makeConfig('nvidia', '["nvidia.com/gpu"]');
      const hardwareProfile = mockHardwareProfile({
        identifiers: ['nvidia.com/gpu', 'amd.com/gpu'].map((identifier) => ({
          identifier,
          displayName: identifier,
          resourceType: IdentifierResourceType.ACCELERATOR,
          defaultCount: 1,
          minCount: 1,
          maxCount: 4,
        })),
      });
      const result = resolveLoaded(
        undefined,
        { configs: includeNvidia ? [amd, nvidia] : [amd] },
        { hardwareProfile },
      );
      expect(result.autoSelect).toBe(true);
      expect(result.selectedConfig).toBe(amd);
    },
  );

  it('defaults to the built-in placeholder (Manual) when nothing matches', () => {
    const result = resolveLoaded(undefined, { configs: [makeConfig('rocm')] }, {});
    expect(result.selectedConfig).toBe(ACCELERATOR_CONFIG_DEFAULT);
    expect(result.autoSelect).toBe(false);
  });

  it('auto-suggests the first compatible config and starts on Automatic', () => {
    const rocm = makeConfig('rocm', '["amd.com/gpu"]');
    const secondRocm = makeConfig('second-rocm', '["amd.com/gpu"]');
    const hardwareProfile = {
      spec: {
        identifiers: [
          {
            identifier: 'amd.com/gpu',
            resourceType: IdentifierResourceType.ACCELERATOR,
          },
        ],
      },
    } as never;
    const result = resolveLoaded(
      undefined,
      { configs: [rocm, makeConfig('cuda'), secondRocm] },
      { hardwareProfile },
    );
    expect(result.selectedConfig).toEqual(rocm);
    expect(result.autoSelect).toBe(true);
  });

  it('does not auto-suggest when the accelerator matches no config', () => {
    const hardwareProfile = mockHardwareProfile({
      identifiers: [
        {
          identifier: 'nvidia.com/gpu',
          displayName: 'GPU',
          resourceType: IdentifierResourceType.ACCELERATOR,
          defaultCount: 1,
          minCount: 1,
          maxCount: 4,
        },
      ],
    });
    const result = resolveLoaded(
      undefined,
      { configs: [makeConfig('rocm', '["amd.com/gpu"]'), makeConfig('gaudi')] },
      { hardwareProfile },
    );
    expect(result.selectedConfig).toBe(ACCELERATOR_CONFIG_DEFAULT);
    expect(result.autoSelect).toBe(false);
  });

  it('does not auto-suggest with multiple candidates but no hardware profile', () => {
    const result = resolveLoaded(undefined, {
      configs: [makeConfig('rocm', '["amd.com/gpu"]'), makeConfig('nvidia', '["nvidia.com/gpu"]')],
    });
    expect(result.selectedConfig).toBe(ACCELERATOR_CONFIG_DEFAULT);
    expect(result.autoSelect).toBe(false);
  });

  it('does not auto-suggest with multiple candidates and a profile without accelerators', () => {
    const cpuOnlyProfile = mockHardwareProfile({
      identifiers: [
        {
          identifier: 'example.com/cpu',
          displayName: 'CPU',
          resourceType: IdentifierResourceType.CPU,
          defaultCount: 1,
          minCount: 1,
          maxCount: 4,
        },
      ],
    });
    const result = resolveLoaded(
      undefined,
      {
        configs: [
          makeConfig('rocm', '["amd.com/gpu"]'),
          makeConfig('nvidia', '["nvidia.com/gpu"]'),
        ],
      },
      { hardwareProfile: cpuOnlyProfile },
    );
    expect(result.selectedConfig).toBe(ACCELERATOR_CONFIG_DEFAULT);
    expect(result.autoSelect).toBe(false);
  });

  it('auto-suggests a single compatible config among incompatible candidates', () => {
    const rocm = makeConfig('rocm', '["amd.com/gpu"]');
    const hardwareProfile = mockHardwareProfile({
      identifiers: [
        {
          identifier: 'amd.com/gpu',
          displayName: 'AMD GPU',
          resourceType: IdentifierResourceType.ACCELERATOR,
          defaultCount: 1,
          minCount: 1,
          maxCount: 4,
        },
      ],
    });
    const result = resolveLoaded(
      undefined,
      { configs: [makeConfig('cuda', '["nvidia.com/gpu"]'), rocm] },
      { hardwareProfile },
    );
    expect(result.selectedConfig).toBe(rocm);
    expect(result.autoSelect).toBe(true);
  });

  it('does not auto-suggest a config when only a non-accelerator identifier matches', () => {
    const result = resolveLoaded(
      undefined,
      { configs: [makeConfig('gpu-named-resource', '["example.com/cpu"]')] },
      {
        hardwareProfile: {
          spec: {
            identifiers: [
              {
                identifier: 'example.com/cpu',
                resourceType: IdentifierResourceType.CPU,
              },
            ],
          },
        } as never,
      },
    );
    expect(result.selectedConfig).toBe(ACCELERATOR_CONFIG_DEFAULT);
    expect(result.autoSelect).toBe(false);
  });
});

describe('AcceleratorConfigFieldComponent radio behavior', () => {
  const rocm = makeConfig('rocm', '["amd.com/gpu"]');
  const hardwareProfile = {
    spec: {
      identifiers: [
        {
          identifier: 'amd.com/gpu',
          resourceType: IdentifierResourceType.ACCELERATOR,
        },
      ],
    },
  } as never;

  const renderComponent = (
    value: React.ComponentProps<typeof AcceleratorConfigFieldComponent>['value'],
    onChange = jest.fn(),
  ) => {
    render(
      <AcceleratorConfigFieldComponent
        id="accelerator-config"
        value={value}
        onChange={onChange}
        externalData={{ data: { configs: [rocm] }, loaded: true }}
        dependencies={{
          topologyFieldData: { topologyType: TopologyType.SINGLE_NODE },
          hardwareProfile,
        }}
        isEditing={false}
      />,
    );
    return onChange;
  };

  it('checks the Automatic radio when the persisted value is autoSelect', () => {
    renderComponent({ selectedConfig: rocm, autoSelect: true, suggestion: rocm });
    expect(screen.getByTestId('model-server-auto-select-radio')).toBeChecked();
    // The read-only suggestion summary renders (not the manual dropdown).
    expect(screen.getByTestId('model-server-auto-select-suggestion')).toBeInTheDocument();
  });

  it('writes only intent when Automatic is clicked', () => {
    const onChange = renderComponent({
      selectedConfig: ACCELERATOR_CONFIG_DEFAULT,
      autoSelect: false,
      suggestion: rocm,
    });
    fireEvent.click(screen.getByTestId('model-server-auto-select-radio'));
    expect(onChange).toHaveBeenCalledWith({ autoSelect: true });
  });

  it('clears the automatic config on CPU and restores it when the match returns', () => {
    const resolve = reducerFunctions.resolveEffectiveValue;
    const context = {
      storedIntent: { autoSelect: true },
      externalData: { loaded: true, data: { configs: [rocm] } },
    };
    expect(resolve?.({ ...context, dependencies: {} })).toEqual({
      autoSelect: false,
      selectedConfig: ACCELERATOR_CONFIG_DEFAULT,
    });
    expect(resolve?.({ ...context, dependencies: { hardwareProfile } })).toMatchObject({
      autoSelect: true,
      selectedConfig: rocm,
    });
  });

  it('persists autoSelect=false when Manual is re-selected', () => {
    const onChange = renderComponent({ selectedConfig: rocm, autoSelect: true });
    fireEvent.click(screen.getByTestId('model-server-manual-select-radio'));
    expect(onChange).toHaveBeenCalledWith({
      selectedConfig: ACCELERATOR_CONFIG_DEFAULT,
      autoSelect: false,
    });
  });
});

describe('AcceleratorConfigFieldComponent edit configRef resolution', () => {
  const rocm = makeConfig('rocm', '["amd.com/gpu"]');

  const resolve = reducerFunctions.resolveEffectiveValue;

  it('shows the existing load error alert when the saved edit reference cannot be resolved', () => {
    const onChange = jest.fn();
    const props = { id: 'accelerator-config', onChange, isEditing: true };
    const pending = { configRef: 'rocm' };
    const { rerender } = render(<AcceleratorConfigFieldComponent {...props} value={pending} />);
    expect(screen.getByText('Loading accelerator configurations')).toBeInTheDocument();
    const externalData = { data: { configs: [rocm] }, loaded: true };
    rerender(
      <AcceleratorConfigFieldComponent {...props} value={pending} externalData={externalData} />,
    );
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByText('Loading accelerator configurations')).not.toBeInTheDocument();
    expect(screen.getByText('Unable to load accelerator configurations')).toBeVisible();
    expect(
      screen.queryByTestId('serving-runtime-template-selection-toggle'),
    ).not.toBeInTheDocument();
    rerender(
      <AcceleratorConfigFieldComponent
        {...props}
        value={{ selectedConfig: rocm }}
        externalData={externalData}
      />,
    );
    expect(screen.getByTestId('serving-runtime-template-selection-toggle')).toHaveTextContent(
      'rocm',
    );
  });

  it('should show only a known saved selection if discovery fails on edit', () => {
    const onChange = jest.fn();
    const props = {
      id: 'accelerator-config',
      onChange,
      isEditing: true,
      externalData: { data: { configs: [] }, loaded: false, loadError: new Error('Forbidden') },
    };
    const { rerender } = render(
      <AcceleratorConfigFieldComponent {...props} value={{ configRef: 'rocm' }} />,
    );
    expect(screen.getByText('Unable to load accelerator configurations')).toBeVisible();
    expect(
      screen.queryByTestId('serving-runtime-template-selection-toggle'),
    ).not.toBeInTheDocument();

    rerender(<AcceleratorConfigFieldComponent {...props} value={{ selectedConfig: rocm }} />);
    expect(screen.getByTestId('serving-runtime-template-selection-toggle')).toHaveTextContent(
      'rocm',
    );
    expect(screen.getByText('Unable to load accelerator configurations')).toBeVisible();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('lists accelerator configs when no topology field is present (llmdTemplates off)', () => {
    // Regression: with the topology field absent the deployment is implicitly single-node, so
    // single-node configs must still be selectable. Previously visibleConfigs was empty here, so the
    // Manual dropdown only offered the built-in option in the vLLMDeploymentOnMaaS-on/llmdTemplates-off combo.
    const onChange = jest.fn();
    render(
      <AcceleratorConfigFieldComponent
        id="accelerator-config"
        value={{ selectedConfig: ACCELERATOR_CONFIG_DEFAULT, autoSelect: false }}
        onChange={onChange}
        externalData={{ data: { configs: [rocm] }, loaded: true }}
        dependencies={{}}
        isEditing={false}
      />,
    );
    fireEvent.click(screen.getByTestId('serving-runtime-template-selection-toggle'));
    expect(screen.getByTestId(`servingRuntime ${rocm.metadata.name}`)).toBeInTheDocument();
  });

  it('labels a config from the deployment project namespace as project-scoped', () => {
    // The local copy created at deploy time lives in the deployment's project namespace and is folded
    // into the list on edit; it must render under the project-scoped group, not global.
    const localCopy: LLMInferenceServiceConfigKind = {
      ...makeConfig('my-deployment-rocm'),
      metadata: { name: 'my-deployment-rocm', namespace: 'my-project', labels: {} },
    };
    const onChange = jest.fn();
    render(
      <AcceleratorConfigFieldComponent
        id="accelerator-config"
        value={{ selectedConfig: localCopy, autoSelect: false }}
        onChange={onChange}
        externalData={{ data: { configs: [localCopy] }, loaded: true }}
        dependencies={{
          topologyFieldData: { topologyType: TopologyType.SINGLE_NODE },
          project: { projectName: 'my-project', setProjectName: jest.fn() },
        }}
        isEditing={false}
      />,
    );
    fireEvent.click(screen.getByTestId('serving-runtime-template-selection-toggle'));
    const menuItem = screen.getByTestId('servingRuntime my-deployment-rocm');
    expect(
      within(screen.getByTestId('project-scoped-serving-runtimes')).getByTestId(
        'servingRuntime my-deployment-rocm',
      ),
    ).toBe(menuItem);
  });

  it('resolves a configRef into the referenced config on edit', () => {
    const value = resolve?.({
      existingFieldData: { configRef: 'rocm' },
      dependencies: {},
      externalData: { loaded: true, data: { configs: [rocm] } },
    });
    expect(value?.selectedConfig).toBe(rocm);
  });

  it('preserves an unresolved saved config reference and blocks saving an unrelated edit', () => {
    const saved = { configRef: 'missing-copy' };
    // The global list loaded, but it does not contain the saved project-local config.
    const externalData = { loaded: true, data: { configs: [rocm] } };
    const context = { existingFieldData: saved, dependencies: {}, externalData };
    const value = resolve?.(context);
    expect(value).toEqual(saved);
    expect(reducerFunctions.validationSchema?.safeParse(value).success).toBe(false);

    const explicitBuiltIn = { autoSelect: false, selectedConfig: ACCELERATOR_CONFIG_DEFAULT };
    const replacement = resolve?.({ ...context, storedIntent: explicitBuiltIn });
    expect(replacement?.selectedConfig).toBe(ACCELERATOR_CONFIG_DEFAULT);
    expect(reducerFunctions.validationSchema?.safeParse(replacement).success).toBe(true);
  });
});

describe('useAcceleratorConfigData', () => {
  const mockProject = { projectName: 'my-project', setProjectName: jest.fn() };

  const setDashboardConfigs = (configs: LLMInferenceServiceConfigKind[]) => {
    mockUseFetchLLMInferenceServiceConfigs.mockReturnValue({
      data: configs,
      loaded: true,
      refresh: jest.fn(),
    });
  };

  const setReferencedConfig = (
    config: LLMInferenceServiceConfigKind | null,
    { loaded = true, error }: { loaded?: boolean; error?: Error } = {},
  ) => {
    mockUseFetchLLMInferenceServiceConfig.mockReturnValue({
      data: config,
      loaded,
      error,
      refresh: jest.fn(),
    });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    setDashboardConfigs([makeConfig('rocm')]);
    setReferencedConfig(null);
  });

  it('returns the enabled dashboard configs', () => {
    const renderResult = testHook(useAcceleratorConfigData)({});
    expect(renderResult.result.current.data.configs).toEqual([makeConfig('rocm')]);
    expect(renderResult.result.current.loaded).toBe(true);
  });

  it('fetches the referenced config by name from the project namespace (edit flow)', () => {
    testHook(useAcceleratorConfigData)({
      configRef: 'my-deployment-rocm',
      project: mockProject,
    });
    expect(mockUseFetchLLMInferenceServiceConfig).toHaveBeenCalledWith(
      'my-deployment-rocm',
      'my-project',
    );
  });

  it('folds the referenced local-copy config into the configs so edit can resolve it', () => {
    // The persisted accelerator baseRef points at a project-namespace local copy that is NOT in the
    // dashboard config list; it must be added so the edit form can pre-select it.
    const localCopy: LLMInferenceServiceConfigKind = {
      ...makeConfig('my-deployment-rocm'),
      metadata: { name: 'my-deployment-rocm', namespace: 'my-project', labels: {} },
    };
    setReferencedConfig(localCopy);

    const renderResult = testHook(useAcceleratorConfigData)({
      configRef: 'my-deployment-rocm',
      project: mockProject,
    });

    expect(renderResult.result.current.data.configs).toEqual([makeConfig('rocm'), localCopy]);
  });

  it('does not duplicate the referenced config if it is already a dashboard config', () => {
    setReferencedConfig(makeConfig('rocm'));
    const renderResult = testHook(useAcceleratorConfigData)({
      configRef: 'rocm',
      project: mockProject,
    });
    expect(renderResult.result.current.data.configs).toEqual([makeConfig('rocm')]);
  });
});
