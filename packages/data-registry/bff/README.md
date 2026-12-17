# Data Registry Dashboard BFF

Backend-for-frontend providing the Data Registry Dashboard's native endpoints and proxy to the
upstream Data Registry API.

## Dependencies

- Go >= 1.26.0

## Scope

This service exposes:

- GET `/healthcheck` – liveness probe
- GET `/api/v1/user` – returns the authenticated (mock) user
- GET `/api/v1/namespaces` – list namespaces using the authenticated caller's Kubernetes permissions
- GET `/api/v1/connections/{namespace}` – list Data Connections available in the selected project
- GET `/api/v1/registry-access?namespace=<project>` – the caller's create, patch, and delete decisions for Data Registry writes in that project
- GET, PUT `/api/v1/global-project/setting` – read and compare-and-swap the desired global-project ConfigMap using the caller token
- GET `/api/v1/global-project/discovery` – return the saved global-project selection to authenticated consumers
- `/api/v1/*` (catchall, minus the explicit BFF routes above) – Data Registry API
  proxy (Iceberg REST-shaped API with RHOAI extensions). See
  [Data Registry API proxy](#data-registry-api-proxy) below.

All former Mod Arch–related endpoints, validation, mocks and OpenAPI dependencies (other than the
vendored Data Registry contract) were removed.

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

| Flag                            | Env Var                        | Description                                                                                                           |
| ------------------------------- | ------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `-port`                         | `PORT`                         | Listen port (default 4000)                                                                                            |
| `-deployment-mode`              | `DEPLOYMENT_MODE`              | `standalone` or `federated` (default `standalone`)                                                                    |
| `-dev-mode`                     | `DEV_MODE`                     | Enables relaxed behaviors (namespaces listing, etc.)                                                                  |
| `-mock-k8s-client`              | `MOCK_K8S_CLIENT`              | Use in‑memory stub for namespace/user resolution                                                                      |
| `-static-assets-dir`            | `STATIC_ASSETS_DIR`            | Directory to serve single‑page frontend assets                                                                        |
| `-log-level`                    | `LOG_LEVEL`                    | ERROR, WARN, INFO, DEBUG (default INFO)                                                                               |
| `-allowed-origins`              | `ALLOWED_ORIGINS`              | Comma separated CORS origins                                                                                          |
| `-auth-method`                  | `AUTH_METHOD`                  | `user_token` only; uses the authenticated RHOAI/ODH user token                                                        |
| `-auth-token-header`            | `AUTH_TOKEN_HEADER`            | Header to read token from (default `x-forwarded-access-token` for ODH)                                                |
| `-auth-token-prefix`            | `AUTH_TOKEN_PREFIX`            | Expected value prefix (default empty for ODH; use `Bearer` with standard `Authorization`)                             |
| `-cert-file`                    | `CERT_FILE`                    | TLS certificate path (enables TLS when paired with key)                                                               |
| `-key-file`                     | `KEY_FILE`                     | TLS key path                                                                                                          |
| `-insecure-skip-verify`         | `INSECURE_SKIP_VERIFY`         | Skip upstream TLS verify (dev only)                                                                                   |
| `-mock-bff-clients`             | `MOCK_BFF_CLIENTS`             | Use mock BFF clients (no real HTTP calls to other BFFs)                                                               |
| `-bff-clients-allow-insecure-http` | `BFF_CLIENTS_ALLOW_INSECURE_HTTP` | Allow plaintext inter-BFF HTTP in development only; default `false`                                                   |
| `-data-registry-api-url`        | `DATA_REGISTRY_API_URL`        | HTTPS base URL for remote upstreams; HTTP is allowed only for loopback IP literals in local dev/tests. Overrides ConfigMap lookup when set |
| `-data-registry-configmap-name` | `DATA_REGISTRY_CONFIGMAP_NAME` | Name of the ConfigMap (in the pod's own namespace) holding the Data Registry API URL (default `data-registry-config`) |
| `-data-registry-configmap-key`  | `DATA_REGISTRY_CONFIGMAP_KEY`  | Key within that ConfigMap holding the URL (default `apiURL`)                                                          |
| `-data-registry-namespace`      | `DATA_REGISTRY_NAMESPACE`      | Namespace containing the global-project selection ConfigMap; falls back to `POD_NAMESPACE`, then empty                |

### TLS

If both `cert-file` and `key-file` are provided the server starts with HTTPS.

When TLS is enabled (`-cert-file` and `-key-file` both set), the HTTPS listener resolves its TLS policy (minimum version and cipher suites) from the OpenShift cluster-wide TLS security profile (`apiservers.config.openshift.io/cluster`) instead of using a fixed configuration. The listener re-reads the profile periodically and gracefully restarts to apply changes without a pod restart. This requires permission to read (`get`) the `apiservers` resource in the `config.openshift.io` API group (granted via the module's ClusterRole). Startup fails closed if the profile read is denied (403/401) or the profile is malformed. On non-OpenShift clusters (the API group is absent) and on transient API errors, the listener falls back to Mozilla Intermediate defaults (TLS 1.2). Note the startup vs. reload distinction: the Intermediate fallback on transient errors applies only at **startup**; during a periodic **reload**, any failed profile read (transient, denied, or malformed) instead **retains the current configuration** and keeps serving, re-applying automatically on the next clean read. The cluster profile's cipher list governs only TLS 1.2 and earlier — Go always manages TLS 1.3 cipher suites itself, so they cannot be restricted through the profile (this applies to Custom profiles too). The reload retention described here applies to *failed* reads; a successful read that finds the APIServer config API absent (`NotFound`) resolves to Intermediate rather than retaining the previous policy.

## Running the linter locally

The BFF directory uses golangci-lint to combine multiple linters for a more comprehensive linting process. To install and run simply use:

```shell
cd packages/data-registry/bff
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

```text
GET /healthcheck
GET /api/v1/user
GET /api/v1/namespaces   (authenticated requests)
GET /api/v1/connections/<namespace>
GET /api/v1/registry-access?namespace=<project>
GET /api/v1/global-project/setting
PUT /api/v1/global-project/setting
GET /api/v1/global-project/discovery
/api/v1/*                (Data Registry API proxy catchall, see below)
```

Static assets (index.html fallback) are also served for any other path.

### OpenAPI Specification

The BFF's own contract — covering `/healthcheck`, `/api/v1/user`, `/api/v1/namespaces`, `/api/v1/connections/{namespace}`, `/api/v1/registry-access`, the global-project Settings/discovery routes, and every
Data Registry proxy route below — is documented at
[`openapi/src/data-registry.yaml`](openapi/src/data-registry.yaml). Proxy route schemas are referenced via
cross-file `$ref` into the vendored [`openapi/src/data-registry-api.yaml`](openapi/src/data-registry-api.yaml)
contract described next, since responses are relayed verbatim.

This module has no generated Go or TypeScript client workflow. The typed frontend API wrapper for
the new BFF endpoints is maintained in `frontend/src/app/api/dataRegistry.ts` alongside the
OpenAPI contract.

### Global-project APIs

The Settings dropdown uses the host Dashboard ProjectsContext to display the caller-visible Active
projects. Settings GET/PUT use the authenticated caller token to read or update the exact
`data-registry-global-project-selection` ConfigMap. GET returns the saved value even if it is not in
the current Dashboard project list, allowing the UI to flag it for correction. Before saving a
nonempty selection, the BFF lists OpenShift Projects (`project.openshift.io/v1/projects`) using the
caller token and confirms that the target is caller-visible, Active, and eligible. This
server-side check remains authoritative; a denied list or update fails the save, with no
service-account fallback. The ConfigMap update uses Kubernetes resourceVersion compare-and-swap.

Discovery first authenticates the caller through the existing Kubernetes identity flow, then reads
the exact selection ConfigMap with the BFF's in-cluster service-account client. The endpoint returns
only the selection state and project namespace, so catalog viewers do not need direct ConfigMap
`get` access. The module's existing ClusterRole already grants its service account ConfigMap
`get`, `list`, and `watch`; this change adds no RBAC grant. Settings operations and catalog proxy
calls continue to use the caller token, with the latter forwarded to the upstream Data Registry
API.

### Sample local calls

When running with the mocked Kubernetes client (MOCK_K8S_CLIENT=true), the mock user can call the
native endpoints that are enabled for the selected development mode.

```shell
curl -i localhost:4000/healthcheck
curl -i -H "x-forwarded-access-token: FAKE_CLUSTER_ADMIN_TOKEN" localhost:4000/api/v1/user
curl -i -H "x-forwarded-access-token: FAKE_CLUSTER_ADMIN_TOKEN" localhost:4000/api/v1/namespaces   # (dev / mock only)
```

### Data Registry API proxy

Under `/api/v1/*` (minus the explicit `/api/v1/user`, `/api/v1/namespaces`, `/api/v1/connections/{namespace}`, and `/api/v1/registry-access` handlers
above), the BFF is a **pure passthrough proxy** — a "dumb proxy" — to the upstream Data Registry
API (an Iceberg REST-shaped API with RHOAI extensions). It performs no
authorization, data persistence, or business logic of its own. See
[RHAI-415](https://redhat.atlassian.net/browse/RHAI-415) and the parent epic
([RHAI-366](https://redhat.atlassian.net/browse/RHAI-366)) for background.

- **Contract**: vendored at [`openapi/src/data-registry-api.yaml`](openapi/src/data-registry-api.yaml)
  from [opendatahub-io/data-registry](https://github.com/opendatahub-io/data-registry)'s
  `api-contract/data-registry-api.yaml`. Keep this snapshot synchronized in the implementation PR
  that changes the backend contract; direct API consumers should use the public contract as the
  source of truth.
- **Routing**: a single catchall handler, `DataRegistryReverseProxy`
  (`internal/api/registry_proxy_handler.go`), is mounted once on the `DataRegistryPathPrefix+"/"`
  subtree in `Routes()` (`internal/api/app.go`) — there is no per-operation route list. Any
  method/path under the prefix is forwarded as-is; new upstream endpoints become reachable
  without any BFF change. This was an explicit design call (see the RHAI-415 review thread):
  per-route registration gives more visibility but requires manual upkeep as the backend evolves,
  while the BFF's role here is purely to relay — so catchall was chosen.
- **Implementation**: built on `net/http/httputil.ReverseProxy`
  (`internal/proxy/reverse_proxy.go`, `NewDataRegistryReverseProxy`) rather than a hand-rolled
  HTTP client + byte-copy, so streaming, hop-by-hop header handling, and error semantics follow
  the standard library's proxy semantics. `DataRegistryReverseProxy` wraps it with the BFF's own
  config/auth guards (503 if unconfigured, 401 if no bearer token) before delegating.
- **Path shape**: `DataRegistryPathPrefix` is `/api/v1` — the same value as `ApiPathPrefix`, so
  the publicly exposed route shape matches every other BFF in the monorepo. Only the literal
  `/api` segment is stripped before forwarding upstream, so `/api/v1/{project}/namespaces/{collection}/...`
  becomes upstream `/v1/{project}/namespaces/{collection}/...`, matching the vendored OpenAPI
  contract's own `/v1` root exactly. `project` is the RHOAI project (K8s namespace, used by the
  upstream server for SAR) and `collection` is the Iceberg namespace within that project. The
  non-project-scoped route (`/api/v1/config`) needs no special-casing — it's
  just more paths under the same catchall.
- **Auth**: the caller's bearer token (extracted by `InjectRequestIdentity` from the configured
  token header) is forwarded upstream as `Authorization: Bearer <token>` — rebuilt fresh from
  the verified identity, never copied verbatim from the incoming request. The Data Registry
  server's own `kube-rbac-proxy` sidecar performs the actual TokenReview/SAR
  against the `project` path segment; the BFF does not perform its own authorization for these
  routes.
- **Relaying**: request method, body, and the raw query string are forwarded unchanged (query
  string matters for e.g. `/api/v1/{project}/search`). Headers are forwarded unchanged **except**
  `Authorization` (always rebuilt, see above), the configured incoming auth-token header (e.g.
  `x-forwarded-access-token` — see `-auth-token-header` above; never relayed verbatim either, for
  the same reason as `Authorization`), and caller-supplied `X-User` plus legacy Kubeflow identity
  headers — the upstream contract trusts those identity headers for attribution, so caller values
  are always stripped. The BFF sets `X-User` from the verified Kubernetes identity; service
  accounts retain the canonical `system:serviceaccount:<namespace>:<name>` form so equal names in
  different namespaces remain distinguishable. The upstream response
  status, body, and headers are relayed back verbatim by `httputil.ReverseProxy` — including error
  responses, so Iceberg REST error shapes (`{"error": {"message", "type", "code"}}`) reach the
  frontend untransformed.
- **Configuration**: the upstream base URL comes from `-data-registry-api-url`/`DATA_REGISTRY_API_URL`
  when set (local dev/tests), otherwise from a ConfigMap in the pod's own namespace, resolved via a
  bounded-timeout lookup at startup (name/key configurable, see flags table above). Validation
  (`internal/helpers/url.go`, `ValidateUpstreamURL`) requires an absolute HTTPS URL with no
  userinfo, query, or fragment. Plain HTTP is accepted only for loopback IP literals such as
  `127.0.0.1` and `::1` for local development and tests; use `http://127.0.0.1:PORT` or
  `http://[::1]:PORT` for these endpoints. `http://localhost:PORT` is rejected because only IP
  literals qualify for the plaintext exception. Remote HTTP is rejected because the BFF forwards
  the caller's bearer token. A base path (if any) is preserved and prepended to every
  forwarded request. HTTPS verification uses system roots and private CA bundles configured with
  `BUNDLE_PATHS`; keep `INSECURE_SKIP_VERIFY` disabled outside local development.
  If the ConfigMap isn't available yet at startup — e.g. the Data Registry backend from
  [RHAISTRAT-2381](https://redhat.atlassian.net/browse/RHAISTRAT-2381) hasn't been deployed —
  the BFF logs a warning, every `/api/v1/*` proxy route returns `503 Service Unavailable`, and a
  background retry loop (`internal/api/data_registry_discovery.go`, mirroring the MaaS BFF's
  discovery pattern) keeps polling the ConfigMap with exponential backoff. As soon as it appears,
  routes start working immediately — no pod restart required.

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
│  │    :8343     │     Inter-BFF HTTPS Calls (default)         │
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

#### Inter-BFF transport security

The built-in MaaS, Gen-AI, Model Registry and MLflow clients use HTTPS by default. Keep TLS
certificate verification enabled and add private service CA bundles through `BUNDLE_PATHS` when
needed.

For local development against a BFF that only serves HTTP, set
`BFF_CLIENTS_ALLOW_INSECURE_HTTP=true` (or `--bff-clients-allow-insecure-http`) together with
`DEV_MODE=true`. This opt-out is rejected outside development mode. Plaintext HTTP exposes
forwarded bearer tokens to anyone who can observe the connection, so do not enable it in a
deployed environment. The separate DCH client also uses HTTPS by default; its local-only opt-out
is `BFF_DCH_TLS_ENABLED=false`, which is accepted only when DCH is enabled and `DEV_MODE=true`.

### Authentication

Data Registry is an ODH Dashboard/RHOAI module and supports only `user_token` authentication.
The BFF extracts the user's OpenShift bearer token from the configured header (normally
`x-forwarded-access-token`) for caller-authorized Kubernetes requests and the Data Registry proxy.
It also uses its in-cluster service-account client for the startup API URL lookup and, after
authenticating the caller, the read-only global-project discovery lookup. The BFF does not
impersonate users. It continues to use the caller token for Settings reads and updates and every
asset request to the upstream Data Registry. The Settings save validates the requested project
against the caller-visible Active Project list before writing.

The authenticated request identity is propagated to both the typed and dynamic Kubernetes
clients. Project discovery first attempts the core Kubernetes Namespace API. When that list is
forbidden for the caller, the BFF falls back to the OpenShift Project API
(`project.openshift.io/v1/projects`), which applies the caller's visibility rules. The returned
projects are exposed through the existing namespaces endpoint for the Data Registry project
selector; the BFF does not list all projects and filter them using only the service account's
permissions.

> **Note:** Mock mode uses synthetic bearer tokens for local tests. The federated startup
> configuration uses `x-forwarded-access-token` without a prefix, matching the RHOAI/ODH proxy
> integration.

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

When serving the UI directly from the BFF, same-origin requests need no CORS headers. By default, the BFF grants no CORS access to other origins; configure `ALLOWED_ORIGINS` to allow specific cross-origin browser clients. Simple cross-origin requests may still reach the BFF, so this setting does not replace CSRF protections.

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

For local Kubeflow installations with self-signed certificates, you may need to disable TLS certificate verification.

**Kubernetes deployment:**

```yaml
env:
  - name: INSECURE_SKIP_VERIFY
    value: 'true'
```

**Local development:**

```shell
./bin/bff --insecure-skip-verify
# or
export INSECURE_SKIP_VERIFY=true
```

> **Warning:** Only use in development. Keep TLS verification enabled in production.

## DCH Connection Lookup

`GET /api/v1/connections/{namespace}` returns `ConnectionRef` objects in `data`, with
optional `name` and `connectionType` display fields. Partial type resolution is reported
through `metadata.warnings`. It makes one request to the DCH BFF's
`/api/v1/connections?namespace={namespace}&resolve_connection_types=true` endpoint with the user's
token and selected project; the DCH BFF embeds each resolved type in the connection response. A
DCH 403, including denied connection-type read access, follows the existing RHOAI Secret fallback
behavior.
The project is distinct from the namespace hosting either BFF. Asset routes remain proxies.

An empty `BFF_DCH_SERVICE_NAME` disables DCH. The federated manifest sets it to
`odh-dashboard-data-connect-hub-ui`, with HTTPS on **9243**, matching the DCH UI/BFF image
and Service in this repository's `main` branch. The DCH Service, container listener and
federation configuration must use that port before enabling this integration.
`BFF_DCH_SERVICE_NAMESPACE` defaults to the caller's
pod namespace; set it explicitly for a different module namespace. The checked-in
NetworkPolicies allow communication between the two module pods in the same namespace.
For different namespaces, add appropriately scoped namespace selectors on both policies.

The client trusts the CA bundles already loaded by `--bundle-paths`. It forwards the raw
user token through `x-forwarded-access-token`. For a standalone DCH BFF expecting a different
header, set `BFF_DCH_AUTH_TOKEN_HEADER=Authorization` and `BFF_DCH_AUTH_TOKEN_PREFIX="Bearer "`.
`BFF_DCH_DEV_URL` overrides the service URL for local testing and must include `/api/v1`;
the service name must still be set. Set `BFF_DCH_TLS_ENABLED=false` only for local HTTP testing
with `DEV_MODE=true`; startup rejects this setting outside development mode when DCH is enabled.
Production must keep TLS enabled and certificate verification on.

`BFF_DCH_TIMEOUT_SECONDS` bounds the DCH request (default 5 seconds). Network errors, timeouts,
upstream 5xx responses other than `UPSTREAM_INVALID_RESPONSE`, 403 responses, and 404 responses
from the DCH connections endpoint trigger Secret fallback using the original request context.
Treating 403s and 404s as unavailable supports clusters where the DCH BFF is present before its
backend API and RBAC resources are installed. The fallback uses the current user's token and
independently enforces project Secret access. A 401, other 4xx responses, invalid contracts, and
`UPSTREAM_INVALID_RESPONSE` do not trigger fallback. Authentication failures return 401, and
other non-fallback errors return 502.
A missing connector type omits that connection and returns a warning. The service does not
probe DCH during startup, cache user connection lists, or convert saved references.

Structured `Connection lookup` events record namespace, source, outcome, reason, count and
elapsed milliseconds. Aggregate these events for success/failure rates, fallback frequency
and latency. Upstream bodies and user tokens are excluded. Tune the deadline after measuring
cluster latency and connection counts; ensure fallback is not hiding connectivity failures.

For a mock DCH response with opaque type ID resolution, start the BFF with
`--mock-bff-clients --bff-dch-service-name=mock-dch` alongside the usual development flags.
Leaving the service name unset exercises the Secret path. Contract tests can exercise both:

```bash
pnpm run test:contract
BFF_DCH_SERVICE_NAME=mock-dch MOCK_BFF_CLIENTS=true pnpm run test:contract
```

The shared API contract is synchronized from
[opendatahub-io/data-registry](https://github.com/opendatahub-io/data-registry)'s
`api-contract/data-registry-api.yaml` in the implementation PR that changes the contract. Iceberg
REST table create, update, drop, and rename are documented as `501`. List generic-tables responses
use `AssetListResponse`.
