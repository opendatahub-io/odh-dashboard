# Modular Architecture Starter BFF (Minimal)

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

| Flag                                   | Env Var                               | Description                                                                               |
| -------------------------------------- | ------------------------------------- | ----------------------------------------------------------------------------------------- |
| `-port`                                | `PORT`                                | Listen port (default 4000)                                                                |
| `-deployment-mode`                     | `DEPLOYMENT_MODE`                     | `standalone` or `integrated` (default `standalone`)                                       |
| `-dev-mode`                            | `DEV_MODE`                            | Enables development-only behaviors, including local cluster access                        |
| `-mock-k8s-client`                     | `MOCK_K8S_CLIENT`                     | Use in‑memory stub for namespace/user resolution                                          |
| `-static-assets-dir`                   | `STATIC_ASSETS_DIR`                   | Directory to serve single‑page frontend assets                                            |
| `-log-level`                           | `LOG_LEVEL`                           | ERROR, WARN, INFO, DEBUG (default INFO)                                                   |
| `-allowed-origins`                     | `ALLOWED_ORIGINS`                     | Comma separated CORS origins                                                              |
| `-auth-method`                         | `AUTH_METHOD`                         | `user_token` (default, recommended) or `internal` (Kubeflow only)                         |
| `-auth-token-header`                   | `AUTH_TOKEN_HEADER`                   | Header to read token from (default `x-forwarded-access-token` for ODH)                    |
| `-auth-token-prefix`                   | `AUTH_TOKEN_PREFIX`                   | Expected value prefix (default empty for ODH; use `Bearer` with standard `Authorization`) |
| `-client-qps`                          | `CLIENT_QPS`                          | Kubernetes client request rate limit (default 30 QPS; client-go defaults to 5)            |
| `-client-burst`                        | `CLIENT_BURST`                        | Kubernetes client request burst limit (default 60; client-go defaults to 10)              |
| `-cert-file`                           | `CERT_FILE`                           | TLS certificate path (enables TLS when paired with key)                                   |
| `-key-file`                            | `KEY_FILE`                            | TLS key path                                                                              |
| `-insecure-skip-verify`                | `INSECURE_SKIP_VERIFY`                | Skip upstream TLS verify (dev only)                                                       |
| `-mock-bff-clients`                    | `MOCK_BFF_CLIENTS`                    | Use mock BFF clients (no real HTTP calls to other BFFs)                                   |
| `-bff-data-registry-service-name`      | `BFF_DATA_REGISTRY_SERVICE_NAME`      | Data Registry BFF service name; empty disables connected-asset lookups                    |
| `-bff-data-registry-service-namespace` | `BFF_DATA_REGISTRY_SERVICE_NAMESPACE` | Data Registry BFF namespace; defaults to this pod's namespace                             |
| `-bff-data-registry-service-port`      | `BFF_DATA_REGISTRY_SERVICE_PORT`      | Data Registry BFF service port (default 9143)                                             |
| `-bff-data-registry-tls-enabled`       | `BFF_DATA_REGISTRY_TLS_ENABLED`       | Use HTTPS for inter-BFF calls (disabling requires `DEV_MODE=true`)                        |
| `-bff-data-registry-auth-token-header` | `BFF_DATA_REGISTRY_AUTH_TOKEN_HEADER` | User-token header expected by the Data Registry BFF (default `x-forwarded-access-token`)  |
| `-bff-data-registry-auth-token-prefix` | `BFF_DATA_REGISTRY_AUTH_TOKEN_PREFIX` | User-token prefix expected by the Data Registry BFF (default empty)                       |
| `-bff-data-registry-dev-url`           | `BFF_DATA_REGISTRY_DEV_URL`           | Local Data Registry BFF URL override, including `/api/v1`                                 |
| `-bff-data-registry-timeout-seconds`   | `BFF_DATA_REGISTRY_TIMEOUT_SECONDS`   | Deadline for connected-asset lookups (default 5)                                          |

### Local development with Data Registry

Connected-asset lookups are opt-in for local development. Start DCH with
`make dev-start-federated` and set `BFF_DATA_REGISTRY_DEV_URL` either in
`packages/data-connect-hub/.env.local` or inline:

```bash
BFF_DATA_REGISTRY_DEV_URL=http://127.0.0.1:4005/api/v1 make dev-start-federated
```

Setting the URL enables the Data Registry target locally; no service name is
required. In-cluster deployments get the service name from the operator.

Run the Data Registry BFF on a port that does not collide with the main
dashboard backend. If it uses `4000` and the dashboard backend already owns
`127.0.0.1:4000`, use `http://[::1]:4000/api/v1`. The URL must include `/api/v1`.

### TLS

If both `cert-file` and `key-file` are provided the server starts with HTTPS.

When TLS is enabled (`-cert-file` and `-key-file` both set), the HTTPS listener resolves its TLS policy (minimum version and cipher suites) from the OpenShift cluster-wide TLS security profile (`apiservers.config.openshift.io/cluster`) instead of using a fixed configuration. The listener re-reads the profile periodically and gracefully restarts to apply changes without a pod restart. This requires permission to read (`get`) the `apiservers` resource in the `config.openshift.io` API group (granted via the module's ClusterRole). Startup fails closed if the profile read is denied (403/401) or the profile is malformed. On non-OpenShift clusters (the API group is absent) and on transient API errors, the listener falls back to Mozilla Intermediate defaults (TLS 1.2). Note the startup vs. reload distinction: the Intermediate fallback on transient errors applies only at **startup**; during a periodic **reload**, any failed profile read (transient, denied, or malformed) instead **retains the current configuration** and keeps serving, re-applying automatically on the next clean read. The cluster profile's cipher list governs only TLS 1.2 and earlier — Go always manages TLS 1.3 cipher suites itself, so they cannot be restricted through the profile (this applies to Custom profiles too). The reload retention described here applies to _failed_ reads; a successful read that finds the APIServer config API absent (`NotFound`) resolves to Intermediate rather than retaining the previous policy.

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
4. Create a handler in `internal/api/`. Use the `bffclient.AttachBFFClient()` middleware to attach a client to the request context, or create a client directly from `app.bffClientFactory` when the lookup needs a custom timeout/error policy (the Data Registry connected-assets handler does this).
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
