---
description: ODH Dashboard monorepo architecture, package boundaries, BFF structure, operator controller, and distributions
globs: "packages/**,frontend/**,backend/**,dashboard-operator/**,distributions/**"
alwaysApply: false
paths:
  - "packages/**"
  - "frontend/**"
  - "backend/**"
  - "dashboard-operator/**"
  - "distributions/**"
---

# ODH Dashboard Architecture

## Monorepo Structure

ODH Dashboard is a monorepo managed with pnpm workspaces and Turbo. It provides the web UI for Red Hat OpenShift AI (RHOAI) and Open Data Hub (ODH).

### Main Applications

- `frontend/` — Main React 18 dashboard application (PatternFly v6, Rspack, Module Federation host)
- `backend/` — Fastify server with Kubernetes client integration, proxying requests to OpenShift APIs

### Feature Plugin Packages (`packages/`)

Feature packages provide extensions and are discovered by `discoverPluginPackages.js`. They fall into two categories based on how they are built and loaded:

#### Module Federation Remotes

These packages have a `module-federation` config in `package.json`, their own rspack build under `frontend/config/`, and produce a `remoteEntry.js` that is loaded dynamically at runtime:

- `automl` — AutoML features (has Go BFF)
- `autorag` — AutoRAG features (has Go BFF)
- `eval-hub` — Evaluation Hub (has Go BFF)
- `gen-ai` — Gen AI / LLM features (has Go BFF)
- `maas` — Model-as-a-Service (has Go BFF)
- `mlflow` — MLflow integration (has Go BFF)
- `mlflow-embedded` — Embedded MLflow integration
- `model-registry` — Model Registry UI (has Go BFF)
- `model-serving` — Model Serving UI (MF remote; hybrid with bundled `src/` until host cutover)
- `notebooks` — Notebooks management
- `observability` — Observability features

#### Bundled Plugin Packages

These packages export extensions but have **no** `module-federation` config. They are compiled directly into the host bundle at build time — no separate rspack build, no `remoteEntry.js`, no standalone dev server:

- `feature-store` — Feature Store (read-only Feast UI; no BFF, proxies through main dashboard backend)
- `kserve` — KServe integration
- `llmd-serving` — LLM serving
- `model-training` — Model training UI
- `nim-serving` — NIM serving

#### Plugin Infrastructure

- `plugin-core` — Core plugin utilities shared across plugins
- `plugin-template` — Scaffold for new plugins

### Infrastructure Packages

- `analytics` — SDK-free analytics contracts/React providers and shared Segment implementation
- `eslint-config` — Centralized ESLint configuration (base, typescript, react, node, markdown, yaml, prettier)
- `eslint-plugin` — Custom ESLint rules for the project
- `jest-config` — Shared Jest test configuration and custom matchers
- `tsconfig` — Shared TypeScript configuration
- `app-config` — Shared application configuration and utilities
- `contract-tests` — Central contract testing framework for BFF validation

### Testing Package

- `cypress` — Shared Cypress E2E and mock test framework, page objects, and utilities

## Package Boundaries (Critical)

- Feature packages MUST NOT import directly from other feature packages' internal modules.
- Feature packages MUST use the owning infrastructure package's public APIs for shared functionality: `plugin-core` for plugins, `app-config` for configuration, and `analytics/react` / `analytics/types` for tracking.
- Changes to infrastructure packages (`eslint-config`, `jest-config`, `tsconfig`) affect ALL packages — review with extra care.

## Dashboard Module Controller (`dashboard-operator/`)

A standalone Kubernetes operator that manages the full lifecycle of the Dashboard application. Co-located in the monorepo (not a separate repository) because the controller is tightly coupled to Dashboard frontend/backend versions and manifest layouts.

- **Language**: Go 1.26+ with controller-runtime v0.25.3
- **CRD**: `Dashboard` (cluster-scoped, singleton `default-dashboard`) in group `dashboard.opendatahub.io`
- **Key dependencies**: `odh-platform-utilities` (Tier 1 packages for manifest rendering, SSA deployment, platform detection, status conditions)
- **CI**: `.github/workflows/dashboard-operator-tests.yml` — lint, build, test on `dashboard-operator/**` changes
- **Container**: `quay.io/opendatahub/dashboard-operator:latest` built from `dashboard-operator/Dockerfile`

The controller is **not** part of the pnpm workspace or Turbo pipeline. It has its own `go.mod`, `Makefile`, and CI workflow. See `dashboard-operator/AGENTS.md` and `.claude/rules/operator-controller.md` for detailed conventions.

## Distributions (`distributions/`)

Dashboard variants — three independently-deployable distributions plus a shared app-shell library (`base/`). All four are **pnpm workspace members** and participate in the **Turbo pipeline** — Turbo-based root commands (`lint`, `type-check`, `test:contract`) run on distributions that define matching scripts. Some root convenience scripts (`build`, `test`, `dev`) are hardcoded to `frontend/` and `backend/` and do not cover distributions.

| Directory | Description | Has BFF? | Build System |
|-----------|-------------|----------|--------------|
| `base/` | Shared app shell library (PatternFly chrome, error boundary, extensibility hooks) — **not deployed on its own** | Stub only | Rspack |
| `core-bff/` | Full Go BFF + React frontend for xKC deployments | Yes (Go 1.26+) | Make + Rspack |
| `rhaii/` | RHAII-specific distribution | No | Rspack |
| `maas-portal/` | Standalone MaaS Portal (bundles maas + gen-ai packages) | No | Rspack |

- `base/` is a shared library/framework (not independently deployed) — it provides the app shell (masthead, sidebar, error boundary, theme context) that `core-bff/`, `rhaii/`, and `maas-portal/` extend
- `rhaii/` is a React frontend that uses Rspack to bundle the Model Serving and LLM-d deployment extensions at build time.
- `maas-portal/` is frontend-only — bundles maas and gen-ai packages directly, connects through their BFFs (no BFF of its own)
- `core-bff/` has both a Go BFF (`bff/`) and React frontend (`frontend/`) with its own contract tests (`contract-tests/`)
- Each distribution has its own `package.json`, `tsconfig.json`, and rspack config; dependencies on internal packages resolve through the workspace
- `core-bff/` follows contract-first development (OpenAPI → BFF stub → Frontend → Production BFF)

See `distributions/core-bff/AGENTS.md` for the most detailed reference. See `.claude/rules/distributions.md` for distribution-specific conventions and `.claude/rules/bff-go.md` for Go BFF conventions (applies to core-bff BFF code).

## BFF (Backend-for-Frontend) Architecture

Several packages have a Go-based BFF service: `automl`, `autorag`, `eval-hub`, `gen-ai`, `maas`, `mlflow`, `model-registry`. The `distributions/core-bff` module also has a Go BFF.
- Located in `bff/` within the package
- Check each package's `bff/go.mod` for its required Go toolchain version
- Exposes REST APIs consumed by the package's frontend
- Must expose a `/healthcheck` endpoint
- Has its own OpenAPI specification in `api/` or `bff/openapi/`
