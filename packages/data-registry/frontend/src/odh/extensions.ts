import type { Extension } from '@openshift/dynamic-plugin-sdk';
import { SupportedArea } from '@odh-dashboard/plugin-core/areas';
import { DATA_REGISTRY_DESCRIPTION } from '~/app/utilities/const';

const PLUGIN_DATA_REGISTRY = 'plugin-data-registry';

const extensions: Extension[] = [
  {
    type: 'app.area',
    properties: {
      id: PLUGIN_DATA_REGISTRY,
      featureFlags: ['dataRegistry'],
      reliantAreas: [SupportedArea.DATA_REGISTRY],
    },
  },
  {
    type: 'app.tab-route/page',
    flags: {
      required: [PLUGIN_DATA_REGISTRY],
    },
    properties: {
      id: 'data-tab-page',
      title: 'Data',
      description: DATA_REGISTRY_DESCRIPTION,
      href: '/ai-hub/data',
      path: '/ai-hub/data/*',
      group: '4_data',
      section: 'ai-hub',
      objectType: 'data-registry',
      label: 'Tech Preview',
      hidePageTitleOnPaths: ['browse/assets', 'browse/collections'],
    },
  },
  {
    type: 'app.tab-route/tab',
    flags: {
      required: [PLUGIN_DATA_REGISTRY],
    },
    properties: {
      pageId: 'data-tab-page',
      id: 'browse',
      title: 'Browse',
      singleTabTitle: 'Data assets',
      objectType: 'data-registry',
      component: () => import('./DataRegistryWrapper'),
    },
  },
  {
    type: 'app.tab-route/tab',
    flags: {
      required: [PLUGIN_DATA_REGISTRY],
    },
    properties: {
      pageId: 'data-tab-page',
      id: 'global-data-assets',
      title: 'Global data assets',
      objectType: 'data-registry',
      component: () => import('./GlobalDataAssetsWrapper'),
    },
  },
  {
    type: 'app.navigation/href',
    flags: {
      required: [PLUGIN_DATA_REGISTRY, 'ADMIN_USER'],
    },
    properties: {
      id: 'settings-global-data-assets',
      title: 'Global data assets',
      href: '/settings/data-assets',
      section: 'settings',
    },
  },
  {
    type: 'app.route',
    flags: {
      required: [PLUGIN_DATA_REGISTRY],
    },
    properties: {
      path: '/settings/data-assets',
      component: () => import('./GlobalProjectSettingsWrapper'),
    },
  },
];

export default extensions;
