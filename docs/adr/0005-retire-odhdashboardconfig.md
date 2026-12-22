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
- **16 other fields in 10 blocks.** Six of them are deprecated or ignored. Others duplicate a concept that already has a home elsewhere: MLflow's global namespaces also exist as a namespace label, the notebook namespace is already on the DSC, and a default storage class is also set from the Storage classes page.
- **No owner.** Nothing stops a team from adding a field, and changes to it do not need the dashboard platform team's approval.
- **Readers outside the dashboard.** opendatahub-operator reads it on every start to migrate container sizes and tolerations to hardware profiles, and its Auth service gives the dashboard admin group a Role on it.

How a flag turns into a visible area is decided in code, not in configuration. `SupportedAreasStateMap` in `frontend/src/concepts/areas/const.ts` combines flags, required DSC components, required capabilities, `reliantAreas` and custom conditions. Packages register their own areas. Distribution rules live in three more places: the `RHOAI` plugin flag and `isRHOAI` checks in the frontend, `applyXKSOverrides` in Core BFF, and the lockouts copied in Fastify and Core BFF.

The distributions are changing. The dashboard ships as OpenShift AI on OpenShift and as RHAII on xKS. The ODH distribution is being retired over 3.7 and 3.8, so from then on OpenShift AI is the only OpenShift distribution. `OdhDashboardConfig` exists only where the OpenShift AI / ODH operator installs it; RHAII has no such resource and works around it with overrides. RHAII is also a separate frontend build that bundles only the packages it ships (`distributions/rhaii/distribution.yaml`). The dashboard-operator now ships on every distribution and already reconciles the `Dashboard` CR (`components.platform.opendatahub.io`). opendatahub-operator also applies that CR, projecting fields from the DataScienceCluster (`components`, `gateway`, `maasPortal`, `managementState`, the namespace fields).

3.9 is an EUS release. Anything still fully supported in `OdhDashboardConfig` at 3.9 GA has to be supported for the whole EUS window. The deprecation has to be complete before then.

The direction was agreed with the dashboard architect on 2026-11-12: delete the CRD; move the feature flags whole; scrutinise every other field and drop it unless it earns its place; deprecation done by 3.9, removal in 3.10.

## Options

### Where the flags and the remaining settings live

Two options are viable; the others were ruled out early. The record recommends Option B, and the final choice is the dashboard architect's. Every other section holds with either option.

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

- A cluster-scoped singleton in a dashboard-owned API group (working name `DashboardSettings`; group and final names in open question 8). `OdhDashboardConfig` is namespaced; the new resource is cluster-scoped, like the Dashboard CR, because it configures the whole install.
- The dashboard-operator creates an empty instance if it is missing, validates it, and reports `Ready`, migration conditions and the effective configuration in its status. It writes the spec only for the copy on upgrade, while the cutover is open (section 7), and never after. Every run of the copy sends the full set of copied fields, built from the source, without force: each one that is unset on the target or already owned by `odh-dashboard` (read from `managedFields`). A field another manager owns is left out, and a conflict makes it read the target and try again. The page stays read-only until the cutover ends, so during it a field owned by `odh-dashboard` can only come from an earlier run of the copy: running it again never drops a field or overwrites a page edit. The operator never writes defaults into the spec.
- **Spec is what people wrote; status is what is live.** The spec holds only overrides: an unset field means the default, and flags are tri-state (unset, `true`, `false`). The effective value of each field (schema default, then platform default, then override) is written to status and served by Core BFF (RHAI-135851). A default that changes in a later release reaches every cluster that did not override it, and GitOps never sees a field it did not write.
- **Writers.** Admins with `oc`, GitOps, and the Cluster settings page. Each writes with its own server-side apply field manager (the UI as `odh-dashboard`), so status and conflicts can say who set a value. The UI applies without force, so it never overwrites a field another manager owns: the conflict names that manager and the page shows who owns the field. GitOps tools that self-heal apply with force and take a field back; the docs say so. The UI applies every field it owns on each save, not only the one that changed, because server-side apply removes a field its manager stops sending.
- **Copied values belong to the page.** The copy on upgrade writes under the UI's field manager, `odh-dashboard`, not one of its own. Before 3.8 those values were set through the Cluster settings page or by hand, and after the copy the page can change any of them without a conflict. Server-side apply does not hand a field over on its own: an admin or GitOps that applies the same value becomes a co-owner with the page, and the field stays while either still sends it. To take a field away from the page with a different value they apply with force, which moves ownership; the page's next save then gets a conflict that names the new owner. The docs describe both. The upgrade test changes a copied value through Cluster settings right after the cutover, and takes one over with a forced apply.
- **Access.** The resource is cluster-scoped, so every grant is a ClusterRole, limited to the singleton by `resourceNames`.
  - **Reads.** Core BFF and Fastify read it with their service account: `get` and `watch`, in the dashboard-operator's manifests on OpenShift AI and in the RHAII bundle on xKS. The RHAII namespaced Role on `odhdashboardconfigs` cannot cover a cluster-scoped read, so the bundle gains a ClusterRole, and the bootstrap contract and its RBAC test change with it.
  - **Writes on OpenShift AI.** Dashboard admins are a group, not cluster-admins. Today the Auth service gives them a namespaced Role on `odhdashboardconfigs`; for the new resource it grants the same group `get` and `patch` through its ClusterRole template in opendatahub-operator.
  - **Writes on xKS.** Cluster settings writes run with the caller's credentials. The chart ships a ClusterRole for the resource and binds it to the admin group from its values.
  - **Who reaches Cluster settings.** Today the page and its routes first check `patch` on the `auths/auth` singleton, which an xKS admin with only the chart role does not have. From 3.8 they check `patch` on the settings singleton instead (a SelfSubjectAccessReview with `resourceAttributes.name` set to the singleton; `resourceNames` stays on the ClusterRole rule). On OpenShift AI the Auth admin group gets that same grant, so nothing changes there; on xKS the chart role is enough.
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
| `disableKueue`, `disableProjectScoped` | Temporary gates with different defaults in both backends: `disableKueue` is `true` (off unless an admin turns it on), `disableProjectScoped` is `false` (on unless an admin turns it off) | Kept with positive names and today's behaviour (`kueue` default off, `projectScoped` default on) while the features are gated; removed when they graduate. A value that differs from the default is copied inverted |
| `enablement`, `disableISVBadges`, `disableInfo` | Explore applications and ISV enablement, a legacy area whose future PM decides. Each one switches a part of it on its own | Kept as parts of the Explore area with positive names: `appEnablement` (the Enable button), `exploreInfo` (the details panel) and `isvBadges` (the badges on Explore and Enabled applications cards). `exploreApplications` switches the whole area; the copy carries each part over, inverted where needed |

Development gates (`devTemporaryFeatureFlags` and `devFlags` today) are not part of the API: they stay in code and in the `x-odh-feature-flags` header. A tech preview flag carries its support level in the schema and is removed one release after its feature reaches GA.

### 4. Every area can be switched off

Each user-facing area gets a flag, so admins and later profiles (RHAI-135844) can hide it cleanly. Areas without one today:

| Area | Gate today | Flag on the new resource |
|---|---|---|
| Explore applications and ISV enablement | None (three flags switch parts of it) | `exploreApplications`, with `appEnablement`, `exploreInfo` and `isvBadges` for its parts (section 3) |
| Enabled applications | None. With Home on it is `/applications/enabled`; with Home off it becomes `/` | `enabledApplications` |
| Learning resources | None | `learningResources` |
| Quick starts drawer | None | `quickStarts` |
| Jupyter tile | `notebookController.enabled` | `jupyterTile` |
| App launcher | `disableAppLauncher`, read directly, not an area | `appLauncher` |
| Workbenches | DSC component only (TODO in `SupportedAreasStateMap`) | `workbenches` |
| Hardware profiles page | None (`disableHardwareProfiles` is dead) | `hardwareProfiles` |
| MLflow, TrustyAI | DSC component only | Reviewed with each owning team |

Data registry already has a flag (`dataRegistry`) and moves like any other. When Home and Enabled applications are both off, `/` opens the first area in the navigation that is on and that the user can reach. If there is none, `/` shows an empty state that says so, with a link to Cluster settings for users who can open it. The area tests cover that case.

**What switching an area off does.** A flag is a product switch, not a security boundary: RBAC still decides what a user can reach. Switching an area off removes:

- in the frontend, its nav items, routes and API calls;
- in Core BFF, its own API routes, which return 404;
- the proxy to its module backend, when every area of that module is off.

The generic Kubernetes passthrough is not affected. The inventory (RHAI-136346) records, for each flag, the routes and proxies it closes.

The work is split across the frontend and the backends, and lands with this ADR:

- **The new resource (this ADR):** each flag is defined in the schema, on by default, so nothing changes for users.
- **Frontend:** each area gets a `SupportedArea` wired to its flag; turning it off removes nav, routes and API calls.
- **Core BFF (RHAI-135856, phase 2 of RHAISTRAT-4446):** turning the flag off also removes the area's backend routes. In 3.8 each legacy area is ported to Core BFF or retired; PM decides per area.

In 3.7 GA the areas get their `SupportedArea` and are tested on and off with the header overrides; the flags become settable on the new resource in 3.8. They are not added to `OdhDashboardConfig`.

**Flags and module overrides.** `spec.modules.<name>.state: Disabled` on the Dashboard CR undeploys a module's backend (model registry, Gen AI, MLflow, MaaS, EvalHub). It stays there, as a deployment setting. A disabled module forces the flags of its areas off, reported in status; a flag set off hides the area and leaves the module deployed. Whether a flag should also undeploy its module is open question 7.

### 5. Every other field earns its place or is dropped

| Field in `OdhDashboardConfig` | Fate | Migration |
|---|---|---|
| `groupsConfig` | Dropped. Already ignored; groups live in the Auth CR | None |
| `notebookSizes` | Dropped. Replaced by hardware profiles | None: opendatahub-operator already migrates them to hardware profiles |
| `modelServerSizes` | Dropped. Replaced by hardware profiles; the built-in defaults stay in code | None: already migrated, as above |
| `notebookController.notebookTolerationSettings` | Dropped. Replaced by hardware profiles | None: already migrated, as above |
| `globalMLflowNamespaces` | Dropped. The namespace label becomes the single source | Every namespace in the list gets the label before MLflow switches readers (below) |
| `notebookController.storageClassName` | Kept as a typed admin setting with today's precedence; deprecated in a later release, with notice (below) | Copied |
| `notebookController.notebookNamespace` | Dropped. Already on the DSC (`workbenches.workbenchNamespace`, echoed in its status), which is what Fastify reads | None |
| `notebookController.enabled` | Becomes the `jupyterTile` flag | Copied to the flag |
| `templateDisablement` | Becomes the `opendatahub.io/disabled` annotation on each serving runtime template, as for hardware profiles and connection types | Annotation set on each matching template (below) |
| `templateOrder`, `hardwareProfileOrder` | Kept as ordered lists on the new resource: an order is a view across many resources. `templateOrder` keeps serving runtime names, as today | Copied |
| `notebookController.pvcSize` | Kept as a typed admin setting (Cluster settings) | Copied |
| `modelServing.deploymentStrategy`, `modelServing.isLLMdDefault` | Kept as typed admin settings (Cluster settings) | Copied |
| `genAiStudioConfig.aiAssetCustomEndpoints` | Kept as a typed setting unless Gen AI Studio moves it to its own configuration before 3.8 | Copied |

**Compatibility rules for three fields:**

- **`globalMLflowNamespaces`.** The MLflow BFF reads this list to find global prompts, and the Cluster settings page writes both the list and the namespace label. Direct edits and partial failures can leave them out of step. The copy makes the label the single source, with the list as the truth at the time of the copy. Every namespace in the list gets the label. A namespace that has the label but is not in the list loses it, because today's writer updates the list first and treats a failed label removal as a warning, so a switch from one namespace to another can leave both labelled. Each removal is listed in the migration condition so an admin can put one back. A namespace that no longer exists is reported, and failures are retried and listed. The labels are set only after the cutover ends (section 7), when no pre-3.8 dashboard pod is left and the list is final. Today's writer labels a namespace before it updates the list: a 3.7 request in flight can add a label, then have its list update rejected by the policy, and the label step removes that label again since the copied list is the truth. This step has its own condition, `MLflowNamespacesLabelled`, and does not gate readiness: the 3.8 pods become ready after the first copy, so the rollout never waits on this step. Until it is `True`, the MLflow BFF reads the copied list from the new resource's status (rebuilt from the source if the resource is recreated, since the source is kept until this step is done), and the Cluster settings page shows the global namespaces as read-only; then the BFF switches to the label. The upgrade test moves a namespace in a 3.7 request during the cutover.
- **`templateDisablement`.** It stores the name of the serving runtime inside each template (`objects[0].metadata.name`), not the Template's own name. The copy looks up the Templates in the applications namespace whose first object has that name, and annotates those Templates. A name with no match is reported. Like the MLflow labels, the annotations are set only after the cutover ends, from the final list, so a runtime enabled by a late legacy write does not stay disabled. Until `TemplatesAnnotated` is `True`, readers use the copied list from the new resource's status.
- **`notebookController.storageClassName`.** Today Fastify uses it ahead of the class the user picks for a workbench's storage, and the default set from the Storage classes page only preselects a class. The two are not the same setting, so folding one into the other would change behaviour on upgrade. The field moves as a typed admin setting with the same precedence, and the copy carries it over as is. Deprecating it, in favour of the StorageClass default, is a later decision with its own notice and migration.

`spec.modelRegistryOCIBaseImage` stays on the `Dashboard` CR. The dashboard-operator uses it to configure the model registry upload Job, which is deployment configuration, so it does not move and the copy does not touch it.

**Branding (RHAISTRAT-3163) is not part of this resource.** The brand lives in the ConfigMap `dashboard-brand-default` in the applications namespace, which Core BFF reads and validates and the Settings > Branding page writes with the admin's own token ([branding design doc](https://github.com/opendatahub-io/odh-dashboard/pull/11070)). This is deliberate, and it stays that way after 3.8:

- A brand is mostly files (up to six logos and icons of 128 KiB each). They do not belong in a spec, and a free-form ConfigMap avoids CRD version conflicts if brands ever become per tenant.
- The migration in section 7 does not copy or touch it.
- If this resource ever needs to know about brands (for example, to say which brand a tenant uses), it references brand ConfigMaps by name and does not embed them.
- **Lifecycle differs on purpose.** The brand ConfigMap has no owner reference and survives removal of the dashboard or the portal, so a reinstall serves the same brand. The settings in this resource are reset when the Dashboard CR is deleted (section 6). A brand is customer identity that outlives one install; the settings are configuration of that install. The 3.8 release notes state both behaviours.
- Validation happens in Core BFF, when it reads the brand and when the page saves it, not in this resource's schema.

### 6. One mechanism for every distribution

Each distribution creates its `Dashboard` CR differently, but the configuration works the same on all of them. This record provides that mechanism: one resource, one schema, and defaults per platform.

**The mechanism:**

- The new resource and its schema are the same on every distribution. What differs per distribution is the defaults, not the API.
- Each flag in the schema declares the platforms it supports, for example a flag that needs OpenShift APIs (image streams, console links, routes). On a platform that lacks them, the flag is off and cannot be turned on: the operator rejects the value and says why in status.
- The per-distribution rules that live in code today (`applyXKSOverrides` in Core BFF, the lockouts copied in Fastify and Core BFF, the `isRHOAI` checks in the frontend) become one platform default set per distribution, applied by the dashboard-operator. The operator reads the distribution from the chart's distribution ConfigMap (`distribution.name`, or the platform-type annotation opendatahub-operator sets), as it does today for `status.distribution`. RHAI-135851 builds the resolved configuration; this record requires that the rules live in one place.
- **Two layers.** A distribution is first a build: RHAII bundles only the packages it ships. Flags switch what is in the build. Each flag in the schema names its package; a flag whose package is not in the build is reported unavailable in status, not as an error.
- Names in the new API do not depend on the distribution.
- **MaaS Portal.** The resource exists whenever the `Dashboard` CR does, including when only the MaaS Portal is `Managed`. In 3.8 the portal keeps its bundled flags and reads nothing from the resource. Any setting it needs later comes from the resource's status, with the same service-account read grant as Core BFF. Branding is not one of them: the portal reads the brand ConfigMap directly (section 5).

**Implementation per distribution:**

| | OpenShift AI | RHAII on xKS | Standalone (Helm or kustomize, development) |
|---|---|---|---|
| `Dashboard` CR | Built from the DSC by opendatahub-operator | Created by the platform's xKS chart from its values | Created by the admin |
| New resource | Created empty by the dashboard-operator | Same; the chart can ship overrides | Same |
| Build | The OpenShift AI frontend | The RHAII build (KServe and llm-d serving) | Either |
| Platform defaults | OpenShift AI | xKS: the flags that need OpenShift are off | From the distribution ConfigMap |
| `OdhDashboardConfig` | Migrated in 3.8, read-only in 3.9, removed in 3.10 | Never existed; nothing to migrate | Not installed |
| Delivery | 3.7 GA: schema and inventory; 3.8: the resource, its defaults and every reader | 3.8: the xKS overrides move to the platform defaults and Core BFF reads the new resource | Follows OpenShift AI |

With the ODH distribution retired, the remaining `isRHOAI` branches and the `RHOAI` plugin flag become platform defaults or are removed (RHAI-151858).

**Lifecycle of the configuration.** This is a decision, not a side effect: the configuration belongs to the dashboard install, and removing the install removes it. The new resource carries an owner reference to the `Dashboard` CR, so it is removed with it, on any distribution and with either option. The DSC (or the `Platform` CR on xKS) owns the Dashboard CR, so uninstalling removes the configuration too. Persistence is what GitOps gives, as for any Kubernetes object. The CRD itself stays: the platform skips CRDs when it cleans up a module.

| Event | `Dashboard` CR | New resource |
|---|---|---|
| Dashboard and MaaS Portal set to `Removed` in the DSC | Deleted | Deleted with it |
| Dashboard set back to `Managed` after that | Rebuilt from the DSC | Recreated empty (defaults apply); GitOps reapplies custom values |
| Dashboard `Removed`, MaaS Portal still `Managed` | Kept, with `spec.managementState: Removed` | Kept, values unchanged |
| Dashboard set back to `Managed` while the MaaS Portal kept the CR | Updated from the DSC | Kept, values unchanged |
| Admin deletes the `Dashboard` CR | Rebuilt on the next reconcile | Deleted and recreated empty: overrides are lost unless GitOps reapplies them |
| Admin deletes the new resource | Unchanged | Recreated empty |

The table is for Option B. With Option A the settings are fields on the `Dashboard` CR: they go wherever the CR goes, and a CR rebuilt from the DSC comes back without them.

The alternative, a resource with no owner reference that survives removal, was rejected: nothing would ever clean it up, and a reinstall would pick up settings from an older release. This differs from `OdhDashboardConfig`, which survives `Removed` today because it is unmanaged by design. The 3.8 release notes say so, next to the migration. Deleting the Dashboard CR is a common troubleshooting step, so the docs warn that it resets the configuration, and must-gather collects the resource.

### 7. Migration and coexistence in 3.8 and 3.9

**Single source of truth.** From the upgrade to 3.8, the new resource is the only configuration any dashboard component reads. `OdhDashboardConfig` is an input to a one-way copy, never read directly and never written back.

**On upgrade to 3.8** (or any upgrade from a release before 3.8, including straight to 3.9):

- **Source.** The copy reads the instance the 3.7 dashboard read. Supported installs use `odh-dashboard-config` in the applications namespace: neither the operator nor the manifests set `DASHBOARD_CONFIG` (Fastify) or `DASHBOARD_CONFIG_NAME` (Core BFF). If the live Deployment sets either, the copy reads that name and reports it in the condition. If they name different instances, the copy stops and reports both.
- **Baseline.** "Default" means the value the 3.7 dashboard used when the field was absent, on that platform. That is not always the code default. Both backends default `disableTracking` to `true`, but on self-managed OpenShift AI the operator initialises it to `false`, so the 3.7 baseline there is `false`. Defaults also changed between releases, so the schema records the baseline of each field per platform for every release an upgrade can start from (3.5 onwards). The copy does not need to know which release it upgrades from, which the DSC no longer shows by the time the module reconciles: a value is left out only when it equals the field's baseline in every release from 3.5 to 3.7 on that platform. For a field whose default changed in that range, any value that is set is copied: pinning a default is safer than losing a setting.
- The dashboard-operator copies into the new resource the values that differ from the baseline, applying sections 3 to 5: renamed and inverted flags, dropped fields, and annotations on templates once the cutover ends. A value equal to the default is not copied, so it is not pinned: it follows the default in later releases. The migration condition lists these fields, and an admin who wants to keep one sets it on the new resource.
- **The record that the migration is done** is an annotation on the old resource, not on the new one: the source name, the new resource, the time, the fields copied, and the fields dropped with the reason. It is written once, when the cutover ends. Until then the copy can run again; after it, never. Deleting and recreating the new resource, or the `Dashboard` CR, after that does not replay stale values from the old resource.
- **Two conditions on the new resource.** `LegacyConfigCopied` is `True` once the copy has run, and is the only one that gates readiness. `LegacyConfigMigrated` is `True` once the record exists, and lists the fields copied and dropped. Every reconcile derives both from the source, the record and the new resource, so an operator that stops at any point finishes on the next reconcile.
- It annotates the source instance (the one named above, `odh-dashboard-config` on supported installs) with the deprecation and the name of the new resource, so `oc get` shows where the configuration went.
- The old resource is left untouched otherwise, so nothing is lost if the copy has to be redone.

**Cutover order on the upgrade to 3.8.** Freeze, copy, then serve:

1. The 3.8 manifests no longer include the `OdhDashboardConfig` default instance, and Fastify no longer creates one when its read fails.
1. The dashboard-operator adds a finalizer to the source, then applies the ValidatingAdmissionPolicy and its binding, with the `Deny` action. If it cannot, the copy does not start and the condition says why. The finalizer keeps the source readable if a GitOps prune or an admin deletes it during the upgrade, on every API server and without depending on the policy. The policy gives a pre-3.8 pod that is still running a visible rejection. An API server can take a moment to enforce it, so the cutover does not treat the source as frozen yet.
1. It runs the copy and sets `LegacyConfigCopied`. If there is no source (a new install, xKS, or an instance deleted before the upgrade), there is nothing to copy and no cutover: both conditions go straight to `True` with the reason `NoLegacySource`, the pages accept writes, and the MLflow BFF and the serving pages use the labels and annotations. A source that shows up later is reported, never copied.
1. The new resource reports `Ready` only after that first copy. The 3.8 dashboard reports itself not ready until then, so no reader serves settings before it. Readiness needs nothing from the pre-3.8 pods, so the Deployment keeps its RollingUpdate strategy: the 3.8 pods become ready and the pre-3.8 pods are removed.
1. **While the cutover is open, the operator is the only one that writes the copied settings.** The Cluster settings and Serving runtimes pages and their routes are read-only and say that the upgrade is finishing. If a late legacy write changes the source, the operator runs the whole copy again, with the same rules, so a field that was at its baseline before is handled like any other. Admins and GitOps can still set fields with their own field manager, and those win.
1. **The cutover ends** when no pre-3.8 dashboard pod is left (terminated, not only terminating; on a direct upgrade it can be a 3.5 or 3.6 pod) and five minutes have passed since the binding was created, well above the API server's request timeout. The operator checks that the new resource is still there, and copies again if it is not. Then it writes the record with an update that is conditional on the `resourceVersion` it last copied; if the source changed, the update conflicts and it copies again first. Deleting the new resource after that check counts as deleting it after the migration: it resets the settings, as in section 6. Then the pages accept writes, and the MLflow labels and the template annotations are set. Until each of those two steps is done, its own setting stays read-only on the page (the global MLflow namespaces, and enabling or disabling a serving runtime), so a retry never overwrites an admin's edit. The operator removes the finalizer once the record exists and both are done.
1. Every 3.8 reader and writer uses only the new resource. That includes `/api/config` and `/api/cluster-settings`, and the `/api/dashboardConfig/:namespace/:name` route that the serving runtime settings use for `templateOrder` and `templateDisablement`, which is removed.

**While both exist (3.8 and 3.9):**

| What a customer does | What happens |
|---|---|
| Edits the new resource | Applied. This is the supported path. |
| Edits `OdhDashboardConfig` (`oc`, console, GitOps) | Rejected by the ValidatingAdmissionPolicy, with a message that names the new resource and links the docs. |
| Syncs old manifests from GitOps | Rejected like any write, so the sync fails visibly; the docs show how to move the manifests to the new resource. |
| Changes a setting in the Cluster settings page | Written to the new resource. From 3.8 the UI no longer writes `OdhDashboardConfig`. |
| Upgrades from a release before 3.8, including straight to 3.9 | The copy runs first. The operator is exempt from the read-only rule, and no configuration is lost. |
| Deletes `OdhDashboardConfig` | During the cutover, the finalizer keeps it until the migration, the MLflow labels and the template annotations are done, then it goes. After that, it is deleted at once, with no effect on the new resource. The operator no longer recreates the default instance. |
| Reads `OdhDashboardConfig` to see what is live | Shows stale values. The deprecation annotation and the docs point to the new resource. |

**Read-only from 3.8:** the ValidatingAdmissionPolicy rejects create and update on `OdhDashboardConfig` with a message that names the new resource, except from the dashboard-operator service account, which annotates it. Delete is allowed so admins can clean up; the finalizer covers the cutover. After the cutover there is no forward copy. The one-time copy runs on every upgrade from a release before 3.8, including straight to 3.9, before any component reads the new resource.

**Upgrade paths.** The same customised values end up in the same new resource on every path; what changes is when the admin is warned.

| Path | What the admin sees |
|---|---|
| 3.7 to 3.8 | The 3.7 release notes announce the deprecation and say to stop pruning the old resource before the upgrade, because the finalizer is not there until the 3.8 operator starts. On the upgrade the configuration is copied, writes to the old resource start being rejected with a message that names the new one, a GitOps sync of the old manifests fails visibly, and the migration condition lists what was copied and dropped. From then on changes go to the new resource or the Cluster settings page. |
| 3.8 to 3.9 | Nothing is copied again: the migration record on the old resource is already there. Changes made in 3.8 carry over unchanged, and since writes to the old resource were rejected in 3.8, there is nothing to reconcile. If the admin deleted `OdhDashboardConfig` in 3.8, nothing is recreated or copied. The 3.9 release notes say it is the last release with the CRD. |
| 3.5 or 3.6 straight to 3.9 (if a supported path offers it, open question 4) | The admin skips the 3.8 warning phase. The copy runs on the upgrade to 3.9 with the same rule (a value equal to every 3.5 to 3.7 baseline is left out, anything else that is set is copied), and the old resource is read-only from the first 3.9 reconcile. A GitOps pipeline that still writes `OdhDashboardConfig` fails on its first sync. The new CRD does not exist before the upgrade and the finalizer is not installed yet, so the upgrade docs say: before the upgrade, prepare the new manifest outside the live sync and stop editing and pruning the old one; after `LegacyConfigMigrated` is `True`, add the new manifest to the sync and prune the old one. Pruning first would delete the source before anything copies it. Sizes and tolerations still reach hardware profiles through opendatahub-operator. |
| 3.9 to 3.10 | The CRD and any instance are removed. 3.10 has no copy, so an upgrade to 3.10 starts from 3.8 or later; 3.9 EUS is the bridge. |

**Outside the dashboard:** opendatahub-operator reads `OdhDashboardConfig` on every start to migrate sizes and tolerations to hardware profiles, and grants admins a Role on it. Both are retired in opendatahub-operator before the CRD is removed in 3.10.

**APIs and tests:** `/api/config` keeps its response shape while readers move, so existing consumers and the Cypress intercepts keep working. The upgrade test (RHAI-135867) covers a customised `OdhDashboardConfig`, an upgrade straight from a release before 3.8 to 3.9 (including a 3.5 value whose default changed by 3.7), a GitOps prune of the old resource during the upgrade, the GitOps switch on the straight-to-3.9 path, the rollout with two replicas and the default strategy, a crash of the operator after the copy and after the record, a late 3.7 write during the cutover (including to a field that was at its baseline, and with delayed policy enforcement), a runtime enabled by a late legacy write, a runtime toggled on the page while the annotation step is delayed, an install without `disableProjectScoped` set, a page save rejected while the cutover is open, a direct upgrade with a 3.5 pod still running, an upgrade and new installs (OpenShift AI and xKS) with no source, the new resource deleted during the cutover, a source deleted during the cutover with the new resource recreated before the labels are done, 3.7 to 3.8 to 3.9 with edits made in 3.8, rejected writes, a copied value changed through Cluster settings, MLflow global namespaces, and a recreated new resource that is not copied again.

### 8. How customers are told

| When | Channel | Message |
|---|---|---|
| 3.7 GA | Release notes | `OdhDashboardConfig` is planned for deprecation in 3.8; no action needed yet |
| 3.8 | Release notes and docs | Deprecated. The new resource, the field and flag mapping (generated from the schema), and how to move GitOps manifests |
| 3.8 | The cluster | Writes to the old resource are rejected with a message that names the new resource; the migration condition lists what was copied and dropped |
| 3.8 | Support | A knowledge article with the mapping; must-gather collects both resources |
| 3.9 EA1, EA2 | Release notes | Last release that ships the CRD. Upgrades straight from before 3.8 keep the old GitOps manifest until `LegacyConfigMigrated` is `True`, then switch to the new one |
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
- 10 dead, locked or temporary flags leave the API or change shape, and every user-facing area can be switched off.
- Admin settings shrink from 16 fields to 8, each with an owner.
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
6. Which teams own the flags for MLflow, data registry and TrustyAI, and do those areas need a flag beyond their DSC component?
7. Should a flag set off also undeploy its module, or stay UI-only (section 4)?
8. Final API group, kind and version. `dashboard.opendatahub.io` also holds `OdhApplication` and `OdhDocument`, which retire with the legacy areas; `components.platform.opendatahub.io`, next to the Dashboard CR, is the alternative.
9. For the platform team: confirm that owning the new resource from the `Dashboard` CR is the expected pattern for module configuration, and that the CRD is kept when the module is removed.
10. Should the record also be filed with the ODH architecture ADRs for the forum, or linked from here only?
