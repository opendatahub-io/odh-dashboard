# Module Federation

This document describes how Module Federation is implemented in ODH Dashboard.

For more information on Module Federation concepts, see [module-federation.io](http://module-federation.io).

## Overview

ODH Dashboard uses Module Federation to dynamically load remote modules at runtime, enabling a plugin-based architecture where external packages can extend the application.

## Frontend Implementation

### Architecture

The frontend implementation consists of several key components:

1. **Host Application**: The main ODH Dashboard application acts as the Module Federation host
2. **Remote Modules**: Federated packages that expose functionality to be consumed by the host
3. **Shared Dependencies**: Common libraries shared between host and remotes to avoid duplication
4. **Extension System**: A plugin system that allows remotes to register UI extensions

### Configuration Discovery

At this time, all known modules must exist in the monorepo. The system automatically discovers federated modules by scanning all workspace packages for a [`module-federation` configuration property](#module-federation-configuration) in their `package.json` files.

### Shared Dependencies

Shared module policy is centralized in `@odh-dashboard/app-config` and enforced by bundler plugins:

- **`OdhFederationPlugin`** — host and remotes. Import from `@odh-dashboard/app-config/rspack` (dashboard host and package remotes) or `@odh-dashboard/app-config/webpack` (notebooks and model-registry upstream only). Pass `isHost: true` for the dashboard and for standalone remotes; pass `isHost: false` when the package is a federated remote.

The plugin configures shared modules, singleton flags, and version constraints so individual `moduleFederation.js` files do not maintain shared dependency lists manually. Entries from the default PatternFly / React / SDK map are shared only when they appear in `dependencies` of the `package.json` in the bundler `compiler.context`. ODH packages are shared from workspace discovery (see table below), not gated on each remote's `dependencies`.

#### What is automatically shared

| Category | Modules | Notes |
|----------|---------|-------|
| React ecosystem | `react`, `react-dom`, `react-router`, `react-router-dom` | Singleton, eager when `isHost`; federated remotes use `import: false` |
| OpenShift SDK | `@openshift/dynamic-plugin-sdk`, `@openshift/dynamic-plugin-sdk-utils` | Singleton, eager when `isHost`; federated remotes use `import: false` |
| PatternFly | `@patternfly/react-core`, `@patternfly/react-styles`, `@patternfly/react-tokens`, `@patternfly/react-icons`, `@patternfly/react-table`, `@patternfly/react-templates`, `@patternfly/react-topology`, `@patternfly/react-charts`, `@patternfly/chatbot`, `@patternfly/react-component-groups`, `@patternfly/react-drag-drop`, `@patternfly/react-log-viewer`, `@patternfly/quickstarts`, `@patternfly/react-catalog-view-extension` | Singleton. `@patternfly/react-core` and `@patternfly/react-styles` are eager when `isHost`; federated remotes use `import: false` for those two; other listed packages allow remote fallback |
| Code editor | `@patternfly/react-code-editor`, `@monaco-editor/react` | Singleton, eager when `isHost` so the host copies win same-version ties; remotes keep a fallback. Any package that depends on `@patternfly/react-code-editor` must also depend on `@monaco-editor/react`, or its CodeEditor copy carries a private Monaco loader the host never configures (RHAI-20772). The host installs the one loader configuration at startup (`installMonacoLoader` in `frontend/src/concepts/dashboard/codeEditor/monacoLoader.ts`). Every editor uses the host's bundled Monaco, so a language that runs in a worker (today `yaml` and `json`) must be listed in the host `MonacoWebpackPlugin` `languages` (`frontend/config/rspack.common.js`) |
| ODH packages | Discovered by `scripts/query-workspace-packages.js`, which reads `pnpm-workspace.yaml` | Shared as singletons. **Host-provided** (host `@odh-dashboard/*` dependency closure + packages that export `./extensions`): federated remotes use `import: false`. **Federated-only** packages (and their deps that are not host-provided): shared as singletons with import/fallback allowed |

Package roots and package export subpaths are distinct Module Federation requests. Sharing
`@odh-dashboard/example` does not also share `@odh-dashboard/example/context`. A package that owns
stateful exports, such as React contexts, must opt those export subpaths into sharing:

```json
{
  "exports": {
    ".": "./src/index.ts",
    "./context": "./src/context/index.ts"
  },
  "module-federation-shared": ["./context"]
}
```

Every `module-federation-shared` entry must be an explicit `./` path present in the package's
`exports` map. Wildcards are rejected. The host and remotes then share both the package root and
the declared subpath as singleton entries. Host-provided subpaths also use `import: false` in
federated remotes.

Separate root and subpath share keys do not by themselves create separate state. When a package
root re-exports the subpath, both host-provided factories resolve the same module in the host
compilation and therefore the same context objects. Declaring the subpath is still required so a
remote import of that subpath is intercepted instead of bundled locally.

#### Remotes and `import: false`

When `isHost` is false (federated remote), the plugin sets `import: false` on modules that must come from the host: React, routers, OpenShift SDK, `@patternfly/react-core`, `@patternfly/react-styles`, and host-provided ODH packages. Other shared PatternFly packages and federated-only `@odh-dashboard/*` packages remain singleton but may fall back to a remote-bundled copy. When `isHost` is true (dashboard host, or a standalone remote), the plugin enables eager sharing for must-share modules and leaves `import` at the Module Federation default (`true`) so the build can bundle its own copy.

> **Warning**: The dashboard host and its federated remotes form a version-locked release unit and
> must not be upgraded independently. A federated remote has no bundled fallback for an
> `import: false` module. If an older or incompatible host initializes the remote without the
> required package root or export subpath in its share scope, Module Federation fails to resolve
> that module at runtime. Coordinate rollouts so traffic does not pair remotes with an incompatible
> host version. Pod startup order alone is not the constraint: the host initializes the shared
> scope before loading each remote. Standalone remotes use `isHost: true` and bundle their own copy.

#### Additional shared modules

Host and remotes can pass `shared` for modules beyond the forced set. Keys already registered by the plugin always take priority and cannot be overridden.

## Module Federation Configuration

Each federated module must include a `module-federation` property in its `package.json` with the following structure:

### Configuration Properties

- **name** (string): The unique identifier for the federated module (camelCase). Must match the `name` passed to `OdhFederationPlugin`
- **remoteEntry** (string): The path to the remote entry file (typically `/remoteEntry.js`)
- **authorize** (boolean, optional): Whether requests to this module require authorization (defaults to false)
- **tls** (boolean, optional): Whether to use TLS for connections (defaults to true)
- **proxy** (array): Array of API proxy configurations for backend services
  - **path** (string): The URL path to proxy (e.g., `/api/v1/models`)
  - **pathRewrite** (string, optional): Path rewrite rule (defaults to empty string)
- **local** (object): Development server configuration
  - **host** (string, optional): Development host (defaults to `localhost`)
  - **port** (number): Development server port
- **service** (object): Production service configuration
  - **name** (string): Kubernetes service name. Should match the module's Service name (e.g., `odh-dashboard-<slug>-ui`).
  - **namespace** (string, optional): Kubernetes namespace (uses current namespace if not specified)
  - **port** (number): Service port

#### Proxy

The proxy configuration allows the module's frontend API requests to be routed to their respective Backend for Frontend (BFF). Since all requests first go through the dashboard's backend reverse proxy, it must be configured to know which paths belong to which module and how to forward the request.

When a federated module makes an API call, the request flows through the following path:

1. Module frontend makes API request (e.g., `/my-module/api/data`)
2. Dashboard backend receives the request and matches it against configured proxy paths
3. Backend forwards the request to the appropriate module's service
4. Response is returned back through the same proxy chain

The `proxy` array defines which API paths should be forwarded to the module's backend service:

```json
{
  "proxy": [
    {
      "path": "/my-module/api",
      "pathRewrite": "/api"
    }
  ]
}
```

In this example:

- Frontend requests to `/my-module/api/*` are intercepted by the dashboard backend
- The path is rewritten from `/my-module/api/*` to `/api/*`
- The rewritten request is forwarded to the module's backend service
- This allows the module's backend to serve APIs at `/api/*` while the frontend accesses them at `/my-module/api/*`

#### Security Considerations

- Use `authorize: true` for modules that require authentication. By setting this property, the backend reverse proxy will forward the user token in the header `Authorization: Bearer <token>`
- Validate all shared dependencies and their versions
- Ensure remote modules are served from trusted sources
- The dashboard serves a Content Security Policy on its HTML documents — enforcing or
  Report-Only depending on `CSP_MODE`; remotes load from the same origin so no extra allowance
  is needed. See [Content Security Policy](content-security-policy.md)

### Example Configuration

```json
{
  "name": "@odh-dashboard/my-module",
  "module-federation": {
    "name": "myModule",
    "remoteEntry": "/remoteEntry.js",
    "authorize": true,
    "tls": true,
    "proxy": [
      {
        "path": "/my-module/api",
        "pathRewrite": "/api"
      }
    ],
    "local": {
      "host": "localhost",
      "port": 9000
    },
    "service": {
      "name": "odh-dashboard-my-module-ui",
      "namespace": "my-namespace",
      "port": 8080
    }
  }
}
```

## Backend Implementation

The backend automatically configures proxies for federated modules based on their configuration:

### Proxy Setup

For each configured module, the backend sets up:

1. **Static Asset Proxy**: Serves the module's built JavaScript files
   - Pattern: `/_mf/{moduleName}/*`
   - Routes to the module's development server or production service

2. **API Proxy**: Forwards API requests to the module's backend service
   - Uses the `proxy` configuration from the module-federation config
   - Supports path rewriting and authorization

Each module runs as its own Kubernetes Service. The proxy routes requests to the module's Service (e.g., `odh-dashboard-gen-ai-ui`). The exception is `coreBff`: its API proxy goes to the core-bff in the same pod over loopback, with TLS checked against the Service name. When that core-bff refuses the connection, the backend answers 503 Service Unavailable instead of 500. The `federation-config` ConfigMap provides the Fastify backend with the service name, namespace, and port for each enabled module.

## Federation Configuration in Production

The `federation-config` ConfigMap is the bridge between the Dashboard Module Controller (operator) and the frontend's Module Federation system. It tells the Fastify backend how to proxy requests to each module's BFF and where to find each module's `remoteEntry.js`.

### How it Works

The operator dynamically builds the `federation-config` ConfigMap based on which modules are currently enabled. The process works as follows:

1. **Module resolution**: The operator evaluates DSC component gates, CR overrides, and inter-module dependencies to determine which modules are enabled.
2. **ConfigMap generation**: For each enabled module, the operator creates an entry in the ConfigMap containing:
   - **Service name**: The module's Kubernetes Service (e.g., `odh-dashboard-gen-ai-ui`)
   - **Namespace**: The namespace where the module is deployed
   - **Port**: The container port the module listens on
   - **Proxy paths**: API paths that should be forwarded to the module's BFF
   - **Remote entry path**: Where to find `remoteEntry.js` for the module's frontend
3. **Rolling restart**: The operator computes a content hash of the ConfigMap and sets it as an annotation on the main dashboard Deployment. When the ConfigMap changes (modules enabled/disabled), the annotation changes and triggers a rolling restart of the dashboard pods, ensuring the Fastify backend picks up the new configuration.

### ConfigMap Structure

Each entry in the ConfigMap uses one normalized runtime structure. A `backend`
describes the remote frontend bundle, while each `proxyService` may route to a
separate service. Entries may contain either or both; for example, `coreBff`
is proxy-only.

```json
{
  "name": "genAi",
  "backend": {
    "remoteEntry": "/remoteEntry.js",
    "authorize": true,
    "tls": true,
    "service": {
      "name": "odh-dashboard-gen-ai-ui",
      "namespace": "redhat-ods-applications",
      "port": 8143
    }
  },
  "proxyService": [
    {
      "path": "/gen-ai/api",
      "pathRewrite": "/api",
      "authorize": true,
      "tls": true,
      "service": {
        "name": "odh-dashboard-gen-ai-ui",
        "namespace": "redhat-ods-applications",
        "port": 8143
      }
    }
  ]
}
```

### Community Plugin Entries

The generated ConfigMap can also contain community entries composed by
dashboard-operator from the installer-owned `community-plugins-config` source.
Both Dashboard-managed and community entries use the normalized runtime format.
Dashboard derives each community proxy path from a source `pathSuffix` under
`/community-plugins/<remote-name>/`; the runtime consumes the resulting
`proxyService.path` normally.

See [Community Plugin Registration](community-plugin-registration.md) for the
source ConfigMap contract, validation, reconciliation, and ownership details.

### Module Enable/Disable Flow

When a module is enabled or disabled:

1. The `Dashboard` CR spec changes (or a DSC component becomes available/unavailable)
2. The operator reconciles and re-evaluates module statuses
3. The `federation-config` ConfigMap is regenerated with only the enabled modules
4. The content hash annotation on the dashboard Deployment changes
5. Kubernetes triggers a rolling restart of dashboard pods
6. The Fastify backend reads the updated ConfigMap on startup and registers/deregisters proxy routes accordingly

## Extension System

Federated modules can extend the host application by exposing extensions through the `./extensions` export. For comprehensive information about the extension system, extension points, and best practices, see [Extensibility Documentation](./extensibility.md).

### Exposing Extensions

Your module's rspack configuration must expose extensions:

<!-- eslint-disable n/no-extraneous-require -->

```javascript
// rspack config (packages/my-module/frontend/config/moduleFederation.js)
const { OdhFederationPlugin } = require('@odh-dashboard/app-config/rspack');

module.exports = {
  moduleFederationPlugins: [
    new OdhFederationPlugin({
      name: 'myModule',
      isHost: process.env.DEPLOYMENT_MODE === 'standalone',
      exposes: {
        './extensions': './src/odh/extensions',
        './extension-points': './src/odh/extension-points',
      },
    }),
  ],
};
```

### Loading Extensions in a Host

Hosts (`frontend/`, `distributions/base/`) build their plugin store with the host-only `@odh-dashboard/plugin-core/extensibility` entry point. It is kept off the package root so remotes don't bundle `@module-federation/runtime`.

```tsx
import { ExtensibilityContextProvider } from '@odh-dashboard/plugin-core/extensibility';

<ExtensibilityContextProvider
  staticExtensions={pluginExtensions} // bundled extensions, stable reference
  mfRemotes={MF_REMOTES} // optional JSON array of { name, remoteEntry }
  loadingFallback={<Spinner />} // optional, rendered until remotes load
>
  {children}
</ExtensibilityContextProvider>;
```

`useAppExtensions(staticExtensions?, mfRemotes?)` returns `[extensions, loaded]`. With no remotes it is loaded immediately. A remote that fails to load is registered with no extensions. If `mfRemotes` changes, the previous remote extensions are dropped and superseded loads are ignored. The provider wraps the SDK's `PluginStoreProvider`, whose context is a shared Module Federation singleton, so host and remotes read the same store.

### Extension Format

Extensions should export an array of extension objects:

```typescript
// src/odh/extensions.ts
import type { Extension } from '@openshift/dynamic-plugin-sdk';

const extensions: Extension[] = [
  {
    type: 'app.route',
    properties: {
      path: '/my-module',
      component: () => import('./MyModuleComponent'),
    },
  },
  // ... more extensions
];

export default extensions;
```

For detailed information about:
- Extension point types and naming conventions
- Code references and lazy loading
- Extension flags and feature gating
- Helper components like `LazyCodeRefComponent`
- Best practices for extension design

Please refer to the [Extensibility Documentation](./extensibility.md).

## Rspack Configuration

### Required Dependencies

In the remote's **frontend** `package.json`:

```bash
pnpm install --save-dev @module-federation/enhanced
```

In the module's **parent** `package.json`, add `@odh-dashboard/app-config` as a `devDependency` (resolved via workspace hoisting when the frontend rspack config requires it):

```json
{
  "devDependencies": {
    "@odh-dashboard/app-config": "*"
  }
}
```

`@odh-dashboard/app-config` exports TypeScript source directly — there is no separate build step. Consumers require **Node.js 22.18.0+** so Node can load those `.ts` entrypoints via native type stripping.

### Remote Configuration

Remote modules use `OdhFederationPlugin` with `isHost` derived from `DEPLOYMENT_MODE`. Shared module configuration is handled automatically:

<!-- eslint-disable n/no-extraneous-require -->

```javascript
// packages/my-module/frontend/config/moduleFederation.js
const { OdhFederationPlugin } = require('@odh-dashboard/app-config/rspack');

module.exports = {
  moduleFederationPlugins: [
    new OdhFederationPlugin({
      name: 'myModule',           // Must match package.json module-federation.name
      isHost: process.env.DEPLOYMENT_MODE === 'standalone',
      exposes: {
        './extensions': './src/odh/extensions',
        './extension-points': './src/odh/extension-points',
      },
      // Optional: add extra shared modules beyond the forced set
      shared: {},
    }),
  ],
};
```

### Host Configuration

The host uses the rspack variant of `OdhFederationPlugin` with `name: 'host'` and `isHost: true`. The snippet below is
abridged: discovery of `mfConfig` from workspace `module-federation` fields (or
`MODULE_FEDERATION_CONFIG`) lives in `frontend/config/moduleFederation.js` and is
omitted here.

<!-- eslint-disable n/no-extraneous-require -->

```javascript
// frontend/config/moduleFederation.js (abridged — not a complete runnable script)
const { OdhFederationPlugin } = require('@odh-dashboard/app-config/rspack');

const updateTypes = !!process.env.MF_UPDATE_TYPES;
// const mfConfig = getModuleFederationConfig(); // workspace / ENV discovery

const remotes = updateTypes
  ? mfConfig.reduce((acc, config) => {
      if (!config.backend) return acc;
      const { localService, remoteEntry, service } = config.backend;
      const host = localService?.host ?? 'localhost';
      const port = localService?.port ?? service?.port;
      if (port == null || !remoteEntry) return acc;
      acc[`@mf/${config.name}`] = `${config.name}@http://${host}:${port}${remoteEntry}`;
      return acc;
    }, {})
  : undefined;

module.exports = {
  moduleFederationPlugins: [
    new OdhFederationPlugin({
      name: 'host',
      isHost: true,
      remotes,
      dts: updateTypes,
    }),
  ],
};
```

### Production Minimizer Options

Production rspack configs must pass the shared LightningCSS minimizer options to `LightningCssMinimizerRspackPlugin`:

<!-- eslint-disable n/no-extraneous-require -->

```javascript
// packages/my-module/frontend/config/rspack.prod.js (minimizer excerpt)
const { rspack } = require('@rspack/core');
const { lightningCssMinimizerOptions } = require('@odh-dashboard/app-config/rspack');

module.exports = {
  // ...
  optimization: {
    minimize: true,
    minimizer: [
      new rspack.SwcJsMinimizerRspackPlugin(),
      new rspack.LightningCssMinimizerRspackPlugin({
        minimizerOptions: lightningCssMinimizerOptions,
      }),
    ],
  },
};
```

The options exclude logical-property lowering. rspack's minimizer defaults to a `fully supports es6` browser baseline that lacks CSS logical properties, so without the exclusion it rewrites `padding-inline-*` and friends into physical properties with `:lang()` RTL fallback pairs — the extra specificity beats PatternFly's contextual overrides (card titles regain 24px of padding in production builds only; dev builds do not run the minimizer). PR Build Validation scans for this: the ODH host build's emitted CSS, each changed module image's `/static` output, and model-serving's standalone build when it changes; the RHOAI-mode image is built but not scanned, since its frontend shares the ODH build's production config. The scan fails on lowered `:lang(ae...)` fallback selectors in either form, and the guard's fixture suite runs with the unit tests (`test:css-guard`). See [KONFLUX_BUILD_SIMULATION.md](./KONFLUX_BUILD_SIMULATION.md).

## Development Workflow

### Creating a New Federated Module

1. Add camelCase `module-federation` configuration to the parent `package.json`
2. Add `@module-federation/enhanced` to the frontend `package.json` `devDependencies`
3. Add `@odh-dashboard/app-config` to the parent `package.json` `devDependencies` (requires Node.js 22.18.0+; no separate app-config build)
4. Create a `moduleFederation.js` using `OdhFederationPlugin` from `@odh-dashboard/app-config/rspack` (`isHost: process.env.DEPLOYMENT_MODE === 'standalone'`)
5. Create a `rspack.prod.js` that passes `lightningCssMinimizerOptions` from `@odh-dashboard/app-config/rspack` to `rspack.LightningCssMinimizerRspackPlugin` (see [Production Minimizer Options](#production-minimizer-options))
6. Create extensions and extension-points files under `src/odh/`
7. Build and serve your module locally

### Local Development

1. Start your federated module's development server
2. Start the main ODH Dashboard application
3. The dashboard will automatically discover and load your module

## Sharing Library Packages

The monorepo contains two types of packages:

- **Federated remotes** (rspack + MF config): Packages like `gen-ai`, `maas`, `mlflow` that build separately and the host loads at runtime. Upstream `notebooks` and `model-registry` still use webpack.
- **Library packages** (no rspack, no MF config): Packages like `llmd-serving`, `model-serving`, `kserve`, `plugin-core` that expose raw TypeScript via `package.json` `exports`.

When a federated remote imports from a library package, rspack must compile the library's TypeScript and the code can end up duplicated between the host and remote bundles. Host-provided ODH packages (on the host dependency graph or that export `./extensions`) are shared as singletons with `import: false` on remotes so the remote consumes the host copy.

### Rspack Exclude Regex

All `rspack.common.js` files use a negative lookahead in the TS/JS rule to allow `@odh-dashboard/*` packages to be compiled:

```javascript
const rule = {
  exclude: [/node_modules\/(?!@odh-dashboard)/, /__tests__/, /__mocks__/],
};
```

This ensures rspack can parse TypeScript from `@odh-dashboard/*` packages resolved through `node_modules`.

### Adding a New Library Package

When creating a new `@odh-dashboard/*` library package that will be consumed by federated remotes:

1. Add the package to the monorepo under `packages/`. pnpm workspaces will hoist it into `node_modules/@odh-dashboard/`.
2. For remotes to use `import: false` against it, the package must be host-provided: either appear in the host's `@odh-dashboard/*` dependency closure, or export `./extensions` (included in the host via the virtual `plugin-extensions` module). Otherwise it is only shared as a singleton with import/fallback if reached from a federated package's dependency tree.
3. If an exported subpath owns state that must be identical across the host and remotes, such as a React context, list its explicit `./subpath` export in `module-federation-shared`. Do not add testing, mock, or unrelated stateless exports merely to share every subpath.
4. Ensure the consumer's `rspack.common.js` has the `node_modules\/(?!@odh-dashboard)` exclude pattern.

## Troubleshooting

### Common Issues

1. **Module not loading**: Verify the camelCase module name matches between `package.json` `module-federation.name` and `OdhFederationPlugin`
2. **Shared dependency conflicts**: Confirm the module is listed in that package's `dependencies` (plugins only share packages present there) and that `@odh-dashboard/app-config` is installed as a parent `devDependency`
3. **Proxy issues**: Check that the backend service is running and accessible
4. **Asset loading issues**: If you see failing requests for `__federation_expose_` files without the module name in the path, add `output.publicPath = 'auto'` to your rspack configuration
5. **Module parse failed for `@odh-dashboard/*` packages**: Ensure `rspack.common.js` uses `exclude: [/node_modules\/(?!@odh-dashboard)/]` instead of `exclude: [/node_modules/]` in the TS/JS rule
6. **Invalid `module-federation-shared` export**: Use an explicit `./subpath` that exists in the package's `exports` map. Wildcards and undeclared exports fail the build.
7. **Context provider is present but consumers receive the default value**: Confirm the provider and consumer import requests are both shared. A shared package root does not intercept `package/subpath`; declare the state-owning subpath in `module-federation-shared` and verify the federated remote receives `import: false` for it.
