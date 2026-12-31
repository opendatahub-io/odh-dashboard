import type {
  NavExtension,
  RouteExtension,
  AreaExtension,
} from '@odh-dashboard/plugin-core/extension-points';
import { SupportedArea } from '@odh-dashboard/plugin-core/areas';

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
];

// Keep the test page and its lazy import out of production builds.
if (
  process.env.NODE_ENV === 'development' &&
  ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)
) {
  extensions.push({
    type: 'app.route',
    flags: {
      required: [SupportedArea.PLUGIN_DATA_CONNECT_HUB],
    },
    properties: {
      path: '/data-connect-hub/embedded-test-page',
      component: () => import('~/app/pages/EmbeddedTestPage'),
    },
  });
}

export default extensions;
