import {
  DataScienceStackComponent,
  type FeatureFlag,
  SupportedArea,
} from '@odh-dashboard/plugin-core/areas';
import type { DataScienceClusterKindStatus } from '@odh-dashboard/k8s-core';
import { mockDscStatus } from '@odh-dashboard/plugin-core/__mocks__/mockDscStatus';
import { mockDashboardConfig } from '@odh-dashboard/k8s-core/__mocks__/mockDashboardConfig';
import { mockDsciStatus } from '@odh-dashboard/plugin-core/__mocks__/mockDsciStatus';
import { getAreaStateMap, SupportedAreasStateMap } from '#~/concepts/areas/const';
import { isAreaAvailable } from '#~/concepts/areas/utils';

describe('isAreaAvailable', () => {
  it.each([
    [null, false],
    [mockDscStatus({ components: { workbenches: { managementState: 'Managed' } } }), false],
    [mockDscStatus({ components: { workbenchesV2: { managementState: 'Removed' } } }), false],
    [mockDscStatus({ components: { workbenchesV2: { managementState: 'Managed' } } }), true],
  ] as const)('gates notebooks on DSC Workspaces (%j)', (dsc, enabled) => {
    // Published remotes can still reference flags removed from the host's types.
    const internalStateMap = getAreaStateMap([
      {
        type: 'app.area',
        properties: {
          id: SupportedArea.PLUGIN_NOTEBOOKS,
          featureFlags: ['workbenchesV2' as FeatureFlag],
        },
      },
    ]);
    expect(
      isAreaAvailable(SupportedArea.PLUGIN_NOTEBOOKS, mockDashboardConfig({}).spec, dsc, null, {
        internalStateMap,
        flagState: {},
      }).status,
    ).toBe(enabled);
  });

  describe('community plugins settings', () => {
    it('should show the settings area when the dashboard feature flag is not disabled', () => {
      const isAvailable = isAreaAvailable(
        SupportedArea.COMMUNITY_PLUGINS_SETTINGS,
        mockDashboardConfig({}).spec,
        null,
        null,
      );

      expect(isAvailable.status).toBe(true);
      expect(isAvailable.featureFlags).toEqual({ hideCommunityPluginsSettingsPage: 'on' });
    });

    it('should hide the settings area when the dashboard feature flag disables it', () => {
      const isAvailable = isAreaAvailable(
        SupportedArea.COMMUNITY_PLUGINS_SETTINGS,
        mockDashboardConfig({ hideCommunityPluginsSettingsPage: true }).spec,
        null,
        null,
      );

      expect(isAvailable.status).toBe(false);
      expect(isAvailable.featureFlags).toEqual({ hideCommunityPluginsSettingsPage: 'off' });
    });
  });

  describe('v1 Operator (deprecated)', () => {
    it('should enable component (flag true)', () => {
      const isAvailable = isAreaAvailable(
        SupportedArea.DS_PIPELINES,
        mockDashboardConfig({ disablePipelines: false }).spec,
        null,
        null,
      );

      expect(isAvailable.status).toBe(true);
      expect(isAvailable.featureFlags).toEqual({ disablePipelines: 'on' });
      expect(isAvailable.reliantAreas).toBe(null);
      expect(isAvailable.requiredComponents).toBe(null);
    });

    it('should disable component (flag false)', () => {
      const isAvailable = isAreaAvailable(
        SupportedArea.DS_PIPELINES,
        mockDashboardConfig({ disablePipelines: true }).spec,
        null,
        null,
      );

      expect(isAvailable.status).not.toBe(true);
      expect(isAvailable.featureFlags).toEqual({ disablePipelines: 'off' });
      expect(isAvailable.reliantAreas).toBe(null);
      expect(isAvailable.requiredComponents).toBe(null);
    });

    it('should enable area when not a feature flag component', () => {
      const isAvailable = isAreaAvailable(
        SupportedArea.WORKBENCHES,
        mockDashboardConfig({}).spec,
        null,
        null,
      );

      expect(isAvailable.status).toBe(true);
      expect(isAvailable.featureFlags).toBe(null);
      expect(isAvailable.reliantAreas).toEqual({ [SupportedArea.DS_PROJECTS_VIEW]: true });
      expect(isAvailable.requiredComponents).toBe(null);
    });
  });

  describe('v3 Operator', () => {
    describe('flags and cluster states', () => {
      it('should enable area (flag true, cluster true)', () => {
        const isAvailable = isAreaAvailable(
          SupportedArea.DS_PIPELINES,
          mockDashboardConfig({ disablePipelines: false }).spec,
          mockDscStatus({
            components: {
              [DataScienceStackComponent.DS_PIPELINES]: { managementState: 'Managed' },
            },
          }),
          mockDsciStatus({}),
        );

        expect(isAvailable.status).toBe(true);
        expect(isAvailable.featureFlags).toEqual({ disablePipelines: 'on' });
        expect(isAvailable.reliantAreas).toBe(null);
        expect(isAvailable.requiredComponents).toEqual({
          [DataScienceStackComponent.DS_PIPELINES]: true,
        });
      });

      it('should disable area (flag true, cluster false)', () => {
        const isAvailable = isAreaAvailable(
          SupportedArea.DS_PIPELINES,
          mockDashboardConfig({ disablePipelines: false }).spec,
          mockDscStatus({
            components: {
              [DataScienceStackComponent.DS_PIPELINES]: { managementState: 'Removed' },
            },
          }),
          mockDsciStatus({}),
        );

        expect(isAvailable.status).not.toBe(true);
        expect(isAvailable.featureFlags).toEqual({ disablePipelines: 'on' });
        expect(isAvailable.reliantAreas).toBe(null);
        expect(isAvailable.requiredComponents).toEqual({
          [DataScienceStackComponent.DS_PIPELINES]: false,
        });
      });

      it('should disable area (flag false, cluster true)', () => {
        const isAvailable = isAreaAvailable(
          SupportedArea.DS_PIPELINES,
          mockDashboardConfig({ disablePipelines: true }).spec,
          mockDscStatus({
            components: {
              [DataScienceStackComponent.DS_PIPELINES]: { managementState: 'Managed' },
            },
          }),
          mockDsciStatus({}),
        );

        expect(isAvailable.status).not.toBe(true);
        expect(isAvailable.featureFlags).toEqual({ disablePipelines: 'off' });
        expect(isAvailable.reliantAreas).toBe(null);
        expect(isAvailable.requiredComponents).toEqual({
          [DataScienceStackComponent.DS_PIPELINES]: true,
        });
      });

      it('should disable area (flag false, cluster false)', () => {
        const isAvailable = isAreaAvailable(
          SupportedArea.DS_PIPELINES,
          mockDashboardConfig({ disablePipelines: true }).spec,
          mockDscStatus({
            components: {
              [DataScienceStackComponent.DS_PIPELINES]: { managementState: 'Removed' },
            },
          }),
          mockDsciStatus({}),
        );

        expect(isAvailable.status).not.toBe(true);
        expect(isAvailable.featureFlags).toEqual({ disablePipelines: 'off' });
        expect(isAvailable.reliantAreas).toBe(null);
        expect(isAvailable.requiredComponents).toEqual({
          [DataScienceStackComponent.DS_PIPELINES]: false,
        });
      });

      it('should enable area (no flag, cluster true)', () => {
        const isAvailable = isAreaAvailable(
          SupportedArea.WORKBENCHES,
          mockDashboardConfig({}).spec,
          mockDscStatus({
            components: { [DataScienceStackComponent.WORKBENCHES]: { managementState: 'Managed' } },
          }),
          mockDsciStatus({}),
        );

        expect(isAvailable.status).toBe(true);
        expect(isAvailable.featureFlags).toBe(null);
        expect(isAvailable.reliantAreas).toEqual({ [SupportedArea.DS_PROJECTS_VIEW]: true });
        expect(isAvailable.requiredComponents).toEqual({
          [DataScienceStackComponent.WORKBENCHES]: true,
        });
      });

      it('should disable area (no flag, cluster false)', () => {
        const isAvailable = isAreaAvailable(
          SupportedArea.WORKBENCHES,
          mockDashboardConfig({}).spec,
          mockDscStatus({
            components: { [DataScienceStackComponent.WORKBENCHES]: { managementState: 'Removed' } },
          }),
          mockDsciStatus({}),
        );

        expect(isAvailable.status).not.toBe(true);
        expect(isAvailable.featureFlags).toBe(null);
        expect(isAvailable.reliantAreas).toEqual({ [SupportedArea.DS_PROJECTS_VIEW]: true });
        expect(isAvailable.requiredComponents).toEqual({
          [DataScienceStackComponent.WORKBENCHES]: false,
        });
      });
    });

    /**
     * These tests rely on Custom Serving Runtime being in a specific configuration, we may need to replace
     * these tests if these become obsolete.
     */
    describe('reliantAreas', () => {
      it('should enable area if at least one reliant area is enabled', () => {
        // Make sure this test is valid
        expect(SupportedAreasStateMap[SupportedArea.CUSTOM_RUNTIMES].reliantAreas).toEqual([
          SupportedArea.MODEL_SERVING,
        ]);

        // Test both reliant areas
        const isAvailableReliantCustomRuntimes = isAreaAvailable(
          SupportedArea.CUSTOM_RUNTIMES,
          mockDashboardConfig({ disableModelServing: false }).spec,
          mockDscStatus({}),
          mockDsciStatus({}),
        );

        expect(isAvailableReliantCustomRuntimes.status).toBe(true);
        expect(isAvailableReliantCustomRuntimes.featureFlags).toEqual({
          disableCustomServingRuntimes: 'on',
        });
        expect(isAvailableReliantCustomRuntimes.reliantAreas).toEqual({
          [SupportedArea.MODEL_SERVING]: true,
        });
        expect(isAvailableReliantCustomRuntimes.requiredComponents).toBe(null);
      });

      it('should disable area if reliant areas are all disabled', () => {
        // Make sure this test is valid
        expect(SupportedAreasStateMap[SupportedArea.CUSTOM_RUNTIMES].reliantAreas).toEqual([
          SupportedArea.MODEL_SERVING,
        ]);

        // Test areas disabled
        const isAvailable = isAreaAvailable(
          SupportedArea.CUSTOM_RUNTIMES,
          mockDashboardConfig({ disableModelServing: true }).spec,
          mockDscStatus({}),
          mockDsciStatus({}),
        );

        expect(isAvailable.status).not.toBe(true);
        expect(isAvailable.featureFlags).toEqual({ disableCustomServingRuntimes: 'on' });
        expect(isAvailable.reliantAreas).toEqual({
          [SupportedArea.MODEL_SERVING]: false,
        });
        expect(isAvailable.requiredComponents).toBe(null);
      });
    });

    describe('catalog areas independent of MODEL_REGISTRY', () => {
      it('should enable Model Catalog even when Model Registry is disabled', () => {
        const isAvailable = isAreaAvailable(
          SupportedArea.MODEL_CATALOG,
          mockDashboardConfig({ disableModelCatalog: false, disableModelRegistry: true }).spec,
          mockDscStatus({
            components: {
              [DataScienceStackComponent.MODEL_REGISTRY]: { managementState: 'Managed' },
            },
          }),
          mockDsciStatus({}),
        );

        expect(isAvailable.status).toBe(true);
        expect(isAvailable.featureFlags).toEqual({ disableModelCatalog: 'on' });
        expect(isAvailable.reliantAreas).toBe(null);
      });

      it('should enable MCP Catalog even when Model Registry is disabled', () => {
        const isAvailable = isAreaAvailable(
          SupportedArea.MCP_CATALOG,
          mockDashboardConfig({ mcpCatalog: true, disableModelRegistry: true }).spec,
          mockDscStatus({
            components: {
              [DataScienceStackComponent.MODEL_REGISTRY]: { managementState: 'Managed' },
            },
          }),
          mockDsciStatus({}),
        );

        expect(isAvailable.status).toBe(true);
        expect(isAvailable.featureFlags).toEqual({ mcpCatalog: 'on' });
        expect(isAvailable.reliantAreas).toBe(null);
      });

      it('should enable Agents Catalog when flag is on and Model Registry component is available', () => {
        const isAvailable = isAreaAvailable(
          SupportedArea.AGENTS_CATALOG,
          mockDashboardConfig({ agentsCatalog: true }).spec,
          mockDscStatus({
            components: {
              [DataScienceStackComponent.MODEL_REGISTRY]: { managementState: 'Managed' },
            },
          }),
          mockDsciStatus({}),
        );

        expect(isAvailable.status).toBe(true);
        expect(isAvailable.featureFlags).toEqual({ agentsCatalog: 'on' });
        expect(isAvailable.reliantAreas).toBe(null);
      });

      it('should disable Agents Catalog when flag is off', () => {
        const isAvailable = isAreaAvailable(
          SupportedArea.AGENTS_CATALOG,
          mockDashboardConfig({ agentsCatalog: false }).spec,
          mockDscStatus({
            components: {
              [DataScienceStackComponent.MODEL_REGISTRY]: { managementState: 'Managed' },
            },
          }),
          mockDsciStatus({}),
        );

        expect(isAvailable.status).toBe(false);
        expect(isAvailable.featureFlags).toEqual({ agentsCatalog: 'off' });
      });
    });

    describe('devFlags', () => {
      it('should enable area if dev flag is true', () => {
        const testDevArea = 'TestDevArea';
        const testDevFlag = 'disableTestDevArea';

        const mockAreasStateMap = {
          [testDevArea]: {
            devFlags: [testDevFlag],
          },
        };

        const isAvailable = isAreaAvailable(testDevArea, mockDashboardConfig({}).spec, null, null, {
          internalStateMap: mockAreasStateMap,
          // set to false since the flag is inverted because it starts with 'disable'
          flagState: { [testDevFlag]: false },
        });

        expect(isAvailable.status).toBe(true);
        expect(isAvailable.devFlags).toEqual({ [testDevFlag]: 'on' });
      });

      it('should enable Guided Tour by default when guidedTour is unset', () => {
        const isAvailable = isAreaAvailable(
          SupportedArea.GUIDED_TOUR,
          mockDashboardConfig({}).spec,
          null,
          null,
        );

        expect(isAvailable.status).toBe(true);
        expect(isAvailable.devFlags).toEqual({ guidedTour: 'on' });
        expect(isAvailable.featureFlags).toBe(null);
      });

      it('should disable Guided Tour when guidedTour is overridden to false', () => {
        const isAvailable = isAreaAvailable(
          SupportedArea.GUIDED_TOUR,
          mockDashboardConfig({}).spec,
          null,
          null,
          { internalStateMap: SupportedAreasStateMap, flagState: { guidedTour: false } },
        );

        expect(isAvailable.status).toBe(false);
        expect(isAvailable.devFlags).toEqual({ guidedTour: 'off' });
      });

      it('should disable Unified Project Selector by default', () => {
        const isAvailable = isAreaAvailable(
          SupportedArea.UNIFIED_PROJECT_SELECTOR,
          mockDashboardConfig({}).spec,
          null,
          null,
        );

        expect(isAvailable.status).toBe(false);
        expect(isAvailable.devFlags).toEqual({ unifiedProjectSelector: 'off' });
        expect(isAvailable.featureFlags).toBe(null);
      });
    });

    describe('customCondition', () => {
      const testArea = 'TestCustomConditionArea';

      it('should enable area when customCondition returns true', () => {
        const mockAreasStateMap = {
          [testArea]: {
            customCondition: () => true,
          },
        };

        const isAvailable = isAreaAvailable(
          testArea,
          mockDashboardConfig({}).spec,
          mockDscStatus({}),
          mockDsciStatus({}),
          { internalStateMap: mockAreasStateMap, flagState: {} },
        );

        expect(isAvailable.status).toBe(true);
      });

      it('should disable area when customCondition returns false', () => {
        const mockAreasStateMap = {
          [testArea]: {
            customCondition: () => false,
          },
        };

        const isAvailable = isAreaAvailable(
          testArea,
          mockDashboardConfig({}).spec,
          mockDscStatus({}),
          mockDsciStatus({}),
          { internalStateMap: mockAreasStateMap, flagState: {} },
        );

        expect(isAvailable.status).toBe(false);
      });

      it('should pass dscStatus to customCondition', () => {
        const dscStatus = mockDscStatus({});
        const customCondition = jest.fn(() => true);
        const mockAreasStateMap = { [testArea]: { customCondition } };

        isAreaAvailable(testArea, mockDashboardConfig({}).spec, dscStatus, mockDsciStatus({}), {
          internalStateMap: mockAreasStateMap,
          flagState: {},
        });

        expect(customCondition).toHaveBeenCalledWith(expect.objectContaining({ dscStatus }));
      });

      it('should not affect status when customCondition is absent', () => {
        const mockAreasStateMap = { [testArea]: {} };

        const isAvailable = isAreaAvailable(
          testArea,
          mockDashboardConfig({}).spec,
          mockDscStatus({}),
          mockDsciStatus({}),
          { internalStateMap: mockAreasStateMap, flagState: {} },
        );

        expect(isAvailable.status).toBe(true);
      });
    });
  });

  describe('LLM admin page areas', () => {
    it('should make LLMD_TOPOLOGY_CONFIGS available when llmdTemplates is true', () => {
      const isAvailable = isAreaAvailable(
        SupportedArea.LLMD_TOPOLOGY_CONFIGS,
        mockDashboardConfig({
          llmdTemplates: true,
          disableLLMd: false,
          disableModelServing: false,
          disableKServe: false,
        }).spec,
        mockDscStatus({
          components: {
            [DataScienceStackComponent.K_SERVE]: { managementState: 'Managed' },
          },
        }),
        mockDsciStatus({}),
      );

      expect(isAvailable.status).toBe(true);
      expect(isAvailable.featureFlags).toEqual({ llmdTemplates: 'on' });
      expect(isAvailable.reliantAreas).toEqual({ [SupportedArea.LLMD_SERVING]: true });
    });

    it('should hide LLMD_TOPOLOGY_CONFIGS when llmdTemplates is false', () => {
      const isAvailable = isAreaAvailable(
        SupportedArea.LLMD_TOPOLOGY_CONFIGS,
        mockDashboardConfig({
          llmdTemplates: false,
          disableLLMd: false,
          disableModelServing: false,
          disableKServe: false,
        }).spec,
        mockDscStatus({
          components: {
            [DataScienceStackComponent.K_SERVE]: { managementState: 'Managed' },
          },
        }),
        mockDsciStatus({}),
      );

      expect(isAvailable.status).toBe(false);
      expect(isAvailable.featureFlags).toEqual({ llmdTemplates: 'off' });
    });

    it('should make VLLM_ON_MAAS available when vLLMDeploymentOnMaaS is true and LLMD_SERVING is available', () => {
      const isAvailable = isAreaAvailable(
        SupportedArea.VLLM_ON_MAAS,
        mockDashboardConfig({
          vLLMDeploymentOnMaaS: true,
          disableLLMd: false,
          disableModelServing: false,
          disableKServe: false,
        }).spec,
        mockDscStatus({
          components: {
            [DataScienceStackComponent.K_SERVE]: { managementState: 'Managed' },
          },
        }),
        mockDsciStatus({}),
      );

      expect(isAvailable.status).toBe(true);
      expect(isAvailable.featureFlags).toEqual({ vLLMDeploymentOnMaaS: 'on' });
      expect(isAvailable.reliantAreas).toEqual({ [SupportedArea.LLMD_SERVING]: true });
    });

    it('should hide VLLM_ON_MAAS when vLLMDeploymentOnMaaS is false', () => {
      const isAvailable = isAreaAvailable(
        SupportedArea.VLLM_ON_MAAS,
        mockDashboardConfig({
          vLLMDeploymentOnMaaS: false,
          disableLLMd: false,
          disableModelServing: false,
          disableKServe: false,
        }).spec,
        mockDscStatus({
          components: {
            [DataScienceStackComponent.K_SERVE]: { managementState: 'Managed' },
          },
        }),
        mockDsciStatus({}),
      );

      expect(isAvailable.status).toBe(false);
      expect(isAvailable.featureFlags).toEqual({ vLLMDeploymentOnMaaS: 'off' });
    });

    it('should hide LLMD_TOPOLOGY_CONFIGS when LLMD_SERVING is disabled', () => {
      const isAvailable = isAreaAvailable(
        SupportedArea.LLMD_TOPOLOGY_CONFIGS,
        mockDashboardConfig({
          llmdTemplates: true,
          disableLLMd: true,
        }).spec,
        null,
        null,
      );

      expect(isAvailable.status).toBe(false);
      expect(isAvailable.reliantAreas).toEqual({ [SupportedArea.LLMD_SERVING]: false });
    });
  });

  describe('ROLE_MANAGEMENT area', () => {
    it('should be available when roleManagement flag is true', () => {
      const isAvailable = isAreaAvailable(
        SupportedArea.ROLE_MANAGEMENT,
        mockDashboardConfig({ roleManagement: true }).spec,
        null,
        null,
      );

      expect(isAvailable.status).toBe(true);
      expect(isAvailable.featureFlags).toEqual({ roleManagement: 'on' });
    });

    it('should not be available when roleManagement flag is false', () => {
      const isAvailable = isAreaAvailable(
        SupportedArea.ROLE_MANAGEMENT,
        mockDashboardConfig({ roleManagement: false }).spec,
        null,
        null,
      );

      expect(isAvailable.status).toBe(false);
      expect(isAvailable.featureFlags).toEqual({ roleManagement: 'off' });
    });

    it('should be available by default (flag defaults to true for GA)', () => {
      const isAvailable = isAreaAvailable(
        SupportedArea.ROLE_MANAGEMENT,
        mockDashboardConfig({}).spec,
        null,
        null,
      );

      expect(isAvailable.status).toBe(true);
      expect(isAvailable.featureFlags).toEqual({ roleManagement: 'on' });
    });
  });

  describe('DS_PIPELINES_ARGO_INVALID area', () => {
    const argoCondition = (status: string) => [{ type: 'CapabilityDSPv2Argo', status }];

    it('should be available when an unmanaged Argo install blocks pipelines', () => {
      const isAvailable = isAreaAvailable(
        SupportedArea.DS_PIPELINES_ARGO_INVALID,
        mockDashboardConfig({ disablePipelines: false }).spec,
        mockDscStatus({ conditions: argoCondition('False') }),
        null,
      );

      expect(isAvailable.status).toBe(true);
    });

    it('should be unavailable when the DSC status is null', () => {
      const isAvailable = isAreaAvailable(
        SupportedArea.DS_PIPELINES_ARGO_INVALID,
        mockDashboardConfig({ disablePipelines: false }).spec,
        null,
        null,
      );

      expect(isAvailable.status).toBe(false);
    });

    it.each(['True', 'Unknown'])(
      'should be unavailable when the Argo condition is %s',
      (status) => {
        const isAvailable = isAreaAvailable(
          SupportedArea.DS_PIPELINES_ARGO_INVALID,
          mockDashboardConfig({ disablePipelines: false }).spec,
          mockDscStatus({ conditions: argoCondition(status) }),
          null,
        );

        expect(isAvailable.status).toBe(false);
      },
    );

    // `conditions` is typed as required, but the backend spreads live DSC status onto the
    // response, so a status object without it can reach the UI. Must not throw — an exception
    // here would break AreaContextProvider for every area, not just this one.
    it('should stay unavailable when the DSC status has no conditions array', () => {
      const dscStatus = mockDscStatus({});
      delete (dscStatus as Partial<DataScienceClusterKindStatus>).conditions;

      const run = () =>
        isAreaAvailable(
          SupportedArea.DS_PIPELINES_ARGO_INVALID,
          mockDashboardConfig({ disablePipelines: false }).spec,
          dscStatus,
          null,
        );

      expect(run).not.toThrow();
      expect(run().status).toBe(false);
    });

    it('should be unavailable when the Argo condition is absent', () => {
      const isAvailable = isAreaAvailable(
        SupportedArea.DS_PIPELINES_ARGO_INVALID,
        mockDashboardConfig({ disablePipelines: false }).spec,
        mockDscStatus({ conditions: [] }),
        null,
      );

      expect(isAvailable.status).toBe(false);
    });

    // Pins the deliberate omission of `reliantAreas: [DS_PIPELINES]`. This area reports a pipelines
    // failure, so it must not be gated on pipelines being available.
    it('should stay available when pipelines are disabled', () => {
      const isAvailable = isAreaAvailable(
        SupportedArea.DS_PIPELINES_ARGO_INVALID,
        mockDashboardConfig({ disablePipelines: true }).spec,
        mockDscStatus({ conditions: argoCondition('False') }),
        null,
      );

      expect(isAvailable.status).toBe(true);
      expect(isAvailable.reliantAreas).toBe(null);
    });
  });

  describe('FEATURE_STORE area', () => {
    it.each([
      { featureStore: 'Managed', dataRegistry: 'Removed', expected: true },
      { featureStore: 'Removed', dataRegistry: 'Managed', expected: false },
      { featureStore: 'Removed', dataRegistry: 'Removed', expected: false },
      { featureStore: 'Managed', dataRegistry: 'Managed', expected: true },
    ] as const)(
      'uses only Feature Store lifecycle when Feature Store is $featureStore and Data Registry is $dataRegistry',
      ({ featureStore, dataRegistry, expected }) => {
        const isAvailable = isAreaAvailable(
          SupportedArea.FEATURE_STORE,
          mockDashboardConfig({ disableFeatureStore: false }).spec,
          mockDscStatus({
            components: {
              [DataScienceStackComponent.FEATURE_STORE]: {
                managementState: featureStore,
              },
              [DataScienceStackComponent.DATA_REGISTRY]: {
                managementState: dataRegistry,
              },
            },
          }),
          null,
        );

        expect(isAvailable.status).toBe(expected);
        expect(isAvailable.featureFlags).toEqual({ disableFeatureStore: 'on' });
        expect(isAvailable.requiredComponents).toEqual({
          [DataScienceStackComponent.FEATURE_STORE]: featureStore === 'Managed',
        });
      },
    );
  });

  describe.each([
    {
      area: SupportedArea.FEATURE_STORE,
      component: DataScienceStackComponent.FEATURE_STORE,
      otherComponent: DataScienceStackComponent.DATA_REGISTRY,
      flags: { disableFeatureStore: false },
    },
    {
      area: SupportedArea.DATA_REGISTRY,
      component: DataScienceStackComponent.DATA_REGISTRY,
      otherComponent: DataScienceStackComponent.FEATURE_STORE,
      flags: { dataRegistry: true },
    },
  ])('$area shared operator readiness', ({ area, component, otherComponent, flags }) => {
    it.each(['False', 'Unknown', undefined] as const)(
      'should stay unavailable when enabled but FeastOperatorReady is %s',
      (status) => {
        const result = isAreaAvailable(
          area,
          mockDashboardConfig(flags).spec,
          mockDscStatus({
            conditions: status ? [{ type: 'FeastOperatorReady', status }] : [],
          }),
          null,
        );

        expect(result.status).toBe(false);
        expect(result.requiredComponents).toEqual({ [component]: true });
      },
    );

    it.each(['Managed', 'Unmanaged'] as const)(
      'should be available when %s and the shared operator is ready, independently of the other child',
      (managementState) => {
        const result = isAreaAvailable(
          area,
          mockDashboardConfig(flags).spec,
          mockDscStatus({
            components: {
              [component]: { managementState },
              [otherComponent]: { managementState: 'Removed' },
            },
          }),
          null,
        );

        expect(result.status).toBe(true);
      },
    );

    it.each(['Removed', undefined] as const)(
      'should stay unavailable when its lifecycle is %s even if the operator and other child are enabled',
      (managementState) => {
        const result = isAreaAvailable(
          area,
          mockDashboardConfig(flags).spec,
          mockDscStatus({
            components: {
              [component]: { managementState },
              [otherComponent]: { managementState: 'Managed' },
            },
          }),
          null,
        );

        expect(result.status).toBe(false);
      },
    );

    it('should stay unavailable when DSC status is missing', () => {
      const result = isAreaAvailable(area, mockDashboardConfig(flags).spec, null, null);

      expect(result.status).toBe(false);
    });

    it('should stay unavailable when DSC conditions are omitted', () => {
      const dscStatus = mockDscStatus({});
      // Kubernetes may omit an empty conditions array from the status payload.
      Reflect.deleteProperty(dscStatus, 'conditions');

      const result = isAreaAvailable(area, mockDashboardConfig(flags).spec, dscStatus, null);

      expect(result.status).toBe(false);
      expect(result.requiredComponents).toEqual({ [component]: true });
    });

    it('should not substitute DSCI capability readiness for DSC operator readiness', () => {
      const result = isAreaAvailable(
        area,
        mockDashboardConfig(flags).spec,
        mockDscStatus({ conditions: [] }),
        mockDsciStatus({ requiredCapabilities: ['FeastOperatorReady'] }),
      );

      expect(result.status).toBe(false);
    });

    it('should not substitute overall DSC readiness for Feast operator readiness', () => {
      const result = isAreaAvailable(
        area,
        mockDashboardConfig(flags).spec,
        mockDscStatus({ conditions: [{ type: 'Ready', status: 'True' }] }),
        null,
      );

      expect(result.status).toBe(false);
    });
  });

  describe('FEATURE_STORE_ADMIN area', () => {
    it('should be available when featureStoreAdmin is true and FEATURE_STORE area is available', () => {
      const isAvailable = isAreaAvailable(
        SupportedArea.FEATURE_STORE_ADMIN,
        mockDashboardConfig({ disableFeatureStore: false, featureStoreAdmin: true }).spec,
        mockDscStatus({
          components: {
            [DataScienceStackComponent.FEATURE_STORE]: { managementState: 'Managed' },
          },
        }),
        null,
      );

      expect(isAvailable.status).toBe(true);
      expect(isAvailable.featureFlags).toEqual({ featureStoreAdmin: 'on' });
      expect(isAvailable.reliantAreas).toEqual({ [SupportedArea.FEATURE_STORE]: true });
    });

    it('should not be available when featureStoreAdmin is false', () => {
      const isAvailable = isAreaAvailable(
        SupportedArea.FEATURE_STORE_ADMIN,
        mockDashboardConfig({ disableFeatureStore: false, featureStoreAdmin: false }).spec,
        mockDscStatus({
          components: {
            [DataScienceStackComponent.FEATURE_STORE]: { managementState: 'Managed' },
          },
        }),
        null,
      );

      expect(isAvailable.status).toBe(false);
      expect(isAvailable.featureFlags).toEqual({ featureStoreAdmin: 'off' });
    });

    it('should not be available by default (flag defaults to false)', () => {
      const isAvailable = isAreaAvailable(
        SupportedArea.FEATURE_STORE_ADMIN,
        mockDashboardConfig({}).spec,
        null,
        null,
      );

      expect(isAvailable.status).toBe(false);
      expect(isAvailable.featureFlags).toEqual({ featureStoreAdmin: 'off' });
    });

    it('should not be available when FEATURE_STORE area is disabled even if admin flag is true', () => {
      const isAvailable = isAreaAvailable(
        SupportedArea.FEATURE_STORE_ADMIN,
        mockDashboardConfig({ disableFeatureStore: true, featureStoreAdmin: true }).spec,
        null,
        null,
      );

      expect(isAvailable.status).toBe(false);
      expect(isAvailable.reliantAreas).toEqual({ [SupportedArea.FEATURE_STORE]: false });
    });

    it('should not be available when Feature Store is Removed even if both UI flags allow it', () => {
      const isAvailable = isAreaAvailable(
        SupportedArea.FEATURE_STORE_ADMIN,
        mockDashboardConfig({ disableFeatureStore: false, featureStoreAdmin: true }).spec,
        mockDscStatus({
          components: {
            [DataScienceStackComponent.FEATURE_STORE]: { managementState: 'Removed' },
          },
        }),
        null,
      );

      expect(isAvailable.status).toBe(false);
      expect(isAvailable.featureFlags).toEqual({ featureStoreAdmin: 'on' });
      expect(isAvailable.reliantAreas).toEqual({ [SupportedArea.FEATURE_STORE]: false });
    });

    it('should not affect FEATURE_STORE browse area when admin flag is false', () => {
      const isAvailable = isAreaAvailable(
        SupportedArea.FEATURE_STORE,
        mockDashboardConfig({ disableFeatureStore: false, featureStoreAdmin: false }).spec,
        mockDscStatus({
          components: {
            [DataScienceStackComponent.FEATURE_STORE]: { managementState: 'Managed' },
          },
        }),
        null,
      );

      expect(isAvailable.status).toBe(true);
      expect(isAvailable.featureFlags).toEqual({ disableFeatureStore: 'on' });
    });
  });

  describe('Plugin module areas', () => {
    const PLUGIN_AUTOML = 'plugin-automl';
    const PLUGIN_GEN_AI = 'plugin-gen-ai';
    const PLUGIN_FEATURE_STORE = 'plugin-feature-store';

    describe('AutoML', () => {
      const stateMap = {
        [PLUGIN_AUTOML]: {
          featureFlags: ['automl' as const, 'disablePipelines' as const],
          requiredComponents: [DataScienceStackComponent.DS_PIPELINES],
        },
      };

      it('should enable when automl flag is true and DS_PIPELINES is Managed', () => {
        const result = isAreaAvailable(
          PLUGIN_AUTOML,
          mockDashboardConfig({ automl: true }).spec,
          mockDscStatus({
            components: {
              [DataScienceStackComponent.DS_PIPELINES]: { managementState: 'Managed' },
            },
          }),
          null,
          { internalStateMap: stateMap, flagState: { automl: true, disablePipelines: false } },
        );

        expect(result.status).toBe(true);
        expect(result.featureFlags).toEqual({ automl: 'on', disablePipelines: 'on' });
        expect(result.requiredComponents).toEqual({
          [DataScienceStackComponent.DS_PIPELINES]: true,
        });
      });

      it('should disable when automl flag is false', () => {
        const result = isAreaAvailable(
          PLUGIN_AUTOML,
          mockDashboardConfig({ automl: false }).spec,
          mockDscStatus({
            components: {
              [DataScienceStackComponent.DS_PIPELINES]: { managementState: 'Managed' },
            },
          }),
          null,
          { internalStateMap: stateMap, flagState: { automl: false, disablePipelines: false } },
        );

        expect(result.status).toBe(false);
        expect(result.featureFlags).toEqual({ automl: 'off', disablePipelines: 'on' });
      });

      it('should disable when automl flag is true but DS_PIPELINES is Removed', () => {
        const result = isAreaAvailable(
          PLUGIN_AUTOML,
          mockDashboardConfig({ automl: true }).spec,
          mockDscStatus({
            components: {
              [DataScienceStackComponent.DS_PIPELINES]: { managementState: 'Removed' },
            },
          }),
          null,
          { internalStateMap: stateMap, flagState: { automl: true, disablePipelines: false } },
        );

        expect(result.status).toBe(false);
        expect(result.featureFlags).toEqual({ automl: 'on', disablePipelines: 'on' });
        expect(result.requiredComponents).toEqual({
          [DataScienceStackComponent.DS_PIPELINES]: false,
        });
      });

      it('should disable AutoML and AutoRAG when pipelines are disabled', () => {
        const config = mockDashboardConfig({
          automl: true,
          autorag: true,
          genAiStudio: true,
          disablePipelines: true,
        }).spec;
        const dscStatus = mockDscStatus({
          components: {
            [DataScienceStackComponent.DS_PIPELINES]: { managementState: 'Managed' },
          },
        });

        [SupportedArea.PLUGIN_AUTOML, SupportedArea.PLUGIN_AUTORAG].forEach((area) => {
          const result = isAreaAvailable(area, config, dscStatus, null);
          expect(result.status).toBe(false);
          expect(result.featureFlags).toMatchObject({ disablePipelines: 'off' });
        });
      });
    });

    describe('Gen AI', () => {
      const stateMap = {
        [PLUGIN_GEN_AI]: {
          featureFlags: ['genAiStudio' as const],
        },
      };

      it('should enable when genAiStudio flag is true', () => {
        const result = isAreaAvailable(
          PLUGIN_GEN_AI,
          mockDashboardConfig({ genAiStudio: true }).spec,
          null,
          null,
          { internalStateMap: stateMap, flagState: { genAiStudio: true } },
        );

        expect(result.status).toBe(true);
        expect(result.featureFlags).toEqual({ genAiStudio: 'on' });
      });

      it('should disable when genAiStudio flag is false', () => {
        const result = isAreaAvailable(
          PLUGIN_GEN_AI,
          mockDashboardConfig({ genAiStudio: false }).spec,
          null,
          null,
          { internalStateMap: stateMap, flagState: { genAiStudio: false } },
        );

        expect(result.status).toBe(false);
        expect(result.featureFlags).toEqual({ genAiStudio: 'off' });
      });
    });

    describe('Feature Store', () => {
      const stateMap = {
        ...SupportedAreasStateMap,
        [PLUGIN_FEATURE_STORE]: {
          featureFlags: ['disableFeatureStore' as const],
          reliantAreas: [SupportedArea.FEATURE_STORE],
        },
      };

      it('should enable when disableFeatureStore is false and FEATURE_STORE area is available', () => {
        const result = isAreaAvailable(
          PLUGIN_FEATURE_STORE,
          mockDashboardConfig({ disableFeatureStore: false }).spec,
          mockDscStatus({
            components: {
              [DataScienceStackComponent.FEATURE_STORE]: { managementState: 'Managed' },
            },
          }),
          null,
          { internalStateMap: stateMap, flagState: { disableFeatureStore: false } },
        );

        expect(result.status).toBe(true);
        expect(result.featureFlags).toEqual({ disableFeatureStore: 'on' });
        expect(result.reliantAreas).toEqual({ [SupportedArea.FEATURE_STORE]: true });
      });

      it('should disable when disableFeatureStore is true', () => {
        const result = isAreaAvailable(
          PLUGIN_FEATURE_STORE,
          mockDashboardConfig({ disableFeatureStore: true }).spec,
          null,
          null,
          { internalStateMap: stateMap, flagState: { disableFeatureStore: true } },
        );

        expect(result.status).toBe(false);
        expect(result.featureFlags).toEqual({ disableFeatureStore: 'off' });
      });

      it('should disable when flag is on but FEATURE_STORE is Removed', () => {
        const result = isAreaAvailable(
          PLUGIN_FEATURE_STORE,
          mockDashboardConfig({ disableFeatureStore: false }).spec,
          mockDscStatus({
            components: {
              [DataScienceStackComponent.FEATURE_STORE]: { managementState: 'Removed' },
            },
          }),
          null,
          { internalStateMap: stateMap, flagState: { disableFeatureStore: false } },
        );

        expect(result.status).toBe(false);
        expect(result.featureFlags).toEqual({ disableFeatureStore: 'on' });
        expect(result.reliantAreas).toEqual({ [SupportedArea.FEATURE_STORE]: false });
      });
    });

    describe('Data Registry', () => {
      it('should enable when dataRegistry is true, its lifecycle is Managed, and the operator is ready', () => {
        const result = isAreaAvailable(
          SupportedArea.PLUGIN_DATA_REGISTRY,
          mockDashboardConfig({ dataRegistry: true }).spec,
          mockDscStatus({}),
          null,
        );

        expect(result.status).toBe(true);
        expect(result.featureFlags).toEqual({ dataRegistry: 'on' });
      });

      it('should stay unavailable when the flag and lifecycle are enabled but the operator is not ready', () => {
        const result = isAreaAvailable(
          SupportedArea.PLUGIN_DATA_REGISTRY,
          mockDashboardConfig({ dataRegistry: true }).spec,
          mockDscStatus({ conditions: [{ type: 'FeastOperatorReady', status: 'False' }] }),
          null,
        );

        expect(result.status).toBe(false);
        expect(result.reliantAreas).toEqual({ [SupportedArea.DATA_REGISTRY]: false });
      });

      it('should stay unavailable when Data Registry is Removed and Feature Store is Managed', () => {
        const result = isAreaAvailable(
          SupportedArea.PLUGIN_DATA_REGISTRY,
          mockDashboardConfig({ dataRegistry: true }).spec,
          mockDscStatus({
            components: {
              [DataScienceStackComponent.FEATURE_STORE]: { managementState: 'Managed' },
              [DataScienceStackComponent.DATA_REGISTRY]: { managementState: 'Removed' },
            },
          }),
          null,
        );

        expect(result.status).toBe(false);
      });

      it('should disable when dataRegistry is false', () => {
        const result = isAreaAvailable(
          SupportedArea.PLUGIN_DATA_REGISTRY,
          mockDashboardConfig({ dataRegistry: false }).spec,
          null,
          null,
        );

        expect(result.status).toBe(false);
        expect(result.featureFlags).toEqual({ dataRegistry: 'off' });
      });
    });
  });
});
