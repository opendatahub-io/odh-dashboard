import type { PluginModuleResource } from '@perses-dev/plugin-system';
import {
  REST_STAT_PLUGIN_MODULE_NAME,
  REST_STAT_PLUGIN_MODULE_VERSION,
  REST_STAT_QUERY_KIND,
} from './constants';

export const getPluginModule = (): PluginModuleResource => ({
  kind: 'PluginModule',
  metadata: {
    name: REST_STAT_PLUGIN_MODULE_NAME,
    version: REST_STAT_PLUGIN_MODULE_VERSION,
  },
  spec: {
    plugins: [
      {
        kind: 'TimeSeriesQuery',
        spec: {
          name: REST_STAT_QUERY_KIND,
          display: {
            name: 'REST Stat Query',
            description:
              'Runs a REST request through the Perses proxy and maps JSON to TimeSeriesData.',
          },
        },
      },
    ],
  },
});
