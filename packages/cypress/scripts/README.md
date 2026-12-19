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

`maas-portal-shared-environment.sh ensure` maintains a single Keycloak per cluster and
aims the default `AITenant` at it, rather than repointing the tenant for a single
run. Invoke it from `packages/cypress` via its entrypoint with `oc` authenticated to
the cluster and `CY_TEST_CONFIG` aimed at the test variables:

```bash
CY_TEST_CONFIG=/path/to/test-variables.yml \
node --import tsx scripts/maas-portal-keycloak-ensure.ts
```

The entrypoint loads the `MAAS_PORTAL_KEYCLOAK` block (see
`test-variables.yml.example`) and optional
`MAAS_PORTAL_E2E_KEYCLOAK_NAMESPACE` from `CY_TEST_CONFIG`, exports them as
`MAAS_PORTAL_KEYCLOAK_CLIENT_SECRET`,
`MAAS_PORTAL_ADMIN_USER_USERNAME`, `MAAS_PORTAL_ADMIN_USER_PASSWORD`,
`MAAS_PORTAL_USER_USERNAME`, `MAAS_PORTAL_USER_PASSWORD`, and
`MAAS_PORTAL_KEYCLOAK_OTHER_USERS_PASSWORD`, and returns the script's
exit code. It never performs login and never echoes credentials. The script stops
before touching the cluster if any of those variables is empty. It accepts the
same Gateway and tenant variables as setup mode.

Stdout carries the Portal URL; stderr gets one line:
`[MaaS Portal shared environment] ensure: no change`, or
`[MaaS Portal shared environment] ensure changed:` plus the objects it
created or updated. On failure you may see
`[MaaS Portal shared environment] ensure changed before failing:` plus
objects touched before the error, or nothing if nothing changed. When a step fails mid-way, that list may omit objects already
created by that step.

Each invocation fills gaps and refreshes resources it owns. It does not remove
resources or roll back the tenant's prior OIDC configuration. A follow-up run on an already-ready cluster is a no-op: no restarts and
`ensure: no change`.

### What it follows

Ensure mode walks through the models-as-a-service Keycloak guide
(`docs/samples/install/keycloak/README.md`), `scripts/setup-keycloak.sh` (SK)
and `docs/samples/install/keycloak/test-realms/apply-test-realms.sh` (AP) at
`opendatahub-io/models-as-a-service` commit
`129dd820801f130fa8ee22656f2e2c634d232b6a` directly, step by step; it does
not shell out to those scripts. Each object is taken from them, and the script notes
which line it came from:

- Namespace `keycloak-system` (SK:37); `MAAS_PORTAL_E2E_KEYCLOAK_NAMESPACE`
  overrides it. The namespace plus a Keycloak Operator that watches it must
  already be present; ensure mode does not create either (SK:54-96 does).
- Keycloak `maas-keycloak` (SK:38): `k8s.keycloak.org/v2alpha1`, labels
  `app: keycloak` and `purpose: maas-oidc`, one instance, host
  `keycloak.<cluster domain>`, `hostname.strict: false`,
  `proxy.headers: xforwarded` and `http.httpEnabled: true` (SK:145, SK:176-197).
- ConfigMap `keycloak-test-realms` with `tenant-a-realm.json` and
  `tenant-b-realm.json` (AP:49-66), mounted at `/opt/keycloak/data/import` and
  imported with `start --import-realm` through the CR's
  `spec.unsupported.podTemplate` (AP:81-115). The realm files are pinned
  copies in `realms/test-realms/`.
- Tenant issuer `https://keycloak.<cluster domain>/realms/tenant-a`, client
  `maas-consumer-portal`, and its secret through `clientSecretRef`
  (`docs/content/advanced-administration/external-oidc.md:39`).

Where it diverges, and why:

- **PostgreSQL.** SK omits database configuration for Keycloak. Ensure mode supplies
  `spec.db` backed by PostgreSQL on a claim (see Database below), so realms,
  signing keys, and sessions survive pod replacement.
- **Test credentials.** Prior to import, realm passwords and the client secret
  are taken from `MAAS_PORTAL_KEYCLOAK` rather than the published defaults: the
  user named by `ADMIN_USER.USERNAME` receives `ADMIN_USER.PASSWORD`, the
  user named by `USER.USERNAME` receives `USER.PASSWORD`, and all remaining users in
  both realms receive `OTHER_USERS_PASSWORD`. Both named users must appear in
  `tenant-a`. Client `maas-consumer-portal` gets `CLIENT_SECRET`,
  `<Portal origin>/oauth2/callback` as its sole redirect URI and the Portal
  origin as its sole web origin (external-oidc.md:39), not `*`. Apart from
  the access token lifetime below, no other realm fields change.
- **Access token lifetime.** The pinned `tenant-a` realm sets
  `accessTokenLifespan` to 60 seconds. Ensure mode sets it to 600 seconds in
  both realms, as setup mode's `render_realm` does
  (`maas-portal-shared-environment.sh:464`). The tenant leaves
  `spec.oidc.refreshInterval` unset, so the Portal auth proxy keeps its
  default of 4 minutes, and external-oidc.md:40 says that interval must be
  shorter than the identity provider's access token lifetime.
- **No HTTPRoute.** SK provisions HTTPRoute `keycloak-route` on
  `maas-default-gateway` (SK:241-272); ensure mode skips that. The ods-ci gateway
  listener accepts only host `maas.<cluster domain>` (ods-ci
  `ods_ci/tasks/Resources/Gateway/configure_maas_gateway.sh:53`), and with the
  route attached, gateway-wide `maas-gateway-auth` AuthPolicy would return 401 on Keycloak's discovery and token endpoints (models-as-a-service
  rhoai-3.7 78a4def,
  `maas-controller/pkg/controller/maas/maasauthpolicy_controller.go:520-522,
  936-1009`). The CR still has no `ingress` field, matching SK, so the Keycloak Operator
  provisions its default Ingress for the host, and OpenShift fronts it with an edge
  Route on the router using the default ingress certificate. Ensure mode adds
  no Route of its own.
- **Restart only on change.** AP restarts Keycloak every time (AP:123).
  Ensure mode restarts StatefulSet `maas-keycloak` only when the realm
  ConfigMap changed and the CR stayed the same; creating or updating the CR already triggers a roll. After changes it blocks on `oc rollout status` (AP:128).
- **Readiness with TLS checks.** AP polls both realms via `curl -sk`
  (AP:154-182). Ensure mode waits until the Keycloak CR reports `Ready`, then issues
  one token request per named user with certificate verification (see TLS below);
  any response other than HTTP 200 fails the run.

### Behaviour

- **Guard.** Up front the run inspects the tenant's issuer. It proceeds
  only if the issuer is empty or matches its target,
  `https://keycloak.<cluster domain>/realms/tenant-a`. It exits non-zero for a
  `https://maas-e2e-kc-*` issuer (setup mode is in progress or needs
  recovery) and for any other issuer. Immediately before patching the tenant,
  it re-reads the tenant, re-applies the guard on that snapshot, and submits the
  patch with that snapshot's `resourceVersion`. If the tenant moved in the meantime,
  the run aborts with a tenant-changed-during-run message and
  does not retry. Manual application of the models-as-a-service guide on
  the same cluster yields the same issuer, so issuer URL alone cannot distinguish
  that Keycloak from ensure mode's.
- **Keycloak ownership.** Ensure mode sets annotation
  `opendatahub.io/maas-portal-e2e: ensure` on Keycloak it creates. Immediately
  after the issuer guard, before mutating anything, the run aborts when Keycloak
  `maas-keycloak` already exists in the namespace without that annotation value, for
  example one created manually with SK.
- **Portal URL.** The run pulls the Portal URL from the tenant's
  `status.consumerPortal.url` (`https://<Gateway host>/maas-portal/`) and derives
  its origin for the client redirect URI and the MaaS API check. It does not
  consult the `maas-gateway-route` Route, so `MAAS_PORTAL_E2E_GATEWAY_ROUTE_NAME`
  does not apply here. It aborts before changes when that status field is
  absent.
- **Names.** Keycloak `maas-keycloak`, PostgreSQL `maas-keycloak-postgres`, and
  ConfigMap `keycloak-test-realms` live in the Keycloak namespace. OIDC client
  Secret `maas-portal-e2e-oidc` sits in the tenant workload namespace. Client
  ID remains `maas-consumer-portal`; `MAAS_PORTAL_E2E_OIDC_CLIENT_ID` does not apply
  here. The run rejects Keycloak namespace names ending in a hyphen plus
  five or more digits, because the dashboard e2e pipeline purges such
  namespaces.
- **Where the credentials are.** ConfigMap `keycloak-test-realms` stores rendered
  realms like AP's ConfigMap, including test passwords and
  the client secret in cleartext: anyone with ConfigMap read access in the
  Keycloak namespace can read them. The tenant client Secret stores the client
  secret. The script passes credentials to `jq` via environment variables and to
  `curl` and `oc` via files in a private temp directory, never on the
  command line, and never logs them.
- **Realm and passwords.** Keycloak imports a realm only when it is
  absent ("If a realm already exists in the server, the import operation is
  skipped", keycloak.org/server/importExport), and PostgreSQL retains it. Updated passwords or client secrets in `MAAS_PORTAL_KEYCLOAK` therefore
  update the ConfigMap and restart Keycloak without updating the live realm.
  Before mutating the tenant, the run validates both named users with one token
  request each. `invalid_grant` (HTTP 400, or 401 before Keycloak 26.6.0) produces
  a message that realm passwords disagree with the test
  configuration; a mismatched client secret surfaces as `unauthorized_client`.
  Ensure mode never changes passwords and never uses Keycloak admin APIs. To
  pick up new credentials, remove realm `tenant-a` manually (Admin Console) and
  restart StatefulSet `maas-keycloak`, or delete Keycloak `maas-keycloak`
  along with Deployment `maas-keycloak-postgres` and PersistentVolumeClaim
  `maas-keycloak-postgres-data`, then run ensure again. Deleting only
  Keycloak leaves the realm data in PostgreSQL.
- **Database.** PostgreSQL persists data on a 1Gi `ReadWriteOnce`
  PersistentVolumeClaim, `maas-keycloak-postgres-data`, using the cluster's
  default StorageClass. The Deployment follows the `Recreate` strategy. The run
  fails if the cluster lacks a default StorageClass. It also fails when the
  claim exists but its credentials Secret does not: it will not mint a new
  database password for an existing claim and will not delete the claim.
- **One run at a time.** Run ensure on a given cluster one process at a time. Secrets are
  created through `oc create`, so overlapping runs fail rather than clobber
  each other; there is no lock.
- **TLS.** The run always keeps certificate verification enabled. It loads
  `openshift-config-managed/default-ingress-cert` and fails when that ConfigMap
  is empty or unreadable. When the bundle includes a self-signed CA (the operator's
  generated ingress CA), `curl` trusts the bundle. When that CA is absent from
  DSCInitialization `spec.trustedCABundle.customCABundle`, the run appends it
  while preserving existing CAs, and the same patch sets
  `spec.trustedCABundle.managementState` to `Managed`. The patch includes the
  `resourceVersion` of the DSCInitialization the run read; if it changed in between,
  the run fails without applying the patch, and retrying is safe. When the CA
  is already present, the run leaves DSCInitialization unchanged regardless of
  `managementState`. In all cases it waits until the auth proxy's
  `odh-trusted-ca-bundle` ConfigMap contains the CA before repointing the tenant
  at Keycloak. On timeout, the error cites the DSCInitialization, its
  `managementState`, whether `customCABundle` contains the CA, and whether the
  ConfigMap exists with the `odh-ca-bundle.crt` key. When the bundle lacks a
  self-signed CA (publicly signed ingress certificate), `curl` uses the
  system trust store and DSCInitialization is untouched.
- **Costs.** Injecting the CA into `customCABundle` propagates the cluster ingress CA
  into `odh-trusted-ca-bundle` across every non-reserved namespace, so
  every component and every other team's jobs on that cluster trust it as well. After a
  reinstall the field may no longer include the CA, so ensure mode runs after every
  install and add the CA only when absent; until then the cluster operates
  without it.
- **Authorino.** With a private ingress CA, the Gateway's Authorino fetches the
  Keycloak issuer's OIDC configuration itself and trusts only CA files in its
  container. Before any change, the run requires an Authorino resource
  (`kuadrant-system/authorino` with Red Hat Connectivity Link) whose
  `spec.volumes` mounts ConfigMap `odh-trusted-ca-bundle` in a directory Go
  reads CA certificates from: one listed in the Authorino Deployment's
  `SSL_CERT_DIR`, or `/etc/ssl/certs` or `/etc/pki/tls/certs` when it is unset.
  Otherwise it fails and changes nothing, because the Gateway would answer
  HTTP 401. ods-ci sets this up during the RHOAI install when
  `INSTALL_KEYCLOAK_OPERATOR` is true (RHAI-155099); on another cluster with a
  private ingress CA, set it up the same way first. With a publicly signed
  ingress certificate the run does not look at Authorino.
- **Authorino restart.** When the run adds the CA to the DSCInitialization, it
  waits until `odh-trusted-ca-bundle` in Authorino's namespace holds the CA and
  then restarts the Authorino Deployment, because Go loads trusted roots once
  per process (odh-gitops `charts/rhai-on-openshift-chart/README.md`).
  Authorino serves every AuthPolicy on the cluster, so the restart briefly
  affects all of them. A run that adds no CA does not restart it.
- **Waits.** The CA wait and the check below each cap at 600 seconds;
  `MAAS_PORTAL_E2E_WAIT_TIMEOUT_SECONDS` supplies an alternate ceiling in whole seconds,
  formatted without a leading zero (`0` means a single check, no polling).
- **Check.** The run polls until the tenant's `OIDCReady` and
  `ConsumerPortalProxyReady` conditions are `True` for the current
  generation, `status.consumerPortal.authMode` reads `OIDC`,
  and the Gateway AuthPolicy (`maas-gateway-auth` for the default Gateway)
  lists the issuer and is `Accepted` and `Enforced` for its current
  generation. It then obtains a token for the user named by `USER.USERNAME` from
  client `maas-consumer-portal` and issues one `GET /maas-api/v1/models` call
  through the Gateway; any status other than HTTP 200 fails the run. Calls that receive
  no HTTP response report the curl exit code; TLS failures explain which trust anchor
  the run selected from `default-ingress-cert`, because the Gateway
  host might present a different certificate, e.g. via a passthrough Route.
  With a private ingress CA, HTTP 401 or 403 usually means that Authorino does
  not trust that CA (RHAI-155099); the script does not work around it.

### Known limits

- With an unchanged tenant spec, checks can succeed while the Portal auth
  proxy is still restarting after a client Secret change: ai-gateway-controller
  watches Secrets (rhoai-3.7 0291d3a, `pkg/consumerportal/reconciler.go:177`)
  and restarts the proxy via a credentials hash annotation
  (`pkg/consumerportal/credentials.go:43-45`).
- Once ensure mode has run on a cluster, setup mode refuses to start: it
  exits non-zero when the tenant already uses the ensure-mode issuer, before mutating
  the tenant or creating Keycloak resources, and still deletes a namespace it
  generated for that attempted run.
- The pinned realms keep their public `test-client` with redirect URI and web
  origin `*`. Ensure mode does not use that client.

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
