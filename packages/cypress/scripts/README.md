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

The Keycloak Operator must watch all namespaces because each run creates a new
`maas-e2e-*` namespace. The default Portal host must be available through a
Route named `maas-gateway-route` (or a Route named after the Gateway) in
`openshift-ingress`. A default LoadBalancer Gateway without such a Route is not
supported by this runner. Set `MAAS_PORTAL_E2E_GATEWAY_ROUTE_NAME` when the
cluster uses another Route name. The chosen Route host must serve the Portal
over HTTPS and be reachable from the test runner and Keycloak.

This spec replaces the default tenant's OIDC issuer for the duration of the
run. It must run only when `ENABLE_MAAS_PORTAL_E2E: true` is explicitly set in
`CY_TEST_CONFIG`, and only against a dedicated E2E cluster. Keep it out of
shared-cluster smoke runs even after removing its `@Maintain` quarantine tag.
Other MaaS/Portal specs must not run concurrently on the same cluster.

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
the temporary Keycloak namespace and Gateway CA Secret. Revoked key records
remain subject to MaaS retention policy. If cleanup fails, the runner prints
the temporary directory containing its kubeconfig and recovery state.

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
bash packages/cypress/scripts/maas-portal-shared-environment.sh cleanup
```

Run this spec only on a dedicated E2E cluster. It temporarily changes the
default tenant's issuer, so other MaaS and Portal tests must not run at the
same time. The spec remains in `non-ci-specs.json` until the complete run is
verified on representative clusters. Do not commit live tokens or credentials.
