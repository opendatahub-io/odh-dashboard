# Notebooks

## Overview

- Integrates [Kubeflow Notebooks v2](https://github.com/kubeflow/notebooks) workspace UI into ODH Dashboard via Module Federation.
- Adds Workspace and WorkspaceKind management under the AI Hub area.
- Upstream sources live in a git subtree under `upstream/`.

## Design Intent

- **No ODH-authored BFF**; federated **remote name** is `notebooks`.
- **Host proxy**: Proxies `/workspaces/api` to the upstream API (path rewritten to `/api`).
- **ODH registration**: Under `upstream/workspaces/frontend/src/odh/` — `extensions.ts` for navigation, routes and project tab; `NotebooksWrapper.tsx` loads the federated shell.
- **Upstream vs ODH**: Upstream repo includes its own Go backend for non-ODH deployments; in ODH federated mode, browser traffic to workspace APIs goes through the dashboard proxy to that API surface, not a separate dashboard BFF layer.
- **`Dockerfile.workspace`**: Federated build depends on unpublished workspace packages (`@odh-dashboard/plugin-core`, `@odh-dashboard/internal`, dynamic plugin SDK) and needs monorepo context.
- **Development**: Treat the **host** as source of truth for auth and navigation; the notebooks dev server is the federated asset origin only.

## Key Concepts

| Term | Definition |
|------|-----------|
| **NotebookImage** | Image registered as a WorkspaceKind defining a notebook environment. |
| **NotebookServer** | Upstream name for the running workspace instance (Workspace CR lifecycle). |
| **CustomNotebookEnvironment** | User-defined WorkspaceKind extending a base image. |
| **Workspace** | Notebooks v2 CR (`kind: Workspace`) for a running notebook environment. |
| **WorkspaceKind** | CR defining image and resource profile for Workspaces. |
| **plugin-notebooks** | Host area gated by DSC Workbenches V2 availability. |

## Enabling Workbenches V2

Set `spec.components.workbenches.workbenchesV2.managementState` to `Managed` on the DataScienceCluster to enable Workbenches V2. The dashboard operator requires the platform operator to project this state into `Dashboard.spec.components.workbenchesV2` before it deploys `notebooks-ui`. A missing or removed component disables the module. The deprecated OdhDashboardConfig flag can be retained or removed.

## Interactions

| Dependency | Type | Details |
|-----------|------|---------|
| Main ODH Dashboard | Host | Loads `notebooks` remote; shares plugin-core and internal packages. |
| DataScienceCluster | Availability | The dashboard reads `status.components.workbenchesV2.managementState` to determine whether to render notebooks routes and project components. |
| Kubernetes | API | Workspace / WorkspaceKind CRs (upstream backend in non-ODH layouts). |
| `upstream/workspaces/backend` | Upstream BFF | Upstream’s Go server; ODH uses `/workspaces/api` proxy to reach its API shape. |
| JupyterHub | External | Only for some upstream deployment modes; not required for ODH federated dev. |

## Known Issues / Gotchas

- **Subtree updates**: Refresh with `pnpm run update-subtree`; review upstream breaking changes to extensions or WorkspaceKind schema before merging — adjust `src/odh/` as needed.
- **`pnpm run start:dev:ext`**: Isolates upstream UI without the ODH host — use `pnpm run start:dev` + root `pnpm run dev:frontend` for real integration (same class of issue as `start:dev:ext` on the main app for other federated packages).
- **Docker**: Build `Dockerfile.workspace` from **repo root**, not `packages/notebooks/`, or workspace deps are missing.
