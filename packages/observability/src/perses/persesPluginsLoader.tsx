import type { PluginLoader, PluginModuleResource } from '@perses-dev/plugin-system';
import { getPluginModuleCompoundKey, remotePluginLoader } from '@perses-dev/plugin-system';

import { PERSES_PROXY_BASE_PATH } from './perses-client';
import { REST_STAT_PLUGIN_MODULE_NAME } from './rest-stat/constants';
import { getPluginModule as getRestStatPluginModule } from './rest-stat/getPluginModule';

declare global {
  interface Window {
    PERSES_PLUGIN_ASSETS_PATH?: string;
    PERSES_APP_CONFIG?: { api_prefix: string };
  }
}

let configuredPluginAssetPath: string | undefined;

/**
 * Tell Perses plugin manifests to resolve asset URLs through our proxy.
 * Each manifest's getPublicPath reads PERSES_PLUGIN_ASSETS_PATH (primary)
 * or PERSES_APP_CONFIG.api_prefix (fallback) to prefix chunk URLs.
 * Perses' module-federation runtime is page-global, so all remote plugin
 * imports in a page must use the same proxy path.
 */
const configurePluginAssetPath = (basePath: string): void => {
  if (configuredPluginAssetPath !== undefined && configuredPluginAssetPath !== basePath) {
    throw new Error(
      `Perses remote plugins use one proxy path per page; configured for "${configuredPluginAssetPath}" and received "${basePath}".`,
    );
  }
  configuredPluginAssetPath = basePath;

  if (typeof window !== 'undefined') {
    window.PERSES_PLUGIN_ASSETS_PATH = basePath;
    window.PERSES_APP_CONFIG = { ...window.PERSES_APP_CONFIG, api_prefix: basePath };
  }
};

export type BundledPluginModule = {
  getPluginModule: () => PluginModuleResource;
} & Record<string, unknown>;

const createDefaultBundledOverrideLoaders = (): Map<string, () => Promise<BundledPluginModule>> =>
  new Map<string, () => Promise<BundledPluginModule>>([
    ['Prometheus', () => import('@perses-dev/prometheus-plugin')],
    ['Loki', () => import('@perses-dev/loki-plugin')],
    ['Table', () => import('@perses-dev/table-plugin')],
    ['StatChart', () => import('@perses-dev/stat-chart-plugin')],
    [REST_STAT_PLUGIN_MODULE_NAME, () => import('./rest-stat')],
  ]);

// Bundled plugin modules that the Perses server does not report as installed.
// Metadata is static so discovery does not load the plugin implementation.
const additionalBundledPluginModules = [
  { name: REST_STAT_PLUGIN_MODULE_NAME, getPluginModule: getRestStatPluginModule },
];

const getPluginIdentities = (resource: PluginModuleResource): string[] =>
  resource.spec.plugins.map(({ kind, spec }) => `${kind}:${spec.name}`);

/**
 * Locally bundled plugins that replace the matching remote module.
 * Keyed by Perses server module name (mf-manifest `name`). After load, the
 * npm package name from getPluginModule() is also cached for importPluginModule.
 */
let bundledOverrideLoaders = createDefaultBundledOverrideLoaders();

const loadedOverrides = new Map<string, Promise<BundledPluginModule>>();

const evictLoadedOverride = (pending: Promise<BundledPluginModule>): void => {
  for (const [key, value] of loadedOverrides.entries()) {
    if (value === pending) {
      loadedOverrides.delete(key);
    }
  }
};

/** Resolves a bundled override by remote module name or cached npm package name. */
export const loadBundledOverride = (name: string): Promise<BundledPluginModule> | undefined => {
  const cached = loadedOverrides.get(name);
  if (cached) {
    return cached;
  }

  const loader = bundledOverrideLoaders.get(name);
  if (!loader) {
    return undefined;
  }

  const pending = loader()
    .then((mod) => {
      // Also resolve under the npm package name used after getPluginModule() replacement.
      loadedOverrides.set(mod.getPluginModule().metadata.name, pending);
      return mod;
    })
    .catch((error: unknown) => {
      evictLoadedOverride(pending);
      throw error;
    });
  loadedOverrides.set(name, pending);
  return pending;
};

/** Clears loader caches and proxy configuration for tests, optionally replacing bundled loaders. */
export const resetBundledOverridesForTests = (
  loaders?: Map<string, () => Promise<BundledPluginModule>>,
): void => {
  loadedOverrides.clear();
  configuredPluginAssetPath = undefined;
  bundledOverrideLoaders = loaders ?? createDefaultBundledOverrideLoaders();
};

/**
 * Composite PluginLoader: discovers plugins from the Perses server API
 * via remotePluginLoader and overrides specific plugins with locally
 * bundled versions when a newer build is needed.
 *
 * All loaders in one page must use the same basePath because Perses shares its
 * module-federation runtime and plugin asset-path configuration globally.
 *
 * Perses's PluginRuntime (inside remotePluginLoader) already provides a
 * Module Federation runtime with shared singletons (React, emotion,
 * Perses libs, etc.) — see monitoring-plugin's PersesWrapper.tsx.
 */
export const createPluginLoader = (basePath: string = PERSES_PROXY_BASE_PATH): PluginLoader => {
  const remoteLoader = remotePluginLoader({ apiPrefix: basePath, baseURL: basePath });

  return {
    getInstalledPlugins: async () => {
      const remotePlugins = await remoteLoader.getInstalledPlugins();
      const installedPlugins = await Promise.all(
        remotePlugins.map(async (resource) => {
          try {
            const override = await loadBundledOverride(resource.metadata.name);
            return override ? override.getPluginModule() : resource;
          } catch {
            // Keep the server-provided resource discoverable. The import path
            // will retry the bundled override and surface the failure if used.
            return resource;
          }
        }),
      );
      const installedNames = new Set(installedPlugins.map((resource) => resource.metadata.name));
      const installedIdentities = new Set(installedPlugins.flatMap(getPluginIdentities));
      const localPlugins = additionalBundledPluginModules
        .filter(({ name }) => bundledOverrideLoaders.has(name))
        .map(({ getPluginModule }) => getPluginModule())
        .filter(
          (resource) =>
            !installedNames.has(resource.metadata.name) &&
            !getPluginIdentities(resource).some((identity) => installedIdentities.has(identity)),
        );

      return [...installedPlugins, ...localPlugins];
    },

    importPluginModule: async (resource: PluginModuleResource) => {
      const override = await loadBundledOverride(resource.metadata.name);
      if (override) {
        if (additionalBundledPluginModules.some(({ name }) => name === resource.metadata.name)) {
          configurePluginAssetPath(basePath);
        }
        const {
          metadata: { version, registry },
          spec: { plugins },
        } = resource;
        const moduleExports: Record<string, unknown> = Object.fromEntries(Object.entries(override));
        for (const {
          kind,
          spec: { name },
        } of plugins) {
          if (moduleExports[name]) {
            const key = getPluginModuleCompoundKey({ kind, name, registry, version });
            moduleExports[key] = moduleExports[name];
          }
        }
        return moduleExports;
      }
      // FIXME: This can be removed once the backend supports versioned plugin paths (perses/shared#128).
      // Strip version/registry so PluginRuntime builds name-only URLs, then re-key.
      const { version, registry } = resource.metadata;
      configurePluginAssetPath(basePath);
      const loaded = await remoteLoader.importPluginModule({
        ...resource,
        metadata: { ...resource.metadata, version: '', registry: '' },
      } satisfies PluginModuleResource);
      const result: Record<string, unknown> = {};
      for (const {
        kind,
        spec: { name },
      } of resource.spec.plugins) {
        const strippedKey = getPluginModuleCompoundKey({ kind, name });
        // Suppress 'unknown' type error by casting loaded to Record<string, unknown>
        // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
        const loadedRecord = loaded as Record<string, unknown>;
        if (loadedRecord[strippedKey]) {
          result[getPluginModuleCompoundKey({ kind, name, registry, version })] =
            loadedRecord[strippedKey];
        }
      }
      return result;
    },
  };
};
