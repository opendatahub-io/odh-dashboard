# Dashboard Operator Real-Cluster E2E Framework

This package provides shared helpers for dashboard-operator tests that require a
running Kubernetes or OpenShift cluster. It complements the envtest suite in
`internal/controller`; it does not replace it.

The Dashboard API is cluster-scoped and permits only the `default-dashboard`
instance. The early-gate smoke profile uses that installed singleton in
`existing` fixture mode and never deletes or replaces it. Suites that mutate
the Dashboard require the explicit `managed` fixture mode and an isolated
cluster.

## Prerequisites

- A cluster with dashboard-operator and the Dashboard CRD installed.
- For platform-contract conformance, the dashboard-operator validating webhook
  must be enabled with valid TLS, a populated CA bundle, and ready Service
  endpoints.
- For `existing` fixture mode, an installed `default-dashboard` with
  `managementState: Managed` and a populated `status.url`.
- For `managed` fixture mode, the platform controller that normally creates
  `default-dashboard` scaled down and no existing singleton. The create helper
  refuses to adopt or modify an existing Dashboard.
- A dedicated, existing applications namespace configured on the
  dashboard-operator for namespaced operand resources.
- A kubeconfig stored in one file with a bearer token accepted by the Gateway.
- A configured Gateway whose externally reachable hostname is known.
- An admitted `model-catalog` HTTPRoute in the applications namespace, backed
  by an enabled Model Catalog operand, for gateway sub-path conformance checks.
- RHOAI runs need the MaaS and GenAI modules and enough cluster capacity to
  deploy the MaaS Portal for shared-Gateway routing conformance checks.
- The MaaS Portal observability scenario on RHOAI requires a ready
  `redhat-ods-monitoring/data-science-perses` Service on port `8080`, the Perses
  operator and CRDs, and a Gateway bearer token authorized to read Perses
  dashboards. Its backing pods must satisfy the operator's
  [Perses service requirements](../../../docs/dashboard-operator.md#perses-service-requirements).
  The RHOAI ingress policy expects the applications namespace
  `redhat-ods-applications`. The cluster CNI must enforce NetworkPolicy.
  The test identity also needs to get the Perses Service and Endpoints in
  `redhat-ods-monitoring`.
- RBAC to get the test Namespace and Dashboard CRD; get, create, patch, and
  delete Dashboards; list, get, patch, and delete Deployments and Pods; get and
  list Services, PodDisruptionBudgets, HTTPRoutes, and Endpoints; get
  ServiceAccounts and NetworkPolicies; create, get, and delete ConfigMaps; get
  the `openshift-service-ca.crt` ConfigMap; create the `pods/portforward`
  subresource in the test namespace; and list ValidatingWebhookConfigurations.

The operator-chaos scenarios additionally require RBAC to get, list, and delete
controller Pods; get the controller Deployment; create, get, and delete
NetworkPolicies; create, get, update, and delete PodDisruptionBudgets in the
operator namespace; create the `pods/eviction` subresource; and patch operand
Deployments in the test namespace. The cluster CNI must enforce Kubernetes
NetworkPolicy.

Choose the fixture mode and set the inputs it requires:

```bash
export KUBECONFIG=/absolute/path/to/kubeconfig
# Use either namespace input. If both are set, they must match.
export TEST_NAMESPACE=dashboard-operator-e2e
# export E2E_TEST_APPLICATIONS_NAMESPACE=redhat-ods-applications

# make test-e2e defaults to managed; the compiled binary and image default to existing.
export E2E_FIXTURE_MODE=managed
# Required only in managed mode; existing mode falls back to Dashboard.status.url.
export TEST_GATEWAY_DOMAIN=dashboard.example.com
# Optional for gateways signed by a CA outside the host's system trust bundle:
export TEST_GATEWAY_CA_BUNDLE=/absolute/path/to/gateway-ca.pem
# Optional; otherwise inferred from the installed odh-dashboard/rhods-dashboard Service.
export TEST_PLATFORM=odh # or rhoai
export TEST_OPERATOR_DEPLOYMENT=dashboard-operator # optional; this is the default
```

The runner accepts `TEST_NAMESPACE` or the shift-left
`E2E_TEST_APPLICATIONS_NAMESPACE` value and rejects conflicting values. In `existing` mode,
`TEST_GATEWAY_DOMAIN` falls back to the hostname in `Dashboard.status.url` and
`TEST_PLATFORM` falls back to the installed `odh-dashboard` or
`rhods-dashboard` Service. Managed mode still requires
`TEST_GATEWAY_DOMAIN` because it is needed to create the fixture.

`TestMain` verifies connectivity, the applications namespace, the Dashboard
CRD, and its served API version. In the default `existing` mode it loads the
installed singleton and records its UID without changing it. In `managed` mode
it creates one E2E-owned singleton, waits for reconciliation, and deletes only
that exact UID after the run. Mutation helpers fail unless managed mode owns the
fixture. The framework verifies the installed CRD and operator; it never
installs them.

The contract scenario additionally requires `status.releases` to report
semantic versions for both `dashboard` and `platform`. Build the operator image
with a semantic `OPERATOR_VERSION` (the development default may be `unknown` or
a Git SHA), and configure the operator's `odh-dashboard-config` ConfigMap with
a semantic `platformVersion`. The test treats a missing webhook or version as a
failed deployment contract; it does not skip those assertions.

## Run Locally

From `dashboard-operator`:

```bash
make test-e2e
```

This local target explicitly selects `managed` fixture mode. Use only an
isolated cluster with no existing `default-dashboard`. Override
`E2E_FIXTURE_MODE=existing` only with a read-only `E2E_TEST_ARGS` selection.

Pass standard `go test` options through `E2E_TEST_ARGS`, including a selective
test run:

```bash
make test-e2e E2E_TEST_ARGS='-run TestE2E_BFFHealthchecks'
make test-e2e E2E_TEST_ARGS='-run ^TestE2E_MaaSPortalRoutingConformance$'
TEST_PLATFORM=rhoai make test-e2e E2E_TEST_ARGS='-run ^TestE2E_MaaSPortalObservabilitySurvivesCoreRemoval$'
```

### Verify an installed scoped Secret RBAC rollout

After deploying the scoped Dashboard Operator RBAC, run the opt-in authorization
check against the installed Dashboard in `existing` mode. Set
`TEST_SECRET_RBAC_UNRELATED_NAMESPACE` to an existing namespace outside its
configured targets. Set `TEST_NAMESPACE` to the applications namespace and
`TEST_OPERATOR_NAMESPACE` to the namespace of the operator Deployment. The
test defaults to `dashboard-operator`, the platform-managed Deployment name.
For standalone Helm or Kustomize with the default prefix, set
`TEST_OPERATOR_DEPLOYMENT=odh-dashboard-operator`. Use the actual Deployment
name for customized installs.

For release verification, set `TEST_SECRET_RBAC_EXPECT_TARGETS` to a
comma-separated list of the targets the rollout should configure. Supported
values are `notebooks` and `model-registry`. The check fails if the Dashboard
spec is missing any expected namespace. Leave the variable unset to check
whichever targets the Dashboard reports.

```bash
TEST_SECRET_RBAC_UNRELATED_NAMESPACE=default \
  TEST_SECRET_RBAC_EXPECT_TARGETS=notebooks,model-registry \
  TEST_OPERATOR_NAMESPACE=redhat-ods-applications \
  TEST_NAMESPACE=redhat-ods-applications \
  E2E_FIXTURE_MODE=existing \
  make test-e2e E2E_TEST_ARGS='-run ^TestE2E_DashboardOperatorSecretRBAC$'
```

The test identity needs permission to create SubjectAccessReviews. The check
reads the service account from the installed Deployment and verifies the
intended Secret verbs in the applications namespace and any configured
notebooks and model-registry namespaces. It checks for denied Secret access
in the unrelated namespace and at cluster scope. It uses authorization
reviews without reading Secret data or modifying cluster workloads. It
covers the Dashboard Operator service account. Module service accounts,
including notebooks and gen-ai, require separate verification.

Run the RHOAIENG-83658 cases, or one ticket story, with:

```bash
make test-e2e E2E_TEST_ARGS='-run TestE2EModule'
make test-e2e E2E_TEST_ARGS='-run TestE2EModuleLifecycle/TS2_06_override_wins_over_component'
```

The current Dashboard API no longer exposes `deploymentMode`, and the
controller no longer supports sidecar module deployment. The former TS5
sidecar-to-standalone cases are therefore represented by standalone resource,
legacy-sidecar cleanup, federation, and idempotency coverage. Restoring literal
mode-switch coverage requires a historical release test and is not claimed by
this suite.

Run only the platform-contract conformance scenario with:

```bash
make test-e2e E2E_TEST_ARGS='-run ^TestE2E_PlatformContractConformance$'
```

The equivalent direct command is:

```bash
go test -v -count=1 -tags=e2e -timeout=30m -run TestE2E_BFFHealthchecks \
  ./test/e2e/... -args -fixture-mode=managed
```

When invoking the compiled binary directly, pass fixture selection as a binary
flag:

```bash
./bin/e2e.test -test.v -fixture-mode=existing -test.run '^TestE2ESmoke_FrameworkPreflight$'
```

## Operator Chaos Scenarios

The destructive chaos suite executes the `pod-kill`, `network-partition`, and
`pdb-block` experiments from `chaos/experiments` against the deployed
dashboard-operator controller. It uses operator-chaos injectors inside this E2E
framework so each test can prove that its fault occurred, explicitly revert it,
and only then verify recovery. The scenarios run serially and must use an
isolated early-gate cluster.

Set an explicit safety opt-in and run the selective target:

```bash
export TEST_ENABLE_CHAOS=true
export TEST_OPERATOR_NAMESPACE=<namespace-containing-dashboard-operator>
# Optional when the installed controller uses a different name:
export TEST_OPERATOR_DEPLOYMENT=dashboard-operator

make test-e2e-chaos
```

When the compiled test binary does not run from a repository checkout, mount
the experiment directory and set `TEST_CHAOS_EXPERIMENT_DIR` to that absolute
path. CI should run the test through its Go-to-JUnit wrapper and retain the
captured pod UIDs, injected resource names, eviction result, and recovery logs.

The suite validates:

- controller pod replacement after a forced kill while operands remain healthy;
- managed-resource drift remaining unreconciled after the singleton controller
  is restarted under an active NetworkPolicy, followed by informer reconnection
  and drift repair after policy removal; and
- a real `policy/v1` eviction denied with HTTP 429 while the injected
  `maxUnavailable: 0` PDB is active.

Every reversible fault registers cleanup immediately. Cleanup uses a fresh
timeout context, calls both the injector cleanup and stateless revert paths, and
verifies that the injected NetworkPolicy or PDB is absent before proceeding.
The NetworkPolicy injector also stamps its resource with the experiment TTL.
If the test process is forcibly terminated, remove any NetworkPolicy or PDB
leftovers before retrying:

```bash
oc delete networkpolicy,poddisruptionbudget \
  -n "$TEST_OPERATOR_NAMESPACE" \
  -l app.kubernetes.io/managed-by=operator-chaos
```

## Compile and Run in a Container

Build the standalone test binary without connecting to a cluster:

```bash
make build-e2e
```

This produces `bin/e2e.test`. Copy that binary into a test image, mount a
kubeconfig, set the environment variables required by the selected suite, and
run it with standard testing flags:

```bash
./bin/e2e.test -test.v -fixture-mode=managed -test.run TestE2E_BFFHealthchecks
```

Embed small fixtures with `//go:embed`, or mount them at a path supplied by an
environment variable. Do not depend on paths that exist only on a developer's
machine.

## Containerized Execution (early-gate shiftleft runner)

The early-gate CI pipeline runs these tests on an ephemeral ROSA HCP cluster via
its "shiftleft" runner, which executes a **containerized** copy of the test
binary. `Dockerfile.e2e` (in `dashboard-operator/`) packages that image:

```bash
make e2e-image                       # docker build -f Dockerfile.e2e ..
make e2e-image E2E_IMG=quay.io/<you>/odh-dashboard-operator-e2e:dev
```

The image contains the compiled test binary plus pinned `gotestsum` and
`test2json` executables. It runs non-root, writes JUnit XML to
`/e2e/results/xunit_report.xml`, and preserves the test binary's exit status.
It contains no `oc`, `kubectl`, operator, or CRD installer. Run its safe default
smoke profile against an installed Dashboard by mounting a kubeconfig:

```bash
mkdir -p results
chmod 0770 results
docker run --rm \
  --user "$(id -u):$(id -g)" \
  -v "$KUBECONFIG:/kubeconfig:ro" -e KUBECONFIG=/kubeconfig \
  -e E2E_TEST_APPLICATIONS_NAMESPACE=redhat-ods-applications \
  -v "$PWD/results:/e2e/results" \
  quay.io/opendatahub/odh-dashboard-operator-e2e:odh-stable
```

The safe smoke selection is:

```text
-fixture-mode=existing -test.run=^TestE2ESmoke_
```

Lifecycle, optional-module, MaaS, and operator-chaos scenarios are deliberately
excluded. The operand checks require only the platform's core Dashboard
Deployment and Service, so intentionally disabled optional modules do not fail
the smoke profile. The image uses this selection as its fallback `CMD`; the
component registry should set it explicitly as the smoke quality gate.

### CI flow

- **PR image build** — `.tekton/odh-dashboard-operator-e2e-pull-request.yaml`
  builds `quay.io/opendatahub/odh-dashboard-operator-e2e` on **every** pull
  request targeting `main`, including PRs that leave the runner source
  untouched. This is deliberate: early-gate can then test any PR. It publishes
  both `pr-<N>` — the tag the shiftleft runner looks up — and
  `odh-pr-<commit-SHA>`. The runner picks up the `pr-<N>` test image
  automatically.
- **Stable image build** — `.tekton/odh-dashboard-operator-e2e-push.yaml`
  publishes the `odh-stable` tag on pushes to `main`, but only when an input to
  `Dockerfile.e2e` changes: `dashboard-operator/test/e2e/`, `api/`, `go.mod`,
  `go.sum`, `Dockerfile.e2e`, `Dockerfile.e2e.dockerignore`, or the PipelineRun
  itself. `odh-stable` is the fallback the runner uses when a PR has no `pr-<N>`
  tag.
- **Cluster + test run** — early-gate is opt-in per PR: nothing runs until a
  maintainer comments on the PR. The `*-pull-request.yaml` builds set
  `enable-early-gate-testing: "false"`, so they don't post `/early-gate-build`
  on every PR. The early-gate PipelineRuns use Pipelines as Code `on-comment`
  triggers (CEL is not evaluated for comment events):
    1. `/early-gate` (or `/early-gate-build`) triggers
       `.tekton/early-gate-ci-build.yaml`, which hands off to the
       odh-konflux-central `early-gate-component-pipeline.yaml`. It sets
       `enable-early-gate-testing: "true"`, so a green build chains the test run.
    2. `/early-gate-test` triggers `.tekton/early-gate-ci-test.yaml`, which hands
       off to the odh-konflux-central `early-gate-test-pipeline.yaml`. Use it to
       re-run the tests once a build has completed.

  Together these provision a ROSA HCP cluster via Jenkins and invoke shiftleft.
  The **component** pipeline (not the operator/OLM pipeline) is correct here
  because the dashboard-operator ships as a module via the platform operator/DSC
  rather than as its own OLM bundle.

### Shift-left contract

- The pipeline provides a single-file `KUBECONFIG` and
  `E2E_TEST_APPLICATIONS_NAMESPACE` for the provisioned cluster.
- Cluster RBAC (ServiceAccount + ClusterRole) covering the verbs listed under
  [Prerequisites](#prerequisites).
- The image works from `/e2e` and writes xUnit XML under `/e2e/results` for
  Jenkins collection and PR reporting.
- Component quality-gate arguments are appended to the image entrypoint.

### Jenkins handoff and packaged-image migration

Konflux registration of the `odh-dashboard-operator-e2e-ci` Component and its
`build-pipeline-odh-dashboard-operator-e2e-ci` ServiceAccount is complete
(RHAI-22609). Both image builds described above are enabled.

1. Configure `resources/configs/components-testing/components/dashboard-operator/main.yaml`
   in `ods/jenkins` with `metadata.earlyGateTestRunner: shiftleft`,
   `workingDir: /e2e`, `resultsDir: /e2e/results`, and the smoke arguments above
   under `qualityGatesMap.default`. The entry can initially compile the workspace
   source in a compatible toolchain image using `workspaceE2e`.
2. Verify that the Jenkins runner can pull both a published `pr-<N>` tag and
   `odh-stable` from `quay.io/opendatahub/odh-dashboard-operator-e2e`.
3. Set `image.url` to `quay.io/opendatahub/odh-dashboard-operator-e2e` and
   set `image.tag: odh-stable` in the same Jenkins registry entry. Jenkins uses
   this tag when the packaged `pr-<N>` image is unavailable.
   If the entry used workspace compilation, remove `workspaceE2e`, the
   toolchain-only `releaseTag`, and the interim runner hooks in the same change.

Cluster test execution requires ROSA HCP cluster-pool and Jenkins access.

## Authoring Scenarios

Files that connect to a cluster must use the `e2e` build tag. Pure helper logic
and its unit tests remain untagged so the ordinary unit-test target exercises
them. Reuse the shared helpers for:

- waiting for a Dashboard condition;
- waiting for an available Deployment;
- creating the singleton Dashboard atomically;
- deleting an E2E-owned Dashboard and waiting for its removal;
- waiting for ready Service Endpoints;
- discovering resources owned by the E2E-created Dashboard UID;
- waiting for an admitted Gateway API HTTPRoute;
- forwarding a local port to a ready Service pod;
- matching unstructured Kubernetes data with JQ expressions; and
- validating the Dashboard platform contract.

The create helper is available only in managed mode. It atomically creates the
singleton and fails if one already exists. Cleanup requires the API-assigned UID
and refuses to delete a different or unlabeled object. Existing mode never
registers singleton cleanup. Managed mode requires exclusive use of an isolated
cluster. If a terminated run leaves `default-dashboard` behind, verify that it
has `app.kubernetes.io/managed-by=dashboard-operator-e2e` before deleting it and
retrying; the runner intentionally never adopts an existing singleton.

Keep each scenario independent and runnable with `-run`. Tests must wait for
observable conditions instead of sleeping, clean up resources they own, and
avoid relying on execution order. Do not call `t.Parallel` in scenarios that
mutate the shared managed fixture.

The runtime image intentionally has no cluster CLI. For authoring or diagnostics,
run `oc` or `kubectl` on the host with the same mounted kubeconfig. The early-gate
target is OpenShift and requires its `openshift-service-ca.crt` ConfigMap; a
missing or malformed Service CA is a preflight failure, not a skipped check.

## Operand Health Scenarios

The package validates that all owned operand Deployments become available, all
owned Services publish ready endpoints, the Dashboard HTTPRoute is admitted and
externally reachable, each standalone BFF returns HTTP 200 from `/healthcheck`,
the `/catalog/` sibling HTTPRoute wins over the Dashboard catch-all and returns
a successful Model Catalog JSON response or a validated Model Catalog JSON
`401` response rather than Dashboard SPA HTML, redirects, or unrelated statuses,
the RHOAI MaaS Portal shares the hostname-less Gateway routing scope
without breaking the Dashboard root or Model Catalog path, and the core
PodDisruptionBudget selects ready Dashboard pods.

Portal routing checks pair the HTTPRoute with the built frontend: `/maas-portal`
normalizes to `/maas-portal/`, the root and deep links serve the portal bundle,
and its entry script loads from the new mount.
Use the [paired route and bundle rollout](../../../distributions/maas-portal/README.md#browser-path-rollout)
before running these checks.

The MaaS Portal observability scenario on RHOAI verifies authenticated
portal health and Perses dashboard-list requests before and after setting the
core dashboard to `Removed`. It waits for the core Deployment and HTTPRoute to disappear, then
requires HTTP 200 JSON containing the operator-provided `dashboard-1-model`
dashboard through `/maas-portal/perses/api/api/v1/dashboards`.
It also repeats the portal browser checks in both core states.
Auto-detection must leave `spec.observability` unset. Missing Perses prerequisites
fail this scenario; it skips only on ODH. Cleanup restores the original core,
portal, and observability settings and waits for core recovery.

The BFF checks use the HTTPS Service ports declared by the current module
registry (`8043`, `8143`, `8243`, `8343`, `8543`, `8643`, `8743`, and `8843`).
They port-forward to a ready backing pod through the Kubernetes API and verify
each certificate with the namespace's `openshift-service-ca.crt` bundle and the
Service DNS name. The external route uses the expected gateway domain and the
host's system trust bundle, augmented by `TEST_GATEWAY_CA_BUNDLE` when set.
