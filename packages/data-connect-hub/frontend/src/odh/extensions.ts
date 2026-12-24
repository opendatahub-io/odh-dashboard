import type {
  NavExtension,
  RouteExtension,
  AreaExtension,
} from '@odh-dashboard/plugin-core/extension-points';
import { SupportedArea } from '@odh-dashboard/plugin-core/areas';

const GLOBAL_CONNECTIONS_PATH = '/settings/connections';
const globalConnectionsFlags = {
  required: [SupportedArea.PLUGIN_DATA_CONNECT_HUB, 'ADMIN_USER'],
};

const extensions: (NavExtension | RouteExtension | AreaExtension)[] = [
  {
    type: 'app.area',
    properties: {
      id: SupportedArea.PLUGIN_DATA_CONNECT_HUB,
      featureFlags: ['dataConnectHub'],
    },
  },
  {
    type: 'app.navigation/href',
    flags: {
      required: [SupportedArea.PLUGIN_DATA_CONNECT_HUB],
    },
    properties: {
      id: 'data-connect-hub-view',
      title: 'Connections',
      href: '/ai-hub/connections',
      section: 'ai-hub',
      path: '/ai-hub/connections/*',
      group: '4_connections',
      label: 'Dev Preview',
    },
  },
  {
    type: 'app.route',
    flags: {
      required: [SupportedArea.PLUGIN_DATA_CONNECT_HUB],
    },
    properties: {
      path: '/ai-hub/connections/*',
      component: () => import('./DataConnectHubWrapper'),
    },
  },
  {
    type: 'app.navigation/href',
    flags: globalConnectionsFlags,
    properties: {
      id: 'settings-global-connections',
      title: 'Global connections',
      href: GLOBAL_CONNECTIONS_PATH,
      section: 'settings',
      label: 'Tech Preview',
    },
  },
  {
    type: 'app.route',
    flags: globalConnectionsFlags,
    properties: {
      path: GLOBAL_CONNECTIONS_PATH,
      component: () => import('./GlobalConnectionsWrapper'),
    },
  },
];

export default extensions;
