import type { DataRegistryProjectsBridgeProviderExtension } from './frontend/src/odh/extension-points';

const extensions: DataRegistryProjectsBridgeProviderExtension[] = [
  {
    type: 'data-registry.projects/bridge-provider',
    properties: {
      component: () => import('./src/ProjectsBridgeProvider'),
    },
  },
];

export default extensions;
