# Feature Store

## Overview

- The Feature Store package is the UI for browsing, inspecting, and managing ML features backed by a Feast-compatible REST API.
- Helps users discover feature groups, lineage, and how features relate to models.
- Admin operations (create wizard, manage/delete) are gated behind the `featureStoreAdmin` feature flag and RBAC checks.
- **Frontend-only**: every data call goes through the main ODH Dashboard backend, which proxies to the Feast service.

## Design Intent

- **No BFF**: `src/api/custom.ts` uses `proxyGET` from `@odh-dashboard/internal/api/proxyUtils`; all Feast traffic is **main dashboard backend → Feast REST** (`/api/v1/...`).
- **Discovery**: Backend resolves upstream host from a Kubernetes `FeatureStore` CR (or equivalent) using label `feature-store-ui=enabled` on the target service.
- **Browse UI**: List and inspect projects, entities, feature views, features, feature services, data sources, saved datasets, lineage, search, and overview metrics.
- **Admin UI** (flag-gated): Create, manage, and delete FeatureStore CRs. Gated by `featureStoreAdmin` flag (`SupportedArea.FEATURE_STORE_ADMIN`) and `accessAllowedRouteHoC` SSAR checks. Disabled by default.
- **No Module Federation remote**: Library package; `extensions.ts` registers with the host; `package.json` exports `./extensions`, `./routes`, `./types/*`, `./components/*`, and `./screens/lineage/*` for the plugin system.

## Key Concepts

| Term | Definition |
|------|-----------|
| **FeatureStore CR** | Cluster resource (label `feature-store-ui=enabled`) whose service URL the backend uses as the proxy target. |
| **FeatureStoreProject** | Feast project namespace; scopes other objects; selected via `FeatureStoreProjectSelector`. |
| **Entity** | Domain object features are keyed on (see `src/types/entities.ts`). |
| **FeatureView** | Logical feature group from one or more data sources; ties to materialisation and lineage. |
| **Feature** | Single attribute inside a `FeatureView`; addressed as `featureViewName/featureName`. |
| **FeatureService** | Named collection of features from `FeatureViews`; serving contract for consumers. |
| **DataSource** | Raw origin for a `FeatureView` (file, table, etc.). |
| **SavedDataset** | Historical snapshot of feature values for offline training. |
| **Lineage** | Directed graph (e.g. data source → feature view → service), often from `/api/v1/lineage/complete`. |
| **FeatureStoreAPIState** | Context (`useFeatureStoreAPIState`) holding resolved host path and bound API helpers. |

## Interactions

| Dependency | Type | Details |
|-----------|------|---------|
| ODH Dashboard backend | Proxy | All Feast calls via `proxyGET`; resolves host from labelled FeatureStore/service discovery. |
| Feast REST API | External service | `/api/v1/` read-only API; must be reachable from the cluster. |
| `@odh-dashboard/internal` | Package | `proxyGET`, `useFetch`, k8s types, area/flag infrastructure. |
| `@odh-dashboard/plugin-core` | Package | Extension types; nav and route mounting. |
| Kubernetes | Cluster API | Feature store discovery via `feature-store-ui=enabled`. |

## Deployment Log Diagnostics

The **Deployment progress** page shows Pod logs for both init and regular containers. If only some requests fail during a refresh, successful logs update normally. A failed container may still show its previous snapshot, marked **last available**, as long as the container is still requested and belongs to the same Pod instance. Logs from a replaced Pod are not reused for a new Pod with the same name.

If every request in a refresh fails, the page reports that it could not refresh Pod logs and keeps the last available snapshots visible. If no logs have loaded yet, it reports that Pod logs are unavailable. Use **Retry** to request logs again.

## Related Code (Outside This Package)

### Workbench Integration

Located in [`frontend/src/pages/projects/screens/spawner/featureStore/`](../../../frontend/src/pages/projects/screens/spawner/featureStore/), this code integrates Feature Store into the workbench (notebook) spawner form:

| File | Purpose |
|------|---------|
| `FeatureStoreFormSection.tsx` | Spawner form section with select button, connected table, and example code |
| `SelectFeatureStoresModal.tsx` | Modal to pick accessible feature stores (checkbox multi-select) |
| `useWorkbenchFeatureStores.ts` | Hook that calls `GET /api/featurestores/workbench-integration` |
| `FeatureStoreCodeBlock.tsx` | Displays example Feast SDK Python code |
| `utils.ts` | Generates notebook metadata: label `opendatahub.io/feast-integration=true`, annotation `opendatahub.io/feast-config=<project-names>` |

The workbench API endpoint is defined in [`frontend/src/api/featureStore/custom.ts`](../../../frontend/src/api/featureStore/custom.ts).

### Backend Proxy Architecture

Located in [`backend/src/routes/api/featurestores/`](../../../backend/src/routes/api/featurestores/), the backend provides four endpoints:

| Endpoint | File | Purpose |
|----------|------|---------|
| `GET /api/featurestores/` | `featureStores.ts` | Discovery -- lists all available Feast instances |
| `GET /api/featurestores/:namespace/:projectName/*` | `featureStores.ts` | Proxy -- forwards requests to the Feast REST API |
| `GET /api/featurestores/workbench-integration` | `fsworkbenchIntegration.ts` | Returns accessible Feature Stores for the workbench spawner (filtered by user RBAC) |
| `GET /api/featurestores/projects-with-workbenches` | `connectedWorkbenches.ts` | Merged view of accessible Feast projects, user permissions, and connected workbenches |

**Discovery flow:**
1. Reads `feast-configs-registry` ConfigMap from the dashboard namespace
2. Parses JSON to get `{ namespace -> [configmap-names] }` mapping
3. Fetches each named ConfigMap, parses the `feature_store.yaml` key to extract `registryUrl` and `projectName`
4. Lists `feast.dev/v1 FeatureStore` CRDs filtered by label `feature-store-ui=enabled`
5. Cross-references CRDs with configs and returns available Feature Stores

**Proxy flow:**
1. Receives a request like `GET /api/featurestores/feast-ns/my-project/api/v1/entities`
2. Looks up the registry URL for that namespace/project
3. Extracts service info (service name, namespace, port) from the registry URL
4. Constructs a target URL using Kubernetes internal DNS (`<service>.<namespace>.svc.cluster.local`)
5. Makes an authenticated HTTP request with the user's bearer token
6. Forwards the Feast response back to the browser

**Local development:** The backend detects local dev mode (`NODE_ENV=development` or missing `KUBERNETES_SERVICE_HOST`) and routes to `localhost` instead of cluster DNS. Set `FEAST_REGISTRY_SERVICE_PORT` to match your `oc port-forward` target.

Shared utilities are in `featureStoreUtils.ts`: ConfigMap parsing, service info extraction, proxy URL construction, and authenticated HTTP requests.

## Developer notes

- Detail views rely on `include_relationships=true`; omitting it yields incomplete lineage-related data.
- Lineage graph needs `/api/v1/lineage/complete`; older Feast builds may show an empty graph without a clear error.
- Admin write operations (create/delete FeatureStore CRs) require both the `featureStoreAdmin` flag and appropriate RBAC permissions.
- Nav visibility follows v3 `spec.components.data.featureStore.managementState` via its converted v2 `spec.components.feastoperator.managementState` field, and requires both `disableFeatureStore: false` on `OdhDashboardConfig` and `FeastOperatorReady=True` in the v2 DSC status conditions. Missing, False, or Unknown readiness keeps navigation unavailable. This shared operator readiness does not establish per-child backend reachability. Data Registry and the shared Data/Feast operand management state do not enable Feature Store navigation. Instance discovery also uses the `feature-store-ui=enabled` label.
