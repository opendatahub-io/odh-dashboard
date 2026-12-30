# MaaS BFF

Go Backend-for-Frontend that sits between the MaaS React UI and the backing systems: Kubernetes (MaaSSubscription, MaaSAuthPolicy, MaaSModelRef, Tenant CRDs) and the MaaS API (key minting, model listing, gateway discovery).

## Dependencies

- Go >= 1.26

## Development

Build the BFF binary:

```shell
make build
```

Run in mock mode (no cluster or MaaS API required — recommended for local UI development):

```shell
make run MOCK_K8S_CLIENT=true MOCK_HTTP_CLIENT=true DEV_MODE=true AUTH_METHOD=internal
```

Run on a custom port with debug logging:

```shell
make run PORT=8000 MOCK_K8S_CLIENT=true MOCK_HTTP_CLIENT=true AUTH_METHOD=internal LOG_LEVEL=DEBUG
```

From the package root, the Makefile targets wrap common configurations:

```shell
# Standalone mock mode (port 4000)
make dev-bff

# Federated mode against a real cluster (port 8081)
make dev-bff-federated

# Federated mode with mocks (port 8081, no cluster)
make dev-bff-federated-mock
```

## Flags / Environment Variables

Defaults below are what `make run` passes (see `bff/Makefile`). Direct `go run ./cmd` uses the binary flag defaults noted in parentheses when they differ.

| Flag                    | Env Var                | Description                                               | Default (`make run`)           |
| ----------------------- | ---------------------- | --------------------------------------------------------- | ------------------------------ |
| `-port`                 | `PORT`                 | Listen port                                               | `4000`                         |
| `-deployment-mode`      | `DEPLOYMENT_MODE`      | `standalone`, `kubeflow`, or `federated`                  | `kubeflow` (CLI: unset)        |
| `-dev-mode`             | `DEV_MODE`             | Enables relaxed behaviors (e.g. namespace listing)        | `false`                        |
| `-mock-k8s-client`      | `MOCK_K8S_CLIENT`      | Use in-memory stub for Kubernetes                         | `false`                        |
| `-mock-http-client`     | `MOCK_HTTP_CLIENT`     | Use in-memory stub for MaaS API                           | `false`                        |
| `-static-assets-dir`    | `STATIC_ASSETS_DIR`    | Directory to serve SPA frontend assets                    | `./static`                     |
| `-log-level`            | `LOG_LEVEL`            | `ERROR`, `WARN`, `INFO`, `DEBUG`                          | `info`                         |
| `-allowed-origins`      | `ALLOWED_ORIGINS`      | Comma-separated CORS origins                              | _(none)_                       |
| `-auth-method`          | `AUTH_METHOD`          | `internal` or `user_token`                                | `user_token` (CLI: `internal`) |
| `-auth-token-header`    | `AUTH_TOKEN_HEADER`    | Header to read the bearer token from                      | `x-forwarded-access-token`     |
| `-auth-token-prefix`    | `AUTH_TOKEN_PREFIX`    | Expected token prefix                                     | _(empty)_                      |
| `-cert-file`            | `CERT_FILE`            | TLS certificate path (enables HTTPS when paired with key) | _(none)_                       |
| `-key-file`             | `KEY_FILE`             | TLS key path                                              | _(none)_                       |
| `-insecure-skip-verify` | `INSECURE_SKIP_VERIFY` | Skip TLS verification for supported upstream calls (**dev only**; startup rejects it outside `-dev-mode=true`) | `false`                        |
| `-aitenant-namespace`   | `AITENANT_NAMESPACE`   | Namespace of the `AITenant` resources; must match the setting of the MaaS controller | `ai-tenants`                   |

### TLS

If both `cert-file` and `key-file` are provided the server starts with HTTPS.

When TLS is enabled (`-cert-file` and `-key-file` both set), the HTTPS listener resolves its TLS policy (minimum version and cipher suites) from the OpenShift cluster-wide TLS security profile (`apiservers.config.openshift.io/cluster`) instead of using a fixed configuration. The listener re-reads the profile periodically and gracefully restarts to apply changes without a pod restart. This requires permission to read (`get`) the `apiservers` resource in the `config.openshift.io` API group (granted via the module's ClusterRole). Startup fails closed if the profile read is denied (403/401) or the profile is malformed. On non-OpenShift clusters (the API group is absent) and on transient API errors, the listener falls back to Mozilla Intermediate defaults (TLS 1.2). Note the startup vs. reload distinction: the Intermediate fallback on transient errors applies only at **startup**; during a periodic **reload**, any failed profile read (transient, denied, or malformed) instead **retains the current configuration** and keeps serving, re-applying automatically on the next clean read. The cluster profile's cipher list governs only TLS 1.2 and earlier — Go always manages TLS 1.3 cipher suites itself, so they cannot be restricted through the profile (this applies to Custom profiles too). The reload retention described here applies to *failed* reads; a successful read that finds the APIServer config API absent (`NotFound`) resolves to Intermediate rather than retaining the previous policy.

## Endpoints

Most API groups live under `/api/v1/`. Health is unprefixed.

| Group                    | Sample paths                                                                                                                                                                          |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Health                   | `GET /healthcheck`                                                                                                                                                                    |
| User / identity          | `GET /api/v1/user`, `GET /api/v1/whoami`                                                                                                                                              |
| Namespaces               | `GET /api/v1/namespaces` (dev / mock mode only)                                                                                                                                       |
| Models                   | `GET /api/v1/models` (optional `x-maas-tenant` header)                                                                                                                                |
| Gateway                  | `GET /api/v1/gateway-url` (optional `x-maas-tenant` header)                                                                                                                           |
| Tenants                  | `GET /api/v1/tenants`                                                                                                                                                                 |
| API keys                 | `POST /api/v1/api-keys` (optional `x-maas-tenant` header), `GET /api/v1/api-keys`, `DELETE /api/v1/api-keys/:id`                                                                      |
| MaaS subscriptions       | `GET /api/v1/subscriptions`, `GET /api/v1/subscriptions/:id`, `GET /api/v1/admin-subscriptions` (optional `x-maas-tenant` header)                                                     |
| Usage dashboards         | `GET /api/v1/usage-dashboards` (optional `x-maas-tenant` header)                                                                                                                      |
| Kubernetes subscriptions | `GET /api/v1/all-subscriptions`, `GET /api/v1/subscription-info/:name`, `POST /api/v1/new-subscription`, `PUT /api/v1/update-subscription/:name`, `DELETE /api/v1/subscription/:name` (optional `x-maas-tenant` header) |
| Auth policies            | `GET /api/v1/all-policies`, `GET /api/v1/view-policy/:name`, `POST /api/v1/new-policy`, `PUT /api/v1/update-policy/:name`, `DELETE /api/v1/delete-policy/:name` (optional `x-maas-tenant` header) |
| Resource YAML            | `GET /api/v1/yaml` (optional `x-maas-tenant` header)                                                                                                                                  |
| Templates                | `GET/POST /api/v1/service-templates`, `GET/PUT/DELETE /api/v1/service-templates/:id` (mock data, only with `MOCK_HTTP_CLIENT=true`)                                                   |
| Org templates            | `GET /api/v1/organization-service-templates`, `POST .../:id/enable`, `PUT .../:id/groups`, `POST .../:id/disable` (mock data, only with `MOCK_HTTP_CLIENT=true`)                      |

With `MOCK_HTTP_CLIENT=true`, `GET /api/v1/admin-subscriptions` (the list for the organization admin), `GET /api/v1/subscriptions` and `GET /api/v1/subscriptions/:id` read the same fixed list. A service template that is enabled while the BFF runs does not appear there, and disabling one does not remove its subscription.

Organization template endpoints require an organization admin. The mock identity qualifies; [`me-response.json`](./internal/integrations/maas/testdata/me-response.json) with `"roles": []` makes those calls return 403. When MaaS itself refuses the caller with a 403 and the request has the optional `x-maas-tenant` header, they return 404 `tenant_forbidden_mapped`, like the other routes with this header.

See [`openapi.yaml`](./openapi.yaml) for full request/response shapes and [`CONSUMERS.md`](./CONSUMERS.md) for the stable inter-BFF contract.

## Sample Local Calls

When running with mocked clients (`MOCK_K8S_CLIENT=true MOCK_HTTP_CLIENT=true`), the user `user@example.com` has access to all endpoints.

```shell
curl -i localhost:4000/healthcheck

curl -i -H "kubeflow-userid: user@example.com" localhost:4000/api/v1/user

curl -i -H "kubeflow-userid: user@example.com" localhost:4000/api/v1/models

# Namespaces — only available in dev/mock mode
curl -i -H "kubeflow-userid: user@example.com" localhost:4000/api/v1/namespaces
```

## Authentication Modes

Set via `--auth-method` / `AUTH_METHOD`:

- **`internal`** (CLI default): Impersonates the user identified in the `kubeflow-userid` (and optional `kubeflow-groups`) headers using cluster or local kubeconfig credentials. Used for standalone and kubeflow modes.
- **`user_token`** (`make run` default): Extracts a bearer token from the configured header/prefix and performs a `SelfSubjectAccessReview`. Used for federated/RHOAI mode.

### Overriding the token header / prefix

If your proxy passes the token in a non-standard header:

```shell
make run AUTH_METHOD=user_token AUTH_TOKEN_HEADER=x-forwarded-access-token AUTH_TOKEN_PREFIX=""
```

## CORS

CORS headers are disabled by default. Enable them via `ALLOWED_ORIGINS`:

```shell
# Allow a specific origin
make run ALLOWED_ORIGINS="http://localhost:9104"

# Allow all origins (not recommended for production)
make run ALLOWED_ORIGINS="*"
```

Alternatively, set the `ALLOWED_ORIGINS` environment variable or pass `--allowed-origins=<origins>` on the command line.

## TLS

To enable HTTPS, provide both `CERT_FILE` and `KEY_FILE`:

```shell
make run CERT_FILE=/path/to/tls.crt KEY_FILE=/path/to/tls.key
```

For local development against a cluster with self-signed certificates:

```shell
make run DEV_MODE=true INSECURE_SKIP_VERIFY=true
```

> **Warning:** `INSECURE_SKIP_VERIFY=true` must never be used in production.
>
> Tenant discovery honors this setting only in development mode. Outside development, startup rejects it; use a trusted CA bundle configured with `--bundle-paths`.

## Linting

```shell
cd packages/maas/bff && make lint
```

Uses `golangci-lint`. Install it locally with:

```shell
make golangci-lint
```

## Building and Deploying

Build the binary:

```shell
make build
```

The binary is written to `bin/`. You can also build container images from the package root:

```shell
# Federated (PatternFly) image
make docker-build-federated

# Standalone (MUI) image
make docker-build-standalone
```
