# Dashboard Operator: RHAII/XKS

This guide describes the XKS lifecycle for the standalone RHAII dashboard
bundle. Read the [shared controller contract](dashboard-operator.md) for the
common CRD, status, removal, and development behavior.

## Scope

XKS renders `manifests/distributions/rhaii`, a namespace-neutral standalone
bundle with these primary resources:

| Resource | Name |
| --- | --- |
| Deployment | `rhaii-dashboard` |
| Service | `rhaii-dashboard` |
| HTTPRoute | `rhaii-dashboard` |
| Certificate and issued Secret | `rhaii-dashboard-tls` |
| Supporting resources | ServiceAccount, RBAC, NetworkPolicy, and PodDisruptionBudget |

This lifecycle intentionally does not use the OpenShift core overlay,
federated BFF modules, observability, MaaS Portal, or OpenShift
cross-namespace RBAC.

## Gateway Prerequisites

Gateway API must be installed. The Dashboard operator does not create the XKS
authentication Gateway or its external hostname; it supplies the bundle's
parent reference through Kustomize. By default the bundle targets:

| Parameter | Default |
| --- | --- |
| `gateway-name` | `rh-ai-gateway` |
| `gateway-namespace` | `rh-ai-gateway` |

The Gateway's attachment policy must permit the HTTPRoute. The Gateway owns the
external hostname, so this lifecycle intentionally leaves `status.url` empty.

## Configuration

The operator deploys the bundle to `APPLICATIONS_NAMESPACE`; when that variable
is unset, it uses the operator namespace. During managed reconciliation, the
operator injects that namespace as `rhaii-dashboard-namespace`. This keeps
namespaced resources, RBAC ServiceAccount subjects, and Certificate DNS names
aligned. The checked-in parameter is only a standalone-render default; do not
set a different value for an operator-managed deployment.

| Environment variable | Override |
| --- | --- |
| `RELATED_IMAGE_ODH_RHAII_DASHBOARD_IMAGE` | RHAII dashboard image |
| `RELATED_IMAGE_ODH_KUBE_RBAC_PROXY_IMAGE` | kube-rbac-proxy image |

The checked-in dashboard `:main` reference remains a development fallback, not
a release selection mechanism.

### Dashboard telemetry

Telemetry is off by default. To opt in, create a Secret named `odh-segment-key` with
the dedicated RHAII Segment source's browser write key under `segmentKey`. In a
Secret manifest, use `stringData.segmentKey` for the raw key or
`data.segmentKey` for its base64 encoding. Set `data.segmentKeyEnabled: "true"`
on the `odh-segment-key-config` ConfigMap. Place both resources in the dashboard
workload namespace. For operator-managed deployments, this is
`APPLICATIONS_NAMESPACE` when set and the operator namespace otherwise. The
dashboard mounts the key read-only and Core BFF reads it at startup.

When enabled, the dashboard sends page views and model-serving events. It sends
Identify with the hashed user ID from Core BFF when one is available.

The dashboard uses fixed page labels for Page and Identify and for model-serving
events that supply no page context. These labels exclude the dashboard hostname,
project namespace, query string, and referrer. The Segment SDK still adds browser
metadata such as browser type, locale, and time zone.

For optional per-cluster grouping, run the following command as the installer:

```bash
kubectl get namespace kube-system -o jsonpath='{.metadata.uid}'
```

Set the returned UID in `data.clusterID` on the same `odh-segment-key-config`
ConfigMap. The deployment injects it into Core BFF as `CLUSTER_ID`. Replace the
BFF pods after adding or changing the UID, then reload open dashboard tabs.
The dashboard service account needs no additional permissions. Telemetry omits
the cluster ID when the value is blank or absent.

The flag takes effect on the next request to `GET /api/segment-key`. To turn off
delivery, set the flag to `"false"` or remove it, then reload open dashboard tabs.
Dashboard admins with `update` permission on `odh-segment-key-config` can also
send `{"userTrackingEnabled":false}` to `PUT /api/cluster-settings` to opt out.
Use `true` to opt in. This request works without an `OdhDashboardConfig`.
Changing the flag alone requires no BFF rollout. After adding, rotating, or
removing the key, replace the BFF pods and reload open tabs.

### Certificate issuer contract

XKS uses cert-manager to maintain the TLS Secret mounted by kube-rbac-proxy.
The operator reads the issuer reference from the platform-managed Dashboard
ConfigMap in the operator namespace. The ConfigMap name defaults to
`odh-dashboard-config` and can be supplied by `OPERATOR_CONFIGMAP_NAME`.

| ConfigMap key | Purpose |
| --- | --- |
| `CERT_MANAGER_ISSUER_REF_NAME` | Name of the issuer used by the dashboard Certificate |
| `CERT_MANAGER_ISSUER_REF_KIND` | Kind of that issuer, such as `ClusterIssuer` or a supported third-party issuer kind |
| `CERT_MANAGER_ISSUER_REF_GROUP` | Optional API group for a supported third-party issuer; defaults to `cert-manager.io` |

Name and kind are required and validated before rendering. When group is not
published, the controller uses the native cert-manager API group. The resulting
`rhaii-dashboard-tls` Certificate and issued Secret are created in the
applications namespace. Its DNS SANs identify the dashboard Service in that
namespace.

### Controller Certificate RBAC

The Certificate belongs to the applications namespace, while XKS can run the
Dashboard operator in a separate operator namespace. Install the controller
chart with `xks.enabled: true` and `applicationsNamespace` set to that
applications namespace. The chart then creates a namespaced Role and
RoleBinding that bind the operator ServiceAccount across namespaces.

Certificate access is namespace-scoped:

- Named operations are limited to `rhaii-dashboard-tls`.
- `create` cannot be name-restricted by Kubernetes RBAC.

The chart namespace must match `APPLICATIONS_NAMESPACE`.

### Controller cluster RBAC

When `xks.enabled: true`, the controller chart also grants the Dashboard
operator server-side-apply lifecycle access to these fixed RHAII cluster RBAC
resources:

| Resource | Name | Bundle policy |
| --- | --- | --- |
| ClusterRole | `rhaii-dashboard` | Grants kube-rbac-proxy TokenReview and SubjectAccessReview access for the dashboard workload. |
| ClusterRoleBinding | `rhaii-dashboard` | Binds the preceding role to `ServiceAccount/rhaii-dashboard` only. |
| ClusterRole | `rhaii-dashboard-access` | Deliberately unbound; an installer or administrator chooses the identities allowed to use the dashboard. |
| ClusterRole | `rhaii-dashboard-gateway-reader` | Deliberately unbound; an installer or administrator chooses the identities allowed to list Gateways. |

The operator can `create`, `patch`, and `delete` only these exact names. It
does not receive wildcard ClusterRole or ClusterRoleBinding write access, or
the `escalate` or broad `bind` permissions. Kubernetes still rejects a role or
binding that would grant permissions the operator does not already hold.

### Access policy

kube-rbac-proxy authorizes each authenticated request with a
SubjectAccessReview for the synthetic capability
`dashboard.opendatahub.io/rhaii-dashboard-access` with verb `list`. The bundle
creates the corresponding `rhaii-dashboard-access` ClusterRole but deliberately
does not bind it. The XKS installer or platform administrator must bind that
role to the identities allowed to use the dashboard.

## Conditions

| Condition | XKS meaning |
| --- | --- |
| `ProvisioningSucceeded` | The RHAII bundle rendered and applied. |
| `DashboardAvailable` | The Deployment has observed its current generation and completed its rollout; the HTTPRoute is accepted with resolved references for a declared parent at its current generation. |
| `Ready` | Provisioning and dashboard availability succeeded and no XKS degradation is reported. |

A rollout or Gateway admission wait is normal progress, reported as
`DashboardAvailable=False`, rather than `Degraded`.

## Removal

`managementState: Removed` tears down the standalone bundle and clears its
status. It deletes the fixed managed Certificate and its issued TLS Secret
explicitly because cert-manager does not label the output Secret for the
ordinary managed-resource sweep. It does not run OpenShift migration cleanup
because the environments are mutually exclusive.

Teardown also explicitly finds dashboard-labeled cluster RBAC and removes only
the recognized RHAII resources: the three fixed ClusterRoles and
`ClusterRoleBinding/rhaii-dashboard`. It does not remove administrator-created
bindings for `rhaii-dashboard-access` or `rhaii-dashboard-gateway-reader`.

CR deletion is distinct from soft removal. Finalization relies on owner
references for the namespaced bundle and waits for managed workloads to
terminate before releasing their NetworkPolicy. XKS creates no
cross-namespace resources requiring explicit finalizer cleanup.

## Troubleshooting

| Reason | Meaning | Action |
| --- | --- | --- |
| `DeploymentNotFound` | The primary workload has not appeared. | Check rendering, apply status, and namespace. |
| `DeploymentNotAvailable` | The workload has not completed rollout. | Inspect Deployment conditions and Pods. |
| `HTTPRouteNotFound` | The route has not appeared. | Check rendering, apply status, and namespace. |
| `HTTPRouteNotAccepted` | The Gateway has not accepted the route or resolved its backend. | Inspect HTTPRoute parent status, Gateway policy, and Service. |
| `Ready=False` after apply | Availability or a diagnosed condition is still false. | Start with `DashboardAvailable`, then inspect the condition message. |

For bundle parameters and local rendering, see the [manifest guide](../manifests/README.md).
