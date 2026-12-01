# MaaS Portal E2E runner

From `packages/cypress`, run the Portal spec with `pnpm run open:e2e` or:

```bash
pnpm exec cypress run -b chrome --spec cypress/tests/e2e/maasPortal/testMaaSPortal.cy.ts
```

Set `OCP_API_URL` and `OCP_ADMIN_USER` in `CY_TEST_CONFIG`, or provide
`OC_SERVER` and `OCP_ADMIN_TOKEN` in the environment. The runner signs in with
a temporary kubeconfig, so the current `oc` login is not reused. The target
cluster must already have a working MaaS Gateway, consumer Portal, default
`AITenant`, and Keycloak Operator.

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

Run this spec only on a dedicated E2E cluster. It temporarily changes the
default tenant's issuer, so other MaaS and Portal tests must not run at the
same time. The spec remains in `non-ci-specs.json` until the complete run is
verified on representative clusters. Do not commit live tokens or credentials.
