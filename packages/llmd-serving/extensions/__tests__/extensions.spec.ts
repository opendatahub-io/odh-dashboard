import { isModelServingEventsDiscovery } from '@odh-dashboard/model-serving/extension-points';
import { PluginStore } from '@odh-dashboard/plugin-core';
import { isWizardTrackingPropertiesExtension } from '@odh-dashboard/model-serving/extension-points/deployment-wizard';
import type { WizardFormData } from '@odh-dashboard/model-serving/shared/types/form-data';
import { DataScienceStackComponent, SupportedArea } from '@odh-dashboard/plugin-core/areas';
import extensions from '../index';
import { extractLlmdDeploymentTrackingProperties } from '../../src/tracking/llmdWizardTracking';
import { LLM_INFERENCE_SERVICE_CONFIGS_TAB_PATH } from '../../src/settings/llmInferenceServiceConfigs/paths';
import { TOPOLOGY_CONFIGS_TAB_PATH } from '../../src/settings/topologyConfigs/paths';
import { ROUTING_CONFIGS_TAB_PATH } from '../../src/settings/routingConfigs/paths';

it('should register LLM-d Events inputs including the unfiltered StatefulSet watch', () => {
  const inputs = extensions.filter(isModelServingEventsDiscovery);
  expect(inputs).toEqual([
    expect.objectContaining({
      flags: { required: ['llmd-serving'] },
      properties: {
        platform: 'llmd-serving',
        modelLabelSelector: expect.any(Function),
        resources: [
          {
            apiGroup: 'apps',
            apiVersion: 'v1',
            kind: 'Deployment',
            plural: 'deployments',
            scope: 'model',
          },
          {
            apiGroup: 'apps',
            apiVersion: 'v1',
            kind: 'ReplicaSet',
            plural: 'replicasets',
            scope: 'model',
          },
          {
            apiGroup: 'leaderworkerset.x-k8s.io',
            apiVersion: 'v1',
            kind: 'LeaderWorkerSet',
            plural: 'leaderworkersets',
            scope: 'model',
          },
          {
            apiGroup: 'apps',
            apiVersion: 'v1',
            kind: 'StatefulSet',
            plural: 'statefulsets',
            scope: 'namespace',
          },
        ],
      },
    }),
  ]);
  expect(inputs[0]?.properties.modelLabelSelector('test-model')).toEqual({
    'app.kubernetes.io/name': 'test-model',
    'app.kubernetes.io/part-of': 'llminferenceservice',
  });
});

describe('llm-d deployment tracking registration', () => {
  it.each([true, false])(
    'should contribute configuration properties with gateway enabled=%s',
    async (gatewayEnabled) => {
      const store = new PluginStore({ llmd: extensions });
      store.setFeatureFlags({
        'llmd-serving': true,
        'llmd-topology-configs': true,
        'llmd-gateway-field': gatewayEnabled,
      });
      const contributors = store.getExtensions().filter(isWizardTrackingPropertiesExtension);
      expect(contributors).toHaveLength(1);
      expect(contributors[0].flags).toEqual({ required: ['llmd-serving'] });
      // Jest does not transform dynamic imports in extension CodeRefs. The Cypress cases
      // exercise resolution; here verify filtering and invoke the real extractor directly.
      expect(String(contributors[0].properties.getProperties)).toContain(
        'extractLlmdDeploymentTrackingProperties',
      );
      const extractor = extractLlmdDeploymentTrackingProperties;
      const fields: Record<string, unknown> = {
        deploymentMethod: { method: 'llm-inference-service-llmd' },
        numReplicas: { data: 2 },
        'llmd-serving/topology-type': { topologyType: 'workload-single-node' },
        'llmd-serving/custom-topology-config': { selectedConfig: 'default' },
        ...(gatewayEnabled ? { 'llmd-serving/gateway': { selections: [] } } : {}),
      };
      const properties = extractor(fields as WizardFormData['state']);
      expect(properties).toMatchObject({
        isDefaultTopology: true,
      });
      if (gatewayEnabled) {
        expect(properties).toMatchObject({
          numberOfGateways: 0,
          usesMaasDefault: false,
          usesOpenShiftInference: false,
          usesCustomGateway: false,
        });
      } else {
        for (const key of [
          'numberOfGateways',
          'usesMaasDefault',
          'usesOpenShiftInference',
          'usesCustomGateway',
        ]) {
          expect(properties).not.toHaveProperty(key);
        }
        expect(
          store
            .getExtensions()
            .filter(
              (ext) =>
                'fieldId' in ext.properties && ext.properties.fieldId === 'llmd-serving/gateway',
            ),
        ).toHaveLength(0);
      }
    },
  );

  it('should remain registered without topology and disappear without serving', () => {
    const store = new PluginStore({ llmd: extensions });
    store.setFeatureFlags({
      'llmd-serving': true,
      'llmd-topology-configs': false,
      'llmd-gateway-field': false,
    });
    expect(store.getExtensions().filter(isWizardTrackingPropertiesExtension)).toHaveLength(1);
    store.setFeatureFlags({
      'llmd-serving': false,
      'llmd-topology-configs': true,
      'llmd-gateway-field': true,
    });
    expect(store.getExtensions().filter(isWizardTrackingPropertiesExtension)).toHaveLength(0);
  });
});

const routeExtensions = extensions.filter((extension) => extension.type === 'app.route');

describe('LLM-d connected resources registration', () => {
  it('should register connected resources when LLM-d serving is enabled', () => {
    const store = new PluginStore({ llmd: extensions });
    const connectedResources = () =>
      store
        .getExtensions()
        .filter((extension) => extension.type === 'app.connections/connected-resources');

    store.setFeatureFlags({ [SupportedArea.LLMD_SERVING]: true });
    expect(connectedResources()).toHaveLength(1);

    store.setFeatureFlags({ [SupportedArea.LLMD_SERVING]: false });
    expect(connectedResources()).toHaveLength(0);
  });
});

const acceleratorTab = extensions.find(
  (extension) =>
    extension.type === 'app.tab-route/tab' &&
    extension.properties.id === 'llm-inference-service-configurations',
);

const acceleratorFormPaths = [
  `${LLM_INFERENCE_SERVICE_CONFIGS_TAB_PATH}/add`,
  `${LLM_INFERENCE_SERVICE_CONFIGS_TAB_PATH}/edit/:configName`,
  `${LLM_INFERENCE_SERVICE_CONFIGS_TAB_PATH}/duplicate/:configName`,
];
describe('LLMD serving area extension', () => {
  const llmdArea = extensions.find(
    (extension) => extension.type === 'app.area' && extension.properties.id === 'llmd-serving',
  );

  it('should require the KServe DSC component and model-serving shell instead of the KServe area', () => {
    expect(llmdArea).toBeDefined();
    expect(llmdArea?.properties).toEqual(
      expect.objectContaining({
        featureFlags: ['disableLLMd'],
        requiredComponents: [DataScienceStackComponent.K_SERVE],
        reliantAreas: [SupportedArea.MODEL_SERVING],
      }),
    );
  });
});

describe('LLM inference service configuration extensions', () => {
  it('should register one renamed install target with the settings gates and presentation metadata', () => {
    const targets = extensions.filter(
      (extension) => extension.type === 'model-serving.runtime-image/install-target',
    );
    expect(targets).toHaveLength(1);
    expect(targets[0].flags).toEqual(acceleratorTab?.flags);
    expect(targets[0].properties).toEqual(
      expect.objectContaining({
        id: 'llmInferenceServiceConfig',
        label: 'LLM inference service configuration',
        description: expect.any(String),
        selectedState: expect.objectContaining({
          listName: 'LLM inference service configurations',
        }),
      }),
    );
  });
  it('should register the accelerator tab on the model deployment settings page', () => {
    expect(acceleratorTab).toBeDefined();
    expect(acceleratorTab?.properties).toEqual(
      expect.objectContaining({
        pageId: 'model-deployment-settings',
        id: 'llm-inference-service-configurations',
        title: 'LLM inference service configurations',
        group: '3_accelerator',
      }),
    );
  });

  it('should gate the inference service configuration tab on its own feature areas only', () => {
    expect(acceleratorTab?.flags).toEqual({
      required: ['llmd-serving', 'ADMIN_USER', 'vllm-on-maas'],
    });
  });

  // The forms must not be tab content: TabRoutePage renders tab content beneath the
  // page title and tab bar, which would leave the form with two page headings.
  it('should register the form routes as standalone breakout routes outside the tab', () => {
    const paths = routeExtensions.map((extension) => extension.properties.path);

    acceleratorFormPaths.forEach((formPath) => {
      expect(paths).toContain(formPath);
    });
  });

  it('should gate the breakout form routes exactly as the tab is gated', () => {
    const formRoutes = routeExtensions.filter((extension) =>
      acceleratorFormPaths.includes(extension.properties.path),
    );

    expect(formRoutes).toHaveLength(acceleratorFormPaths.length);
    formRoutes.forEach((route) => {
      expect(route.flags).toEqual(acceleratorTab?.flags);
    });
  });

  it('should redirect the old standalone accelerator URL to the tab', () => {
    const redirectRoute = routeExtensions.find(
      (extension) =>
        extension.properties.path ===
        '/settings/model-resources-operations/llm-accelerator-configs/*',
    );

    expect(redirectRoute).toBeDefined();
    expect(redirectRoute?.flags).toEqual({
      required: ['llmd-serving', 'ADMIN_USER', 'vllm-on-maas'],
    });
  });
});

describe('llm-d topology configuration extensions', () => {
  const topologyTab = extensions.find(
    (extension) =>
      extension.type === 'app.tab-route/tab' &&
      extension.properties.id === 'topology-configurations',
  );

  const topologyFormPaths = [
    `${TOPOLOGY_CONFIGS_TAB_PATH}/add/:topologyType`,
    `${TOPOLOGY_CONFIGS_TAB_PATH}/edit/:configName`,
    `${TOPOLOGY_CONFIGS_TAB_PATH}/duplicate/:configName`,
  ];

  it('should register the topology tab on the model deployment settings page', () => {
    expect(topologyTab).toBeDefined();
    expect(topologyTab?.properties).toEqual(
      expect.objectContaining({
        pageId: 'model-deployment-settings',
        id: 'topology-configurations',
        title: 'llm-d topology configurations',
        group: '4_topology',
      }),
    );
  });

  it('should gate the topology tab on its own feature areas only', () => {
    expect(topologyTab?.flags).toEqual({
      required: ['llmd-topology-configs', 'ADMIN_USER'],
    });
  });

  // The forms must not be tab content: TabRoutePage renders tab content beneath the
  // page title and tab bar, which would leave the form with two page headings.
  it('should register the form routes as standalone breakout routes outside the tab', () => {
    const paths = routeExtensions.map((extension) => extension.properties.path);

    topologyFormPaths.forEach((formPath) => {
      expect(paths).toContain(formPath);
    });
  });

  it('should gate the breakout form routes exactly as the tab is gated', () => {
    const formRoutes = routeExtensions.filter((extension) =>
      topologyFormPaths.includes(extension.properties.path),
    );

    expect(formRoutes).toHaveLength(topologyFormPaths.length);
    formRoutes.forEach((route) => {
      expect(route.flags).toEqual(topologyTab?.flags);
    });
  });

  it('should redirect the old standalone topology URL to the tab', () => {
    const redirectRoute = routeExtensions.find(
      (extension) =>
        extension.properties.path ===
        '/settings/model-resources-operations/llmd-topology-configurations/*',
    );

    expect(redirectRoute).toBeDefined();
    expect(redirectRoute?.flags).toEqual({
      required: ['llmd-topology-configs', 'ADMIN_USER'],
    });
  });
});

describe('llm-d routing configuration extensions', () => {
  const routingTab = extensions.find(
    (extension) =>
      extension.type === 'app.tab-route/tab' &&
      extension.properties.id === 'routing-configurations',
  );

  const routingFormPaths = [
    `${ROUTING_CONFIGS_TAB_PATH}/add`,
    `${ROUTING_CONFIGS_TAB_PATH}/edit/:configName`,
    `${ROUTING_CONFIGS_TAB_PATH}/duplicate/:configName`,
  ];

  it('should register the routing tab on the model deployment settings page', () => {
    expect(routingTab).toBeDefined();
    expect(routingTab?.properties).toEqual(
      expect.objectContaining({
        pageId: 'model-deployment-settings',
        id: 'routing-configurations',
        title: 'llm-d routing configurations',
        group: '5_routing',
      }),
    );
  });

  it('should gate the routing tab on its own feature areas only', () => {
    expect(routingTab?.flags).toEqual({
      required: ['llmd-topology-configs', 'ADMIN_USER'],
    });
  });

  // The forms must not be tab content: TabRoutePage renders tab content beneath the
  // page title and tab bar, which would leave the form with two page headings.
  it('should register the form routes as standalone breakout routes outside the tab', () => {
    const paths = routeExtensions.map((extension) => extension.properties.path);

    routingFormPaths.forEach((formPath) => {
      expect(paths).toContain(formPath);
    });
  });

  it('should gate the breakout form routes exactly as the tab is gated', () => {
    const formRoutes = routeExtensions.filter((extension) =>
      routingFormPaths.includes(extension.properties.path),
    );

    expect(formRoutes).toHaveLength(routingFormPaths.length);
    formRoutes.forEach((route) => {
      expect(route.flags).toEqual(routingTab?.flags);
    });
  });

  it('should redirect the old standalone routing URL to the tab', () => {
    const redirectRoute = routeExtensions.find(
      (extension) =>
        extension.properties.path ===
        '/settings/model-resources-operations/llmd-routing-configurations/*',
    );

    expect(redirectRoute).toBeDefined();
    expect(redirectRoute?.flags).toEqual({
      required: ['llmd-topology-configs', 'ADMIN_USER'],
    });
  });
});

const getFieldIdForApplyExtension = (ext: unknown): string | undefined => {
  const e = ext as { type?: string; properties?: { fieldId?: string } };
  return e.type === 'model-serving.deployment/wizard-field-apply'
    ? e.properties?.fieldId
    : undefined;
};

describe('llmd-serving apply extension ordering', () => {
  it('registers the inference service configuration apply after the topology config apply', () => {
    const applyIds = extensions.map(getFieldIdForApplyExtension).filter(Boolean) as string[];
    const topoIdx = applyIds.indexOf('llmd-serving/custom-topology-config');
    const accelIdx = applyIds.indexOf('llmd-serving/accelerator-config');
    expect(topoIdx).toBeGreaterThanOrEqual(0);
    expect(accelIdx).toBeGreaterThan(topoIdx);
  });
});
