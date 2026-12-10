# Open Data Hub Dashboard Cypress e2e Tests

This guide provides instructions for setting up Cypress for end-to-end (e2e) testing in your local development environment and guidelines for contributing to the testing framework.

Note that the cypress runner here looks *identical*  to the mock runner; these are for the E2E tests only.


## Table of Contents
- [Contributing](#contributing)
- [Documentation](#documentation)
- [Prerequisites](#prerequisites)
- [Setting Up Cypress](#setting-up-cypress)
- [Running Tests](#running-tests)
- [Writing Tests](#writing-tests)
- [Contribution Guidelines](#contribution-guidelines)
- [Styling and Code Standards](#styling-and-code-standards)
- [Troubleshooting](#troubleshooting)

## Contributing

Individual contributions are welcome! To propose a new test for the Dashboard, please open a new test request [issue][issue].

Please also follow our general Dashboard [contributing guidelines][contributing guidelines].

## Documentation

Learn more about the Dashboard through our documentation:

* [Dev setup & Requirements][Dev setup & Requirements]
* [Dashboard documentation][Dashboard documentation]

## Prerequisites

Before you begin, ensure you have the following installed:

* **Node.js**: Version 22.18.0 or higher
* **pnpm**: Version 11.22.0 (the repository-pinned version)
* **Cypress**: This will be installed as part of the project setup

## Setting Up Cypress

1. **Clone the ODH Dashboard repository:**

   ```bash
   git clone https://github.com/opendatahub-io/odh-dashboard.git
   cd odh-dashboard
   ```

2. **Install Dependencies:**

   ```bash
   pnpm install
   ```

3. **Export the test variables file path:**

   The test variables are required for the tests to execute properly.  See the file 'test-variables.yml.example' in the packages/cypress directory (three directories up) for a 'fake' example of what this looks like.  Talk to Anthony Coughlin  or ask on the slack dashboard team channel to get the real credentials.

   ```bash
   export CY_TEST_CONFIG='PATH_TO_YOUR_TEST_VARIABLES'
   ```

   Example:

   ```bash
   export CY_TEST_CONFIG=./test-2-vars-ack.yaml
   ```

4. **Navigate to the frontend directory:**

   ```bash
   cd frontend
   ```

5. **Do the oc login to the cluster:**

   Log in to the cluster specified in the `OCP_API_URL` variable.

   ```bash
   oc login -u <username> -p <password> --server=<serverUrl>
   ``` 


6. **Run Cypress:**

   This command launches the Cypress Test Runner, where you can run your tests interactively.

   ```bash
   pnpm run cypress:open
   ```

## Running Tests

### MaaS Portal portal-only E2E prerequisites

By default the OpenShift-authenticated MaaS Portal LDAP-contributor spec
(`maasPortal/testMaaSPortalApiKeysLDAPUser.cy.ts`) is read-only: the Portal must
already be enabled, and the spec changes no cluster-wide state.

In both modes the spec deploys its model in a new project, so the MaaS gateway
must admit HTTPRoutes from that project. If the gateway listeners allow routes
only from namespaces listed by name, the model never becomes Ready and its route
reports `NotAllowedByListeners`. A lane needs gateway `allowedRoutes` that admit
the test projects, for example all namespaces or a selector on the label
`opendatahub.io/dashboard=true`, which the spec sets on its project.

Its portal-only mode requires a dedicated RHOAI 3.6/3.7
portal-only cluster lane. Set `ENABLE_MAAS_PORTAL_ONLY_E2E: true` only for that
lane. The test temporarily patches the DSC v3 Dashboard component to
`standard: Removed` and `maasPortal: Managed`, waits for the Dashboard and
deployment reconciliation, then restores the captured DSC state and waits for
the standard Dashboard to become available again.

The cluster must use an operator revision that preserves the portal-only
projection (see RHOAIENG-99044), have the MaaS Portal and model-serving
prerequisites installed, and provide the configured `TEST_USER_3` OpenShift
user. Do not enable this flag on a shared cluster; use the regular
`testMaaSPortal.cy.ts` spec for Keycloak portal coverage only on a dedicated
E2E cluster. That spec temporarily replaces the default tenant's OIDC issuer;
the default MaaS Gateway's AuthPolicy uses that issuer too, so OIDC-token API
calls through the Gateway are validated against the temporary Keycloak realm
while the test runs.
Portal-only mode also needs a dashboard-operator that reports
`status.observedGeneration` on the Dashboard resource (3.6 builds do).

### MaaS Portal CI selection and cluster readiness

`testMaaSPortal.cy.ts` and `testMaaSPortalOpenShift.cy.ts` use the existing
`@MaaSPortal` tag. MaaS package changes select both `@MaaSCI` and
`@MaaSPortal`; the planner groups them into one job so the dual-tagged Portal
tests run once. Portal distribution and Dashboard operator Portal changes
select `@MaaSPortal`. Unrelated E2E runs do not prepare or change the Portal.

The Cypress CI clusters are pre-provisioned. This repository does not contain
the persistent cluster provisioning configuration for `dash-e2e-int` or
`dash-e2e`, and the Cypress workflow does not install the ODH Operator or create
the DSC. When a plan includes `@MaaSPortal`, cluster selection checks the
primary candidate, sets only
`spec.components.dashboard.maasPortal.managementState: Managed` on its DSC v3
resource when necessary, and waits for the DSC and Dashboard operator to report
the MaaS Portal as available. If that candidate does not become ready, it
prepares and checks the fallback. The selected `Managed` state remains after
the run. The workflow sets `ENABLE_MAAS_PORTAL_E2E` and uses the selected
cluster's published Portal URL for these tests.

The flag alone is not enough: the spec changes the DSC only when the cluster
carries the lane marker, a ConfigMap named `maas-portal-only-e2e-lane` in the
applications namespace (`APPLICATIONS_NAMESPACE`). Create it once on the
dedicated cluster, without labels, and never on a shared cluster. On RHOAI the
applications namespace is `redhat-ods-applications`:

```bash
oc create configmap maas-portal-only-e2e-lane -n redhat-ods-applications
```

Run the spec from the `frontend` directory with `CY_TEST_CONFIG` set and `oc`
logged in to the cluster:

```bash
# Read-only: the Portal must already be enabled.
pnpm run cypress:run --spec "$PWD/../packages/cypress/cypress/tests/e2e/maasPortal/testMaaSPortalApiKeysLDAPUser.cy.ts"

# Portal-only lane: switch the DSC, run the journey, restore the DSC.
CYPRESS_ENABLE_MAAS_PORTAL_ONLY_E2E=true pnpm run cypress:run --spec "$PWD/../packages/cypress/cypress/tests/e2e/maasPortal/testMaaSPortalApiKeysLDAPUser.cy.ts"
```

A normal run restores the DSC to the state it captured, so a Portal that was
`Managed` before the run is `Managed` after it. The commands below are only for
a run that was killed before its `after` hook, which leaves the DSC portal-only
(`standard` `Removed`, `maasPortal` `Managed`). The log line `Captured DSC ...`
shows the state before the switch. Put each field back to what that line shows.

If it shows `dashboard.standard.managementState=Managed`, put the full Dashboard
back:

```bash
oc patch "$(oc get datasciencecluster -o name)" --type=merge \
  -p '{"spec":{"components":{"dashboard":{"standard":{"managementState":"Managed"}}}}}'
```

Leave `maasPortal` alone if the line shows it as `Managed`. Run one of these
only if it shows something else:

```bash
# The line shows "managementState":"Removed": turn the Portal off again.
oc patch "$(oc get datasciencecluster -o name)" --type=merge \
  -p '{"spec":{"components":{"dashboard":{"maasPortal":{"managementState":"Removed"}}}}}'

# The line shows dashboard.maasPortal=null: the field was not set, so remove it.
oc patch "$(oc get datasciencecluster -o name)" --type=merge \
  -p '{"spec":{"components":{"dashboard":{"maasPortal":null}}}}'
```

### Data Registry E2E cluster prerequisites

The Data Registry browser test runs against a live cluster. The cluster must have
the Data Registry services and a ready Feast operator installed, with the
`featurestores.feast.dev` CRD available. The test discovers the Data Registry namespace by the
`dataregistry.opendatahub.io/enabled=true` label applied by the Feast module operator, so its name
can vary.
It creates `FeatureStore/data-registry` in that namespace if it does not already
exist; the fixture sets `spec.feastProject` to `data_registry`. The test fixture
uses the `default` collection in its generated project, so that collection must
be available to new test projects.

The browse flow tests RHOAI Secret fallback. The Data Registry connections API
must return the generated RHOAI connection in `data`, which requires DCH to be
unconfigured or its connection-list lookup to hit a fallback-eligible failure.
A successful DCH list response, including an empty one, keeps RHOAI connections
as display metadata only and does not satisfy this test.

### AutoRAG E2E cluster prerequisites

All AutoRAG E2E suites that proceed beyond prerequisite gating, including simulator-backed
lifecycle coverage, run against a live cluster and require a ready Data Science Pipelines
installation with the managed
pipelines `documents-rag-optimization-pipeline` and `documents-indexing-pipeline`,
and each pipeline must have at least one usable version.

Those suites also require exactly one dashboard operator deployment to be discoverable
across the cluster and to expose a non-empty `RELATED_IMAGE_POSTGRESQL_16_IMAGE` value on
its manager container.
The temporary project-scoped PGVector database uses that operator-provided image;
a suite that reaches provisioning fails fast when the related image is unavailable.
Focused unit coverage for this OpenShift discovery helper is out of scope because the Cypress
package has no established unit-test pattern for `oc_commands` utilities; the live E2E path
provides the regression coverage.

AutoX provisioning also requires the standard OpenShift CA ConfigMaps
`openshift-config-managed/default-ingress-cert` (`ca-bundle.crt`) and
`<test-project>/openshift-service-ca.crt` (`service-ca.crt`). The `oc` identity used to run
the suite must be able to read both ConfigMaps, including the cluster-managed ingress ConfigMap.
These sources are required for the generated DSPA trust bundle; custom CA publication locations
are not used by this suite, and TLS verification remains enabled.

Completion/results coverage additionally requires all four live MaaS variables
in the Cypress test configuration: `MAAS_URL`, `MAAS_API_KEY`,
`MAAS_GENERATION_MODEL_ID`, and `MAAS_EMBEDDING_MODEL_ID`. `MAAS_URL` must be an
HTTPS service root, and both configured models must be present and ready. When
these values are absent, lifecycle coverage uses the simulator and the completion/results test
is skipped before project and PGVector provisioning. If MaaS is configured but its URL or models
are invalid or unready, setup fails fast instead of falling back to the simulator.

The AutoRAG fixture uses the configured S3 credentials and `BUCKET_2` from
`test-variables.yml`. The preflight checks that the bucket, region, credentials, and S3
connection/secret name are present. It resolves the effective endpoint from
`CYPRESS_DSPA_S3_ENDPOINT` when set, otherwise from the selected bucket endpoint, and requires
that endpoint to have a supported root-path URL shape; it does not authenticate to the bucket or
verify its permissions. For disconnected clusters, set `CYPRESS_DSPA_S3_ENDPOINT` to the
cluster-internal S3 endpoint. With usable MaaS but missing or structurally invalid S3
configuration, lifecycle coverage may still run, but completion/results coverage is skipped.
Operational S3 access failures with structurally valid configuration may fail during project or
run setup instead of being skipped.

The default AutoRAG completion timeout is 60 minutes and the cancellation timeout is 2 minutes.
Values are positive milliseconds. Override them with Cypress environment variables or the
`--env` option when the test environment requires different limits:

```bash
CYPRESS_AUTORAG_COMPLETION_TIMEOUT_MS=3600000 \
  CYPRESS_AUTORAG_CANCELLATION_TIMEOUT_MS=120000 \
  pnpm --filter odh-dashboard-frontend cypress:run -- --env grepTags="@AutoRAG"

pnpm --filter odh-dashboard-frontend cypress:run -- \
  --env AUTORAG_COMPLETION_TIMEOUT_MS=3600000,AUTORAG_CANCELLATION_TIMEOUT_MS=120000
```

### Data Connect Hub E2E cluster prerequisites

The Data Connect Hub browser suite requires the DCH backend to be installed and its `dch-rest-service` service to have at least one ready endpoint. The suite locates the service across namespaces, then creates a temporary dashboard project for the route and tab-content checks.

When the backend endpoint is unavailable, the backend-dependent tab-content assertions are skipped before project provisioning. Route and navigation checks still run because the DCH UI module is part of the dashboard under test.

### Run Tests in Interactive Mode

Use the Cypress Test Runner for an interactive GUI:

```bash
pnpm run cypress:open
```

### Run Tests Headlessly

Run tests from the command line:

```bash
pnpm run cypress:run --env grepTags="@<Test-Case-Tag>",skipTags="@<Flaky-Bug>" --browser chrome
```

**Examples:**

* Run Smoke Tests, skipping tests tagged with `Bug`:

  ```bash
  pnpm run cypress:run --env grepTags="@Smoke",skipTags="@Bug" --browser chrome
  ```

* Run Smoke Tests, skipping tests tagged with `Bug` or `ModelServing`:

  ```bash
  pnpm run cypress:run --env grepTags="@Smoke",skipTags="@Bug @Modelserving" --browser chrome
  ```

* Run Individual tests, in this example by test case ID `ODS-1234`:

  ```bash
  pnpm run cypress:run --env grepTags="@ODS-1234" --browser chrome
  ```

### Run Tests by Test Spec

Run tests by Test Spec from the command line:

**Examples:**

* Run Individual Test Spec:

  ```bash
  pnpm run cypress:run --spec "cypress/tests/e2e/<test-Name>.cy.ts" --browser chrome
  ```

* Run Multiple Test Specs:

  ```bash
  pnpm run cypress:run --spec "cypress/tests/e2e/<test-Name1>.ts,cypress/tests/e2e/<test-Name2>.cy.ts" --browser chrome
  ```

### Running Tests Concurrently

When running tests concurrently against the same cluster (e.g., in multiple terminals/prs), it's important to skip certain tests to prevent conflicts:

```bash
pnpm run cypress:run \
  --env grepTags="@Smoke" \
  --env skipTags="@Bug @Maintain @NonConcurrent" \
  --browser chrome
```

**Skip Tags Explanation:**
- `@Bug`: Skip tests that are currently failing due to product bugs
- `@Maintain`: Skip tests that require maintenance
- `@NonConcurrent`: Skip tests that cannot run concurrently (to prevent resource conflicts)

## Environment Variables

For comprehensive documentation of all Cypress environment variables, see the [Cypress Environment Variables section in the main testing documentation](/docs/testing.md#cypress-environment-variables).

## Writing Tests

e2e tests should focus on user journeys through the application, validating that features work as intended from the user's perspective.

e2e tests should not be overly broad or attempt to cover all functionalities in a single test, as this leads to complexity, flakiness, and maintenance challenges.

e2e tests should not replace lower-level testing methods, used in conjunction with these methods service specific and integration issues can be uncovered:
- Unit testing
- Mock testing


## Important Contribution Note

All created tests will be automatically added to the Nightly Test Execution on the e2e Cluster. The latest operator is deployed, and the Cypress e2e Tests are executed. The results are sent to the entire Dashboard team, and tasks are created to analyze failures. Flaky tests are quarantined; see the E2E Test Remediation workflow.

Ensure that all tests are thoroughly planned and executed following the guidelines below. If a test fails and cannot be reproduced manually or locally, it will be immediately quarantined, and a Critical Task will be created.

## Styling and Code Standards

Below are some general coding standards and advice when creating an e2e Test.

### Page Objects

Page Objects should be added to `packages/cypress/cypress/pages`.

### Hooks

Use `retryableBefore`. If using an `after` method, include `if (!wasSetupPerformed()) return;`. This ensures that test retries are supported for your test.

### Test Data

Test Data should be referenced from fixture files and loaded into the test in the hook (`retryableBefore`). Typically, testData is then assigned a type, and a custom function is created to assign values to a variable.

`retryableBefore` skips its callback when `IS_NON_ADMIN_RUN` is set, because it is meant for admin-only setup. If a test that runs in non-admin mode needs fixture data, load the fixture in a plain `before()` hook and keep only admin setup in `retryableBefore`.

#### Architecture-Specific Fixture Remapping (`FILEMAPPING`)

When running tests on non-x86 architectures (such as `s390x`), test fixtures and resource YAMLs can be automatically remapped using the `FILEMAPPING` configuration in `test-variables.yml`.

`loadYamlFixture` and helper loaders resolve paths through `FILEMAPPING` when running on an `s390x` cluster:

```yaml
FILEMAPPING:
  e2e/dataScienceProjects/testModelTokenAuth.yaml: e2e/dataScienceProjects/testModelTokenAuth.s390x.yaml
  e2e/dataScienceProjects/testDeployOCIModel.yaml: e2e/dataScienceProjects/testDeployOCIModel.s390x.yaml
  e2e/dataScienceProjects/testModelPvcDeployment.yaml: e2e/dataScienceProjects/testModelPvcDeployment.s390x.yaml
  resources/yaml/pvc-loader-pod.yaml: resources/yaml/pvc-loader-pod.s390x.yaml
  e2e/dataScienceProjects/testSingleModelAdminCreation.yaml: e2e/dataScienceProjects/testSingleModelAdminCreation.s390x.yaml
  e2e/hardwareProfiles/testModelServingTolerations.yaml: e2e/hardwareProfiles/testModelServingTolerations.s390x.yaml
  e2e/dataScienceProjects/testWorkbenchStorageClasses.yaml: e2e/dataScienceProjects/testWorkbenchStorageClasses.s390x.yaml
```

### Test IDs

It's recommended to use `testIDs` when referencing page objects. If an element does not have a `testID`, please add one:

```javascript
function findActions() {
  return cy.findByTestId('project-actions');
}
```

### Tags

Tests are parameterized using tags and applied to the 'it' block:

* `Smoke`: P1/2 Critical Priority Test Cases
* `Sanity`: P3 Normal Priority Test Cases
* `Tier1`: P4 Low Priority Test Cases
* `ODS-1234`: Test Case ID (if applicable)
* `Dashboard/NIM etc.`: High-Level Team
* `Workbenches/Pipelines etc.`: Functional Area
* `Destructive`: Tests that have the potential to break other tests (changing configuration etc.) 
* `Bug`: Tests that are currently failing due to a Product Bug
* `Maintain`: Tests that are currently failing and require maintenance
* `NonConcurrent`: Tests that cannot run concurrently (to prevent resource conflicts)

**Usage in tests:**
```javascript
it('test name', { tags: ['@Sanity', '@SanitySet1', '@ODS-1931', '@Dashboard', '@Workbenches'] }, () => {})
```

### CI Test Selection

The GitHub Actions E2E workflow always schedules added, modified, and renamed
Cypress specs explicitly in addition to the selected tag suites, regardless of
whether they have CI tags, functional tags only, or no tags. Changed-spec jobs
apply quarantine exclusions without requiring a match against the selected tags;
those specs are removed from tag-job spec lists in the same matrix to prevent
duplicate execution.
Changes to page objects, fixtures, utilities, commands, support hooks, and other
Cypress support code run their executable reverse-impact specs. Path impact is
defined by the ordered, versioned mappings in `scripts/cypress/e2e-path-impact.json`;
the first matching mapping wins. Patterns support exact paths plus `**`, `*`, and `?`. Package paths
derive `e2eCiTags`, module network policies derive tags from their owning module,
and frontend areas derive tags from `.github/frontend-ci-tags.json`. Turbo is not
used as the E2E selector. New packages are discovered from the pnpm workspace; their
`e2eCiTags` and matching tagged tests determine package-source selection.
Package-owned specs need a `cypress.e2e` pattern. No per-package workflow entry or
central tag allowlist is needed. A declared tag must resolve to executable tests;
packages without CI tags use the regression fallback.

Dashboard base and RHOAI network-policy changes run the Pipelines, Workbenches, and
Feature Store suites because those flows exercise dashboard egress to the pipeline
server, Thanos, and Feast. Small impact sets run as explicit specs; larger sets use
the narrowest available package CI tags. Deleting Cypress support code, or
encountering a broad impact set that cannot be mapped to package CI tags, falls back
to the canonical `@SmokeSet1`–`@SmokeSet5` and `@SanitySet1`–`@SanitySet5` tag
groups. Tag jobs pass the planner-resolved spec list to Cypress, so unrelated specs
are not loaded; the support-file registration filter still selects individual tests
inside those specs by tag.

Every selected tag must resolve to at least one executable test before the
workflow starts. A selection fails when a required spec cannot be scheduled or a
tag resolves to zero executable tests, including when its tests are statically
skipped. Result validation rejects a job if every reported test is skipped at
runtime. Added, modified, and renamed specs do not need a CI-selectable tag or
non-CI registration to run. The `@Bug`, `@Maintain`, and `@NonConcurrent`
exclusions still apply; a changed spec containing only quarantined tests must be
listed in `non-ci-specs.json` with an owner and reason. Empty or statically skipped
required specs still fail selection. Deleting or renaming a spec cannot
remove the only remaining executable coverage for one of its CI tags.

Reverse-impact selection recognizes workspace CI tags, the frontend CI tag map,
and the canonical Smoke/Sanity sets. Nested upstream mocked suites are indexed
with their TypeScript import aliases so a mock-only helper does not trigger
all-E2E fallback. This indexing does not register those suites in the central
Cypress runner. If imports reachable from E2E specs or their support are unresolved
or dynamic, shared-support selection fails rather than silently omitting possible
consumers. Diagnostics from separate mock-only projects do not invalidate the E2E
graph.

Historical selection regressions run through the existing orchestration check:
`node --test scripts/cypress/__tests__/e2e-historical-selection.test.js`.
They replay saved GitHub changed-file lists against the current planner and test
catalog; they verify scheduling without recreating historical application builds
or cluster state.

Every impactful path must match a mapping. The workflow uploads selection and
results summaries with actual jobs, selection reasons, planned executions, and
executed/failed/skipped counts. It rejects jobs with missing reports, no executed
tests, or a reported testcase total that differs from the plan.

Package tags and tags from dependent packages are additive to default dashboard
regression. Model Registry currently declares `@ModelRegistryCI` and `@ModelCatalogCI`,
so a Model Registry-only change runs both suites plus dashboard regression.
`skip_default` on a manual run removes the default job, not the package's own tags.

The **Cypress E2E CI selection for this PR** summary is limited to the CI tags and
specs selected for the PR under test, including default regression when enabled.
It is not a comprehensive test plan or full feature/release validation.
The report explains each CI job's reason, tags or explicit specs,
and planned executions, including why broad support changes need Smoke/Sanity
coverage and additional impacted specs. Counts may overlap across jobs. Build jobs
prepare application assets and do not execute tests.

Selected specs with unresolved test or suite tag expressions fail planning rather
than receive an unreliable test count. Use literal options or unmodified top-level object constants, and same-file tag
arrays or constants; imported tags, computed options, and option-object spreads need to be
made statically resolvable before those specs can run in CI.

### Test Contents

`cy.step` is used to explain the test behavior in a human-readable format:

```javascript
cy.step('Log into the application');
cy.visitWithLogin('/', HTPASSWD_CLUSTER_ADMIN_USER);
```

Common actions are performed within the test referencing page objects:

```javascript
createSpawnerPage.findSubmitButton().click();
createSpawnerPage.getDescriptionInput().type(editedTestDescription);
projectDetails.findSectionTab('permissions').should('not.exist');
```

Utility functions like `checkResources` are designed to simplify repetitive tasks and make tests cleaner and more reusable.

### Test Variables

Test variables mentioned above are created in the ODS-CI repo. We retrieve secrets from GitLab since these cannot be stored upstream.

New test variables should also be added to `packages/cypress/test-variables.yml.example`.

## Contribution Guidelines

Initially, please refer to the general ODH-Dashboard contribution guidelines, which explain processes such as linting required for individual contributions.

* **Branching Strategy:** Create a new branch for each feature or bug fix.

  ```bash
  git checkout -b feature/my-new-feature
  ```

* **Test the test:**
  * Execute the test locally against a PSI Cluster and/or the ODH-Nightly cluster
  * Execute the test headlessly, which imitates the execution in Jenkins
  * Future - test via Jenkins (TODO - Update this)

* **Submitting Changes:** Once your changes are ready, run the linter, commit them and push to your branch:

  ```bash
  pnpm run test:lint
  # Use `pnpm run test:fix` to apply automatic fixes
  git add .
  git commit -m "Add my new test"
  git push origin feature/my-new-feature
  ```

* **Creating a Pull Request:** Open a pull request against the main branch of the repository and provide a clear description of your changes.

## Troubleshooting

While running mocked tests after running the e2e tests, if your Cypress tests screen is still pointing to the live cluster when you are trying to run mocked tests (when it should point to localhost instead), you may have to unset the exported `CY_TEST_CONFIG` using:

```bash
unset CY_TEST_CONFIG
```

---

[Dev setup & Requirements]: ../../../../../docs/dev-setup.md
[Dashboard documentation]: ../../../../../docs/README.md
[contributing guidelines]: ../../../../../CONTRIBUTING.md
[issue]: https://github.com/opendatahub-io/odh-dashboard/issues/new/choose
