# LLMD Serving

## Overview

- The `llmd-serving` package implements LLM-d (LLM-dedicated) serving: KServe-backed extension to `model-serving` that creates and manages `LLMInferenceService` resources (`serving.kserve.io/v1alpha2`).
- For generative models that need LLM-d scheduling, gateway routing, and token-auth wiring rather than generic KServe or ModelMesh paths.

## Design Intent

- **No BFF**: CRUD for `LLMInferenceService` in `src/api/` uses the OpenShift dynamic plugin SDK from the browser with the main dashboard's in-cluster credentials.
- **Extension points**: `./extensions` composes the full dashboard surface, including deployment lifecycle, advanced wizard fields, runtime installation, and administration. `./extensions/deployments` selects the lifecycle and basic wizard integrations, including YAML assembly, gateway selection, and tracking. Model Serving supplies the shared single-model platform shell. Select the public entry point at build time so optional contributions stay outside the deployment bundle.
- **No Module Federation remote**: Dashboard loads via monorepo exports (e.g. `./extensions`, `./types`, test helpers under `./__tests__/utils`).
- **Events discovery**: `model-serving.platform/events-discovery` configures Deployment, ReplicaSet, and LeaderWorkerSet watches filtered by `app.kubernetes.io/name=<model-name>,app.kubernetes.io/part-of=llminferenceservice`. StatefulSets are watched across the namespace because they carry LeaderWorkerSet labels rather than model labels. The status modal combines these candidates with Pods from the existing watch and resolves Event sources by owner UID.
- **API**: Group `serving.kserve.io`, resource `llminferenceservices`, version `v1alpha2`; shapes in `src/types.ts` as `LLMInferenceServiceKind`.

## Modular Dependency Boundaries

- Follow the repository [package topology](../../../docs/package-topology.md): `llmd-serving` is a
  spoke of the `model-serving` hub, and feature packages may depend on core shared libraries.
- The remaining `@odh-dashboard/internal` imports are transitional; do not introduce new uses of
  that boundary. RHOAI activates LLMD through the model-serving shell, the KServe DSC component,
  and the dashboard configuration. RHAII loads the LLMD deployment profile with the model-serving
  hub and discovers the namespaced serving API through the Core BFF Kubernetes proxy.

| Legacy import                                               | Modular import                                         | Symbols                                     |
| ----------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------- |
| `@odh-dashboard/internal/api/k8sUtils`                      | `@odh-dashboard/k8s-core/api/k8sUtils`                 | `createPatchesFromDiff`, `groupVersionKind` |
| `@odh-dashboard/internal/api/models`                        | `@odh-dashboard/k8s-core/api/models`                   | `PodModel`                                  |
| `@odh-dashboard/internal/utilities/useK8sWatchResourceList` | `@odh-dashboard/ui-core/hooks/useK8sWatchResourceList` | `useK8sWatchResourceList`                   |

## Key Concepts

| Term                       | Definition                                                                                  |
| -------------------------- | ------------------------------------------------------------------------------------------- |
| **LLMInferenceService**    | CR `serving.kserve.io/v1alpha2` / `llminferenceservices`; llm-d or custom service.          |
| **LLMdDeployment**         | `Deployment<LLMInferenceServiceKind>` with `modelServingPlatformId = 'llmd-serving'`.       |
| **LLMdContainer**          | Container in `spec.template.containers`; vLLM args via `VLLM_ADDITIONAL_ARGS`.              |
| **Router**                 | `spec.router` with `gateway`, `route`, `scheduler`; LLM-d routing layer.                    |
| **Token authentication**   | Secrets via `deployUtils.setUpTokenAuth`; wizard `tokenAuthField`.                          |
| **Deployment strategy**    | Rolling vs recreate via `deploymentStrategyField`.                                          |
| **Hardware profile paths** | `LLMD_INFERENCE_SERVICE_HARDWARE_PROFILE_PATHS` JSONPaths for `applyHardwareProfileConfig`. |
| **External route**         | Public route via LLM-d gateway; `externalRouteField`.                                       |

## Interactions

| Dependency                     | Type                       | Details                                                                                          |
| ------------------------------ | -------------------------- | ------------------------------------------------------------------------------------------------ |
| `@odh-dashboard/model-serving` | Package                    | Extension-point interfaces this package implements                                               |
| `@odh-dashboard/internal`      | Transitional monolith edge | Use the modular destinations listed in Modular Dependency Boundaries; do not add new imports     |
| `LLMInferenceService` CRD      | Kubernetes API             | Group `serving.kserve.io`, `v1alpha2`                                                            |
| Main ODH Dashboard             | Host application           | Loads extensions; model-serving wizard and table                                                 |

## Known Issues / Gotchas

- **RHAII discovery configuration**: Use `enable-llmd-serving` in the bundled package's feature flags to opt in to discovery. The dashboard sets the runtime `llmd-serving` flag after successful discovery. The RHAII bundle loads llm-d without registering the KServe frontend.
- **RHAII deployment profile**: RHAII sets `vllm-on-maas` to `false` to keep the standard llm-d model-server field and deployment-method extractor available. This profile excludes the MaaS-specific contributions from the full profile.
- **Discovery recovery**: Retry discovery after installing the CRD or restoring access.
- **RHAII permissions**: RHAII reviews `list` and `watch` for each project before starting its deployment watcher.
  Creating, editing, starting or stopping, and deleting a deployment use separate verb checks.
  If a watch stops after a permission error, restore access and select **Retry discovery** on the deployments page to start a fresh list and watch.
- **RHOAI template references**: RHOAI llm-d edits preserve existing `baseRefs`, including a reference named after the deployment. A template-backed edit still assembles the associated configuration and ensures its reference is present.
- **Token auth RBAC**: `setUpTokenAuth` creates Secrets after the CR may exist; missing `create secrets` leaves a partial deployment.
- **Unresolved-config classification**: When no `LLMInferenceServiceConfig` resolves (no `baseRefs`, non-matching `baseRefs`, or missing configs), `isLLMd` checks for `spec.router.scheduler` (including `scheduler: {}`). Scheduler-backed services show "Distributed inference with llm-d"; all others show "Custom LLMInferenceService" and get a template-less edit-form selection (`CUSTOM_LLM_INFERENCE_SERVICE_OPTION`).
- **`spec.router`**: Base shape initializes empty `scheduler`, `route`, `gateway`; omitting them can cause operator rejection.
- **`VLLM_ADDITIONAL_ARGS`**: Injected on container named `main`; operator renames break arg injection silently.
- **Patch vs merge**: `patchLLMInferenceService` uses JSON Patch; `updateLLMInferenceService` uses merge patch—use wizard `overwrite: true` on redeploy to avoid stale fields.
- **Deletion and configuration cleanup**: Copied configurations are removed only after deleting the `LLMInferenceService` succeeds or returns 404. Other primary deletion errors stop configuration cleanup, and missing copied configurations (404) are ignored so cleanup can be retried. Kubernetes and the serving controllers handle dependent workload garbage collection.
