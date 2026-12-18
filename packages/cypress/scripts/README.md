# MaaS Portal E2E runner

From `packages/cypress`, run the Portal spec with `pnpm run open:e2e` or:

```bash
pnpm exec cypress run -b chrome --spec cypress/tests/e2e/maasPortal/testMaaSPortal.cy.ts
```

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

This spec replaces the default tenant's OIDC issuer for the duration of the
run. It must run only when `ENABLE_MAAS_PORTAL_E2E: true` is explicitly set in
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

The spec provisions a temporary Keycloak realm and switches the default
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

## Long-lived Keycloak (ensure mode)

`maas-portal-shared-environment.sh ensure` keeps one Keycloak per cluster and
points the default `AITenant` at it, instead of switching the tenant for one
run. It needs a logged-in `oc`, a pre-created namespace watched by a Keycloak
Operator in `MAAS_PORTAL_E2E_KEYCLOAK_NAMESPACE`, and the same Gateway and
tenant variables as setup mode. It prints the Portal URL on stdout, and one
line on stderr: `[MaaS Portal shared environment] ensure: no change`, or
`[MaaS Portal shared environment] ensure changed:` followed by the objects it
created or changed. A failed run prints
`[MaaS Portal shared environment] ensure changed before failing:` followed by
the objects it had created or changed, or nothing when it changed nothing. When
a command fails part way, that list can miss objects the command had already
created.

```bash
MAAS_PORTAL_E2E_KEYCLOAK_NAMESPACE=keycloak-operator \
bash scripts/maas-portal-shared-environment.sh ensure
```

Each run creates what is missing and adopts what exists. It never deletes
anything and never restores the tenant's previous OIDC configuration. A second
run on a ready cluster changes nothing and reports `ensure: no change`.

- **Guard.** Before any change, the run reads the tenant's issuer. It continues
  only when the issuer is empty or is its own,
  `https://maas-portal-e2e-keycloak.<cluster domain>/realms/tenant-a`. It exits
  non-zero for a `https://maas-e2e-kc-*` issuer (a setup-mode run is active or
  needs recovery) and for any other issuer. Just before it patches the tenant,
  the run reads the tenant again, repeats the guard on that read and sends the
  patch with that read's `resourceVersion`. If the tenant changed in between,
  the run fails with a message that the tenant changed during the run, and
  does not retry.
- **Portal URL.** The run reads the Portal URL from the tenant's
  `status.consumerPortal.url` (`https://<Gateway host>/maas-portal/`) and uses
  its origin for the client redirect URI and the MaaS API check. It does not
  read the `maas-gateway-route` Route, so `MAAS_PORTAL_E2E_GATEWAY_ROUTE_NAME`
  has no effect here. It fails before any change when that status field is
  missing.
- **Names.** Keycloak `maas-portal-e2e-keycloak`, PostgreSQL
  `maas-portal-e2e-keycloak-postgres`, and the users Secret
  `maas-portal-e2e-users` in the Keycloak namespace. The OIDC client Secret
  `maas-portal-e2e-oidc` is in the tenant workload namespace. The client ID is
  `portal-e2e-client`; `MAAS_PORTAL_E2E_OIDC_CLIENT_ID` has no effect here.
  The run refuses a Keycloak namespace whose name ends in a hyphen and five or
  more digits, because the dashboard e2e pipeline deletes such namespaces.
- **Users Secret.** `maas-portal-e2e-users` holds the keys `adminUsername`
  (`grid_admin`), `adminPassword`, `userUsername` (`grid_non_admin`) and
  `userPassword`. The passwords are generated once and kept. Read the
  credentials from this Secret.
- **Database.** PostgreSQL stores its data on a 1Gi `ReadWriteOnce`
  PersistentVolumeClaim, `maas-portal-e2e-keycloak-postgres-data`, on the
  cluster's default StorageClass. The Deployment uses the `Recreate` strategy.
  The run fails when the cluster has no default StorageClass. It also fails when
  the claim exists but its credentials Secret does not: it does not create a
  new database password for an existing claim and does not delete the claim.
- **One run at a time.** Run ensure once at a time per cluster. Secrets with
  generated values are created with `oc create`, so a concurrent run fails
  instead of overwriting them; there is no lock.
- **Realm.** A missing `tenant-a` realm is imported from
  `realms/tenant-a-realm.json`. An existing realm is adopted: the run corrects
  the Portal client's redirect URI when it differs. It tests each user's
  password from the users Secret with one token request and resets that
  password only when Keycloak answers `invalid_grant` with HTTP 400 (Keycloak
  26.6.0 and later) or 401 (earlier versions); one more token request for that
  user must then succeed. Any other answer fails the run. Not decided: changes
  to `tenant-a-realm.json` do not reach an adopted realm.
- **TLS.** The run never turns off certificate checks. It reads
  `openshift-config-managed/default-ingress-cert` and fails when that ConfigMap
  is empty or unreadable. When the bundle holds a self-signed CA (the operator's
  generated ingress CA), `curl` trusts the bundle. When that CA is missing from
  the DSCInitialization `spec.trustedCABundle.customCABundle`, the run adds it,
  keeping the CAs already there, and the same patch sets
  `spec.trustedCABundle.managementState` to `Managed`. The patch carries the
  `resourceVersion` of the DSCInitialization the run read; if it changed in
  between, the run fails without writing it, and a rerun is safe. When the CA
  is already there, the run does not change the DSCInitialization, whatever its
  `managementState`. Either way, the run waits for the auth proxy's
  `odh-trusted-ca-bundle` ConfigMap to hold the CA before pointing the tenant
  at Keycloak. On timeout, the error names the DSCInitialization, its
  `managementState`, whether `customCABundle` holds the CA, and whether the
  ConfigMap exists and has the `odh-ca-bundle.crt` key. When the bundle has no
  self-signed CA (a publicly signed ingress certificate), `curl` uses the
  system trust store and the DSCInitialization is not changed.
- **Costs.** Adding the CA to `customCABundle` puts the cluster's ingress CA
  into `odh-trusted-ca-bundle` in every non-reserved namespace, so every
  component and every other team's tests on that cluster trust it too. After a
  reinstall the field may not carry the CA, so ensure mode runs after every
  install and adds the CA only when missing; until it has run, the cluster runs
  without it.
- **Waits.** The CA wait and the check below each wait up to 600 seconds;
  `MAAS_PORTAL_E2E_WAIT_TIMEOUT_SECONDS` sets another limit in whole seconds,
  written without a leading zero (`0` checks once without waiting).
- **Check.** The run polls the API server until the tenant's `OIDCReady` and
  `ConsumerPortalProxyReady` conditions are `True` for the tenant's current
  generation, `status.consumerPortal.authMode` is `OIDC`,
  and the Gateway AuthPolicy (`maas-gateway-auth` for the default Gateway)
  carries the issuer and is `Accepted` and `Enforced` for its current
  generation. It then gets a `grid_non_admin` token and sends one
  `GET /maas-api/v1/models` request through the Gateway; anything but HTTP 200
  fails the run. A request that gets no HTTP answer fails with the curl exit
  code; for a TLS failure the message names the trust the run chose from
  `default-ingress-cert`, since the Gateway host may serve another certificate,
  for example through a passthrough Route. Only HTTP 401 or 403 points at the
  open question in RHAI-154680 on whether Gateway token validation trusts a
  private ingress CA.

### Known limits

- With the tenant spec unchanged, the checks can pass while the Portal auth
  proxy still restarts for a changed client Secret: ai-gateway-controller
  watches Secrets (rhoai-3.7 0291d3a, `pkg/consumerportal/reconciler.go:177`)
  and restarts the proxy through a credentials hash annotation
  (`pkg/consumerportal/credentials.go:43-45`).
- After ensure mode has run on a cluster, setup mode refuses to run there: it
  exits non-zero when the tenant uses the ensure-mode issuer, before it changes
  the tenant or creates Keycloak resources, and deletes a namespace it
  generated for the run.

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
