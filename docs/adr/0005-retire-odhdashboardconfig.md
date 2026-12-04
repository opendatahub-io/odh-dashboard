---
title: "5. Retire OdhDashboardConfig and move dashboard settings to a resource the dashboard-operator manages"
status: Proposed
topics:
  - configuration
  - dashboard-operator
  - feature-flags
  - deprecation
---

# 5. Retire OdhDashboardConfig and move dashboard settings to a resource the dashboard-operator manages

Date: 2026-12-02

## Status

Proposed

To be reviewed at the architecture forum in early January 2027, before 3.8 planning. Tracked by RHAI-136342 (epic) and RHAI-136344 (this ADR). For dashboard configuration, it replaces the RHOAIENG-83693 note "operator config: env var injection, no new CRD fields".

## Context

`OdhDashboardConfig` (`opendatahub.io/v1alpha`, instance `odh-dashboard-config`) holds the dashboard's feature flags and a set of admin settings. No controller is behind it: nothing validates it beyond the OpenAPI schema, nothing reports status, and the dashboard-operator only sets the `disableTracking` default. It is v1alpha, but customers configure and patch it as if it were a stable API, so it has to be supported like one.

It has grown for about five years, and it shows:

- **84 feature flags** under `spec.dashboardConfig`, with no naming rule. 37 are negative (`disableX`), the rest positive (`genAiStudio`, `trainingJobs`). Flags that started as tech preview, development gates and permanent product switches sit side by side with nothing to tell them apart. The latest, `hideCommunityPluginsSettingsPage` (November 2026), is negative too.
- **Copies that drift.** The list is copied in the CRD, `k8s-core`, the frontend, the Fastify backend and Core BFF. The copies drifted until a CI check was added (RHAI-135863); when the CRD schema lags, a flag is pruned on write.
- **Dead and locked flags.** 5 flags exist only in the CRD and nothing reads them. Others are forced to one value by lockouts copied in both backends, or by the xKS overrides in Core BFF.
- **Areas with no flag.** Explore applications, learning resources, quick starts, workbenches and the hardware profiles page cannot be turned off. `plugin-core` carries TODOs for them.
- **16 other fields in 10 blocks.** Six of them are deprecated or ignored. Others duplicate a concept that already has a home elsewhere: MLflow's global namespaces also exist as a namespace label, the notebook namespace is already on the Dashboard CR, and the default storage class is already set from the Storage classes page.
- **No owner.** Nothing stops a team from adding a field, and changes to it do not need the dashboard platform team's approval.
- **Readers outside the dashboard.** opendatahub-operator reads it on every start to migrate container sizes and tolerations to hardware profiles, and its Auth service gives the dashboard admin group a Role on it.

How a flag turns into a visible area is decided in code, not in configuration. `SupportedAreasStateMap` in `frontend/src/concepts/areas/const.ts` combines flags, required DSC components, required capabilities, `reliantAreas` and custom conditions. Packages register their own areas. Distribution rules live in three more places: the `RHOAI` plugin flag and `isRHOAI` checks in the frontend, `applyXKSOverrides` in Core BFF, and the lockouts copied in Fastify and Core BFF.

The distributions are changing. The dashboard ships as OpenShift AI on OpenShift and as RHAII on xKS. The ODH distribution is being retired over 3.7 and 3.8, so from then on OpenShift AI is the only OpenShift distribution. `OdhDashboardConfig` exists only where the OpenShift AI / ODH operator installs it; RHAII has no such resource and works around it with overrides. RHAII is also a separate frontend build that bundles only the packages it ships (`distributions/rhaii/distribution.yaml`). The dashboard-operator now ships on every distribution and already reconciles the `Dashboard` CR (`components.platform.opendatahub.io`). opendatahub-operator also applies that CR, projecting fields from the DataScienceCluster (`components`, `gateway`, `maasPortal`, `managementState`, the namespace fields).

3.9 is an EUS release. Anything still fully supported in `OdhDashboardConfig` at 3.9 GA has to be supported for the whole EUS window. The deprecation has to be complete before then.

The direction was agreed with the dashboard architect on 2026-11-12: delete the CRD; move the feature flags whole; scrutinise every other field and drop it unless it earns its place; deprecation done by 3.9, removal in 3.10.

## Options

### Where the flags and the remaining settings live

Two options are viable; the others were ruled out early. **This is the decision point for the review:** the record recommends Option B, and the final choice is the dashboard architect's. Every other section holds with either option.

How the `Dashboard` CR lives today matters for the choice:

- **On OpenShift AI**, opendatahub-operator builds the CR from the DataScienceCluster on every reconcile (`BuildModuleCR`) and applies it with server-side apply. The fields it projects from the DSC are operator-owned: an admin change to them is reverted.
- **Module-owned fields are allowed, and already used.** The module CR can carry `spec` fields the platform does not set. Admins already set `spec.modules` (per-module overrides that undeploy a module), `observability`, `legacyRedirects` and `modelRegistryOCIBaseImage` there.
- **The CR's lifecycle follows the DSC.** The DSC owns the CR. Setting the dashboard and the MaaS Portal to `Removed` deletes the CR and the resources the module rendered (CRDs and namespaces are kept). While the MaaS Portal is `Managed`, the CR stays with `spec.managementState: Removed`. Deleting the CR by hand recreates it from the DSC on the next reconcile, without module-owned fields.
- **On xKS** the CR is not built from a DSC either, but it is still platform-owned: the platform's `rhai-on-xks-chart` creates `default-dashboard` from its values (post-install and post-upgrade hook) and deletes it on uninstall. Only a standalone development install (Helm or kustomize) has the admin create it. The distribution comes from the chart's distribution ConfigMap and is reported in `status.distribution`.
- Today `OdhDashboardConfig` survives `Removed` because it is unmanaged by design (`opendatahub.io/managed: "false"`): it is created once and the platform leaves it alone, so it is never cleaned up either.

#### Option A: the Dashboard CR

Add `spec.featureFlags` and typed settings blocks to the existing `Dashboard` CR, as module-owned fields.

- **For:** one resource for everything about the dashboard; status, conditions and a controller already exist; one less API to version; admins already know where it is. The platform allows module-owned fields and the CR already has some (`spec.modules`, `modelRegistryOCIBaseImage`), so there is precedent and no change in opendatahub-operator.
- **Against:** the CR already mixes owners for deployment fields, and around 80 UI flags would widen that. The fields projected from the DSC grow each release, so an admin field that later overlaps one is silently reverted. It mixes deployment configuration (images, namespaces, gateway) with UI behaviour. The CRD is the same everywhere, but each distribution creates the CR differently (built from the DSC, or outside it) and with different defaults, so the admin settings would follow each distribution's creation path.

#### Option B: a second CR managed by the dashboard-operator

One admin-owned resource for UI configuration. The dashboard-operator validates it and reports on it; the Dashboard CR keeps deployment and platform fields.

- **For:** one owner per field: admins and GitOps own the spec, and no operator applies it. The deployment API and the UI configuration version separately. The same resource on every distribution: the Dashboard CR is shared by Standard, xKS and the MaaS Portal, each with its own set of flags, and here only the defaults change per distribution. The `OdhDashboardConfig` migration lands on an empty resource.
- **Against:** one more CRD to own, version and document. Admins look in two places: the Dashboard CR for how the dashboard is deployed, the new resource for what it shows.

#### Ruled out

- **One CRD per feature or package.** Many small APIs to version and support, with no shared contract.
- **Fix `OdhDashboardConfig` in place** (promote to v1, add a controller). A new version could drop the legacy fields, but the API group and name stay tied to the distribution being retired, and nothing owns it.
- **The platform database (from 3.7)**, for configuration that outlives the dashboard. Configuration would stop being a declarative resource: no `oc` or GitOps, no schema validation, and a database with persistence to run on every distribution, xKS included. Persistence beyond the dashboard's own lifecycle is a separate discussion; this record does not need it.

**Recommendation: Option B.** Option A works, and the existing admin fields on the Dashboard CR prove it. Option B wins on four points: distributions (one API for Standard, xKS and the MaaS Portal, with only the defaults changing), UI configuration stays apart from deployment configuration, the admin API does not grow next to fields the DSC projection keeps adding, and GitOps manages one resource no operator applies, the same whichever way a distribution creates the `Dashboard` CR. Lifecycle does not decide it: with either option the configuration belongs to the dashboard install and is removed with it (Decision 6). If the review chooses Option A, the rest of this record still holds, with `spec.featureFlags` and the settings blocks as module-owned fields on the Dashboard CR.

### How to leave the old resource

1. **Read both sources for several releases**, with a precedence and a drift report. Rejected as the default: every reader carries two code paths until 3.10, and the answer to "which value is live" depends on precedence rules customers have to learn.
2. **Copy on upgrade, then read only the new resource**, with a rejection on writes to the old one. This is the chosen option. It follows the precedent of `groupsConfig`, which was made read-only and copied into the Auth CR on upgrade.

## Decision

### 1. The `OdhDashboardConfig` CRD is removed

| Release | State of `OdhDashboardConfig` |
|---|---|
| 3.7 GA | Unchanged for users. The flag inventory, the single schema with positive names, and the CI check that blocks new fields ship; areas get their `SupportedArea`. Release notes announce the planned deprecation. |
| 3.8 | Deprecated. The new resource ships with its readers. On upgrade its content is copied to the new resource, and every dashboard component reads only the new resource. Writes to the old resource are rejected with a message that names the new resource. |
| 3.9 (EUS) | Still read-only. Deprecation notices complete by 3.9 EA2. Last release that ships the CRD. |
| 3.10 | The CRD, its default instance and its RBAC are removed, in odh-dashboard and in opendatahub-operator (the hardware profile migration and the admin Role). |

The new CRD ships in 3.8 with its readers, not in 3.7 GA: a CRD nothing reads invites customers to write to it, and the forum (early January) leaves only a few weeks before the 3.7 GA freeze.

### 2. Dashboard configuration lives in one new, admin-owned resource

- A cluster-scoped singleton in a dashboard-owned API group (working name `DashboardSettings`; group and final names in open question 9). `OdhDashboardConfig` is namespaced; the new resource is cluster-scoped, like the Dashboard CR, because it configures the whole install.
- The dashboard-operator creates an empty instance if it is missing, validates it, and reports `Ready`, migration conditions and the effective configuration in its status. It writes the spec only once, for the copy on upgrade (section 7), with its own field manager and only into fields that are still unset, so it never overwrites an admin's value.
- **Spec is what people wrote; status is what is live.** The spec holds only overrides: an unset field means the default, and flags are tri-state (unset, `true`, `false`). The effective value of each field (schema default, then platform default, then override) is written to status and served by Core BFF (RHAI-135851). A default that changes in a later release reaches every cluster that did not override it, and GitOps never sees a field it did not write.
- **Writers.** Admins with `oc`, GitOps, and the Cluster settings page. Each writes with its own server-side apply field manager (the UI as `odh-dashboard`), so status and conflicts can say who set a value. The UI applies without force, so it never overwrites a field another manager owns: the conflict names that manager and the page shows who owns the field. GitOps tools that self-heal apply with force and take a field back; the docs say so.
- **Access.** Dashboard admins are a group, not cluster-admins. Today the Auth service gives them a namespaced Role on `odhdashboardconfigs`; for the new resource it grants the same group edit through its ClusterRole template in opendatahub-operator.
- It ships with the dashboard-operator, so it exists on every distribution: OpenShift AI on OpenShift and RHAII on xKS.
- The `Dashboard` CR keeps deployment and platform fields. No new admin settings are added to it.
- This is the only CRD for dashboard UI configuration. Packages do not add CRDs for their settings.

### 3. Feature flags are normalised, then moved whole

The move is also the chance to clean the flags up. Order of work:

1. **Inventory.** The field review (RHAI-136346) lists every flag with its owner, support level (product switch, tech preview, development gate), default and fate. The list below is the starting point.
2. **One schema.** Flags are defined once, in one schema that generates the CRD, the Go types and the TypeScript types (RHAI-135862). `spec.featureFlags` is a map whose allowed keys the schema generates as a CEL validation rule in the CRD, so the API server rejects an unknown flag from any client before it is stored, instead of pruning it. Each flag records its owner and support level, so the generated docs and the CI checks come from the same place.
3. **Positive names.** Every flag is named for the feature it turns on (`modelRegistry`, not `disableModelRegistry`; `communityPluginsSettings`, not `hideCommunityPluginsSettingsPage`), with `true` meaning visible. The migration maps each old name and inverts the value where needed.
4. **Move.** All flags that survive move to `spec.featureFlags` on the new resource. The operator's `disableTracking` default patch on `OdhDashboardConfig` goes away; the default lives in the schema.

**Flags that are not carried over** (to confirm with each owner in the field review):

| Flag | Why | Migration |
|---|---|---|
| `disableAcceleratorProfiles`, `disableHardwareProfiles`, `disableModelMesh`, `externalModels`, `maasAuthPolicies` | In the CRD only; nothing reads them | Dropped; a value set by an admin is reported in the migration condition |
| `mlflow` | Locked to `true` in both backends and `false` on xKS; the MLflow area is gated by its DSC component | Dropped |
| `disableFineTuning` | Locked to `true` in both backends; the feature is gone | Dropped |
| `disableLMEval` | Off by default; LMEvalJob is offboarded in 3.7 GA in favour of EvalHub (RHAISTRAT-3200) | Dropped once the offboarding lands |
| `disableKueue`, `disableProjectScoped` | Temporary development gates, on by default since they were added | Graduated (flag removed, feature on) or kept as development gates outside the API |
| `enablement`, `disableISVBadges`, `disableInfo` | Explore applications and ISV enablement, a legacy area whose future PM decides | Folded into the legacy-area flag for Explore (section 4) |

Development gates (`devTemporaryFeatureFlags` and `devFlags` today) are not part of the API: they stay in code and in the `x-odh-feature-flags` header. A tech preview flag carries its support level in the schema and is removed one release after its feature reaches GA.

### 4. Every area can be switched off

Each user-facing area gets a flag, so admins and later profiles (RHAI-135844) can hide it cleanly. Areas without one today:

| Area | Gate today | Flag on the new resource |
|---|---|---|
| Explore applications and ISV enablement | None (three flags tweak parts of it) | `exploreApplications` |
| Enabled applications | Only through `disableHome` | `enabledApplications` |
| Learning resources | None | `learningResources` |
| Quick starts drawer | None | `quickStarts` |
| Jupyter tile | `notebookController.enabled` | `jupyterTile` |
| App launcher | `disableAppLauncher`, read directly, not an area | `appLauncher` |
| Workbenches | DSC component only (TODO in `SupportedAreasStateMap`) | `workbenches` |
| Hardware profiles page | None (`disableHardwareProfiles` is dead) | `hardwareProfiles` |
| MLflow, data registry, TrustyAI | DSC component only | Reviewed with each owning team |

The work is split across the frontend and the backends, and lands with this ADR:

- **The new resource (this ADR):** each flag is defined in the schema, on by default, so nothing changes for users.
- **Frontend:** each area gets a `SupportedArea` wired to its flag; turning it off removes nav, routes and API calls.
- **Core BFF (RHAI-135856, phase 2 of RHAISTRAT-4446):** turning the flag off also removes the area's backend routes. In 3.8 each legacy area is ported to Core BFF or retired; PM decides per area.

In 3.7 GA the areas get their `SupportedArea` and are tested on and off with the header overrides; the flags become settable on the new resource in 3.8. They are not added to `OdhDashboardConfig`.

**Flags and module overrides.** `spec.modules.<name>.state: Disabled` on the Dashboard CR undeploys a module's backend (model registry, Gen AI, MLflow, MaaS, EvalHub). It stays there, as a deployment setting. A disabled module forces the flags of its areas off, reported in status; a flag set off hides the area and leaves the module deployed. Whether a flag should also undeploy its module is open question 8.

### 5. Every other field earns its place or is dropped

| Field in `OdhDashboardConfig` | Fate | Migration |
|---|---|---|
| `groupsConfig` | Dropped. Already ignored; groups live in the Auth CR | None |
| `notebookSizes` | Dropped. Replaced by hardware profiles | None: opendatahub-operator already migrates them to hardware profiles |
| `modelServerSizes` | Dropped. Replaced by hardware profiles; the built-in defaults stay in code | None: already migrated, as above |
| `notebookController.notebookTolerationSettings` | Dropped. Replaced by hardware profiles | None: already migrated, as above |
| `globalMLflowNamespaces` | Dropped. MLflow uses its namespace label as the single source | None; MLflow moves its readers before 3.9 |
| `notebookController.storageClassName` | Dropped. The default storage class is set on the StorageClass from the Storage classes page | Mark that StorageClass as the dashboard default if no default is set |
| `notebookController.notebookNamespace` | Dropped. Already `spec.notebooksNamespace` on the Dashboard CR | None |
| `notebookController.enabled` | Becomes the `jupyterTile` flag | Copied to the flag |
| `templateDisablement` | Becomes the `opendatahub.io/disabled` annotation on each serving runtime template, as for hardware profiles and connection types | Annotation set on each listed template |
| `templateOrder`, `hardwareProfileOrder` | Kept as ordered lists on the new resource: an order is a view across many resources | Copied |
| `notebookController.pvcSize` | Kept as a typed admin setting (Cluster settings) | Copied |
| `modelServing.deploymentStrategy`, `modelServing.isLLMdDefault` | Kept as typed admin settings (Cluster settings) | Copied |
| `genAiStudioConfig.aiAssetCustomEndpoints` | Kept as a typed setting unless Gen AI Studio moves it to its own configuration before 3.8 | Copied |

On the `Dashboard` CR, `spec.modelRegistryOCIBaseImage` is an admin setting on a resource opendatahub-operator applies. It follows the field contract below and moves to the new resource; the copy on upgrade takes its value from the Dashboard CR when it is set (open question 6).

### 6. One mechanism for every distribution

Each distribution creates its `Dashboard` CR differently, but the configuration works the same on all of them. This record provides that mechanism: one resource, one schema, and defaults per platform.

**The mechanism:**

- The new resource and its schema are the same on every distribution. What differs per distribution is the defaults, not the API.
- Each flag in the schema declares the platforms it supports, for example a flag that needs OpenShift APIs (image streams, console links, routes). On a platform that lacks them, the flag is off and cannot be turned on: the operator rejects the value and says why in status.
- The per-distribution rules that live in code today (`applyXKSOverrides` in Core BFF, the lockouts copied in Fastify and Core BFF, the `isRHOAI` checks in the frontend) become one platform default set per distribution, applied by the dashboard-operator. The operator reads the distribution from the chart's distribution ConfigMap (`distribution.name`, or the platform-type annotation opendatahub-operator sets), as it does today for `status.distribution`. RHAI-135851 builds the resolved configuration; this record requires that the rules live in one place.
- **Two layers.** A distribution is first a build: RHAII bundles only the packages it ships. Flags switch what is in the build. Each flag in the schema names its package; a flag whose package is not in the build is reported unavailable in status, not as an error.
- Names in the new API do not depend on the distribution.

**Implementation per distribution:**

| | OpenShift AI | RHAII on xKS | Standalone (Helm or kustomize, development) |
|---|---|---|---|
| `Dashboard` CR | Built from the DSC by opendatahub-operator | Created by the platform's xKS chart from its values | Created by the admin |
| New resource | Created empty by the dashboard-operator | Same; the chart can ship overrides | Same |
| Build | The OpenShift AI frontend | The RHAII build (KServe and llm-d serving) | Either |
| Platform defaults | OpenShift AI | xKS: the flags that need OpenShift are off | From the distribution ConfigMap |
| `OdhDashboardConfig` | Migrated in 3.8, read-only in 3.9, removed in 3.10 | Never existed; nothing to migrate | Not installed |
| Delivery | 3.7 GA: schema and inventory; 3.8: the resource, its defaults and every reader | 3.8: the xKS overrides move to the platform defaults and Core BFF reads the new resource | Follows OpenShift AI |

With the ODH distribution retired, the remaining `isRHOAI` branches and the `RHOAI` plugin flag become platform defaults or are removed.

**Lifecycle of the configuration.** The configuration belongs to the dashboard install. The new resource carries an owner reference to the `Dashboard` CR, so it is removed with it, on any distribution and with either option. The DSC (or the `Platform` CR on xKS) owns the Dashboard CR, so uninstalling removes the configuration too. Persistence is what GitOps gives, as for any Kubernetes object. The CRD itself stays: the platform skips CRDs when it cleans up a module.

| Event | `Dashboard` CR | New resource |
|---|---|---|
| Dashboard and MaaS Portal set to `Removed` in the DSC | Deleted | Deleted with it |
| Dashboard `Removed`, MaaS Portal still `Managed` | Kept, with `spec.managementState: Removed` | Kept |
| Dashboard set back to `Managed` | Rebuilt from the DSC | Recreated empty (defaults apply); GitOps reapplies custom values |
| Admin deletes the `Dashboard` CR | Rebuilt on the next reconcile | Deleted and recreated empty: overrides are lost unless GitOps reapplies them |
| Admin deletes the new resource | Unchanged | Recreated empty |

This differs from `OdhDashboardConfig`, which survives `Removed` today because it is unmanaged by design. The 3.8 release notes say so, next to the migration. Deleting the Dashboard CR is a common troubleshooting step, so the docs warn that it resets the configuration, and must-gather collects the resource.

### 7. Migration and coexistence in 3.8 and 3.9

**Single source of truth.** From the upgrade to 3.8, the new resource is the only configuration any dashboard component reads. `OdhDashboardConfig` is an input to a one-way copy, never read directly and never written back.

**On upgrade to 3.8** (or any upgrade from a release before 3.8, including straight to 3.9):

- The dashboard-operator copies into the new resource, once, the values in `odh-dashboard-config` that differ from the 3.7 defaults, applying sections 3 to 5: renamed and inverted flags, dropped fields, annotations set on templates. A value equal to the default is not copied, so it is not pinned: it follows the default in later releases. The migration condition lists these fields, and an admin who wants to keep one sets it on the new resource.
- It records the result on the new resource: a `LegacyConfigMigrated` condition, the fields copied, and the fields dropped with the reason.
- It annotates `odh-dashboard-config` with the deprecation and the name of the new resource, so `oc get` shows where the configuration went.
- The old resource is left untouched otherwise, so nothing is lost if the copy has to be redone.

**While both exist (3.8 and 3.9):**

| What a customer does | What happens |
|---|---|
| Edits the new resource | Applied. This is the supported path. |
| Edits `OdhDashboardConfig` (`oc`, console, GitOps) | Rejected by the ValidatingAdmissionPolicy, with a message that names the new resource and links the docs. |
| Syncs old manifests from GitOps | Rejected like any write, so the sync fails visibly; the docs show how to move the manifests to the new resource. |
| Changes a setting in the Cluster settings page | Written to the new resource. From 3.8 the UI no longer writes `OdhDashboardConfig`. |
| Upgrades from a release before 3.8, including straight to 3.9 | The copy runs first. It only reads the old resource, so the read-only rule never blocks it, and no configuration is lost. |
| Deletes `OdhDashboardConfig` | No effect on the new resource. The operator no longer recreates the default instance. |
| Reads `OdhDashboardConfig` to see what is live | Shows stale values. The deprecation annotation and the docs point to the new resource. |

**Read-only from 3.8:** the ValidatingAdmissionPolicy rejects create and update on `OdhDashboardConfig` with a message that names the new resource, except from the dashboard-operator service account, which annotates it; delete is still allowed so admins can clean up. There is no forward copy. The one-time copy runs on every upgrade from a release before 3.8, including straight to 3.9, before any component reads the new resource.

**Outside the dashboard:** opendatahub-operator reads `OdhDashboardConfig` on every start to migrate sizes and tolerations to hardware profiles, and grants admins a Role on it. Both are retired in opendatahub-operator before the CRD is removed in 3.10.

**APIs and tests:** `/api/config` keeps its response shape while readers move, so existing consumers and the Cypress intercepts keep working. The upgrade test (RHAI-135867) covers a customised `OdhDashboardConfig`, an upgrade straight from a release before 3.8 to 3.9, and rejected writes.

### 8. How customers are told

| When | Channel | Message |
|---|---|---|
| 3.7 GA | Release notes | `OdhDashboardConfig` is planned for deprecation in 3.8; no action needed yet |
| 3.8 | Release notes and docs | Deprecated. The new resource, the field and flag mapping (generated from the schema), and how to move GitOps manifests |
| 3.8 | The cluster | Writes to the old resource are rejected with a message that names the new resource; the migration condition lists what was copied and dropped |
| 3.8 | Support | A knowledge article with the mapping; must-gather collects both resources |
| 3.9 EA1, EA2 | Release notes | Last release that ships the CRD |
| 3.10 | Release notes | The CRD is removed |

### 9. Field contract and governance

- A field is added only with an owning team, a description, a default, and a reason it cannot live on the resource it configures (an annotation on that resource is preferred).
- A flag is added with an owner, a support level and a positive name. A tech preview flag names the release where it is reviewed.
- Fields are typed. No free-form maps beyond `spec.featureFlags`, whose keys come from the schema.
- The types, the schema and the CRD are under OWNERS for the dashboard platform team (RHAI-136347); global approvers cannot merge changes to them.
- From 3.7 GA a CI check blocks new fields and flags on `OdhDashboardConfig`; until then, OWNERS review does.

### Not decided here

These build on the new resource and get their own decisions:

- One resolved configuration served by Core BFF at `/api/v2/config`, with the platform defaults per distribution (RHAI-135851).
- Cluster status projected onto the Dashboard CR (RHAI-120029).
- Named flag sets, or profiles (RHAI-135844). Profiles select from the flags in the new resource.
- **Where area availability is computed.** Today `SupportedAreasStateMap` and the package extensions decide in the frontend how flags, DSC components, capabilities and `reliantAreas` combine. This ADR does not move that logic. The schema records which area each flag controls, so a later decision can have the operator resolve availability (flags, components, platform defaults) into the rendered configuration, and move each package's area definition next to its package.

## Consequences

**Positive:**

- The dashboard stops supporting a v1alpha API tied to a retired distribution before the 3.9 EUS would lock it in.
- One configuration resource and one mechanism on every distribution, with validation and status; a flag a platform cannot support is an error, not a broken page.
- Removing the dashboard removes its configuration, on every distribution, as Kubernetes users expect.
- Flags are defined once, with one naming rule, an owner and a support level, so the copies cannot drift and an unknown flag is an error instead of a silent no-op.
- The spec holds only what people set: a default that changes in a later release reaches every cluster that did not override it.
- 13 dead, locked or temporary flags leave the API or fold into another, and every user-facing area can be switched off.
- Admin settings shrink from 16 fields to 7, plus the OCI image field from the Dashboard CR, each with an owner.
- Per-distribution rules move out of two backends into one set of defaults.
- Profiles, flags that describe themselves (support level, owner) and generated docs become possible on the new resource.

**Negative:**

- One more CRD for the dashboard-operator to own and version.
- Admins and GitOps pipelines that manage `OdhDashboardConfig` must move to the new resource on the upgrade to 3.8, when writes to the old one start being rejected.
- Renamed flags make old manifests invalid for the new resource; the migration covers the cluster, but stored GitOps manifests need editing. Values set explicitly to their 3.7 default are not copied, so they follow later default changes unless set again on the new resource.
- During 3.8, `OdhDashboardConfig` can show values that are not live; the rejected writes, the annotation and the migration condition point to the new resource.
- Unlike `OdhDashboardConfig` today, the configuration does not survive the dashboard set to `Removed`; admins who need that keep it in GitOps. Deleting the Dashboard CR by hand also resets it.
- Every reader and writer of `OdhDashboardConfig` (Fastify, Core BFF, the frontend, the MLflow BFF, the dashboard-operator, model serving and hardware profile pages) changes in 3.8 (RHAI-135854), and opendatahub-operator retires its reads and Role before 3.10.

## Open questions

<!-- Remove this section once the forum review settles them. -->

1. Option A or Option B for the home of the flags and settings (the decision point for the review).
2. For the platform team: should the `Dashboard` CR follow DSCv3 (`standard` and `maasPortal`) instead of a root `managementState`? Outside this record, but it changes the lifecycle table.
3. For opendatahub-operator: when does the hardware profile migration stop reading `OdhDashboardConfig`? It has to happen before 3.10.
4. Can any supported upgrade path reach 3.9 EUS without going through 3.8? The one-time copy assumes it covers both.
5. Does Gen AI Studio keep `aiAssetCustomEndpoints` on the new resource, or move it to its own configuration before 3.8?
6. Should `spec.modelRegistryOCIBaseImage` move from the Dashboard CR to the new resource, or stay as a module setting there?
7. Which teams own the flags for MLflow, data registry and TrustyAI, and do those areas need a flag beyond their DSC component?
8. Should a flag set off also undeploy its module, or stay UI-only (section 4)?
9. Final API group, kind and version. `dashboard.opendatahub.io` also holds `OdhApplication` and `OdhDocument`, which retire with the legacy areas; `components.platform.opendatahub.io`, next to the Dashboard CR, is the alternative.
10. For the platform team: confirm that owning the new resource from the `Dashboard` CR is the expected pattern for module configuration, and that the CRD is kept when the module is removed.
11. Should the record also be filed with the ODH architecture ADRs for the forum, or linked from here only?
