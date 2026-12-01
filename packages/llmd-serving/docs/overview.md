# LLMD Serving

## Overview

- The `llmd-serving` package implements LLM-d (LLM-dedicated) serving: KServe-backed extension to `model-serving` that creates and manages `LLMInferenceService` resources (`serving.kserve.io/v1alpha2`).
- For generative models that need LLM-d scheduling, gateway routing, and token-auth wiring rather than generic KServe or ModelMesh paths.

## Design Intent

- **No BFF**: CRUD for `LLMInferenceService` in `src/api/` uses the OpenShift dynamic plugin SDK from the browser with the main dashboard's in-cluster credentials.
- **Extension points**: `./extensions` composes the full dashboard surface, including deployment lifecycle, advanced wizard fields, runtime installation, and administration. `./extensions/deployments` selects the lifecycle and basic wizard integrations, including YAML assembly, gateway selection, and tracking. Model Serving supplies the shared single-model platform shell. Select the public entry point at build time so optional contributions stay outside the deployment bundle.
- **No Module Federation remote**: Dashboard loads via monorepo exports (e.g. `./extensions`, `./types`, test helpers under `./__tests__/utils`).
- **API**: Group `serving.kserve.io`, resource `llminferenceservices`, version `v1alpha2`; shapes in `src/types.ts` as `LLMInferenceServiceKind`.

## Modular Dependency Boundaries

- Follow the repository [package topology](../../../docs/package-topology.md): `llmd-serving` is a
  spoke of the `model-serving` hub, and feature packages may depend on core shared libraries.
- The remaining `@odh-dashboard/internal` imports are transitional; do not introduce new uses of
  that boundary. LLMD requires the model-serving shell area and the KServe DSC component, but not
  the KServe feature area or KServe UI extensions.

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
| **isLLMdDeployActive**     | `deployUtils.ts`; true only when `disableLLMd` is off and `K_SERVE` area exists.            |

## Model Location

- **OCI connections**: `applyModelLocation` (`src/deployments/model.ts`) writes the OCI path field (`additionalFields.modelUri`) into `spec.model.uri`.
- The llm-d controller reads the model location from `spec.model.uri`. For URI connections, the wizard writes the entered URI or the URI from a newly selected Secret. When editing other deployment settings, it shows and preserves the deployed URI and reuses the generated Secret.
- Connection types that support multiple protocols use the wizard's precedence of S3, OCI, then URI.
  S3 deployments use the connection and path annotations. When an edit updates a stored S3
  location, the wizard also updates `spec.model.uri`. Switching connections uses the new bucket
  and path to rebuild the URI, or clears it if either is missing.

## Interactions

| Dependency                     | Type                       | Details                                                                                          |
| ------------------------------ | -------------------------- | ------------------------------------------------------------------------------------------------ |
| `@odh-dashboard/model-serving` | Package                    | Extension-point interfaces this package implements                                               |
| `@odh-dashboard/kserve`        | Transitional package edge  | No production import; declared dependency and frontend-area activation are scheduled for removal |
| `@odh-dashboard/internal`      | Transitional monolith edge | Use the modular destinations listed in Modular Dependency Boundaries; do not add new imports     |
| `LLMInferenceService` CRD      | Kubernetes API             | Group `serving.kserve.io`, `v1alpha2`                                                            |
| Main ODH Dashboard             | Host application           | Loads extensions; model-serving wizard and table                                                 |

## Known Issues / Gotchas

- **CRD required**: If `LLMInferenceService` is missing but the area is enabled, `useWatchDeployments` can hit 404.
- **Token auth RBAC**: `setUpTokenAuth` creates Secrets after the CR may exist; missing `create secrets` leaves a partial deployment.
- **Unresolved-config classification**: When no `LLMInferenceServiceConfig` resolves (no `baseRefs`, non-matching `baseRefs`, or missing configs), `isLLMd` checks for `spec.router.scheduler` (including `scheduler: {}`). Scheduler-backed services show "Distributed inference with llm-d"; all others show "Custom LLMInferenceService" and get a template-less edit-form selection (`CUSTOM_LLM_INFERENCE_SERVICE_OPTION`).
- **`spec.router`**: Base shape initializes empty `scheduler`, `route`, `gateway`; omitting them can cause operator rejection.
- **`VLLM_ADDITIONAL_ARGS`**: Injected on container named `main`; operator renames break arg injection silently.
- **Patch vs merge**: `patchLLMInferenceService` uses JSON Patch; `updateLLMInferenceService` uses merge patch—use wizard `overwrite: true` on redeploy to avoid stale fields.
