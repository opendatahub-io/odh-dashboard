# MaaS Portal E2E runner

From `packages/cypress`, run the Portal spec with `pnpm run open:e2e` or:

```bash
pnpm exec cypress run -b chrome --spec cypress/tests/e2e/maasPortal/testMaaSPortal.cy.ts
```

The spec signs in through the Keycloak realm that the default
`AITenant/models-as-a-service` already uses, and does not change the `AITenant`.
[realms/README.md](realms/README.md) describes the realm and how a cluster is set
up for it.

It needs:

- `CY_TEST_CONFIG` with the usual test variables and `MAAS_PORTAL_KEYCLOAK`, as in
  [test-variables.yml.example](../test-variables.yml.example). Do not commit live
  tokens or credentials.
- Admin access to the cluster: `OCP_API_URL` and `OCP_ADMIN_USER` in that file, or
  `OC_SERVER` and `OCP_ADMIN_TOKEN` in the environment. The runner signs in with a
  temporary kubeconfig, and the test's MaaS resource commands use it too.
- `MAAS_PORTAL_E2E_TENANT_NAMESPACE` in the environment, only if the default
  `AITenant` is not in `ai-tenants`.

When it runs, is skipped or fails:

- The spec is skipped with a logged reason when the cluster has no default
  `AITenant`, or when Secret `maas-portal-e2e-oidc` is not in the tenant namespace
  and the tenant does not use our realm.
- It fails when only one of the two is there, or when the variables, the issuer,
  the tenant's conditions, its sign-in mode or its Portal URL are missing or wrong.
- It also fails without cluster access (API URL and admin credentials): it cannot
  tell whether the cluster is set up.
- Before the browser signs in, the runner checks the issuer and signs in once as
  the regular user, so a wrong client or password fails at the start.
- Calls to the issuer from Node check its certificate against the default roots.
  API-key cleanup also trusts the cluster's
  `openshift-config-managed/default-ingress-cert`. Browser traffic goes through
  Cypress, which does not check certificates.

The run creates a uniquely named ExternalModel, HTTPS inference simulator,
subscription, policy and API key in the tenant namespace. The simulator uses an
OpenShift Service serving certificate, and a temporary Secret with the OpenShift
service CA lets the Gateway verify it. The inference request uses the Portal's
copied `/v1/chat/completions` URL with the generated model name in the JSON body.

Cleanup revokes the API key through the MaaS API and deletes only the run's named
resources. Revoked key records remain subject to the MaaS retention policy.

If the run is killed, delete what is left by name. The names start with
`portal-e2e-` and contain the suffix of the run. In the tenant namespace: a
MaaSSubscription, MaaSAuthPolicy, MaaSModelRef, ExternalModel, ExternalProvider,
two Secrets, a Service, a Deployment and a ConfigMap. In the namespace of the
tenant's Gateway (`status.gatewayRef` of the `AITenant`): Secret
`portal-e2e-model-<suffix>-ca`. An API key can also stay active, and a
`maas-portal-e2e-*` directory with a kubeconfig can stay in the runner's temporary
directory.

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
