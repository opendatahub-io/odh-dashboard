# MaaS Portal E2E runner

From `packages/cypress`, run the Portal spec with `pnpm run open:e2e` or:

```bash
pnpm exec cypress run -b chrome --spec cypress/tests/e2e/maasPortal/testMaaSPortal.cy.ts
```

The spec has two modes. With `ENABLE_MAAS_PORTAL_E2E: true` it creates its own
Keycloak and changes the tenant for the run (setup mode). Otherwise it uses the
realm the tenant already has.

## Use the realm the tenant already has

This mode does not change the `AITenant`. It needs `OCP_API_URL` and admin
credentials as in setup mode, and the `MAAS_PORTAL_KEYCLOAK` test variables.
[realms/README.md](realms/README.md) describes the realm and how a cluster is set
up for it.

- The spec is skipped with a logged reason when Secret `maas-portal-e2e-oidc` is
  not in the tenant namespace and the tenant does not use our realm.
- It fails when only one of the two is there, or when the variables, the issuer,
  the tenant's conditions, its sign-in mode or its Portal URL are missing or wrong.
- It also fails without cluster access (API URL and admin credentials): it cannot
  tell whether the cluster is set up. Before this mode existed, it was skipped.
- Before the browser signs in, the runner checks the issuer and signs in once as
  the regular user, so a wrong client or password fails at the start.
- Calls to the issuer from Node check its certificate against the default roots.
  API-key cleanup also trusts the cluster's
  `openshift-config-managed/default-ingress-cert`. Browser traffic goes through
  Cypress, which does not check certificates.

The run creates the same model, subscription, policy and API key as setup mode,
and deletes them at the end. If it is killed, delete what is left by name. The
names start with `portal-e2e-` and end with the suffix of the run. In the tenant
namespace: a MaaSSubscription, MaaSAuthPolicy, MaaSModelRef, ExternalModel,
ExternalProvider, two Secrets, a Service, a Deployment and a ConfigMap. In
`openshift-ingress`: Secret `portal-e2e-model-<suffix>-ca`. An API key can also
stay active, and a `maas-portal-e2e-*` directory with a kubeconfig can stay in the
runner's temporary directory.

## Setup mode

Set `OCP_API_URL` and `OCP_ADMIN_USER` in `CY_TEST_CONFIG`, or provide
`OC_SERVER` and `OCP_ADMIN_TOKEN` in the environment. The runner signs in with
a temporary kubeconfig, and the test's MaaS resource commands use that same
kubeconfig. The target cluster must already have a working MaaS Gateway,
consumer Portal, default `AITenant`, and Keycloak Operator.

If the default `AITenant` is not in `ai-tenants`, set
`MAAS_PORTAL_E2E_TENANT_NAMESPACE` in the environment. Setup, tenant lookup,
and API-key cleanup all use that namespace.

If `MAAS_PORTAL_E2E_KEYCLOAK_NAMESPACE` is absent, each run creates a new
`maas-e2e-*` namespace and deletes it during cleanup. This default requires
the community Keycloak Operator installed in AllNamespaces mode so it watches
the generated namespace. The Red Hat build of Keycloak Operator's OwnNamespace
and SingleNamespace modes, and the `setup-keycloak.sh` install that scopes the
community operator to its own namespace, do not watch generated namespaces.

To use a namespace-scoped operator, set
`MAAS_PORTAL_E2E_KEYCLOAK_NAMESPACE` in `CY_TEST_CONFIG` to a pre-created
namespace the operator watches. The run creates uniquely named Keycloak,
PostgreSQL, and Route resources there; cleanup deletes only those run-specific
resources and leaves the namespace intact. Do not run this spec concurrently
with another run using the same tenant, even when the namespace is shared.

The default Portal host must be available through a
Route named `maas-gateway-route` (or a Route named after the Gateway) in
`openshift-ingress`. A default LoadBalancer Gateway without such a Route is not
supported by this runner. Set `MAAS_PORTAL_E2E_GATEWAY_ROUTE_NAME` when the
cluster uses another Route name. The chosen Route host must serve the Portal
over HTTPS and be reachable from the test runner and Keycloak.

Setup mode replaces the default tenant's OIDC issuer for the duration of the
run. It runs only when `ENABLE_MAAS_PORTAL_E2E: true` is explicitly set in
`CY_TEST_CONFIG`, and only against a dedicated E2E cluster. Keep it out of
shared-cluster smoke runs even after removing its `@Maintain` quarantine tag.
The default MaaS Gateway's generated AuthPolicy also uses the tenant issuer, so
OIDC-token API calls through that Gateway are validated against the temporary
Keycloak realm while the test runs. Other MaaS/Portal specs must not run
concurrently on the same cluster.

When using `OC_SERVER` and `OCP_ADMIN_TOKEN` without a `CY_TEST_CONFIG` file,
also provide `BASE_URL` for the Dashboard test harness. If using
`CY_TEST_CONFIG`, use the normal test-variables structure, including its `S3`
section.

Setup mode refuses a tenant that uses the realm `openshift-ai-maas-portal`.
Otherwise it provisions a temporary Keycloak realm and switches the default
`AITenant/models-as-a-service` to it. It uses the existing MaaS Gateway and
Portal route, leaving the `rh-ai` Portal route on its OpenShift OAuth proxy.
The generated Portal users are `grid_admin` and `grid_non_admin` from the
bundled `tenant-a` realm. Their passwords are unique per run.

The test also creates a uniquely named ExternalModel, HTTPS inference
simulator, subscription, policy, and API key in the tenant workload namespace.
The simulator uses an OpenShift Service serving certificate. A temporary
Secret containing the OpenShift service CA lets the Gateway verify it. The
inference request uses the Portal's copied `/v1/chat/completions` URL with the
generated model name in the JSON body.

Cleanup revokes the test API key through the MaaS API, deletes only named test
resources, restores the original `AITenant` OIDC configuration, and removes
the Gateway CA Secret. It deletes a generated Keycloak namespace or, when a
pre-created namespace is used, only the run's Keycloak, PostgreSQL, and Route
resources. Revoked key records remain subject to MaaS retention policy. If
cleanup fails, the runner prints the temporary directory containing its
kubeconfig and recovery state.

If the Cypress process is interrupted and a stale state remains, find its state
file and recover it after confirming no test is still using that directory:

```bash
find "${TMPDIR:-/tmp}" -maxdepth 2 -name keycloak-state.json -print
```

Then set `STATE_DIR` to the stale file's containing directory and run:

```bash
STATE_FILE="$STATE_DIR/keycloak-state.json"
KUBECONFIG="$STATE_DIR/kubeconfig" \
MAAS_PORTAL_E2E_STATE_FILE="$STATE_FILE" \
MAAS_PORTAL_E2E_NAMESPACE="$(jq -r '.namespace' "$STATE_FILE")" \
MAAS_PORTAL_E2E_TENANT_NAME="$(jq -r '.tenantName' "$STATE_FILE")" \
MAAS_PORTAL_E2E_TENANT_NAMESPACE="$(jq -r '.tenantNamespace' "$STATE_FILE")" \
MAAS_PORTAL_E2E_KEYCLOAK_NAME="$(jq -r '.keycloakName' "$STATE_FILE")" \
MAAS_PORTAL_E2E_OIDC_CLIENT_SECRET_NAME="$(jq -r '.clientSecretName' "$STATE_FILE")" \
bash scripts/maas-portal-shared-environment.sh cleanup
```

The dedicated-cluster requirement also protects OIDC-token API calls through
the default MaaS Gateway, as described above. The spec remains in
`non-ci-specs.json` until the complete run is verified on representative
clusters. Do not commit live tokens or credentials.

## Shared E2E model

Set `SHARED_E2E_MODEL_FIXTURE: qwen35-08b` in the test variables for a run that
should provision the shared model. Set `CY_TEST_CONFIG` to the runner’s writable
test variables file and log `oc` in to the cluster specified by `OCP_API_URL` in
that file. The default MaaS gateway and KServe must already be available. The
Qwen fixture uses the pinned amd64 BF16 vLLM CPU image. Set
`MAAS_SUBSCRIPTION_NAMESPACE` if the MaaS API uses a governance namespace other
than `models-as-a-service`.

Run setup once before starting any Cypress processes. Run cleanup after they
finish, including when setup or a suite fails. Use the same run ID, cluster, and
`CY_TEST_CONFIG` path for both commands. Allocate a distinct run ID and test
variables file for each job attempt sharing a cluster.

```bash
node --import tsx scripts/shared-e2e-model.ts setup "$RUN_ID"
node --import tsx scripts/shared-e2e-model.ts cleanup "$RUN_ID"
```

Setup saves the fixture name, cluster API origin, and MaaS governance namespace
in a private run-state file alongside `CY_TEST_CONFIG` before creating resources.
Cleanup can proceed if the test variables are missing or invalid. It checks the
current OpenShift login against the original cluster and verifies run ownership
before deleting resources. It keeps the model namespace until governance deletion
succeeds, and it retains the run marker if clearing a published descriptor fails.

Jenkins captures `OCP_API_URL` before setup and passes it to both commands as
`SHARED_E2E_MODEL_CLUSTER_URL`. If the run-state file is lost, supply the
original cluster API URL in that variable to recover cleanup. The runner checks
for the owned model namespace before querying any MaaS resources and uses that
namespace's label to recover the original governance namespace. Use the same run
ID and `CY_TEST_CONFIG` path, and keep `oc` logged in to that cluster.
If cleanup fails, keep the workspace and retry with those values.

Setup creates a run-owned namespace, waits for a real chat completion, and
provisions a MaaS policy and subscription for `OCP_ADMIN_USER.USERNAME`. It writes
the model name, namespace, internal HTTPS service endpoint, and MaaS alias and
subscription name into `SHARED_E2E_MODEL`. The MaaS API-key smoke case uses that
subscription and owns the lifecycle of its test key. The Gen AI MaaS test uses
the same subscription in an on-cluster Playground. It verifies a tool call
against a read-only MCP server in the test's own project. Direct service
consumers need network access to the workload service and trust for its TLS
certificate.
