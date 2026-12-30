# Workspace Dockerfiles for Module Federation

This document explains the workspace-aware Dockerfile pattern used for building Module Federation packages in the ODH Dashboard monorepo.

## Overview

The ODH Dashboard uses a modular architecture with [Module Federation](./module-federation.md) to enable dynamic loading of UI components. Federated modules now live under the root `packages/` directory (previously `frontend/packages/`) and depend on other workspace packages and shared dependencies (for example the main `frontend/` application and plugin core libraries).

Traditional Dockerfiles that build from the package directory level fail for these modules because they cannot access workspace dependencies like `@odh-dashboard/plugin-core` and `@openshift/dynamic-plugin-sdk`.

## The Problem

Module Federation packages often have dependencies that are:

1. **Workspace packages** - Internal packages like `@odh-dashboard/plugin-core`
2. **Shared federated modules** - External packages like `@openshift/dynamic-plugin-sdk`
3. **TypeScript configurations** - Shared tsconfig from `@odh-dashboard/tsconfig`

When building with a standard Dockerfile from the package directory, these dependencies are not available, causing build failures like:

```text
Module not found: Error: Can't resolve '@odh-dashboard/plugin-core'
Module not found: Error: Can't resolve '@openshift/dynamic-plugin-sdk'
```

## The Solution: Workspace-Aware Dockerfiles

Workspace-aware Dockerfiles solve this problem by:

1. **Building from the repository root** - Provides access to all workspace packages (root, frontend, backend, and module packages)
2. **Bootstrapping pnpm from prefetched npm metadata** - Avoids an untracked network download and lets Konflux build the CLI offline
3. **Fetching dependencies from the lockfile alone** - `pnpm fetch` runs after copying only `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `.npmrc` and `patches/`, so the download layer stays cached until the lockfile changes (see [Layer caching](#layer-caching))
4. **Copying shared packages** - Ensures workspace packages are available during build
5. **Installing workspace dependencies offline** - `pnpm install --frozen-lockfile --offline` at the repo root links `@odh-dashboard/*` workspace packages from the fetched store
6. **Installing module frontend dependencies** - First-party modules use pnpm; upstream subtrees use npm (see below)

## First-Party vs Upstream Module Frontends

Modules fall into two categories after the pnpm migration:

| Category             | Examples                      | Frontend path                             | Package manager in Docker                  |
| -------------------- | ----------------------------- | ----------------------------------------- | ------------------------------------------ |
| **First-party**      | gen-ai, automl, autorag, maas | `packages/<module>/frontend`              | pnpm only (`pnpm run build:prod`)          |
| **Upstream subtree** | model-registry, notebooks     | `packages/<module>/upstream/.../frontend` | **Hybrid**: pnpm at root + npm in upstream |

Upstream frontends are synced from external repositories via git subtree. They keep their own
`package-lock.json` and are **not** members of `pnpm-workspace.yaml`. Do not migrate them to
pnpm in odh-dashboard — changes would be overwritten on the next subtree sync.

The hybrid Docker pattern:

1. `pnpm fetch` then `pnpm install --frozen-lockfile --offline` at repo root → `@odh-dashboard/plugin-core`, `@odh-dashboard/internal`, etc.
2. `npm ci --userconfig /usr/src/workspace/.npmrc --prefer-offline --ignore-scripts` in the upstream frontend directory → webpack, loaders, upstream-only deps
3. `npm run build:prod` in the upstream frontend directory

Set `hermetic: true` on each PipelineRun; the shared pipeline defaults to network-enabled. In `prefetch-input`, declare `.` as a `pnpm` input and `prefetch/pnpm` as an `npm` input. This lets Hermeto cache the pnpm CLI as a normal npm dependency instead of a generic artifact. Hermeto also injects a root `.npmrc` that points pnpm to prefetched tarballs. Since workspace Dockerfiles copy files selectively, copy `.npmrc` alongside the root manifests; otherwise pnpm falls back to the public registry, which is unavailable in hermetic builds. Nested upstream npm projects do not inherit the workspace root `.npmrc`; pass it explicitly with `--userconfig /usr/src/workspace/.npmrc` so those installs also use Hermeto's registry. Keep `prefetch/pnpm/**` in path-change filters so changes to the bootstrap package trigger builds.

## Dockerfile Structure

### First-party module (pnpm only)

```dockerfile
# Build from repository root:
# docker build --file ./packages/<module>/Dockerfile.workspace .

ARG MODULE_NAME=gen-ai
ARG UI_SOURCE_CODE=./packages/${MODULE_NAME}/frontend

FROM node-base AS ui-builder
WORKDIR /usr/src/workspace

COPY prefetch/pnpm/package.json prefetch/pnpm/package-lock.json ./prefetch/pnpm/
USER default
ENV PATH="/usr/src/workspace/prefetch/pnpm/node_modules/.bin:${PATH}"
RUN npm ci --prefix ./prefetch/pnpm --prefer-offline --ignore-scripts --no-audit --no-fund --no-progress \
    && test "$(pnpm --version)" = "11.22.0"

# Dependency layer: only the lockfile and workspace config, so source edits keep it cached
COPY pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY patches ./patches/
# Skip lifecycle scripts here; pnpm install runs them (see docs/workspace-dockerfiles.md).
RUN CYPRESS_INSTALL_BINARY=0 pnpm fetch --prefer-offline --ignore-scripts && rm -rf node_modules

COPY package.json ./
COPY packages/plugin-core/ ./packages/plugin-core/
# ... other shared workspace packages ...
COPY ${UI_SOURCE_CODE} ./${UI_SOURCE_CODE}

RUN CYPRESS_INSTALL_BINARY=0 pnpm install --frozen-lockfile --offline

WORKDIR /usr/src/workspace/${UI_SOURCE_CODE}
RUN pnpm run build:prod
```

### Upstream subtree module (hybrid pnpm + npm)

Used by `model-registry` and `notebooks`:

```dockerfile
ARG MODULE_NAME=model-registry
ARG UI_SOURCE_CODE=./packages/${MODULE_NAME}/upstream/frontend

FROM node-base AS ui-builder
WORKDIR /usr/src/workspace

COPY prefetch/pnpm/package.json prefetch/pnpm/package-lock.json ./prefetch/pnpm/
USER default
ENV PATH="/usr/src/workspace/prefetch/pnpm/node_modules/.bin:${PATH}"
RUN npm ci --prefix ./prefetch/pnpm --prefer-offline --ignore-scripts --no-audit --no-fund --no-progress \
    && test "$(pnpm --version)" = "11.22.0"

COPY pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY patches ./patches/
# Skip lifecycle scripts here; pnpm install runs them (see docs/workspace-dockerfiles.md).
RUN CYPRESS_INSTALL_BINARY=0 pnpm fetch --prefer-offline --ignore-scripts && rm -rf node_modules

COPY package.json ./
COPY packages/plugin-core/ ./packages/plugin-core/
# ... other shared workspace packages ...
COPY ${UI_SOURCE_CODE} ./${UI_SOURCE_CODE}   # includes upstream package-lock.json

RUN CYPRESS_INSTALL_BINARY=0 pnpm install --frozen-lockfile --offline  # @odh-dashboard/* workspace packages

WORKDIR /usr/src/workspace/${UI_SOURCE_CODE}
# Use Hermeto's registry for the upstream webpack toolchain.
RUN npm ci --userconfig /usr/src/workspace/.npmrc --prefer-offline --ignore-scripts
RUN npm run build:prod                        # upstream is an npm island
```

For notebooks, the default `UI_SOURCE_CODE` is
`./packages/notebooks/upstream/workspaces/frontend`.

## Layer caching

The root `Dockerfile` and every `Dockerfile.workspace` follow the [pnpm Docker pattern](https://pnpm.io/cli/fetch):

1. Copy only `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `.npmrc` and `patches/`, then run `pnpm fetch --ignore-scripts` and remove the `node_modules` it links. This layer only fills the pnpm store with every package in the lockfile, and is reused until one of those files changes. `pnpm fetch` also links `node_modules` and runs lifecycle scripts. The scripts are skipped here because some of them download binaries, which fails in hermetic Konflux builds. The linked `node_modules` is removed because `pnpm install` would otherwise treat the packages as installed and skip their scripts.
2. Copy `package.json` files and source, then run `pnpm install --frozen-lockfile --offline`. This links packages from the store and runs their lifecycle scripts, so a source edit costs a few seconds instead of a full download.

When you add a `COPY` to a workspace Dockerfile, put it after the `pnpm fetch` step unless it is a dependency input. `scripts/__tests__/container-build.test.js` enforces the order.

The root `.dockerignore` also excludes files the image builds never read (`Dockerfile*`, `*.dockerignore`, `.tekton/`, `.claude/`), so editing them doesn't invalidate the source layers. `dashboard-operator/` stays in that shared context because the operator image builds from the repository root and not every builder reads `dashboard-operator/Dockerfile.dockerignore`. The root `Dockerfile.dockerignore` repeats `.dockerignore` and also excludes `dashboard-operator/` for the dashboard image.

On GitHub, `pr-build-validation.yml` builds the PR images with `docker/build-push-action` and a `type=gha` layer cache, so later pushes to the same PR reuse these layers.

## Build Arguments

Workspace Dockerfiles support parameterization through build arguments:

| Argument                | Description                              | Default                                            |
| ----------------------- | ---------------------------------------- | -------------------------------------------------- |
| `MODULE_NAME`           | Name of the module to build              | `template`                                         |
| `UI_SOURCE_CODE`        | Path to UI source relative to repo root  | `./packages/${MODULE_NAME}/upstream/frontend`      |
| `BFF_SOURCE_CODE`       | Path to BFF source relative to repo root | `./packages/${MODULE_NAME}/upstream/bff`           |
| `NODE_BASE_IMAGE`       | Base image for Node.js build stage       | `registry.access.redhat.com/ubi9/nodejs-22:latest` |
| `GOLANG_BASE_IMAGE`     | Base image for Go build stage            | `registry.access.redhat.com/ubi9/go-toolset:1.26`  |
| `DISTROLESS_BASE_IMAGE` | Base image for final runtime stage       | `registry.access.redhat.com/ubi9-minimal:latest`   |

Upstream Dockerfiles pull base images from `registry.access.redhat.com` on purpose. The same images on `registry.redhat.io` have identical manifests, but that registry rejects anonymous pulls, even by digest. GitHub Actions builds and contributor builds run without Red Hat registry credentials. Downstream Konflux builds have pull secrets, so the downstream `Dockerfile.konflux.*` files can use `registry.redhat.io`.

## Usage Examples

### Building a Specific Module

```bash
# (Build from repository root)
cd ../.. # ensure you're at repo root if you were inside a subfolder

# Build model-registry module
docker build \
  --file ./packages/model-registry/Dockerfile.workspace \
  --tag model-registry:latest \
  .

# Build with custom arguments
docker build \
  --file ./packages/model-registry/Dockerfile.workspace \
  --build-arg MODULE_NAME=model-registry \
  --build-arg DEPLOYMENT_MODE=production \
  --tag model-registry:prod \
  .
```

### Using the Template for New Modules

1. Copy the template Dockerfile:

   ```bash
   cp packages/template/Dockerfile.workspace packages/your-module/
   ```

2. Update the default MODULE_NAME:

   ```dockerfile
   ARG MODULE_NAME=your-module
   ```

3. Build from the repository root:

   ```bash
   docker build --file ./packages/your-module/Dockerfile.workspace --tag your-module:latest .
   ```

## .dockerignore Configuration

Workspace builds require a properly configured `.dockerignore` file in the frontend directory to:

1. **Exclude unnecessary files** - Reduce build context size
2. **Include required packages** - Allow access to shared packages and target module
3. **Optimize build performance** - Skip irrelevant directories

Example `.dockerignore` for workspace builds:

```dockerignore
# Exclude all node_modules except workspace level
**/node_modules
!node_modules

# Exclude build outputs
**/dist
**/build
**/coverage

# Exclude test files
**/__tests__
**/*.test.*
**/*.spec.*

# Exclude other modules' source code (when building specific module)
packages/*/upstream
!packages/plugin-core
!packages/tsconfig
!packages/MODEL_NAME_PLACEHOLDER

# Exclude development files
**/.env.local
**/cypress
**/test-results
```

## Best Practices

### 1. Always Build from Repository Root

```bash
# ✅ Correct - build from repository root
docker build --file ./packages/model-registry/Dockerfile.workspace --tag model-registry .

# ❌ Wrong - build from package directory
cd packages/model-registry
docker build --file ./Dockerfile.workspace --tag model-registry .
```

### 2. Use Parameterized Module Names

```dockerfile
# ✅ Parameterized for reusability
ARG MODULE_NAME=model-registry
ARG UI_SOURCE_CODE=./packages/${MODULE_NAME}/upstream/frontend

# ❌ Hardcoded for single module
COPY ./packages/model-registry/upstream/frontend ./ui-source
```

### 3. Install Dependencies in the Correct Order

**First-party modules** (`packages/<module>/frontend`):

```dockerfile
RUN pnpm install --frozen-lockfile --prefer-offline   # at repo root
WORKDIR /usr/src/workspace/${UI_SOURCE_CODE}
RUN pnpm run build:prod
```

**Upstream subtree modules** (`packages/<module>/upstream/.../frontend`):

```dockerfile
RUN pnpm install --frozen-lockfile --prefer-offline   # at repo root — @odh-dashboard/* only
WORKDIR /usr/src/workspace/${UI_SOURCE_CODE}
RUN npm ci --userconfig /usr/src/workspace/.npmrc --prefer-offline --ignore-scripts
RUN npm run build:prod
```

Do not run `pnpm run build:prod` inside upstream subtrees — they are not pnpm workspace members
and will fail with missing webpack plugins (e.g. `mini-css-extract-plugin`).

## Troubleshooting

### Missing Webpack Plugins in Upstream Builds

```text
Cannot find module 'mini-css-extract-plugin'
```

**Cause:** `pnpm run build:prod` was used inside an upstream subtree frontend. Upstream directories
are npm islands and are not in `pnpm-workspace.yaml`.

**Solution:** Use the hybrid pattern — `pnpm install` at root, then `npm ci` + `npm run build:prod`
in the upstream frontend directory. See `packages/model-registry/Dockerfile.workspace` and
`packages/notebooks/Dockerfile.workspace`.

### Module Not Found Errors

```text
Module not found: Error: Can't resolve '@odh-dashboard/plugin-core'
```

**Solution:** Ensure you're building from the repository root and copying workspace packages:

```dockerfile
COPY packages/plugin-core/ ./packages/plugin-core/
```

### Large Build Context

```text
WARN[0000] Large build context size detected
```

**Solution:** Optimize `.dockerignore` to exclude unnecessary files:

```dockerignore
**/node_modules
!node_modules
**/dist
**/coverage
```

### Wrong Build Directory

```text
Error: COPY failed: file not found in build context
```

**Solution:** Always build from the frontend directory, not the package directory.

## Related Documentation

- [Module Federation](./module-federation.md) - Overview of the Module Federation architecture
- [Development Setup](./dev-setup.md) - Local development environment setup
- [Architecture](./architecture.md) - Overall system architecture
- [Extensibility](./extensibility.md) - How to extend the dashboard with new modules

## Examples in the Codebase

- `packages/model-registry/Dockerfile.workspace` - Hybrid pnpm + npm build for upstream subtree UI
- `packages/notebooks/Dockerfile.workspace` - Hybrid pnpm + npm build for upstream subtree UI
- `packages/gen-ai/Dockerfile.workspace` - First-party pnpm-only workspace Dockerfile
- `packages/plugin-template/Dockerfile.workspace` - Template for creating new workspace Dockerfiles
- `frontend/.dockerignore` - Optimized dockerignore for legacy frontend builds (module builds now use root context)

## Local Development (Upstream Modules)

Upstream module frontends require both package managers locally:

```bash
# From repo root — workspace packages
pnpm install

# Upstream webpack toolchain (repeat after subtree sync)
(cd packages/model-registry/upstream/frontend && npm ci)
(cd packages/notebooks/upstream/workspaces/frontend && npm ci)
```

CI for model-registry (`model-registry-frontend-tests.yml`) follows the same pattern:
`pnpm-setup` at root, then `npm ci` in `upstream/frontend`.
