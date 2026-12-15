# Eval Hub

## Overview

- Centralized model evaluation UI: create runs, configure metrics, inspect results, and compare model performance.
- Go BFF and React frontend; PatternFly in federated mode, Material UI in standalone/kubeflow by default.

## Design Intent

- **BFF**: Between React UI and the cluster plus external **eval-hub service**; authenticates, applies RBAC, returns typed JSON for collections, jobs, namespaces, and user resolution. Hardware profile and queue discovery is proxied from the eval-hub service info API (`GET /api/v1/info`) with the caller's token — the BFF performs no direct Kueue or HardwareProfile CR reads.
- **Serving by deployment mode**:
  - Standalone/kubeflow: typically serve the SPA from the BFF static flow.
  - Federated: BFF is API-only; main dashboard loads the bundle at runtime.
- **Data flow**: Kubernetes and eval-hub orchestration → BFF → frontend; Kubeflow Pipelines may orchestrate evaluation pipeline execution depending on deployment.
- **Module Federation**: Remote `evalHub`; host loads `./extensions` (page registrations) and `./extension-points` (types the host consumes). Runtime: `evalHub@<remote>/remoteEntry.js`.
- **Unified project selection (UPS)**: When enabled, Eval Hub uses the shared working-project context and hides duplicate local project controls, retaining the invalid-project recovery picker. The host resolves the initial project; switching projects preserves landing-page tabs and collection-list routes, but resets detail and form routes to the new project's landing page to avoid carrying project-scoped IDs or selections. Form workflows use the shared Continue/Cancel confirmation before switching. When UPS is disabled, legacy local project selection remains unchanged.

## Key Concepts

| Term | Definition |
|------|-----------|
| **EvaluationRun** | One evaluation pipeline execution against a model version, with inputs, outputs, and scores. |
| **EvaluationMetric** | Named, configurable measure (e.g. accuracy, F1) applied during a run. |
| **ModelBenchmark** | Aggregated comparison of runs across versions or endpoints. |
| **Hardware profile** | Resource profile from the info API (`HardwareProfileInfo`): `identifiers` with min/default/max counts, plus optional queue-backed metadata (`queue_name`, `queue_availability`) for queue-scheduled profiles. |
| **eval-hub service** | External orchestration service the BFF proxies for run CRUD and results. |

## Interactions

| Dependency | Type | Details |
|-----------|------|---------|
| Main ODH Dashboard | Host application | Module Federation host in federated mode. |
| model-registry | Package | Model versions used as evaluation targets. |
| model-serving | Package | Deployed endpoints to evaluate against. |
| Kubeflow Pipelines | External service | Can orchestrate evaluation pipeline execution. |
| eval-hub service | External service | Proxied by the BFF for the evaluations API and the info API (hardware profiles with queue availability). |
| Kubernetes | Cluster API | CRDs, RBAC, namespace and user context. |

## Known Issues / Gotchas

- Standalone mocks do not validate `EVAL_HUB_URL`; set it before kubeflow/federated or the BFF may fail to start.
- Default `STYLE_THEME` is `mui-theme` in standalone/kubeflow; federated Makefile flow sets PatternFly.
- Port 4002 is shared conventionally with other packages — avoid two BFFs on the same port.
- Contract tests expect `GET /healthcheck` on the BFF.
- With `MOCK_EVALHUB_CLIENT=true`, collection generation POST returns `pending`; the first GET completes after about two seconds with a fixed five-benchmark proposal. The mock exercises the wizard without calling a generation model; it does not tailor recommendations to the submitted goal or filters. Restart the Go BFF to pick up mock code changes.
- The Queued job status is derived (`status.state = pending` plus a set `hardware_config.queue`) — it is not polled from Kueue. When the job response echoes no queue name, the UI infers the tenant queue from `hardware_config.hardware_profile_name` via the /info hardware profiles. Live workload statuses and queue position are not available.
- Reconfiguring a run supports S3 prerecorded references only: stored PVC, Git, and Hugging Face references marked `pre_recorded_data` are dropped when a run is reconfigured through the UI (the collection's test-data fields are hidden, so the user cannot see or restore them). Runs created through the API with non-S3 prerecorded references lose those references on reconfigure.
