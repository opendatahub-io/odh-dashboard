import * as fs from 'fs';
import * as path from 'path';
import {
  REST_STAT_PLUGIN_MODULE_NAME,
  REST_STAT_PLUGIN_MODULE_VERSION,
  REST_STAT_QUERY_KIND,
} from '../constants';
import { getPluginModule } from '../getPluginModule';

type PluginPackage = {
  name: string;
  version: string;
  perses: {
    schemasPath: string;
    plugins: Array<{ kind: string; spec: { name: string } }>;
  };
};

type PluginManifest = {
  name: string;
  metaData: {
    buildInfo: {
      buildVersion: string;
    };
  };
};

const readJson = (filePath: string): unknown =>
  JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown;

describe('RestStatQuery plugin module packaging', () => {
  const pluginDir = path.resolve(__dirname, '../plugin');

  it('should keep package and manifest metadata aligned with the bundled plugin', () => {
    const pkg = readJson(path.join(pluginDir, 'package.json')) as PluginPackage;
    const manifest = readJson(path.join(pluginDir, 'mf-manifest.json')) as PluginManifest;
    const module = getPluginModule();

    expect(pkg.name).toBe(REST_STAT_PLUGIN_MODULE_NAME);
    expect(pkg.version).toBe(REST_STAT_PLUGIN_MODULE_VERSION);
    expect(pkg.perses.schemasPath).toBe('schemas');
    expect(pkg.perses.plugins).toEqual([
      {
        kind: 'TimeSeriesQuery',
        spec: { name: REST_STAT_QUERY_KIND, display: expect.any(Object) },
      },
    ]);

    expect(manifest.name).toBe(REST_STAT_PLUGIN_MODULE_NAME);
    expect(manifest.metaData.buildInfo.buildVersion).toBe(REST_STAT_PLUGIN_MODULE_VERSION);

    expect(module.metadata).toEqual({
      name: REST_STAT_PLUGIN_MODULE_NAME,
      version: REST_STAT_PLUGIN_MODULE_VERSION,
    });
    expect(
      fs.existsSync(path.resolve(__dirname, '../schemas/queries/rest-stat-query/query.cue')),
    ).toBe(true);
  });
});
