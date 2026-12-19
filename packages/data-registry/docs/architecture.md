# Data Registry Architecture

## Request Flow

```text
ODH Dashboard
  └─ Data Registry React remote (Module Federation)
       └─ Dashboard proxy / Data Registry Go BFF
            ├─ /api/v1/user, /api/v1/namespaces, /api/v1/connections/:namespace,
            │  and /api/v1/registry-access
            │    └─ BFF-owned identity, project, Data Connection, and registry-access lookups
            ├─ /api/v1/global-project/setting
            │    └─ Caller-authorized selection ConfigMap reads/writes; caller-token Project validation on save
            ├─ /api/v1/global-project/discovery
            │    └─ Caller identity verification and service-account selection ConfigMap read
            └─ remaining /api/v1/* routes
                 └─ catch-all proxy to the upstream Data Registry API
                      └─ registry metadata and referenced storage locations
```

The frontend is a React Module Federation remote. In the dashboard it is
loaded by the `dataRegistry` extension and mounted at
`/ai-hub/data/browse`. The page is currently labelled **Tech Preview**.

The Go BFF provides the authenticated dashboard boundary. It serves local
static assets, owns the user, project, Data Connection, and registry-access endpoints, and
provides global-project Settings and discovery endpoints. Settings operations use the caller token
so Kubernetes RBAC authorizes reads, updates, and project validation on save. The dropdown uses the
host Dashboard ProjectsContext. Discovery authenticates the
caller with the existing identity flow, then reads the saved desired selection with the BFF's
service-account client and returns only its state and project namespace. Catalog requests continue
to use the caller token, so the upstream Data Registry still authorizes each asset read. The BFF
forwards the remaining Data Registry API routes through a catch-all proxy. The upstream API is the
system of record for registry metadata; the dashboard package does not copy or store the underlying
data.

## Registry Model

```text
RHOAI project (authorization boundary)
└── Collection (organization within the project)
    └── Asset
        ├── structured data: generic table and schema
        └── unstructured data: volume and storage location
```

Assets may reference an RHOAI Data Connection, but the registry stores the
reference rather than connection credentials. Collections organize assets;
they do not create a separate access boundary. Storage access remains the
responsibility of the referenced data system.

## Deployment Modes

- **Federated** — the supported dashboard deployment. The host dashboard
  loads the remote and proxies its BFF requests.
- **Standalone** — local development only. The BFF serves the frontend and
  API routes directly, normally with mocked clients.

The BFF accepts the caller's user token. It uses that identity for its own
OpenShift lookups and forwards the authenticated request to the upstream
registry service, where registry authorization is enforced.
