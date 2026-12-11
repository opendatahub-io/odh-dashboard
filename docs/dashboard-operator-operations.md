# Dashboard Operator: Operations, Deployment, And Development

Use this guide for controller installation, development, and operational
behavior shared across Dashboard lifecycles. For the CRD and readiness model,
read the [shared controller contract](dashboard-operator.md) first; use the
[OpenShift lifecycle guide](dashboard-operator-openshift.md) or
[RHAII/XKS lifecycle guide](dashboard-operator-xks.md) for platform behavior.

## Controller Behavior

The controller is distinct from the Dashboard BFFs: it is a leader-electable
Go reconciler that watches the `Dashboard` CR, while BFFs are request-scoped Go
HTTP services. It deploys BFF containers but never calls their HTTP APIs.

Server-side apply uses the `dashboard-operator` field owner and force ownership
to adopt resources previously managed by the legacy ODH Operator without
recreating them. It also repairs a drifted Service port list before apply when
an associative-list key changes, preserving an allocated `nodePort`; resources
annotated `opendatahub.io/managed: "false"` are not changed.

On OpenShift, setting `opendatahub.io/managed: "true"` on the live core
Dashboard Deployment (`odh-dashboard` or `rhods-dashboard`) restores its
rendered resource requests, limits, and replica count. Before applying the
manifest, the operator clears overrides for fields the manifest omits, such as
an added CPU limit. The repair uses the observed Deployment resource version,
so reconciliation retries if a concurrent edit changes the Deployment. With
the annotation unset, the operator preserves resource and replica overrides.

The cluster-scoped CR can own resources in more than one namespace. On CR
deletion, or soft removal when a retained MaaS Portal no longer needs them, the
controller explicitly removes labeled observability resources across namespaces,
including legacy resources without a component label. It never deletes the
target namespace itself or an unowned CRD.

The generated federation ConfigMap can include installer-owned community-plugin
entries from `redhat-ods-community-plugins/community-plugins-config`. Missing
source resources are ignored. Accepted entries receive a
`/community-plugins/<remote-name>/` proxy path and participate in the same
hash-triggered rollout as built-in modules. See [Community Plugin
Registration](community-plugin-registration.md) for its schema and ownership.

`dashboard-operator-config` is optional. Its `reconcileInterval` duration
enables periodic requeue when set. Durations are clamped to 5s–1h, and
malformed values use 5m. Inspect the ConfigMap events for
`InvalidReconcileInterval` to see the effective duration. Omitting the key
disables this optional requeue.

The operator validates configured related-image references at startup. An invalid
reference prevents startup and identifies the environment variable in the error.
Tag-based references remain supported and appear in a startup diagnostic.
Digest-pinned images can use any registry, including a disconnected mirror.

## TLS And Webhooks

cert-manager provisions separate webhook and metrics serving certificates from
the namespace-scoped `selfsigned-issuer`. Their DNS names cover both
`<service>.<namespace>.svc` and
`<service>.<namespace>.svc.cluster.local`.

Metrics use HTTPS on `:8443` by default. The validating webhook is disabled by
default; enable it only through the matching Helm or `config/webhook-enabled`
deployment path. Both listeners support HTTP/2 and use the OpenShift APIServer
TLS profile when it is available.

At startup, an absent OpenShift API group or empty profile uses Mozilla
Intermediate TLS 1.2 defaults. Authorization failures and invalid profiles are
fail-closed. Transient API failures start temporarily with Intermediate and the
profile watcher retries; a later profile change restarts the manager to apply
the new policy. The controller ClusterRole must therefore allow `get`, `list`,
and `watch` on `config.openshift.io/apiservers`.

## Prerequisites And Configuration

| Requirement | Purpose |
| --- | --- |
| cert-manager | Provisions metrics and, when enabled, webhook certificates. |
| Dashboard CRD | Apply it before starting the controller. |
| Operator namespace | Set `OPERATOR_NAMESPACE` or `--namespace`. |
| Applications namespace | Optionally set `APPLICATIONS_NAMESPACE`; it otherwise defaults to the operator namespace. |
| Platform and images | `ODH_PLATFORM_TYPE` can override detection; `RELATED_IMAGE_*` values select release images. |

Important manager flags are `--manifests-base-path` (default
`/opt/manifests/dashboard`), `--metrics-bind-address` (`:8443`),
`--health-probe-bind-address` (`:8081`), `--leader-elect`, `--secure-metrics`,
`--namespace`, and `--webhook-port` (`9443`). The chart lists every supported
related image under `relatedImages`; the
[Model Registry OCI upload base image](model-registry-oci-base-image.md) is
administrator-owned and intentionally has no related-image mapping.

## Develop And Test

Require Go 1.26+, Helm 3+, a current `kubectl` or `oc`, and Docker or Podman
for image builds. The Makefile obtains controller-gen and golangci-lint.

```bash
cd dashboard-operator
make build
make test
make test-integration
make lint
make chart-validate
# Required after changing api/v1alpha1 types
make generate && make manifests
```

Run the controller against a development cluster after applying the CRD:

```bash
cd dashboard-operator
oc apply -f config/crd/bases/
go run ./cmd/manager \
  --namespace opendatahub \
  --manifests-base-path ../manifests \
  --leader-elect=false \
  --secure-metrics=false
```

For a standalone deployment, install the CRD then render either the Helm chart
or `config/default`; they are alternative controller-installation paths, not
layers to apply together. Use `config/webhook-enabled` only when enabling the
webhook. When changing from the enabled overlay to the default overlay, delete
the old `ValidatingWebhookConfiguration` before applying: `oc apply` does not
remove it, and a registration without a running server rejects Dashboard
creates. Parent overlays that change namespace or name prefix must include the
cert-manager and `config/secret-rbac/wiring` transformers, plus webhook wiring
when applicable, so certificate names and Secret binding subjects follow the
final overlay.

### Installation paths and runtime rendering

The controller installation mechanism is independent from the manifests it
renders after startup.

| Platform | Controller installation owner | Controller installation format | Runtime operand rendering |
| --- | --- | --- | --- |
| ODH and self-managed RHOAI | ODH platform operator | Dashboard Helm chart in the applications namespace | Controller renders the selected OpenShift Kustomize bundle. |
| Standalone development | Cluster administrator | Either Dashboard Helm chart or `config/default` | Controller renders the selected lifecycle bundle with Kustomize. |
| XKS/RHAII | Platform installer | Dashboard Helm chart with `xks.enabled: true` and an explicit `applicationsNamespace` | Controller renders `manifests/distributions/rhaii` with Kustomize. |

The chart installs the controller itself: its Deployment, identity, RBAC,
configuration, and optional webhook resources. `config/default` is the raw
Kustomize alternative for a co-located standalone controller; it is not a
split-namespace XKS installer. Independently, every running controller uses
Kustomize to render its Dashboard operand. Do not infer the runtime rendering
format from the controller installation format.

Production ODH installs are managed by the ODH Operator, which renders the
chart, creates the Dashboard CR from DSC component availability, and passes the
operator image through `RELATED_IMAGE_ODH_DASHBOARD_OPERATOR_IMAGE`. The XKS
platform installer owns the top-level chart integration and must opt into its
XKS-specific values. The default controller NetworkPolicy allows HTTPS metrics
from supported monitoring namespaces, health probes on TCP 8081, and the
webhook port when enabled; set `networkPolicy.enabled=false` only when a
deployment supplies its own policy.

### Secret RBAC

The Helm chart grants the controller Secret access in the workload namespace
selected by `applicationsNamespace`, which defaults to the operator namespace.
The RoleBinding points to the controller ServiceAccount in the operator
namespace. Module Secret bindings point to ServiceAccounts in the workload
namespace.

For standalone Helm, set `notebooksNamespace` and `modelRegistryNamespace` to
match the existing Dashboard CR. Helm upgrades require both values. Set a value
to an explicit empty string when that target is disabled. Create the target
namespaces and stage the scoped Role and RoleBinding pairs with
`helm template RELEASE CHART --namespace RELEASE_NAMESPACE --is-upgrade --show-only templates/operator-secret-rbac.yaml`.
Pass the same namespace settings and values to this command and to `helm upgrade`.
The staged manifest carries Helm's release-name and release-namespace annotations
and its managed-by label, so Helm can adopt the objects during the upgrade.
Apply and verify the staged grants before running `helm upgrade`. For new
targets, apply their grants before updating the Dashboard CR.

For standalone Kustomize installs, add the corresponding opt-in component
under `components` and its wiring under `transformers` in the final overlay.
For notebooks, use `config/secret-rbac/notebooks` and
`config/secret-rbac/notebooks/wiring`. Set the
`dashboard.opendatahub.io/target-namespace` annotation on the Role labeled
`dashboard.opendatahub.io/secret-rbac-scope=notebooks` to the value of
`spec.notebooksNamespace`. For model registry, use `model-registry` in those
paths and the Role label, and set the annotation to
`spec.modelRegistryNamespace`. Create the target namespaces before applying
the overlay. When separating the operator and applications namespaces, set
the manager's `APPLICATIONS_NAMESPACE` to a literal value and remove its
`valueFrom`. List `config/secret-rbac/applications-wiring` after
`config/secret-rbac/wiring` so the grants follow the configured namespace.

For platform-managed ODH and RHOAI, the Dashboard module handler must pass
the configured DSC target namespaces as `notebooksNamespace` and
`modelRegistryNamespace`, including an explicit empty string for each disabled
target. Rendering the platform-managed chart fails if either value is missing,
which prevents an older installer from applying the narrowed ClusterRole. The
chart owns the applications and target Roles and RoleBindings. The operator
gets `create`, `get`, and `update` for Secrets in the notebooks target and
`create`, `delete`, `get`, `list`, and `patch` in the model-registry target.

On upgrades, the platform installer must apply and verify the scoped operator
grants before applying the chart's narrowed ClusterRole. The grants can be
rendered separately with `helm template --show-only templates/operator-secret-rbac.yaml`
using the same release name, namespace, and values as the full chart. Follow
with the matching chart and operator image. The platform installer tracks
the rendered grants so it can remove stale grants when the configured targets
change.

On ODH and RHOAI, the installer also grants permissions to module ServiceAccounts
for existing workflows that operate in user-selected projects. The XKS chart
installs the operator's scoped applications grant and omits the module Secret
ClusterRoles and ClusterRoleBindings because those modules are unavailable on XKS.

- **Notebooks** lists workspace Secret metadata and reads, creates, updates, or
  deletes workspace Secrets in the selected project after checking the caller's
  permissions in that namespace. The backend reads the API directly and requires
  no Secret watch permission.
- **Gen AI** creates `genai-pgvector-credentials` as the first step of pgvector
  provisioning for a managed OGX server in the selected project. The provisioner
  uses the module ServiceAccount after checking the caller's project access, and
  the project is selected at request time.

If Kubernetes denies target RBAC reconciliation, inspect the Dashboard
`Ready=False` condition with reason `NamespacedRBACFailed`. Its message names
the namespace whose grant needs checking.

## Troubleshooting

| Symptom | Action |
| --- | --- |
| Dashboard creation is rejected by the validating webhook | Verify the webhook server is enabled; otherwise delete the stale `ValidatingWebhookConfiguration` left by an earlier enabled install. |
| TLS-profile startup failure | Verify the controller's APIServer RBAC and access to `apiservers/cluster`. |
| ImagePullBackOff | Verify the selected `RELATED_IMAGE_*` values and image onboarding. |
| Dashboard or module is not ready | Inspect `DashboardAvailable`, the primary Deployment, its HTTPRoute and Gateway parent; then inspect module Deployments and federation-config hash annotation. |
| Wrong-name CR is blocked by singleton CEL validation | Treat CRD-validation removal as an emergency procedure: temporarily remove validation, remove the finalizer/delete the CR, and immediately reapply the generated CRD. |

For envtest authoring and debugging, see [envtest Integration
Tests](envtest-integration-tests.md). The `Chaos Validation` workflow validates
the operator-chaos knowledge model and experiments when controller, manifest,
API, configuration, or Makefile changes affect its scope; update those assets
when managed resource identity, expected replicas, labels, or recovery
assumptions change.
