# Dashboard Module Controller

## Purpose

The Dashboard Module Controller (`dashboard-operator/`) is a standalone Kubernetes operator that manages the full lifecycle of the ODH Dashboard application. It is co-located in the monorepo because the controller is tightly coupled to Dashboard frontend/backend versions and manifest layouts.

As part of the modular architecture initiative (RHAISTRAT-1064), each component transitions from being managed directly by the central ODH Operator to having its own module controller. The Dashboard Module Controller replaces the prior approach where the ODH Operator's `internal/controller/components/dashboard/` package managed Dashboard resources directly.

## CRD Design

**Kind**: `Dashboard`
**Group**: `components.platform.opendatahub.io`
**Version**: `v1alpha1`
**Scope**: Cluster (not namespaced)
**Singleton**: Enforced via CEL validation (`metadata.name == 'default-dashboard'`)

### Spec Fields

| Field | Type | Purpose |
|-------|------|---------|
| `managementState` | `Managed\|Removed` | Lifecycle intent from orchestrator |
| `gateway` | `GatewaySpec` | Ingress domain for Route/Ingress |
| `legacyRedirects` | `LegacyRedirectsSpec` | Optional lifecycle handoff for legacy dashboard and gateway Route redirects |
| `notebooksNamespace` | `string` | Orchestrator-managed namespace receiving notebook API access for the Dashboard service account |
| `modelRegistryNamespace` | `string` | Orchestrator-managed namespace receiving model registry API access for the Dashboard service account |
| `components` | `map[string]ComponentAvailability` | DSC component availability snapshot, projected by orchestrator |
| `modules` | `map[string]ModuleOverride` | Per-module enable/disable overrides (tri-state) |
| `observability` | `ObservabilitySpec` | Perses proxy service configuration |
| `maasPortal` | `MaaSPortalSpec` | [MaaS Portal](maas-portal.md) (`managementState: Managed`/`Removed`; served below the gateway path) |
| `modelRegistryOCIBaseImage` | `string` | Optional [OCI upload base image](model-registry-oci-base-image.md) for Model Registry Jobs |

When `legacyRedirects` is omitted, the Dashboard operator leaves the redirect
resources unmanaged so an older platform Gateway controller can continue to
own them. `managementState: Managed` hands those resources to the Dashboard
operator and requires `spec.gateway.domain` plus the explicit
`legacyRedirects.legacyHostname` compatibility endpoint unless the gateway
itself already uses the legacy hostname. Keeping that hostname in the CR lets a
later `Removed` to `Managed` transition recreate the original Route even when
the gateway uses a different DNS suffix. `managementState: Removed` deletes only
redirect resources with recognized Dashboard or legacy GatewayConfig ownership.
Redirect resources are also cleaned up when the top-level
`spec.managementState` is `Removed` or the OpenShift Route API is unavailable,
even if `legacyRedirects.managementState` is `Managed`.

### Status Fields

| Field | Type | Purpose |
|-------|------|---------|
| `phase` | `Ready\|NotReady` | Overall controller health |
| `conditions` | `[]Condition` | `Ready`, `ProvisioningSucceeded`, `Degraded`, `ObservabilityAvailable`, `MaaSPortalAvailable`, and optional `ModelRegistryConfigValid` |
| `observedGeneration` | `int64` | Last spec generation whose reconcile completed without a returned core/operand operation error. Tracked non-fatal condition failures (for example optional observability or namespaced-RBAC retries) may still advance it; use `phase` and conditions for health. |
| `url` | `string` | Externally-reachable dashboard URL |
| `maasPortalUrl` | `string` | Last known good MaaS Portal URL; cleared when the operand is removed |
| `moduleStatuses` | `map[string]ModuleStatus` | Per-module deployment state |
| `releases` | `[]ComponentRelease` | Deployed component versions |

See [portal compatibility and availability](maas-portal.md#configuration-and-availability)
for the legacy CR field spellings and precedence rules.

### Platform Utilities Integration

The CRD embeds types from `odh-platform-utilities/api/common`:
- `ManagementSpec` (inline in spec) -- standardized lifecycle intent
- `Status` (inline in status) -- phase, conditions, observedGeneration
- `ComponentReleaseStatus` (inline in status) -- release version tracking
- Implements the `PlatformObject` interface for generic condition management

## Reconciliation Pipeline

The controller follows a sequential pipeline on each reconcile:

```text
1. Fetch CR            -> return nil for NotFound (deleted)
2. Handle deletion     -> finalizer + cross-namespace cleanup
3. Handle core Removed -> reconcile retained modules, then tear down core resources
4. Reconcile cross-namespace RBAC -> validate protected namespace consent and revoke stale grants
5. Deploy:
   -> Clean up legacy sidecar resources (upgrade path)
   -> Render overlay (odh or rhoai)
   -> Deploy core pod (3 containers: dashboard, kube-rbac-proxy, core-bff)
   -> Validate and apply Model Registry upload ConfigMap independently
   -> For each enabled module:
   |   -> Render manifests/modules/<slug>/
   |   -> Deploy as independent Deployment via SSA
   |   -> On failure, stop and retry (no module cleanup or federation update)
   -> Clean up disabled module resources (garbage collection)
   -> Build dynamic federation-config ConfigMap
   -> Patch main Deployment with config hash annotation (rolling restart)
6. Extract URL         -> Route admission check
7. Update status       -> conditions, phase, URL, moduleStatuses, releases
```

### ManagementState Handling

The controller supports `managementState: Removed` on the Dashboard CR. The Operator keeps running to reconcile removal of the core Dashboard application. When set:

1. The controller deletes resources labeled `platform.opendatahub.io/part-of: dashboard` in the applications namespace (HTTPRoutes, Deployments, Services, ConfigMaps, ServiceAccounts, Secrets, NetworkPolicies, Roles, and RoleBindings). For current cluster-scoped RBAC, it requires both the label and an exact ClusterRole or ClusterRoleBinding name from the Dashboard operand manifests. It also removes known retired Dashboard cluster RBAC by exact name, including legacy objects with missing labels. Shared resources still needed by a managed MaaS Portal are retained. HTTPRoute cleanup is skipped when the Gateway API mapping is unavailable.
2. Enabled observability resources are retained while the portal is managed, including resources in a separate monitoring namespace; otherwise they are cleaned up
3. Core-dashboard conditions are updated with reason `Removed` and informational severity. If no MaaS Portal is managed, status remains `phase: NotReady`; if a MaaS Portal is managed, its health determines the aggregate `Ready` condition and `phase`.
4. `status.url` and distribution status are cleared; `status.moduleStatuses` continues to reflect aggregate module demand
5. The controller requeues while a managed portal is awaiting readiness or retrying a transient failure (see [portal retry behavior](maas-portal.md#configuration-and-availability)).

The portal lifecycle is independent of the core dashboard's `managementState`.
A managed portal retains its shared module and observability dependencies during
core removal. See [portal lifecycle and shared dependencies](maas-portal.md#lifecycle-and-shared-dependencies).
Retained-module demand is reconciled before core teardown; if retained-module
reconciliation fails, teardown is skipped and retried. Invalid Model Registry OCI configuration
does not block removal or unrelated resource updates; see
[Model Registry OCI Upload Base Image](model-registry-oci-base-image.md).

The finalizer handles a separate concern: cleanup on CR **deletion** (when `DeletionTimestamp` is set). `Removed` is a "soft stop" that preserves the CR while removing the operand.

### Error Handling

- **Transient errors**: return `(Result{}, err)` -- controller-runtime requeues with backoff
- **Expected-missing state** (e.g., Route not admitted): return `(Result{RequeueAfter: 10s}, nil)`
- **Failure status**: conditions are calculated before returning reconciliation errors so the CR reflects failure reasons; status is persisted only when the final status differs from stored state

## Manifest Management

Manifests are stored at a configurable base path (`--manifests-base-path` flag), with platform-specific overlays:

### Overlay Paths

| Platform | Overlay |
|----------|---------|
| OpenDataHub | `/odh` |
| SelfManagedRhoai | `/rhoai` |

The overlay extends `manifests/base/` and produces a core pod with 3 containers (odh-dashboard, kube-rbac-proxy, core-bff).

### Rendering Pipeline

1. **Kustomize params** combine Dashboard spec values (such as the gateway domain), the platform-specific section title, and container-image `RELATED_IMAGE_*` env vars. The Operator always writes an empty `images-oci-base-image` placeholder, keeping the CR's OCI value out of rendering.
2. **Kustomize engine** renders manifests with namespace injection. The controller separates `model-registry-ui-config` from the other rendered resources.
3. **SSA deployer** applies the other resources with `dashboard-operator` as field owner.
4. **Upload configuration** independently validates `Dashboard.spec.modelRegistryOCIBaseImage` and applies `model-registry-ui-config`. Invalid input preserves only the live OCI value (or an empty value if absent), while other ConfigMap data can still update. Validation is informational; ConfigMap read or apply failures return errors for retry.

For Operator-managed deployments, administrators configure the Dashboard CR; the upload ConfigMap is controller-managed output. Independent Kustomize deployments can set the actual `images-oci-base-image` value in their overlay's `params.env` before rendering. See the [administrator guide](model-registry-oci-base-image.md) for commands, defaults, and status behavior.

### Module Manifests

Each module has its own kustomize package under `manifests/modules/<slug>/` containing:
- `deployment.yaml` -- 2-replica Deployment with TLS, SA isolation
- `service.yaml` -- Service exposing the module's BFF port
- `networkpolicy.yaml` -- NetworkPolicy for inter-BFF egress
- `service-account.yaml` -- Dedicated ServiceAccount
- `cluster-role.yaml` + `cluster-role-binding.yaml` -- Module-specific RBAC
- `params.env` -- Kustomize parameter defaults

The eight registered modules and their manifest directories:

| Module | Directory | Service Name |
|--------|-----------|-------------|
| agentOps | `manifests/modules/agent-ops/` | `odh-dashboard-agent-ops-ui` |
| automl | `manifests/modules/automl/` | `odh-dashboard-automl-ui` |
| autorag | `manifests/modules/autorag/` | `odh-dashboard-autorag-ui` |
| evalHub | `manifests/modules/eval-hub/` | `odh-dashboard-eval-hub-ui` |
| genAi | `manifests/modules/gen-ai/` | `odh-dashboard-gen-ai-ui` |
| maas | `manifests/modules/maas/` | `odh-dashboard-maas-ui` |
| mlflow | `manifests/modules/mlflow/` | `odh-dashboard-mlflow-ui` |
| modelRegistry | `manifests/modules/model-registry/` | `odh-dashboard-model-registry-ui` |

### MaaS Portal Operand

The controller deploys the independent RHOAI portal operand when
`spec.maasPortal.managementState` is `Managed` and `spec.gateway.domain` is set.
See [MaaS Portal](maas-portal.md) for its routing, federation, subscription RBAC,
resource identity, upgrade migration, and rollout requirements.

## Module Registry and Dependency Resolution

### Module Registry

A static map compiled into the controller binary defining each BFF module's properties, including DSC component gates and inter-module dependencies:

| Module | Container | Port | Image Env Var | DSC Gate | Dependencies |
|--------|-----------|------|---------------|----------|-------------|
| agentOps | agent-ops-ui | 8843 | `RELATED_IMAGE_ODH_MOD_ARCH_AGENT_OPS_IMAGE` | -- | -- |
| automl | automl-ui | 8643 | `RELATED_IMAGE_ODH_MOD_ARCH_AUTOML_IMAGE` | `aipipelines` | -- |
| autorag | autorag-ui | 8743 | `RELATED_IMAGE_ODH_MOD_ARCH_AUTORAG_IMAGE` | `aipipelines` | `genAi` |
| evalHub | eval-hub-ui | 8543 | `RELATED_IMAGE_ODH_MOD_ARCH_EVAL_HUB_IMAGE` | `trustyai` | -- |
| genAi | gen-ai-ui | 8143 | `RELATED_IMAGE_ODH_MOD_ARCH_GEN_AI_IMAGE` | -- | -- |
| maas | maas-ui | 8243 | `RELATED_IMAGE_ODH_MOD_ARCH_MAAS_IMAGE` | -- | -- |
| mlflow | mlflow-ui | 8343 | `RELATED_IMAGE_ODH_MOD_ARCH_MLFLOW_IMAGE` | `mlflowoperator` | -- |
| modelRegistry | model-registry-ui | 8043 | `RELATED_IMAGE_ODH_MOD_ARCH_MODEL_REGISTRY_IMAGE` | `modelregistry` | -- |

### Module Enablement (Three-Pass Algorithm)

Module enablement uses a three-pass algorithm implemented in `resolveModuleStatuses()`:

1. **DSC Component Gate + Explicit Overrides**: For each registered module, check if the module's DSC component gate (e.g., `modelregistry`, `aipipelines`) is `Managed` or `Unmanaged` in `spec.components`. If not, the module is disabled with reason `ComponentNotAvailable`. Then apply explicit `spec.modules` overrides -- if the module is set to `Disabled`, it is disabled with reason `ExplicitOverride`. Otherwise the module is tentatively marked as `Deployed`.

2. **Inter-Module Dependency Propagation**: If module A depends on module B (e.g., `autorag` depends on `genAi`), and B is disabled or not deployed, A is also disabled with reason `DependencyNotMet`. This propagation runs in a loop until no more changes occur (transitive closure).

3. **Unknown Module Detection**: Any key in `spec.modules` that does not match a registered module is reported as `Phase: NotDeployed`, reason: `UnknownModule`.

### Module Health Resolution

Module health is checked by inspecting each module's Deployment readiness (replicas vs ready replicas). If the Deployment has fewer ready replicas than desired, the module is marked `Degraded`. If no Deployment is found for the module, it is marked `NotDeployed`.

## Dynamic Federation ConfigMap

The operator dynamically builds a `federation-config` ConfigMap based on which
modules are enabled. Each module's normalized entry has an optional `backend`
for its remote bundle and one or more `proxyService` targets for its APIs. See
[Module Federation](module-federation.md#configmap-structure) for the runtime
entry schema.

The ConfigMap also includes:
- A `coreBff` entry for core-bff proxy routing (routes `/core-bff/api` to port 8943 on the main dashboard Service)
- A `perses` entry if observability is enabled (routes `/perses/api` to the configured Perses service)
- An `mlflowEmbedded` entry if the mlflow module is deployed (routes to the embedded MLflow UI)

After deploying the ConfigMap, the operator patches the main Deployment with a content hash annotation (`dashboard.opendatahub.io/federation-config-hash`) to trigger a rolling restart whenever the federation configuration changes. The hash is computed as SHA-256 of the ConfigMap data, and the patch is skipped if the hash has not changed.

### Perses Service Requirements

When `spec.observability` is unset, the controller looks for `data-science-perses:8080` in the platform monitoring namespace (`redhat-ods-monitoring` on RHOAI). Auto-detection runs when either the core dashboard or the MaaS Portal is managed. It configures observability in memory and reports its state through `ObservabilityAvailable`; it does not write `spec.observability` back to the CR or install the Perses server. Set `spec.observability.enabled: false` to disable it explicitly.

`spec.observability.persesService` can override the HTTP service name, namespace, and service port. The managed network policies require the backing pods to have `app.kubernetes.io/managed-by: perses-operator` and listen on TCP port `8080`. A different **service port** must still forward to pod port `8080`. Other pod labels or listening ports require deployment-specific network policies; configuring the service target alone does not support those topologies.

### Community Plugin Entries

During an existing reconciliation, the operator also samples the optional,
installer-owned `community-plugins-config` ConfigMap from
`redhat-ods-community-plugins`. A missing source Namespace or ConfigMap is
ignored. Accepted entries are merged into the generated
`federation-config`; Dashboard derives their public proxy paths under
`/community-plugins/<remote-name>/` and uses the same hash-based rollout.

See [Community Plugin Registration](community-plugin-registration.md) for the
source schema, validation rules, ownership boundary, and reconciliation trigger
contract.

## Operator ConfigMap

The controller reads an optional `dashboard-operator-config` ConfigMap for internal flags:

| Key | Type | Default | Purpose |
|-----|------|---------|---------|
| `reconcileInterval` | duration | `0` (no periodic requeue) | Override default requeue interval (minimum 5s) |

A missing or malformed ConfigMap never blocks reconciliation.

## Directory Structure

```
dashboard-operator/
|-- api/v1alpha1/
|   |-- dashboard_types.go          # CRD types + kubebuilder markers
|   |-- dashboard_types_test.go     # PlatformObject interface tests
|   |-- groupversion_info.go        # API group registration
|   +-- zz_generated.deepcopy.go    # Generated DeepCopy methods
|-- cmd/manager/
|   +-- main.go                     # Entry point: flags, scheme, platform detection
|-- internal/
|   |-- controller/
|   |   |-- dashboard_reconciler.go # Reconcile loop
|   |   |-- actions.go              # Manifest sets, kustomize params, URL extraction
|   |   |-- support.go              # Platform config, image resolution
|   |   |-- modules.go              # Module registry + dependency resolution
|   |   |-- module_deploy.go        # Module deployment, federation ConfigMap
|   |   |-- config.go               # Operator ConfigMap reader
|   |   +-- *_test.go               # Unit tests for each file
|   +-- webhook/
|       |-- dashboard_webhook.go    # Singleton validation webhook
|       +-- dashboard_webhook_test.go
|-- config/
|   |-- base/                       # Shared kustomize resources (no namespace/prefix)
|   |-- certmanager/                # Self-signed Issuer + metrics Service/Certificate
|   |   +-- wiring/                 # Transformer: final names into the metrics cert SANs
|   |-- crd/bases/                  # Generated CRD YAML
|   |-- rbac/role.yaml              # ClusterRole permissions
|   |-- manager/manager.yaml        # Deployment manifest
|   |-- default/                    # Kustomize install, webhook off (chart default)
|   |-- webhook/                    # Component: webhook config + --enable-webhook together
|   |   +-- wiring/                 # Transformer: final names into inject-ca-from and cert SANs
|   +-- webhook-enabled/            # Kustomize install, webhook on
|-- Dockerfile                      # Multi-stage Go build
|-- Makefile                        # Build, test, generate, lint targets
+-- go.mod                          # Go module (separate from the pnpm workspace)
```

## Development Workflow

```bash
cd dashboard-operator

# Build
make build

# Run tests with race detector
make test

# Lint (golangci-lint v2)
make lint

# After modifying api/v1alpha1/ types:
make generate    # Regenerate DeepCopy methods
make manifests   # Regenerate CRD YAML

# Format
make fmt
```

### CI

The GitHub workflow `.github/workflows/dashboard-operator-tests.yml` runs lint, build, and test on any change under `dashboard-operator/`.

### Container Image

Built from `dashboard-operator/Dockerfile` and pushed to `quay.io/opendatahub/dashboard-operator:latest`.

## Relationship to BFFs

The operator controller is distinct from BFF (Backend-for-Frontend) services:

| Aspect | Operator Controller | BFF Services |
|--------|-------------------|--------------|
| Language | Go + controller-runtime | Go + httprouter |
| Pattern | Reconciler (watch + react) | HTTP handlers (request/response) |
| Lifecycle | Long-running, leader-elected | Request-scoped |
| API | Kubernetes CRD | REST/OpenAPI |
| Location | `dashboard-operator/` | `packages/*/bff/` |
| Build | Standalone binary | Per-package binary |

The operator manages the deployment of BFF containers as independent Deployments but does not interact with BFF HTTP APIs at runtime.

## Zero-Downtime Migration (SSA Adoption)

When transitioning from the legacy ODH Operator to the Dashboard Module Controller, existing Kubernetes resources must be adopted without downtime. This is handled automatically by Server-Side Apply (SSA) with `ForceOwnership`.

### How It Works

1. The legacy ODH Operator manages Dashboard resources (Deployments, Services, ConfigMaps, etc.) with its own field manager (e.g., `opendatahub-operator`).
2. When the Dashboard Module Controller starts reconciling, it applies the same resources via SSA with `client.ForceOwnership` and field owner `dashboard-operator`.
3. SSA `ForceOwnership` transfers field ownership from the previous manager to `dashboard-operator` without conflicts or resource recreation.
4. Resources continue running uninterrupted -- pods are not restarted unless the spec actually changes.

This behavior is built into the `odh-platform-utilities/pkg/deploy` package, which uses `ForceOwnership` in both `ModePatch` and `ModeSSA` modes. No custom adoption code is required in the controller.

Before applying rendered resources, the controller also repairs externally drifted Service port lists that SSA cannot safely reconcile when an associative-list key changes. The repair preserves an API-allocated `nodePort` when the corresponding desired port does not specify one. A Service is left untouched when either the live or rendered resource has the `opendatahub.io/managed: "false"` annotation.

### Cross-Namespace Cleanup

The cluster-scoped Dashboard CR can own resources in any namespace. Explicit cleanup also handles soft removal, where the CR remains present and owner-reference garbage collection does not run. Perses resources may be deployed to a separate observability namespace (`spec.observability.persesService.namespace`).

On Dashboard CR deletion, or core soft removal when the portal no longer needs observability, the controller explicitly cleans up observability resources:

- Lists Services, ConfigMaps, NetworkPolicies, and PersesDashboards across all namespaces using both `platform.opendatahub.io/part-of: dashboard` and `app.kubernetes.io/component: observability`
- Also cleans up legacy resources labeled `platform.opendatahub.io/part-of: dashboard` without a component label in the configured observability namespace, or the platform monitoring namespace when none is configured. This fallback is skipped when that namespace matches the applications namespace to avoid deleting unrelated resources.
- Deletes each resource, ignoring NotFound errors for idempotency

### Labels

Core dashboard resources deployed by the controller are labeled with `platform.opendatahub.io/part-of: dashboard`, enabling both cleanup and resource discovery. Individual module resources also carry `app.kubernetes.io/component: <slug>` for targeted garbage collection. See [portal resource identity](maas-portal.md#federation-and-resource-identity) for the independent operand's ownership labels and cleanup behavior.

## Status Aggregation

### Platform Auto-Aggregation

The Dashboard CR implements the `PlatformObject` interface from `odh-platform-utilities/api/common`, which enables automatic status aggregation into the parent DataScienceCluster (DSC) resource. The platform infrastructure reads the Dashboard CR's conditions and rolls them up into the DSC's overall component status.

### PlatformObject Contract

The Dashboard type provides five methods:

| Method | Purpose |
|--------|---------|
| `GetStatus()` | Returns pointer to embedded `common.Status` |
| `GetConditions()` | Returns current condition slice |
| `SetConditions()` | Replaces condition slice |
| `GetReleaseStatus()` | Returns pointer to embedded `ComponentReleaseStatus` |
| `SetReleaseStatus()` | Sets release version information |

### Condition Types

| Condition | True Means | False Means |
|-----------|-----------|-------------|
| `Ready` | All managed operands are healthy | A managed operand is unhealthy, or neither operand is managed |
| `ProvisioningSucceeded` | Manifests rendered and applied | Render or deploy failed |
| `Degraded` | One or more modules degraded | No degradation / route not ready |
| `ObservabilityAvailable` | Perses proxy deployed | Perses proxy not configured/failed (set with `severity: Info` when simply disabled, which does not block `Ready`) |
| [`MaaSPortalAvailable`](maas-portal.md#configuration-and-availability) | MaaS Portal Deployment is available and its HTTPRoute is accepted/resolved | Portal dependency, federation, Deployment, route, apply, or cleanup failure; `Disabled` and `UnsupportedPlatform` use `severity: Info` |
| [`ModelRegistryConfigValid`](model-registry-oci-base-image.md) | Not set to True; cleared when the OCI base-image value is valid or unset, or when the core Dashboard is `Removed` | A value passed admission but failed controller validation (`InvalidOCIBaseImage`, `severity: Info`); excluded from the `Ready` rollup |

Portal-specific failure reasons use the `MaaSPortal` prefix. Reconciliation removes the legacy portal availability condition before calculating readiness.

The `Ready` condition is a rollup derived by the conditions manager from `ProvisioningSucceeded`, `Degraded`, `ObservabilityAvailable`, and `MaaSPortalAvailable`. Core dashboard removal is informational when MaaS Portal remains managed, allowing the portal to determine the aggregate result. If both operands are removed, `Ready` is explicitly `False` with reason `Removed`. Informational conditions, such as a disabled portal or unsupported platform, do not block the rollup.

### Phase Derivation

`status.phase` is derived from the conditions manager's `IsHappy()` check:
- `Ready` when all conditions indicate a healthy state
- `NotReady` otherwise

## TLS Configuration

### cert-manager Integration

The operator uses cert-manager for TLS certificate provisioning with a self-signed issuer. Two sets of certificates are managed:

| Certificate | Secret | Purpose |
|-------------|--------|---------|
| `dashboard-operator-webhook-cert` | `dashboard-operator-webhook-tls` | Webhook server HTTPS |
| `dashboard-operator-metrics-cert` | `dashboard-operator-metrics-tls` | Metrics endpoint HTTPS |

Both certificates reuse the same `selfsigned-issuer` (Issuer kind, namespace-scoped).

### Webhook TLS

The webhook is optional and off by default: Helm `webhook.enabled` (default `false`) or the kustomize `config/webhook-enabled` overlay turns on the ValidatingWebhookConfiguration and `--enable-webhook` together. Both use `failurePolicy: Fail`, so the registration must never exist without the server (see [Kustomize](#standalone-kustomize)).

The ValidatingWebhookConfiguration uses cert-manager's `inject-ca-from` annotation to inject the CA bundle. The webhook service listens on port 9443 with certificates mounted from the webhook-tls secret.

#### Namespaced RBAC authorization

When consent enforcement is enabled, the Dashboard service account only
receives cross-namespace Roles and RoleBindings when all of these conditions
are true:

- `webhook.enforceNamespacedRBACConsent` is `true`;
- the validating webhook is enabled;
- `webhook.namespacedRBACWriters` contains at least one exact Kubernetes username;
- the target namespace has
  `dashboard.opendatahub.io/allow-namespaced-rbac=true`; and
- the orchestrator sets `spec.notebooksNamespace` or
  `spec.modelRegistryNamespace` on the singleton Dashboard CR.

The webhook protects target fields, consent grants, the controller-owned grant
inventory and enforcement-state annotations, and the operator-namespace state
ConfigMap that survives Dashboard replacement. Only the dashboard operator
service account may change those controller-owned objects. Only the exact
usernames in `webhook.namespacedRBACWriters` may set the namespace label to
`true`; anyone already authorized by Kubernetes to update the namespace may
remove it and revoke consent. API-server match conditions skip the webhook for
unrelated Dashboard and namespace updates and for namespace creation without
consent. Consent changes through the namespace main resource, `status`, or
`finalize` subresource all use the same policy. This prevents the Dashboard
service account, even though it can patch other namespace metadata, from
granting itself access without making normal namespace creation depend on
webhook availability.

Removing the consent label causes the controller to revoke the managed Role and
RoleBinding before other deployment, removal, or finalizer work runs. Revocation
uses controller-protected inventory in the operator-namespace state ConfigMap
and mirrors it on the singleton Dashboard, so changing subjects, stripping
mutable labels, replacing the reserved RoleBinding, changing its name, or
replacing the Dashboard cannot hide an active grant from cleanup. A
one-time label-selected migration records grants made by older versions; normal
reconciliation then uses direct Role reads and namespace-scoped RoleBinding
lists. A configured target is not treated as proof that reserved-name RBAC is
operator-owned: migration and repair require the durable inventory or the
operator ownership labels. The controller first empties the Role rules, then removes every
RoleBinding that references the reserved Role and deletes the Role. It retains
the inventory entry until deletion is confirmed, including when a finalizer
delays deletion. Normal and Removed-state reconciliation reports this as
NotReady; Dashboard CR deletion retains its finalizer and retries cleanup.

Consent enforcement defaults to `false` so a dashboard-operator image can be
upgraded before the platform operator installs the webhook. In this transition
mode the controller preserves the legacy grants without requiring a consent
label and reports a separate informational `NamespacedRBACConsentEnforced=False`
condition with reason `NamespacedRBACConsentNotEnforced` when a target is
configured. This condition does not replace workload degradation or readiness
status. Enabling enforcement writes a monotonic latch to the operator-namespace
`dashboard-namespaced-rbac-state` ConfigMap and mirrors it on the Dashboard for
observability. The controller-protected ConfigMap survives Dashboard deletion
and recreation, so a later deployment that accidentally omits the flag remains
fail-closed. If that deployment also disables the validating webhook, the
controller revokes existing namespaced grants and refuses to create new ones
until admission protection is restored. Enabling enforcement without the
webhook and at least one trusted writer is rejected at chart rendering and
manager startup. Operator-managed RHOAI and ODH installations normally
configure the applicable platform operator service account username:

```text
system:serviceaccount:redhat-ods-operator:redhat-ods-operator-controller-manager
system:serviceaccount:opendatahub-operator:opendatahub-operator-controller-manager
system:serviceaccount:openshift-operators:opendatahub-operator-controller-manager
```

For a standalone manager invocation, the equivalent setting is the
comma-separated `--namespaced-rbac-writers` flag together with
`--enforce-namespaced-rbac-consent`. Usernames are matched exactly; Kubernetes
groups and wildcard values are not supported.

The platform operator change that enables enforcement must update the chart
configuration and `RELATED_IMAGE_ODH_DASHBOARD_OPERATOR_IMAGE` in the same ODH
or RHOAI release change. Enabling the new flag with an older image causes an
unknown-flag startup failure; deploying the new image with older configuration
is safe because it remains in legacy transition mode. In that mode the webhook
keeps its existing singleton behavior and does not restrict target fields or
namespace consent until enforcement is explicitly enabled.

### Metrics TLS

The metrics endpoint binds to port 8443 with HTTPS enabled by default (`--secure-metrics=true`). Certificates are mounted from the metrics-tls secret at `/tmp/k8s-metrics-server/serving-certs`.

HTTP/2 is **enabled** on both the metrics and webhook listeners: the resolved TLS options
(`internal/tls`) advertise ALPN `h2` and `http/1.1`, and the manager does not add a
disable-HTTP/2 option. CVE-2023-44487 (HTTP/2 rapid reset) is mitigated by the Go HTTP/2
server itself (fixed in Go 1.21.3 / 1.20.10, which bound concurrent stream handlers), not by
turning HTTP/2 off.

### Certificate DNS Names

Each certificate includes DNS names for in-cluster service discovery:
- `<service-name>.<namespace>.svc`
- `<service-name>.<namespace>.svc.cluster.local`

### Cluster TLS Profile Resolution

At startup the manager resolves the OpenShift cluster-wide TLS security profile
(`apiservers.config.openshift.io/cluster`) via `internal/tls` and applies the
resulting minimum TLS version and cipher suites to **both** the metrics and webhook
HTTPS listeners. This keeps the operator's own listeners in step with the cluster
policy rather than pinning a fixed configuration.

Resolution is **fail-closed**: if the profile read is denied (`401`/`403`) or the
profile is malformed (unknown type/minimum version, or an invalid `Custom` block),
the manager logs the error and exits (`os.Exit(1)`) rather than serving a weaker
policy that cannot be proven to match the cluster. A nil/empty profile resolves to
Mozilla Intermediate defaults (TLS 1.2), and on a non-OpenShift cluster (the API
group is absent) the manager likewise uses Intermediate defaults.

The one exception to fail-closed is a **transient** read error at startup (service
unavailable, timeout, server timeout, too-many-requests, or the 10s resolve deadline
expiring). Rather than crash-loop through an API brownout, the manager starts with
Intermediate defaults (TLS 1.2) and records the profile as `Intermediate`. The metrics
and webhook listeners therefore serve TLS 1.2, even if the cluster requires `Modern`,
**until the `ProfileWatcher` (below) successfully reads the real profile**. The 10s
deadline bounds only the initial resolve; the watcher retries failed reads with no
application-level limit, so a prolonged API outage keeps the listeners on TLS 1.2 for as
long as it lasts. Once the read succeeds and the profile differs, the watcher restarts
the manager onto the real policy.
This mirrors the startup leniency of the BFF and notebooks listeners.

Unlike the BFF listeners (which reconfigure in-process), the operator does not
hot-swap TLS on a running listener. A `ProfileWatcher` watches
`apiservers/cluster`; when the profile changes it cancels the manager's context so
the process exits and the Deployment restarts it, which re-resolves the new policy.
Because of this watch, the operator needs `get`, `list`, and `watch` on the
`apiservers` resource in the `config.openshift.io` API group, granted via the
operator's ClusterRole. If the manager crash-loops at startup with an `unable to
resolve TLS configuration` error, check that this RBAC is present and that the
APIServer config resource is readable.

## Deployment Prerequisites

### Required

| Prerequisite | Purpose |
|-------------|---------|
| cert-manager | TLS certificate provisioning for webhook and metrics |
| Dashboard CRD | `make manifests` generates it; must be applied before the controller starts |
| `OPERATOR_NAMESPACE` env var or `--namespace` flag | Identifies the operator's deployment namespace |

### Optional

| Prerequisite | Purpose |
|-------------|---------|
| `APPLICATIONS_NAMESPACE` env var | Target namespace for operand resources (defaults to operator namespace) |
| `ODH_PLATFORM_TYPE` env var | Override automatic platform detection |
| `RELATED_IMAGE_*` env vars | Container image references (required by Konflux/operator-framework) |
| `dashboard-operator-config` ConfigMap | Runtime configuration (reconcile interval) |

### Command-Line Flags

| Flag | Default | Purpose |
|------|---------|---------|
| `--manifests-base-path` | `/opt/manifests/dashboard` | Base path for dashboard manifests |
| `--metrics-bind-address` | `:8443` | Metrics endpoint bind address |
| `--health-probe-bind-address` | `:8081` | Health probe bind address |
| `--leader-elect` | `false` | Enable leader election |
| `--secure-metrics` | `true` | Serve metrics over HTTPS |
| `--namespace` | (env fallback) | Operator deployment namespace (required unless `OPERATOR_NAMESPACE` is set) |
| `--webhook-port` | `9443` | Webhook server port |

## Local Development

### Prerequisites

| Tool | Version | Purpose |
|------|---------|---------|
| Go | >= 1.26 | Build and test |
| controller-gen | (via Makefile) | CRD/RBAC generation from markers |
| golangci-lint | v2 | Linting (downloaded by `make lint`) |
| Helm | >= 3.x | Chart validation and local rendering |
| Docker/Podman | Latest | Container image builds |
| kubectl/oc | Latest | Cluster interaction |

### Building Locally

```bash
cd dashboard-operator

# Build the manager binary
make build

# Build container image (from repo root context)
make docker-build IMG=quay.io/<your-registry>/odh-dashboard-operator:dev

# Cross-compile for x86 on Apple Silicon
docker build --platform linux/amd64 -t quay.io/<your-registry>/odh-dashboard-operator:dev -f dashboard-operator/Dockerfile .
```

### Running Locally Against a Cluster

The operator can run outside the cluster during development, connecting via your kubeconfig:

```bash
cd dashboard-operator

# Ensure CRD is installed on the cluster
oc apply -f config/crd/bases/

# Run the manager locally
go run ./cmd/manager \
  --namespace opendatahub \
  --manifests-base-path ../manifests \
  --leader-elect=false \
  --secure-metrics=false
```

The `--manifests-base-path` must point to a local copy of the dashboard manifests (the `manifests/` directory at the repo root). The controller will render and apply these manifests to the target cluster.

Environment variables for image overrides:

```bash
export RELATED_IMAGE_ODH_DASHBOARD_IMAGE=quay.io/opendatahub/odh-dashboard:latest
export RELATED_IMAGE_ODH_MOD_ARCH_MODEL_REGISTRY_IMAGE=quay.io/opendatahub/odh-mod-arch-model-registry:latest
# ... (see charts/dashboard/values.yaml for the full list)
```

### Running Tests

```bash
cd dashboard-operator

# Full test suite (fmt, vet, race detector, coverage)
make test

# Integration tests (envtest — real kube-apiserver + etcd)
make test-integration

# Lint
make lint

# Validate Helm chart
make chart-validate

# After modifying api/ types
make generate && make manifests
```

For details on envtest integration tests — what they are, how to write them, and how to debug failures — see [envtest Integration Tests](envtest-integration-tests.md). Tests that require a deployed operator and a real cluster use the [dashboard-operator E2E framework](../dashboard-operator/test/e2e/README.md).

## Chaos Validation (operator-chaos)

The operator integrates [operator-chaos](https://github.com/opendatahub-io/operator-chaos) for shift-left resilience validation. The knowledge model (`chaos/knowledge/dashboard.yaml`) describes all managed resources and their steady-state expectations. Experiment files (`chaos/experiments/*.yaml`) define chaos scenarios (pod-kill, network-partition, PDB-block) that run during pre-release qualification.

### Local Usage

```bash
cd dashboard-operator

# Validate knowledge model + all experiments
make chaos-validate

# Download the operator-chaos CLI only
make operator-chaos
```

### CI

The `Chaos Validation` workflow (`.github/workflows/operator-chaos.yml`) runs on PRs that touch `chaos/`, `manifests/`, `dashboard-operator/{internal,api,config,cmd}/`, or `dashboard-operator/Makefile`. It validates the knowledge model, runs preflight checks, detects breaking changes against the base branch, and simulates upgrades with `--dry-run`. Breaking-change detection and upgrade simulation are skipped when the base branch has no `chaos/knowledge` directory (first-time integration).

### Maintenance

Update `chaos/knowledge/dashboard.yaml` when:
- A managed resource is added, removed, or renamed (Deployment, Service, ConfigMap, etc.)
- The expected replica count or labels change
- The ingress resource kind or apiVersion changes

Update `chaos/experiments/*.yaml` when:
- A new chaos scenario is needed for a resource type
- Recovery timeouts or blast radius parameters need adjustment
- The target workload selector changes

The `operator-chaos` CLI version is pinned in `dashboard-operator/Makefile` (`OPERATOR_CHAOS_VERSION`). The CI workflow reads this value, so bumping the version in the Makefile is sufficient.

## Cluster Deployment

### Standalone (Helm)

Deploy the operator independently for testing or development:

```bash
cd dashboard-operator

# Install CRD
oc apply -f config/crd/bases/

# Install via Helm
helm install dashboard charts/dashboard/ \
  -n opendatahub \
  --set image.repository=quay.io/<your-registry>/odh-dashboard-operator \
  --set image.tag=dev

# Create the Dashboard CR
cat <<EOF | oc apply -f -
apiVersion: components.platform.opendatahub.io/v1alpha1
kind: Dashboard
metadata:
  name: default-dashboard
spec:
  managementState: Managed
  deploymentMode: Standalone
  gateway:
    domain: ""
  maasPortal:
    managementState: Removed
  components:
    modelregistry:
      managementState: Managed
EOF

# Check status
oc get dashboard default-dashboard -o yaml
```

### Standalone (Kustomize)

`config/` offers two overlays. Both deploy to `opendatahub` with the `odh-` name prefix and need cert-manager, because the metrics serving Certificate is part of every install.

| Overlay | ValidatingWebhookConfiguration | `--enable-webhook` | Helm equivalent |
|---|---|---|---|
| `config/default` | not applied | not set | `webhook.enabled=false` (default) |
| `config/webhook-enabled` | applied (`failurePolicy: Fail`) | set, with `--webhook-port=9443` and the serving cert mounted | `webhook.enabled=true`, `webhook.certManager.enabled=true` |

```bash
cd dashboard-operator

# Webhook off (default)
kustomize build config/default | oc apply -f -

# Webhook on
kustomize build config/webhook-enabled | oc apply -f -
```

Both overlays include the `<namePrefix>dashboard-operator-metrics` ingress NetworkPolicy for the controller pod. It permits TCP 8081 for health/readiness probes and restricts TCP 8443 metrics scraping to `openshift-monitoring`, `openshift-user-workload-monitoring`, `redhat-ods-monitoring`, and `opendatahub-monitoring`. `config/webhook-enabled` adds TCP 9443 for API-server webhook calls.

**Turning the webhook off, or upgrading an install made before the webhook was gated.** `oc apply` does not delete objects that a new render no longer contains. Delete the registration *before* applying `config/default`, or every Dashboard `CREATE` is rejected while no server answers. A parent overlay with its own `namePrefix` renames the registration too: delete `<namePrefix>odh-dashboard-validating-webhook` instead (for example `custom-odh-dashboard-validating-webhook`). `oc get validatingwebhookconfiguration | grep dashboard-validating-webhook` shows the name in use:

```bash
oc delete validatingwebhookconfiguration odh-dashboard-validating-webhook --ignore-not-found
kustomize build config/default | oc apply -f -
```

Turning it on needs no extra step: apply `config/webhook-enabled`. The webhook Service and Certificate are left behind after switching back to `config/default`; they are harmless and can be deleted the same way.

**Custom namespace or name prefix.** Wrap `config/default` or `config/webhook-enabled` in your own overlay and list the wiring transformers under `transformers:`. `config/certmanager/wiring` copies the final metrics Service name into the metrics cert SANs; with the webhook on, `config/webhook/wiring` also copies the final Certificate and Service names into `cert-manager.io/inject-ca-from` and the webhook serving cert SANs. kustomize does not rewrite those fields on its own, and a parent overlay's `namespace`/`namePrefix` would otherwise leave them stale:

```yaml
namespace: my-ns
namePrefix: my-
resources:
  - <path>/dashboard-operator/config/webhook-enabled
transformers:
  - <path>/dashboard-operator/config/certmanager/wiring
  - <path>/dashboard-operator/config/webhook/wiring   # only with config/webhook-enabled
```

`cmd/manager/config_manifests_test.go` (run by `make test`) renders both overlays and such a parent overlay. It fails if the webhook registration and the server flag disagree, or if the port, Service, serving cert, CA annotation, metrics cert SANs or Issuer references drift apart.

### Via ODH Operator (Production)

In production, the ODH Operator manages the dashboard-operator's lifecycle:

1. The ODH Operator's `ModuleHandler` for Dashboard renders the Helm chart from `charts/dashboard/`
2. The Helm chart creates the operator Deployment, ServiceAccount, RBAC, cert-manager resources, and an ingress NetworkPolicy for the controller pod
3. The ODH Operator creates the `Dashboard` CR with component availability from the DSC
4. The dashboard-operator reconciles and deploys the Dashboard application

The `RELATED_IMAGE_ODH_DASHBOARD_OPERATOR_IMAGE` env var on the ODH Operator pod provides the dashboard-operator image reference.

#### Controller NetworkPolicy

The chart ships a default-enabled ingress `NetworkPolicy` (`<namePrefix>dashboard-operator-metrics`) that selects the controller pod and restricts ingress to:

- **TCP 8443** (HTTPS metrics) from the supported monitoring namespaces only: `openshift-monitoring`, `openshift-user-workload-monitoring`, `redhat-ods-monitoring`, `opendatahub-monitoring`.
- **TCP 8081** (health/readiness probes), port-scoped with no peer selector — kubelet/node-originated probes are host-sourced and not constrainable via NetworkPolicy peers.
- The webhook port, only when `webhook.enabled=true`.

Toggle with `networkPolicy.enabled` in `charts/dashboard/values.yaml` (default `true`); set it to `false` to opt out. The operator exempts this policy from `managementState: Removed` teardown so the running controller keeps its metrics isolation.

### Image Override Pattern

All container images use `RELATED_IMAGE_*` env vars (required by Konflux/operator-framework). The mapping from kustomize param keys to env vars is in `internal/controller/support.go:imagesMap`. The full list of related images is defined in `charts/dashboard/values.yaml` under `relatedImages`.

The administrator-owned [Model Registry OCI upload base image](model-registry-oci-base-image.md) is configured through the Dashboard CR and has no related-image mapping. The async-upload Job container image follows the normal related-image pattern.

### ODH vs RHOAI Platform Differences

| Aspect | ODH | RHOAI |
|--------|-----|-------|
| Overlay | `/odh` | `/rhoai` |
| Section title | "OpenShift Open Data Hub" | "OpenShift Self Managed Services" |
| Image sources | `quay.io/opendatahub/` | `quay.io/redhat-ai-dev/` (via Konflux) |
| CRD group | `components.platform.opendatahub.io` | Same |

## Troubleshooting

### Common Issues

**Stale Dashboard CR blocked by CEL validation**

If a CR was created with the wrong name (e.g., `default` instead of `default-dashboard`), CEL validation blocks all mutations including finalizer removal. Workaround:

> **Security warning:** This procedure temporarily removes all CEL validation
> rules from the CRD, allowing any Dashboard CR to be created or mutated
> without constraint. Always restore the CRD immediately after cleanup, and
> avoid running this in production clusters with shared access.

```bash
# Temporarily remove CEL validation from CRD
oc patch crd dashboards.components.platform.opendatahub.io --type=json \
  -p='[{"op":"remove","path":"/spec/versions/0/schema/openAPIV3Schema/x-kubernetes-validations"}]'

# Remove finalizer and delete
oc patch dashboard <name> --type=json -p='[{"op":"remove","path":"/metadata/finalizers"}]'
oc delete dashboard <name>

# Restore CEL validation immediately
oc apply -f config/crd/bases/
```

**Every Dashboard CREATE is rejected by `validate.dashboards.components.platform.opendatahub.io`**

A ValidatingWebhookConfiguration is registered but no webhook server answers. This happens when an older kustomize install is upgraded, or `config/webhook-enabled` is switched to `config/default`. Delete the stale registration: `oc delete validatingwebhookconfiguration odh-dashboard-validating-webhook`. See [Standalone (Kustomize)](#standalone-kustomize).

**Pod in ImagePullBackOff**

The `RELATED_IMAGE_ODH_DASHBOARD_OPERATOR_IMAGE` is not yet onboarded to Konflux (tracked by RHOAIENG-69576/69580). For testing, override the image in the Helm values or set the env var on the ODH Operator deployment.

**Route not ready (requeue loop)**

The controller requeues every 10 seconds until the OpenShift Route is admitted. Check Route status: `oc get route -n <namespace> -l platform.opendatahub.io/part-of=dashboard`.

**Module stuck in Degraded**

Check the individual module Deployment:
```bash
oc get deployment -n <namespace> -l app.kubernetes.io/component=<slug>
oc describe deployment odh-dashboard-<slug>-ui -n <namespace>
```

**Federation ConfigMap not updating**

If module changes are not reflected in the running dashboard, verify the federation-config ConfigMap and the hash annotation on the main Deployment:
```bash
oc get configmap federation-config -n <namespace> -o yaml
oc get deployment odh-dashboard -n <namespace> -o jsonpath='{.spec.template.metadata.annotations}'
```
