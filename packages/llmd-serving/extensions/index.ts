import { SupportedArea } from '@odh-dashboard/plugin-core/areas';
import {
  lifecycleExtensions,
  modelServerFieldOverride,
  commonFieldOverrides,
  llmdDeploymentMethodFieldOverride,
  gatewayExtensions,
  llmdTrackingPropertiesExtension,
  deploymentMethodExtractorExtensionLllmdOnly,
  startStopAction,
} from './deployments';
import {
  modelAvailabilityFieldOverride,
  vllmDeploymentMethodFieldOverride,
  llmConfigOptionsFieldExtension,
  topologyConfigsExtensions,
  deploymentMethodExtractorExtensionvLLMOnMaaS,
} from './advanced';
import settingsExtensions from './settings';
import type { LLMDServingExtension } from './types';

export const LLMD_SERVING_ID = 'llmd-serving';
const EDIT_USERS_AND_AVAILABILITY = 'editUsersAndAvailability';
// Preserve named exports from the existing full public entry point.
// eslint-disable-next-line no-barrel-files/no-barrel-files
export { topologyConfigsExtensions };
// eslint-disable-next-line no-barrel-files/no-barrel-files
export type { TopologyConfigsExtensionsType } from './types';

const extensions: LLMDServingExtension[] = [
  ...lifecycleExtensions,
  {
    type: 'app.area',
    properties: {
      id: EDIT_USERS_AND_AVAILABILITY,
      devFlags: [EDIT_USERS_AND_AVAILABILITY],
    },
  },
  {
    type: 'model-serving.deployment/availability-editor',
    properties: {
      platform: SupportedArea.LLMD_SERVING,
      model: () => import('../src/types').then((m) => m.LLMInferenceServiceModel),
      tokenAuthResource: 'llminferenceservices',
      apply: () => import('../src/deployments/deploy').then((m) => m.applyUsersAndAvailability),
    },
    flags: {
      required: [EDIT_USERS_AND_AVAILABILITY, SupportedArea.LLMD_SERVING, 'modelAsService'],
    },
  },
  modelServerFieldOverride,
  modelAvailabilityFieldOverride,
  ...commonFieldOverrides,
  vllmDeploymentMethodFieldOverride,
  llmdDeploymentMethodFieldOverride,
  {
    type: 'app.cluster-storage/connected-resources',
    properties: {
      useConnectedResources: () =>
        import('../src/connectedResources').then((m) => m.useConnectedLLMdResources),
      getConnectedResources: () =>
        import('../src/connectedResources').then((m) => m.getConnectedLLMdResourceLabels),
    },
    flags: {
      required: [SupportedArea.LLMD_SERVING],
    },
  },
  {
    type: 'app.connections/connected-resources',
    properties: {
      useConnectedResources: () =>
        import('../src/connectedResources').then((m) => m.useConnectedLLMdResources),
      getConnectedResources: () =>
        import('../src/connectedResources').then((m) => m.getConnectedLLMdResourceLabels),
    },
    flags: {
      required: [SupportedArea.LLMD_SERVING],
    },
  },
  llmConfigOptionsFieldExtension,
  ...topologyConfigsExtensions,
  ...gatewayExtensions,
  llmdTrackingPropertiesExtension,
  deploymentMethodExtractorExtensionLllmdOnly,
  deploymentMethodExtractorExtensionvLLMOnMaaS,
  startStopAction,
  ...settingsExtensions,
];
export default extensions;
