# Data Connect Hub BFF

Minimal backend-for-frontend providing only core endpoints required by the starter UI.

## Dependencies

- Go >= 1.26

## Scope

This trimmed service exposes ONLY:

- GET `/healthcheck` – liveness probe
- GET `/healthcheck/backend` – checks the upstream Data Connect Hub REST service
- GET `/api/v1/user` – returns the authenticated (mock) user
- GET `/api/v1/namespaces` – list namespaces available to the authenticated user, using core Namespaces when cluster-wide listing succeeds and OpenShift Projects when that listing is forbidden

All former Mod Arch–related endpoints, validation, mocks and OpenAPI dependencies were removed.

## Development

Run the following command to build the BFF:

```shell
make build
```

After building it, you can run our app with:

```shell
make run
```

If you want to use a different port or mock kubernetes client you can run:

```shell
make run PORT=8000 MOCK_K8S_CLIENT=true
```

If you want to change the log level on deployment, add the LOG_LEVEL argument when running, supported levels are: ERROR, WARN, INFO, DEBUG. The default level is INFO.

```shell
# Run with debug logging
make run LOG_LEVEL=DEBUG
```

## Flags / Environment Variables

| Flag | Env Var | Description |
|------|---------|-------------|
| `-port` | `PORT` | Listen port (default 4000) |
| `-deployment-mode` | `DEPLOYMENT_MODE` | `standalone` or `integrated` (default `standalone`) |
| `-dev-mode` | `DEV_MODE` | Enables development-only behaviors, including local cluster access |
| `-mock-k8s-client` | `MOCK_K8S_CLIENT` | Use in‑memory stub for namespace/user resolution |
| `-static-assets-dir` | `STATIC_ASSETS_DIR` | Directory to serve single‑page frontend assets |
| `-log-level` | `LOG_LEVEL` | ERROR, WARN, INFO, DEBUG (default INFO) |
| `-allowed-origins` | `ALLOWED_ORIGINS` | Comma separated CORS origins |
| `-auth-method` | `AUTH_METHOD` | `user_token` (default, recommended) or `internal` (Kubeflow only) |
| `-auth-token-header` | `AUTH_TOKEN_HEADER` | Header to read token from (default `x-forwarded-access-token` for ODH) |
| `-auth-token-prefix` | `AUTH_TOKEN_PREFIX` | Expected value prefix (default empty for ODH; use `Bearer` with standard `Authorization`) |
| `-client-qps` | `CLIENT_QPS` | Kubernetes client request rate limit (default 30 QPS; client-go defaults to 5) |
| `-client-burst` | `CLIENT_BURST` | Kubernetes client request burst limit (default 60; client-go defaults to 10) |
| `-cert-file` | `CERT_FILE` | TLS certificate path (enables TLS when paired with key) |
| `-key-file` | `KEY_FILE` | TLS key path |
| `-insecure-skip-verify` | `INSECURE_SKIP_VERIFY` | Skip upstream TLS verify (dev only) |
| `-mock-bff-clients` | `MOCK_BFF_CLIENTS` | Use mock BFF clients (no real HTTP calls to other BFFs) |

### TLS

If both `cert-file` and `key-file` are provided the server starts with HTTPS.

When TLS is enabled (`-cert-file` and `-key-file` both set), the HTTPS listener resolves its TLS policy (minimum version and cipher suites) from the OpenShift cluster-wide TLS security profile (`apiservers.config.openshift.io/cluster`) instead of using a fixed configuration. The listener re-reads the profile periodically and gracefully restarts to apply changes without a pod restart. This requires permission to read (`get`) the `apiservers` resource in the `config.openshift.io` API group (granted via the module's ClusterRole). Startup fails closed if the profile read is denied (403/401) or the profile is malformed. On non-OpenShift clusters (the API group is absent) and on transient API errors, the listener falls back to Mozilla Intermediate defaults (TLS 1.2). Note the startup vs. reload distinction: the Intermediate fallback on transient errors applies only at **startup**; during a periodic **reload**, any failed profile read (transient, denied, or malformed) instead **retains the current configuration** and keeps serving, re-applying automatically on the next clean read. The cluster profile's cipher list governs only TLS 1.2 and earlier — Go always manages TLS 1.3 cipher suites itself, so they cannot be restricted through the profile (this applies to Custom profiles too). The reload retention described here applies to *failed* reads; a successful read that finds the APIServer config API absent (`NotFound`) resolves to Intermediate rather than retaining the previous policy.

## Running the linter locally

The BFF directory uses golangci-lint to combine multiple linters for a more comprehensive linting process. To install and run simply use:

```shell
cd clients/ui/bff
make lint
```

For more information on configuring golangci-lint see the [documentation](https://golangci-lint.run/).

## Building and Deploying

Run the following command to build the BFF:

```shell
make build
```

The BFF binary will be inside `bin` directory

You can also build BFF docker image with:

```shell
make docker-build
```

## Endpoints

The following endpoints are available plus static asset serving (index.html fallback):

```text
GET /healthcheck
GET /healthcheck/backend
GET /api/v1/user
GET /api/v1/namespaces
```

### Sample local calls

When running with the mocked Kubernetes client (MOCK_K8S_CLIENT=true), the user `user@example.com` has RBAC allowing the authenticated endpoints.

```shell
curl -i localhost:4000/healthcheck
curl -i localhost:4000/healthcheck/backend
curl -i -H "kubeflow-userid: user@example.com" localhost:4000/api/v1/user
curl -i -H "kubeflow-userid: user@example.com" localhost:4000/api/v1/namespaces
```

### Inter-BFF Communication

The BFF includes a `bffclient` package (`internal/integrations/bffclient/`) that provides the scaffolding for calling other BFF services in a multi-BFF pod deployment. The package is target-agnostic — teams wire up their own target BFF endpoints on top of this infrastructure.

#### Architecture

```
┌──────────────────────────────────────────────────────────────┐
│                        ODH Dashboard Pod                     │
├──────────────────────────────────────────────────────────────┤
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────────┐   │
│  │  Gen-AI BFF  │──│   MaaS BFF   │──│ Model Registry   │   │
│  │    :8143     │  │    :8243     │  │   BFF :8043      │   │
│  └──────────────┘  └──────────────┘  └──────────────────┘   │
│         │                  │                    │            │
│  ┌──────────────┐          │                    │            │
│  │  MLflow BFF  │──────────┴────────────────────┘            │
│  │    :8343     │     Inter-BFF HTTP Calls                   │
│  └──────────────┘  (K8s service DNS or localhost)            │
└──────────────────────────────────────────────────────────────┘
```

#### Adding a BFF target

1. Add target-specific config fields to `internal/config/environment.go` (e.g. `BFF<Target>ServiceName`, `BFF<Target>ServicePort`, etc.)
2. Add corresponding CLI flags to `cmd/main.go`
3. Apply config overrides in `NewApp()` in `internal/api/app.go`
4. Create a handler in `internal/api/` using `bffclient.GetClient()` and `bffclient.AttachBFFClient()` middleware
5. Wire routes in `Routes()`

See the `bffclient` package README and the implementation spec for detailed guidance.

### Authentication modes

Two modes are supported (flag `--auth-method` / env `AUTH_METHOD`):

- **user_token** (default, recommended): extracts a bearer token from the configured header (default `x-forwarded-access-token` for ODH/RHOAI) and performs SelfSubjectAccessReview. This is the standard authentication method for ODH/RHOAI deployments and is recommended for most use cases including mock/development mode.
- **internal** (Kubeflow only): impersonates the provided `kubeflow-userid` (and optional `kubeflow-groups`) headers using a cluster or local kubeconfig credential. Only use this mode for Kubeflow Central Dashboard deployments.

> **Note:** For local development in mock mode, use `user_token` authentication (the default). The `internal` mode is only needed for Kubeflow-specific deployments.

### Overriding token header / prefix

By default, the BFF expects the token in the `x-forwarded-access-token` header with no prefix (ODH/RHOAI default). If using the standard `Authorization` header, set the prefix to `Bearer`.

If you're integrating with a proxy or tool that uses a different header, you can override this behavior using environment variables or Makefile arguments.

```shell
make run AUTH_METHOD=user_token AUTH_TOKEN_HEADER=X-Forwarded-Access-Token AUTH_TOKEN_PREFIX=""
```

This will configure the BFF to extract the raw token from the following header:

```shell
X-Forwarded-Access-Token: <your-token>
```

### Enabling CORS

When serving the UI directly from the BFF there is no need for any CORS headers to be served, by default they are turned off for security reasons.

If you need to enable CORS for any reasons you can add origins to the allow-list in several ways:

##### Via the make command

Add the following parameter to your command: `ALLOWED_ORIGINS` this takes a comma separated list of origins to permit serving to, alterantively you can specify the value `*` to allow all origins, **Note this is not recommended in production deployments as it poses a security risk**

Examples:

```shell
# Allow only the origin http://example.com:8081
make run ALLOWED_ORIGINS="http://example.com:8081"

# Allow the origins http://example.com and http://very-nice.com
make run ALLOWED_ORIGINS="http://example.com,http://very-nice.com"

# Allow all origins
make run ALLOWED_ORIGINS="*"

# Explicitly disable CORS (default behaviour)
make run ALLOWED_ORIGINS=""
```

#### Via environment variable

Setting CORS via environment variable follows the same rules as using the Makefile, simply set the environment variable `ALLOWED_ORIGINS` with the same value as above.

#### Via command line argument

Setting CORS via command line arguments follows the same rules as using the Makefile. Simply add the `--allowed-origins=` flag to your command.

Examples:

```shell
./bff --allowed-origins="http://my-domain.com,http://my-other-domain.com"
```

### Disabling TLS verification (development only)

For local development against a cluster with self-signed certificates, you may disable TLS certificate verification. The BFF accepts this setting only when development mode is enabled and no server certificate is configured.

**Local development:**

```shell
./bin/bff --dev-mode --insecure-skip-verify
# or
export DEV_MODE=true
export INSECURE_SKIP_VERIFY=true
```

> **Warning:** Only use in local development. Disabling certificate verification exposes forwarded bearer tokens to interception. TLS verification remains enabled by default and the BFF rejects this setting outside development mode or when a server certificate is configured.

## Inter-BFF Communication (DCH → DR)

### Connection asset lookup

`GET /api/v1/connections/{id}/assets?namespace={project}` returns Data Registry table and volume
summaries in `{ "data": { "assets": [...] } }`. It requires `get` access to DCH `data-connections`
in the selected project and forwards the caller's token to the Data Registry BFF. Registry access
is authorized upstream. The lookup does not check connection existence or affect deletion.
See the [OpenAPI contract](../api/openapi/data-connect-hub.yaml) for response fields and errors.

Configure `BFF_DATA_REGISTRY_SERVICE_NAME`, `BFF_DATA_REGISTRY_SERVICE_NAMESPACE`,
`BFF_DATA_REGISTRY_SERVICE_PORT` (default `9143`), and `BFF_DATA_REGISTRY_TLS_ENABLED` (default
`true`). An empty service name leaves the target disabled unless a development URL is supplied.
The operator supplies service coordinates through optional keys in `data-connect-hub-params`
while the Data Registry module is deployed or degraded, and rolls the DCH deployment when
those coordinates change. Both modules' NetworkPolicies permit the DCH-to-DR call on TCP `9143`.

`BFF_DATA_REGISTRY_AUTH_TOKEN_HEADER` defaults to `x-forwarded-access-token`, and
`BFF_DATA_REGISTRY_AUTH_TOKEN_PREFIX` defaults to empty. The client uses the existing trusted CA
bundles. `BFF_DATA_REGISTRY_TIMEOUT_SECONDS` defaults to `5` and covers both the middleware's
advisory availability check and the lookup. The availability check does not gate the request.

For local development, set `DEV_MODE=true` and `BFF_DATA_REGISTRY_DEV_URL` to the DR BFF URL
including `/api/v1`. HTTP is accepted only for loopback IP literals in development mode.
Run the DR BFF on a separate port to avoid the main dashboard backend on `4000`, then start
DCH with the override in `packages/data-connect-hub/.env.local` or on the command line:

```bash
BFF_DATA_REGISTRY_DEV_URL=http://127.0.0.1:4005/api/v1 make dev-start-federated
```

No service name is required when a development URL is supplied. An IPv6 loopback override
such as `http://[::1]:4005/api/v1` is also supported. The BFF Makefile forwards the service name,
development URL, and token header/prefix overrides to the process.

Use `MOCK_BFF_CLIENTS=true` with a configured DR target for offline development: connection
`550e8400-e29b-41d4-a716-446655440001` returns a table and a volume; other valid IDs return an
empty array. Invalid request parameters still fail validation.

Only a successful lookup can return an empty array. Unconfigured or unavailable DR returns `503`,
deadline expiry returns `504`, and invalid responses return `502`. Registry `400`, `401`, `403`,
and `404` responses retain their status with sanitized DCH error bodies. No raw upstream response
body is included in errors or lookup diagnostics. Redirects are rejected for this target.
If the caller cancels the request, the upstream lookup is cancelled and no response is written.
