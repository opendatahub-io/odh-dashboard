# Documentation Bookmarks

Central index of key documentation in the ODH Dashboard monorepo.

---

## Getting Started

| Doc | Description |
|-----|-------------|
| [CONTRIBUTING.md](CONTRIBUTING.md) | Contribution guidelines |
| [README.md](README.md) | Project overview |
| [Dev Setup](docs/dev-setup.md) | Development environment setup |

---

## Architecture & Design

| Doc | Description |
|-----|-------------|
| [Architecture](docs/architecture.md) | Overall system architecture |
| [Architecture Decisions](docs/architecture-decisions.md) | Key architecture decisions (monorepo, Module Federation, Turbo) |
| [Architecture Decision Records](docs/adr/) | Historical decisions and their rationale; use the [template](docs/adr/template.md) and [writing workflow](.claude/skills/writing-adrs/SKILL.md) for new ADRs |
| [Module Federation](docs/module-federation.md) | Module Federation implementation |
| [Community Plugin Registration](docs/community-plugin-registration.md) | Fixed ConfigMap contract for installer-owned community federation entries |
| [Extensibility](docs/extensibility.md) | Plugin/extension system |
| [Quality Gates](docs/modular-architecture-quality-gates.md) | Modular architecture quality standards |
| [Content Security Policy](docs/content-security-policy.md) | CSP on HTML responses for the Node backend and Go core-bff — `CSP_MODE`, directive rationale and development delta, Segment violation reporting |
| [Branding](docs/branding.md) | One brand per cluster for the dashboard and the MaaS portal: the `dashboard-brand-default` ConfigMap, brand rules, how core-bff serves it and RBAC; with the [settings API and page](docs/branding-settings.md), an [admin guide](docs/branding-admin.md) and the [SVG rules and allow-list](docs/branding-svg-allow-list.md) |

---

## Development Workflows

| Doc | Description |
|-----|-------------|
| [PR Review Guidelines](docs/pr-review-guidelines.md) | PR review process |
| [Pre-Commit Hooks](docs/PRE-COMMIT.md) | Pre-commit hook details |
| [Best Practices](docs/best-practices.md) | Coding best practices |
| [Code Examples](docs/code_examples.md) | Code examples and patterns |
| [Modal Patterns](docs/modals.md) | Shared ContentModal usage, footer variants, menu focus-trap integration, and Escape behavior |
| [Multi-Agent Workflows](docs/multi-agent-workflows.md) | Running parallel agents locally and remotely |
| [Large Tasks with Claude Code Goals](docs/ai-agent-large-tasks.md) | Using `/goal` for autonomous, multi-step development tasks |
| [Prototype Reading Skills](docs/prototype-reading.md) | `/prototype-tickets` and `/prototype-spec` — extracting PF component details from UX prototype forks |
| [Upstream Sync](docs/upstream-sync.md) | How to sync upstream changes into monorepo packages |
| [Konflux Build Simulation](docs/KONFLUX_BUILD_SIMULATION.md) | PR build validation, hermetic pnpm install checks, Docker builds, and runtime checks |
| [Security and CVE Handling](docs/security-cve.md) | CVE signal sources, Dependabot/Renovate automation, PR gates, fixing CVEs on `main` and release branches |
| [Workspace Dockerfiles](docs/workspace-dockerfiles.md) | Workspace-aware module builds with prefetched pnpm and offline dependencies |

---

## Testing

| Doc | Description |
|-----|-------------|
| [Testing Guide](docs/testing.md) | Comprehensive testing guide |
| [Cypress Tutorial](docs/cypress-tutorial.md) | Cypress testing tutorial |

---

## Process & Collaboration

| Doc | Description |
|-----|-------------|
| [OWNERS Management](docs/adding-owners-and-reviewers.md) | OWNERS file management |
| [Definition of Ready](docs/definition-of-ready.md) | DoR for features |
| [Definition of Done](docs/definition-of-done.md) | DoD for tasks |
| [SMEs](docs/smes.md) | Subject matter experts |

---

## Deployment & Operations

| Doc | Description |
|-----|-------------|
| [Release Steps](docs/release-steps.md) | Release process |
| [Environment Variables](docs/dashboard-environment-variables.md) | Environment configuration |
| [Observability](docs/observability.md) | Monitoring and observability |
| [Onboarding Modules](docs/onboard-modular-architecture.md) | Onboarding new modules |

---

## Frontend Areas

> Active frontend areas in `frontend/src/pages/`. Model Registry, Model Serving, and Model Catalog are deprecated in the main frontend — see Package docs below.

| Doc | Description |
|-----|-------------|
| [Pipelines](frontend/docs/pipelines.md) | Pipeline runs, DAG viewing, artifact tracking, Kubeflow Pipelines integration |
| [Workbenches](frontend/docs/workbenches.md) | Notebook creation, JupyterLab, gateway-based routing (v3.0+), notebookController |
| [Projects](frontend/docs/projects.md) | Data Science Projects hub — primary entry point for workbenches, pipelines, serving, storage, connections |
| [Distributed Workloads](frontend/docs/distributed-workloads.md) | Kueue workload management, distributed training job monitoring |
| [Gen AI / LLM](frontend/docs/gen-ai.md) | Host-side LLM feature flags and type definitions; actual UI lives in federated packages (gen-ai, eval-hub) |
| [Home / Applications](frontend/docs/home-applications.md) | Application tile dashboard, enabled apps, learning center |
| [Admin Settings](frontend/docs/admin-settings.md) | Cluster settings, group management, storage classes, hardware profiles, BYON images, connection types |

---

## Backend

| Doc | Description |
|-----|-------------|
| [Backend Overview](backend/docs/overview.md) | Authentication strategies, proxy/pass-through architecture, k8s integration, service account calls, environment config |

---

## Dashboard Module Controller

| Doc | Description |
|-----|-------------|
| [Operator Architecture](docs/dashboard-operator.md) | CRD design, reconciliation pipeline, module registry, dependency resolution, manifest management, local development, cluster deployment, troubleshooting |
| [Operator Operations](docs/dashboard-operator-operations.md) | Shared controller operations, TLS and webhook behavior, deployment, development, testing, and troubleshooting |
| [Model Registry OCI Upload Base Image](docs/model-registry-oci-base-image.md) | Optional Dashboard CR setting, defaults, administrator commands, and verification for upload Job base images |
| [Operator: ODH and Self-Managed RHOAI](docs/dashboard-operator-openshift.md) | OpenShift overlays, modules, observability, MaaS Portal, and RHOAI configuration behavior |
| [Operator: RHAII/XKS](docs/dashboard-operator-xks.md) | RHAII bundle, Gateway prerequisites, readiness, removal, and troubleshooting |
| [MaaS Portal](docs/maas-portal.md) | Independent portal lifecycle, routing, federation, subscription RBAC, resource migration, and rollout |
| [Controller AGENTS.md](dashboard-operator/AGENTS.md) | Go operator conventions, controller-runtime patterns, CRD types, Makefile targets, reconciliation pipeline |

---

## Distributions

| Doc | Description |
|-----|-------------|
| [Core BFF AGENTS.md](distributions/core-bff/AGENTS.md) | Core BFF development guide — contract-first workflow, BFF rules, frontend rules, deployment modes, testing |
| [Core BFF Frontend Docs](distributions/core-bff/frontend/docs/) | Frontend dev setup, testing, and styling guides |
| [Core BFF BFF Docs](distributions/core-bff/bff/README.md) | Go BFF documentation |
| [Core BFF OpenAPI Spec](distributions/core-bff/bff/openapi/src/core-bff.yaml) | OpenAPI specification (contract-first source of truth) |
| [Core BFF Runtime Contract](distributions/core-bff/docs/runtime-contract.md) | Configuration inputs and precedence, production-profile rejections, TLS and trust policy, certificate rotation, xKS minimal permissions |
| [Core BFF Bootstrap Contract](distributions/core-bff/docs/bootstrap-contract.md) | `/api/status` semantics — identity vs admission vs UI capability, admission modes, read-only configuration bootstrap, cache isolation |
| [Core BFF Error Contract](distributions/core-bff/docs/error-contract.md) | Error envelope, request correlation, and Kubernetes proxy failure shapes |
| [Base Distribution README](distributions/base/README.md) | App shell setup, dev environment, environment variables |
| [RHAII Runtime Audit](distributions/rhaii/docs/runtime-audit.md) | Production bundle inventory, strict dependency boundary check, and remaining runtime qualification |

---

## Packages

### Full Docs

| Doc | Description |
|-----|-------------|
| [Model Registry](packages/model-registry/docs/overview.md) | Model Registry UI — canonical doc (replaces deprecated frontend area); upstream Go BFF, model versioning |
| [Model Serving](packages/model-serving/docs/overview.md) | Model Serving UI — canonical doc (replaces deprecated frontend area); KServe/ModelMesh runtimes |
| [KServe](packages/kserve/docs/overview.md) | KServe-specific serving package; InferenceService CRDs, serving runtime management |
| [AutoML](packages/automl/docs/overview.md) | AutoML pipeline optimization; Go BFF; Kubeflow Pipelines orchestration |
| [AutoRAG](packages/autorag/docs/overview.md) | Automated RAG configuration optimization; Go BFF; three deployment modes |
| [Eval Hub](packages/eval-hub/docs/overview.md) | Model evaluation hub; Go BFF; eval metrics; model-registry integration |
| [Gen AI](packages/gen-ai/docs/overview.md) | Gen AI / LLM chatbot package; Go BFF with MCP/LSD clients; model serving interactions |
| [MaaS](packages/maas/docs/overview.md) | Model as a Service; Material UI (Kubeflow); Go BFF; LLM endpoint management |
| [MLflow](packages/mlflow/docs/overview.md) | MLflow experiment tracking integration; experiment/run browsing UI |
| [MLflow Embedded](packages/mlflow-embedded/docs/overview.md) | Embedded MLflow UI variant; Module Federation config |
| [Model Training](packages/model-training/docs/overview.md) | Training job management; pipeline integration; resource configuration |
| [Notebooks](packages/notebooks/docs/overview.md) | Notebook management package; workbenches frontend area interactions |
| [Observability](packages/observability/docs/overview.md) | Embedded Perses dashboards for metrics and monitoring; DSCI-gated visibility, SAR-based RBAC, embeddable API |
| [Feature Store](packages/feature-store/docs/overview.md) | Feature store management UI; dataset versioning; see also [README](packages/feature-store/README.md) and [AGENTS.md](packages/feature-store/AGENTS.md) |
| [LLMD Serving](packages/llmd-serving/docs/overview.md) | LLM-dedicated serving; interactions with gen-ai frontend area |

### Infrastructure

| Doc | Description |
|-----|-------------|
| [Analytics](packages/analytics/README.md) | Shared Segment analytics implementation |

### Stubs (tooling-only packages)

| Doc | Description |
|-----|-------------|
| [App Config](packages/app-config/README.md) | Shared runtime and build-time configuration utilities |
| [ESLint Config](packages/eslint-config/README.md) | Shared ESLint rules and configurations |
| [ESLint Plugin](packages/eslint-plugin/README.md) | Custom ESLint plugin rules |
| [Jest Config](packages/jest-config/README.md) | Shared Jest test runner configurations |
| [Plugin Core](packages/plugin-core/README.md) | Core plugin infrastructure and extension-point definitions |
| [Plugin Template](packages/plugin-template/README.md) | Starter template for new modular packages |
| [TSConfig](packages/tsconfig/README.md) | Shared TypeScript compiler configurations |
