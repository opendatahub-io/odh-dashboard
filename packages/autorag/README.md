# AutoRAG

Automated Retrieval-Augmented Generation (RAG) optimization for Red Hat OpenShift AI.

## What is AutoRAG?

AutoRAG is an intelligent system that automatically discovers optimal configurations for Retrieval-Augmented Generation (RAG) applications. Instead of manually tuning RAG parameters through trial and error, AutoRAG:

- **Automates parameter exploration** using the ai4rag optimization engine
- **Orchestrates experiments** through Kubeflow Pipelines
- **Evaluates configurations** against your test datasets using quality metrics
- **Generates deployable artifacts** (RAG Patterns) ready for production use

This systematic approach helps data scientists and ML engineers build higher-quality RAG applications faster.

## About This Project

This repository contains the **web interface and backend service** for AutoRAG within the ODH Dashboard ecosystem. It provides:

- **React Frontend**: PatternFly v6 UI when hosted by the ODH/RHOAI Dashboard;
  Kubeflow mode uses Material UI.
- **Go BFF (Backend-for-Frontend)**: API gateway that serves static assets, handles authentication, and facilitates cluster integration

**Release status**: AutoRAG is targeted for GA promotion in RHOAI 3.6. The main dashboard gates its UI and BFF separately; see [the GA enablement audit](docs/overview.md#ga-enablement-and-compatibility) for the flag mapping, cluster prerequisites, and Gen AI Studio timeline dependency.

## Contributing

See the [Contributing Guide](CONTRIBUTING.md) for development workflows, setup instructions, and contribution guidelines.

For general ODH Dashboard contribution guidelines, refer to [ODH CONTRIBUTING.md](/CONTRIBUTING.md).

## Prerequisites

- **[Node.js](https://nodejs.org/)**: v22.18.0 or later
- **pnpm**: 11.22.0 (the version pinned by the repository)
- **[Go](https://go.dev/)**: v1.26 or later
- **[Docker](https://www.docker.com/)**/**[Podman](https://podman.io/)**: For containerized deployment

## Project Structure

```text
packages/autorag/
├── api/openapi/
│   └── autorag.yaml         # OpenAPI 3.0 specification
├── bff/                     # Go Backend-for-Frontend
│   ├── cmd/main.go          # Application entry point
│   ├── internal/            # BFF implementation
│   ├── go.mod               # Go dependencies
│   └── Makefile             # BFF build commands
├── frontend/                # React Frontend application
│   ├── src/                 # Source code
│   ├── config/              # Rspack & Module Federation
│   └── package.json         # Frontend dependencies
├── docs/                    # Documentation
├── Dockerfile               # Multi-stage container build
├── Makefile                 # Build and development commands
└── package.json             # Module Federation config
```

## Quick Start

### Environment Configuration

For local development, make sure to create a `.env.local` file in `/packages/autorag` using the accompanying `.env.local.example` to customize environment variables:

```bash
# Copy the example environment file to create your local configuration
cp .env.local.example .env.local
```

Environment variables can be updated in the `.env.local` file based on your local setup requirements.
The `.env.local` file is gitignored and should never be committed.

### Frontend Development

Install workspace dependencies from the repository root, then start the frontend
from this package:

```bash
# From the repository root
pnpm install

# From packages/autorag
cd packages/autorag/frontend
pnpm run start:dev
```

The standalone frontend will be available at **http://localhost:9000**

### Backend (BFF) Development

```bash
# Navigate to the BFF directory
cd bff

# Start BFF with all clients mocked, including MaaS
make run DEV_MODE=true MOCK_K8S_CLIENT=true MOCK_MAAS_CLIENT=true MOCK_PIPELINE_SERVER_CLIENT=true MOCK_S3_CLIENT=true AUTH_METHOD=disabled
```

**Without Mocks** (requires Kubernetes cluster access):

```bash
cd bff && make run PORT=4000 MOCK_K8S_CLIENT=false DEV_MODE=true DEPLOYMENT_MODE=standalone
```

### Running Both Together

**Standalone Mode (Recommended for local development):**

```bash
# From the autorag package root, start both frontend and BFF with all mocks
make dev-start-mock
```

Then access the app at **http://localhost:9000**

**Federated Mode (for testing ODH Dashboard integration):**

```bash
# From the autorag package root, start AutoRAG as a micro-frontend
make dev-start-federated
```

**Important:** You must also run the main ODH Dashboard separately (from repo root: `pnpm run dev`). Then access AutoRAG through the ODH Dashboard UI at **http://localhost:4010** - look for the AutoRAG option in the side navigation.

### Local MaaS-BFF workflow

To exercise AutoRAG's subscription-aware model flow against the real MaaS BFF contract,
start the MaaS BFF, AutoRAG BFF, and federated frontend together:

```bash
# Optional: provide the external MaaS API base URL. If omitted, the MaaS target
# auto-detects it from the current OpenShift cluster.
MAAS_URL=https://maas.<cluster-domain>/maas-api make dev-start-maas
```

This workflow uses fixed local ports:

- MaaS BFF: `http://localhost:8081/api/v1`
- AutoRAG BFF: `http://localhost:4001`
- AutoRAG federated frontend: `http://localhost:9107`

AutoRAG connects to the local MaaS BFF through the development-only
`BFF_MAAS_DEV_URL` override. The local targets use forwarded user-token authentication;
do not use this override in a production deployment. Subscription-backed runs also require
the forwarded user identity to have namespace-scoped `get`, `create`, `patch`, and `delete`
access to the generated MaaS Secret, `create`, `get`, `patch`, and `delete` access to the
`autorag-maas-lifecycle` ConfigMap, and `get`, `create`, and `patch` access to the
subscription Lease. The local workflow does not grant these permissions; configure them
in the cluster before testing subscription-backed runs. Apply the
[Secret-free user lifecycle Role](bff/docs/maas-models-endpoint.md#subscription-source) to
approved users or groups and provide the existing namespace Secret permissions through the
deployment's normal RBAC overlay.

### Deployment Modes

AutoRAG supports three deployment configurations:

1. **Standalone**: Local development with BFF serving UI and APIs (default)
2. **Kubeflow**: Integration with Kubeflow Dashboard (Material UI theme)
3. **Federated**: Micro-frontend loaded by ODH/RHOAI dashboard (PatternFly theme)

```bash
# Start in standalone mode
make dev-start

# Start in Kubeflow mode
make dev-start-kubeflow

# Start in federated mode
make dev-start-federated
```

## Docker Deployment

Docker deployment documentation is coming soon. For now, please use the local development setup described above in the Quick Start section.

## Configuration

Key environment variables for the BFF:

| Variable                      | Description                                                 | Default    |
| ----------------------------- | ----------------------------------------------------------- | ---------- |
| `PORT`                        | HTTP server port                                            | 4000       |
| `DEPLOYMENT_MODE`             | `standalone`, `kubeflow`, or `federated`                    | standalone |
| `DEV_MODE`                    | Enables development features                                | false      |
| `MOCK_K8S_CLIENT`             | Use in-memory mock for Kubernetes                           | false      |
| `MOCK_MAAS_CLIENT`            | Use fake MaaS model discovery and avoid external MaaS calls | false      |
| `MOCK_PIPELINE_SERVER_CLIENT` | Use mock Kubeflow Pipelines client                          | false      |
| `MOCK_S3_CLIENT`              | Use mock S3 client                                          | false      |
| `BFF_MAAS_DEV_URL`            | Development-only MaaS BFF base URL override                 | empty      |
| `STATIC_ASSETS_DIR`           | Directory for frontend assets                               | ./static   |
| `LOG_LEVEL`                   | Logging level (ERROR, WARN, INFO, DEBUG)                    | INFO       |

## License

This project is licensed under the Apache License 2.0 - see the LICENSE file in the repository root for details.
