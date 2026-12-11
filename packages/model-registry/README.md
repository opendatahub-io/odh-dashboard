# Running Model Registry Upstream with Open Data Hub (ODH) Integration

This guide outlines how to run the upstream Model Registry and integrate it with a local Open Data Hub (ODH) development environment.

## Prerequisites

1. **Start the ODH Dashboard:**
   Start the dashboard backend on port `4000` and the host frontend on port `4010`. Run in the repository root:

   ```bash
   pnpm run dev
   ```

   **Important:** Do not use `pnpm run start:dev:ext` for the ODH frontend when testing this upstream integration.

2. **Start the Model Registry federated module:**
   Ensure you have met the [frontend requirements] and [BFF requirements] for the Model Registry UI. You can run Model Registry in either **mocked mode** or **federated mode**. For testing ODH integration, use **federated mode**.

   ```bash
   pnpm --filter @odh-dashboard/model-registry start:dev
   ```

   This ODH wrapper runs the Model Registry frontend on port `9100` and its BFF on port `4005`. Do not invoke `upstream`'s `make dev-start-federated` directly for ODH integration: its default BFF port is `4000`, which conflicts with the dashboard backend.

   The BFF reaches the Model Catalog over its in-cluster service DNS name (`model-catalog.<namespace>.svc:8443`), which a locally running BFF cannot resolve. With `DEV_MODE=true` the BFF points at `localhost:${DEV_MODE_CATALOG_PORT}` instead, so port forward the Model Catalog service onto that port. In a separate terminal, run:

   ```bash
   kubectl port-forward svc/model-catalog 8086:8443 -n <model-catalog-namespace>
   ```

   The local side of the port forward must match `DEV_MODE_CATALOG_PORT`, which `make dev-start-federated` sets to `8086`. If you change one, change the other.

## Model Registry Setup

For detailed instructions on how to run the Model Registry itself (covering local deployment, Kubeflow development, etc.), please refer to the official [Model Registry Documentation](./upstream/kubeflow/model-registry/docs/README.md).

## Contract compatibility

The Model Registry BFF contract tests run the real Go BFF with mocked Kubernetes, Model Registry, and Model Catalog clients. They exercise the Model Catalog endpoints that the dashboard consumes and validate the HTTP responses against the OpenAPI document:

```bash
pnpm --filter @odh-dashboard/model-registry test:contract
```

The automated upstream-sync workflow updates the vendored OpenAPI document from upstream `main`. For a clean sync, it runs these tests before publishing or updating the sync PR; a failure prevents that publication. If the sync has conflicts, the workflow publishes the conflict PR and skips the consumer tests.

Pull requests that change the BFF OpenAPI document also run a static compatibility check through the shared [api-contract-tests](https://github.com/red-hat-data-services/api-contract-tests) workflow. The descriptor is stored in `.rhoai/contracts.yaml`, and the workflow compares the Model Catalog path prefix against the pull-request base. The reusable workflow is called at `@latest`, so it follows the current `api-contract-tests` release without a dashboard change; see `docs/releasing.md` in that repository for the pinning options.

## ODH Integration Point

The integration of this upstream Model Registry with Open Data Hub is managed via plugin extensions. The primary extension definitions for this integration can be found in:
[./kubeflow/model-registry/frontend/src/extensions.ts](./upstream/kubeflow/model-registry/frontend/src/extensions.ts)

This file declares how the Model Registry UI components and routes are exposed to and loaded by the ODH dashboard.

## Docker Workspace Build

This package uses a workspace-aware Dockerfile to handle Module Federation dependencies properly. The `Dockerfile.workspace` file is designed to build federated modules that depend on workspace packages.

### Building the Docker Image

**Important:** The Docker build must be run from the repository root to access all workspace dependencies (frontend, backend, and shared packages):

```bash
# Ensure you're at the repository root
pwd  # should show the root of odh-dashboard

# Build the model-registry image
docker build --file ./packages/model-registry/Dockerfile.workspace --tag model-registry:latest .

# Build with custom module name (if using the template)
docker build --file ./packages/model-registry/Dockerfile.workspace --build-arg MODULE_NAME=model-registry --tag model-registry:latest .
```

### Running the Container

```bash
# Run the container
docker run -p 8080:8080 model-registry:latest

# Run with environment variables
docker run -p 8080:8080 -e DEPLOYMENT_MODE=production model-registry:latest
```

### Build Arguments

The Dockerfile supports several build arguments for customization:

- `MODULE_NAME`: Name of the module to build (default: model-registry)
- `UI_SOURCE_CODE`: Path to the UI source code (default: ./packages/${MODULE_NAME}/upstream/frontend)
- `BFF_SOURCE_CODE`: Path to the BFF source code (default: ./packages/${MODULE_NAME}/upstream/bff)
- `NODE_BASE_IMAGE`: Base image for Node.js build stage
- `GOLANG_BASE_IMAGE`: Base image for Go build stage
- `DISTROLESS_BASE_IMAGE`: Base image for final runtime stage

### Why Workspace-Aware Build?

This package uses Module Federation and depends on workspace packages like:

- `@odh-dashboard/plugin-core`
- `@odh-dashboard/internal`
- `@openshift/dynamic-plugin-sdk`

The workspace-aware Dockerfile ensures these dependencies are available during the build process by:

1. Running `pnpm install` at the repo root for `@odh-dashboard/*` workspace packages
2. Copying shared packages into the build context
3. Running `npm ci` in `upstream/frontend` for the upstream webpack toolchain (git-subtree npm island)
4. Building with `npm run build:prod` in the upstream frontend directory
5. Building from the workspace context rather than module isolation

For more information about workspace Dockerfiles, see [docs/workspace-dockerfiles.md](../../docs/workspace-dockerfiles.md).
