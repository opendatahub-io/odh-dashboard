import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';
import type { SharedModuleMetadata } from '../shared-modules-meta.ts';
import type { RuntimeOdhPackages, WorkspacePackageInfo } from '../getRuntimeOdhPackages.ts';

const { sharedPluginModules, getSharedModuleMetadata } = require('../shared-modules-meta.ts') as {
  sharedPluginModules: Record<string, Partial<SharedModuleMetadata>>;
  getSharedModuleMetadata: (moduleName: string) => SharedModuleMetadata;
};
const { collectDependenciesFromContext, getRuntimeOdhPackages } =
  require('../getRuntimeOdhPackages.ts') as {
    collectDependenciesFromContext: (startDir: string) => Record<string, string>;
    getRuntimeOdhPackages: (packages?: WorkspacePackageInfo[]) => RuntimeOdhPackages;
  };

jest.mock('child_process', () => ({
  execFileSync: jest.fn(() =>
    JSON.stringify([
      {
        name: 'odh-dashboard-frontend',
        dependencies: {
          '@odh-dashboard/internal': '*',
          '@odh-dashboard/context-library': '*',
          '@odh-dashboard/ui-core': '*',
        },
      },
      {
        name: '@odh-dashboard/internal',
        dependencies: { '@odh-dashboard/k8s-core': '*' },
        exports: { './extensions': './extensions.ts' },
      },
      {
        name: '@odh-dashboard/context-library',
        dependencies: { '@odh-dashboard/internal': '*' },
        exports: {
          './areas': './src/areas/index.ts',
          './host-api': './src/host-api/index.ts',
          './integrations': './src/integrations/index.ts',
          './routing': './src/routing/index.ts',
        },
        'module-federation-shared': ['./areas', './host-api', './integrations'],
      },
      {
        name: '@odh-dashboard/ui-core',
        dependencies: {},
        exports: {
          './context/HardwareProfilesContext': './src/context/HardwareProfilesContext.tsx',
          './context/WorkingProjectContext': './src/context/WorkingProjectContext.tsx',
        },
        'module-federation-shared': [
          './context/HardwareProfilesContext',
          './context/WorkingProjectContext',
        ],
      },
      {
        name: '@odh-dashboard/k8s-core',
        dependencies: {},
      },
      {
        name: '@odh-dashboard/maas',
        'module-federation': { name: 'maas' },
        dependencies: { '@odh-dashboard/gen-ai': '*', '@odh-dashboard/llmd-serving': '*' },
      },
      {
        name: '@odh-dashboard/gen-ai',
        'module-federation': { name: 'genAi' },
        dependencies: {},
      },
      {
        // Built into the host via virtual plugin-extensions, not a host dep / not federated.
        name: '@odh-dashboard/kserve',
        exports: { './extensions': './extensions.ts' },
        dependencies: { '@odh-dashboard/context-library': '*' },
      },
      {
        // Host-provided via ./extensions; also a dep of a federated remote.
        name: '@odh-dashboard/llmd-serving',
        exports: { './extensions': './extensions.ts' },
        dependencies: {},
      },
      {
        name: '@odh-dashboard/eslint-config',
        devDependencies: {},
      },
    ]),
  ),
}));

describe('getSharedModuleMetadata', () => {
  it('returns complete defaults for a module not in the map', () => {
    const meta = getSharedModuleMetadata('not-in-the-map');
    expect(meta).toEqual({ singleton: true, allowFallback: true, eager: false });
  });

  it('applies overrides without losing unoverridden defaults', () => {
    // Deterministic known entry: overrides eager + allowFallback; singleton stays default.
    const name = 'react';
    const overrides = sharedPluginModules[name];
    expect(overrides).toEqual({ eager: true, allowFallback: false });

    const meta = getSharedModuleMetadata(name);
    expect(meta.eager).toBe(true);
    expect(meta.allowFallback).toBe(false);
    expect(meta.singleton).toBe(true);
  });
});

describe('getRuntimeOdhPackages', () => {
  it('returns empty host deps when the host package is missing from the workspace', () => {
    const { all, hostProvided } = getRuntimeOdhPackages([
      { name: '@odh-dashboard/internal', dependencies: {} },
    ]);

    expect(hostProvided.size).toBe(0);
    expect(all.size).toBe(0);
  });

  it('marks host transitive deps as host-provided', () => {
    const { all, hostProvided } = getRuntimeOdhPackages();

    for (const name of [
      '@odh-dashboard/internal',
      '@odh-dashboard/context-library',
      '@odh-dashboard/ui-core',
      '@odh-dashboard/k8s-core',
    ]) {
      expect(all.has(name)).toBe(true);
      expect(hostProvided.has(name)).toBe(true);
    }
  });

  it('marks ./extensions packages as host-provided even when not a host dep', () => {
    const { all, hostProvided } = getRuntimeOdhPackages();

    expect(all.has('@odh-dashboard/kserve')).toBe(true);
    expect(hostProvided.has('@odh-dashboard/kserve')).toBe(true);
    expect(all.has('@odh-dashboard/llmd-serving')).toBe(true);
    expect(hostProvided.has('@odh-dashboard/llmd-serving')).toBe(true);
  });

  it('should share only explicitly declared package export subpaths', () => {
    const { all, hostProvided } = getRuntimeOdhPackages();

    for (const name of [
      '@odh-dashboard/context-library/areas',
      '@odh-dashboard/context-library/host-api',
      '@odh-dashboard/context-library/integrations',
    ]) {
      expect(all.has(name)).toBe(true);
      expect(hostProvided.has(name)).toBe(true);
    }
    expect(all.has('@odh-dashboard/context-library/routing')).toBe(false);
  });

  it('should honor shared exports from the real plugin-core manifest', () => {
    const pluginCorePackage = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../../../../plugin-core/package.json'), 'utf8'),
    ) as WorkspacePackageInfo;
    const packages: WorkspacePackageInfo[] = [
      {
        name: 'odh-dashboard-frontend',
        dependencies: { [pluginCorePackage.name]: '*' },
      },
      pluginCorePackage,
    ];

    const { all, hostProvided } = getRuntimeOdhPackages(packages);
    const declaredSharedExports = pluginCorePackage['module-federation-shared'] ?? [];

    expect(declaredSharedExports).not.toHaveLength(0);
    for (const exportPath of declaredSharedExports) {
      const moduleName = `${pluginCorePackage.name}/${exportPath.slice(2)}`;
      expect(all.has(moduleName)).toBe(true);
      expect(hostProvided.has(moduleName)).toBe(true);
    }
    expect(all.has('@odh-dashboard/plugin-core/routing')).toBe(false);
  });

  it('should share federated contexts declared by the real ui-core manifest', () => {
    const uiCorePackage = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../../../../ui-core/package.json'), 'utf8'),
    ) as WorkspacePackageInfo;
    const { all, hostProvided } = getRuntimeOdhPackages([
      { name: 'odh-dashboard-frontend', dependencies: { [uiCorePackage.name]: '*' } },
      uiCorePackage,
    ]);

    expect(all.has('@odh-dashboard/ui-core/context/HardwareProfilesContext')).toBe(true);
    expect(hostProvided.has('@odh-dashboard/ui-core/context/HardwareProfilesContext')).toBe(true);
    expect(all.has('@odh-dashboard/ui-core/context/WorkingProjectContext')).toBe(true);
    expect(hostProvided.has('@odh-dashboard/ui-core/context/WorkingProjectContext')).toBe(true);
    // Federated consumers import ProjectsContext by subpath; without sharing it
    // they would bundle their own copy and read its default value.
    expect(all.has('@odh-dashboard/ui-core/context/ProjectsContext')).toBe(true);
    expect(hostProvided.has('@odh-dashboard/ui-core/context/ProjectsContext')).toBe(true);
  });

  it.each(['./*', 'context', './missing'])(
    'should reject invalid shared export %s',
    (sharedExport) => {
      const packages: WorkspacePackageInfo[] = [
        {
          name: 'odh-dashboard-frontend',
          dependencies: { '@odh-dashboard/contexts': '*' },
        },
        {
          name: '@odh-dashboard/contexts',
          exports: { './context': './src/context.ts' },
          'module-federation-shared': [sharedExport],
        },
      ];

      expect(() => getRuntimeOdhPackages(packages)).toThrow(
        `@odh-dashboard/contexts declares invalid module-federation-shared export "${sharedExport}". ` +
          'Entries must be explicit paths from the package exports map. ' +
          'Valid explicit exports: ./context.',
      );
    },
  );

  it('includes federated modules in all but not hostProvided when host cannot own them', () => {
    const { all, hostProvided } = getRuntimeOdhPackages();

    expect(all.has('@odh-dashboard/maas')).toBe(true);
    expect(all.has('@odh-dashboard/gen-ai')).toBe(true);
    expect(hostProvided.has('@odh-dashboard/maas')).toBe(false);
    expect(hostProvided.has('@odh-dashboard/gen-ai')).toBe(false);
  });

  it('excludes non-odh packages and dev-only packages', () => {
    const { all } = getRuntimeOdhPackages();

    expect(all.has('@odh-dashboard/eslint-config')).toBe(false);
  });
});

describe('collectDependenciesFromContext', () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'odh-mf-deps-'));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('should return dependencies from the package.json in the given directory', () => {
    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({
        dependencies: { react: '^18.3.1', '@patternfly/react-core': '~6.5.1' },
      }),
    );

    expect(collectDependenciesFromContext(root)).toEqual({
      react: '^18.3.1',
      '@patternfly/react-core': '~6.5.1',
    });
  });

  it('should not include parent package.json dependencies', () => {
    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({ dependencies: { '@odh-dashboard/internal': '*' } }),
    );
    const frontendDir = path.join(root, 'frontend');
    fs.mkdirSync(frontendDir);
    fs.writeFileSync(
      path.join(frontendDir, 'package.json'),
      JSON.stringify({ dependencies: { react: '^18.3.1' } }),
    );

    expect(collectDependenciesFromContext(frontendDir)).toEqual({ react: '^18.3.1' });
  });

  it('should return an empty object when package.json has no dependencies key', () => {
    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({ name: 'test', devDependencies: { foo: '1.0.0' } }),
    );

    expect(collectDependenciesFromContext(root)).toEqual({});
  });

  it('should return an empty object when no package.json exists', () => {
    const empty = path.join(root, 'empty');
    fs.mkdirSync(empty);

    expect(collectDependenciesFromContext(empty)).toEqual({});
  });
});

describe('OdhFederationPlugin share policy', () => {
  const { BaseOdhFederationPlugin } = require('../BaseOdhFederationPlugin.ts') as {
    BaseOdhFederationPlugin: new (options: {
      name: string;
      isHost: boolean;
      remotes?: Record<string, string>;
      exposes?: Record<string, string>;
      filename?: string;
      shared?: Record<string, Record<string, unknown>>;
    }) => {
      apply: (compiler: { options: { context?: string } }) => void;
    };
  };

  type MfConfig = {
    name: string;
    filename: string;
    remotes?: Record<string, string>;
    shared: Record<string, Record<string, unknown>>;
    exposes: Record<string, string>;
    runtime?: false | string;
  };

  let lastConfig: MfConfig | undefined;
  let root: string;

  class CapturePlugin extends BaseOdhFederationPlugin {
    protected getModuleFederationPlugin() {
      return class {
        constructor(config: MfConfig) {
          lastConfig = config;
        }

        apply(): void {
          /* capture only */
        }
      };
    }
  }

  beforeEach(() => {
    lastConfig = undefined;
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'odh-mf-plugin-'));
    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({
        dependencies: {
          react: '^18.3.1',
          '@patternfly/react-table': '~6.5.1',
        },
      }),
    );
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('eager-shares must-share modules and omits import: false when isHost', () => {
    new CapturePlugin({
      name: 'host',
      isHost: true,
      remotes: { maas: 'maas@http://localhost/remoteEntry.js' },
    }).apply({
      options: { context: root },
    });

    expect(lastConfig).toBeDefined();
    expect(lastConfig?.name).toBe('host');
    expect(lastConfig?.runtime).toBe(false);
    expect(lastConfig?.exposes).toEqual({});
    expect(lastConfig?.remotes).toEqual({ maas: 'maas@http://localhost/remoteEntry.js' });
    expect(lastConfig?.shared.react).toEqual(
      expect.objectContaining({ singleton: true, eager: true, requiredVersion: '^18.3.1' }),
    );
    expect(lastConfig?.shared.react.import).toBeUndefined();
    expect(lastConfig?.shared['react-dom']).toBeUndefined();
    expect(lastConfig?.shared['@odh-dashboard/internal'].import).toBeUndefined();
    expect(lastConfig?.shared['@odh-dashboard/context-library/host-api']).toEqual({
      singleton: true,
      requiredVersion: '*',
    });
    expect(lastConfig?.shared['@odh-dashboard/context-library/routing']).toBeUndefined();
    expect(lastConfig?.shared['@odh-dashboard/ui-core/context/HardwareProfilesContext']).toEqual({
      singleton: true,
      requiredVersion: '*',
    });
    expect(lastConfig?.shared['@odh-dashboard/ui-core/context/WorkingProjectContext']).toEqual({
      singleton: true,
      requiredVersion: '*',
    });
    expect(lastConfig?.shared['@patternfly/react-table'].eager).toBeUndefined();
  });

  it('sets import: false and runtime: false when not isHost', () => {
    new CapturePlugin({
      name: 'maas',
      isHost: false,
      exposes: { './extensions': './src/odh/extensions' },
    }).apply({ options: { context: root } });

    expect(lastConfig).toBeDefined();
    expect(lastConfig?.name).toBe('maas');
    expect(lastConfig?.filename).toBe('remoteEntry.js');
    expect(lastConfig?.runtime).toBe(false);
    expect(lastConfig?.exposes).toEqual({ './extensions': './src/odh/extensions' });
    expect(lastConfig?.remotes).toBeUndefined();
    expect(lastConfig?.shared.react).toEqual(
      expect.objectContaining({ singleton: true, import: false, requiredVersion: '^18.3.1' }),
    );
    expect(lastConfig?.shared.react.eager).toBeUndefined();
    expect(lastConfig?.shared['react-dom']).toBeUndefined();
    expect(lastConfig?.shared['@odh-dashboard/internal']).toEqual(
      expect.objectContaining({ singleton: true, requiredVersion: '*', import: false }),
    );
    expect(lastConfig?.shared['@odh-dashboard/context-library/host-api']).toEqual({
      singleton: true,
      requiredVersion: '*',
      import: false,
    });
    expect(lastConfig?.shared['@odh-dashboard/context-library/routing']).toBeUndefined();
    expect(lastConfig?.shared['@odh-dashboard/ui-core/context/HardwareProfilesContext']).toEqual({
      singleton: true,
      requiredVersion: '*',
      import: false,
    });
    expect(lastConfig?.shared['@odh-dashboard/ui-core/context/WorkingProjectContext']).toEqual({
      singleton: true,
      requiredVersion: '*',
      import: false,
    });
    expect(lastConfig?.shared['@odh-dashboard/maas'].import).toBeUndefined();
    expect(lastConfig?.shared['@patternfly/react-table'].import).toBeUndefined();
  });

  it.each([true, false])('shares the watch provider and hook (isHost: %s)', (isHost) => {
    const uiCorePackage = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../../../../ui-core/package.json'), 'utf8'),
    ) as WorkspacePackageInfo;
    const workspacePackages = [
      { name: 'odh-dashboard-frontend', dependencies: { [uiCorePackage.name]: '*' } },
      uiCorePackage,
    ];
    jest.mocked(execFileSync).mockReturnValueOnce(JSON.stringify(workspacePackages));

    new CapturePlugin({ name: isHost ? 'host' : 'modelServing', isHost }).apply({
      options: { context: root },
    });

    const expected = {
      singleton: true,
      requiredVersion: '*',
      ...(!isHost && { import: false }),
    };
    expect(lastConfig?.shared['@odh-dashboard/ui-core/hooks/useK8sWatchResourceList']).toEqual(
      expected,
    );
    expect(lastConfig?.shared['@odh-dashboard/ui-core/watch']).toEqual(expected);
  });

  it('plugin-computed shared entries take precedence over additionalShared', () => {
    new CapturePlugin({
      name: 'maas',
      isHost: false,
      exposes: { './extensions': './src/odh/extensions' },
      shared: {
        react: { singleton: false },
        'custom-lib': { singleton: true, requiredVersion: '^1.0.0' },
      },
    }).apply({ options: { context: root } });

    expect(lastConfig).toBeDefined();
    expect(lastConfig?.shared.react.singleton).toBe(true);
    expect(lastConfig?.shared['custom-lib']).toEqual({
      singleton: true,
      requiredVersion: '^1.0.0',
    });
  });

  // RHAI-20772: the MF runtime resolves a same-version singleton tie to the provider with the
  // greatest container name (`maas` beats the host `app`) unless exactly one copy is eager. A remote
  // copy of the CodeEditor brings its own @monaco-editor/react loader that the host never
  // configures, so it loads Monaco from the CDN AMD loader and breaks every later UMD module.
  describe('Monaco code editor sharing (RHAI-20772)', () => {
    const CODE_EDITOR_MODULES = ['@patternfly/react-code-editor', '@monaco-editor/react'];

    beforeEach(() => {
      fs.writeFileSync(
        path.join(root, 'package.json'),
        JSON.stringify({
          dependencies: {
            '@monaco-editor/react': '^4.7.0',
            '@patternfly/react-code-editor': '~6.6.1',
          },
        }),
      );
    });

    it('should eager-share the code editor and its Monaco loader from the host', () => {
      new CapturePlugin({ name: 'host', isHost: true }).apply({ options: { context: root } });

      CODE_EDITOR_MODULES.forEach((moduleName) => {
        expect(lastConfig?.shared[moduleName]).toEqual(
          expect.objectContaining({ singleton: true, eager: true }),
        );
        expect(lastConfig?.shared[moduleName].import).toBeUndefined();
      });
    });

    it('should share both modules from a remote without eager and with a fallback', () => {
      new CapturePlugin({
        name: 'maas',
        isHost: false,
        exposes: { './extensions': './src/odh/extensions' },
      }).apply({ options: { context: root } });

      CODE_EDITOR_MODULES.forEach((moduleName) => {
        expect(lastConfig?.shared[moduleName]).toEqual(
          expect.objectContaining({ singleton: true }),
        );
        expect(lastConfig?.shared[moduleName].eager).toBeUndefined();
        expect(lastConfig?.shared[moduleName].import).toBeUndefined();
      });
    });

    it('should declare @monaco-editor/react in every first-party MF package that uses the code editor', () => {
      // OdhFederationPlugin only shares modules listed in the build context's dependencies. A
      // package that depends on the CodeEditor but not on @monaco-editor/react ships a private,
      // unconfigured Monaco loader inside its CodeEditor copy.
      const repoRoot = path.resolve(__dirname, '../../../../..');
      const mfBuildContexts = [
        'frontend',
        ...fs
          .readdirSync(path.join(repoRoot, 'packages'))
          .map((pkg) => path.join('packages', pkg, 'frontend'))
          .filter((dir) =>
            fs.existsSync(path.join(repoRoot, dir, 'config', 'moduleFederation.js')),
          ),
      ];

      const missing = mfBuildContexts.filter((dir) => {
        const deps = collectDependenciesFromContext(path.join(repoRoot, dir));
        return '@patternfly/react-code-editor' in deps && !('@monaco-editor/react' in deps);
      });

      expect(mfBuildContexts.length).toBeGreaterThan(1);
      expect(missing).toEqual([]);
    });
  });

  // RHOAIENG-83821: workspace images must compile with DEPLOYMENT_MODE=federated so remotes
  // consume host-provided singletons (import: false) instead of bundling their own copies.
  // moduleFederation.js maps `DEPLOYMENT_MODE === 'standalone'` -> isHost, so `federated` and
  // `kubeflow` both produce a remote build (isHost: false). These tests lock that contract in
  // for the full must-share module set, beyond the single `react` case above.
  describe('federated remote must-share contract (RHOAIENG-83821)', () => {
    // Every framework module the plugin must force to come from the host (allowFallback: false).
    const MUST_COME_FROM_HOST = [
      'react',
      'react-dom',
      'react-router',
      'react-router-dom',
      '@openshift/dynamic-plugin-sdk',
      '@openshift/dynamic-plugin-sdk-utils',
      '@patternfly/react-core',
      '@patternfly/react-styles',
    ];

    beforeEach(() => {
      // Re-seed the context package.json with the full must-share dependency set plus a
      // fallback-allowed PatternFly module, so the plugin emits a share entry for each.
      fs.writeFileSync(
        path.join(root, 'package.json'),
        JSON.stringify({
          dependencies: {
            react: '^18.3.1',
            'react-dom': '^18.3.1',
            'react-router': '^6.30.0',
            'react-router-dom': '^6.30.0',
            '@openshift/dynamic-plugin-sdk': '^5.0.1',
            '@openshift/dynamic-plugin-sdk-utils': '^5.0.1',
            '@patternfly/react-core': '~6.5.1',
            '@patternfly/react-styles': '~6.5.1',
            '@patternfly/react-table': '~6.5.1',
          },
        }),
      );
    });

    it('forces every must-come-from-host module to import: false and not eager on a remote', () => {
      new CapturePlugin({
        name: 'maas',
        isHost: false,
        exposes: { './extensions': './src/odh/extensions' },
      }).apply({ options: { context: root } });

      expect(lastConfig).toBeDefined();
      MUST_COME_FROM_HOST.forEach((moduleName) => {
        expect(lastConfig?.shared[moduleName]).toEqual(
          expect.objectContaining({ singleton: true, import: false }),
        );
        expect(lastConfig?.shared[moduleName].eager).toBeUndefined();
      });
      // Fallback-allowed PatternFly modules stay importable (remote can bundle its own copy).
      expect(lastConfig?.shared['@patternfly/react-table'].import).toBeUndefined();
    });

    it('eager-bundles every must-come-from-host module and never sets import: false on the host', () => {
      new CapturePlugin({ name: 'host', isHost: true }).apply({ options: { context: root } });

      expect(lastConfig).toBeDefined();
      MUST_COME_FROM_HOST.forEach((moduleName) => {
        expect(lastConfig?.shared[moduleName]).toEqual(
          expect.objectContaining({ singleton: true, eager: true }),
        );
        expect(lastConfig?.shared[moduleName].import).toBeUndefined();
      });
      // Fallback-allowed modules are not eager on the host.
      expect(lastConfig?.shared['@patternfly/react-table'].eager).toBeUndefined();
    });

    it('sets import: false only on host-provided ODH packages, not federated-only ones', () => {
      new CapturePlugin({
        name: 'maas',
        isHost: false,
        exposes: { './extensions': './src/odh/extensions' },
      }).apply({ options: { context: root } });

      expect(lastConfig).toBeDefined();
      // Host-provided ODH packages: remote must consume the host copy.
      expect(lastConfig?.shared['@odh-dashboard/internal']).toEqual(
        expect.objectContaining({ singleton: true, import: false }),
      );
      expect(lastConfig?.shared['@odh-dashboard/context-library'].import).toBe(false);
      // Federated-only ODH packages keep their fallback (host does not own them).
      expect(lastConfig?.shared['@odh-dashboard/maas']).toBeDefined();
      expect(lastConfig?.shared['@odh-dashboard/maas'].import).toBeUndefined();
      expect(lastConfig?.shared['@odh-dashboard/gen-ai'].import).toBeUndefined();
    });
  });
});
