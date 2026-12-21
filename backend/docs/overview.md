# ODH Dashboard Backend

## Overview

- Node.js/Fastify server between the React frontend and the Kubernetes API
- Resolves user identity, enforces route-level authorization, proxies cluster and service APIs (often with the end user's bearer token)
- Serves static assets plus an `index.html` shell with Module Federation remote entries injected at runtime

## Design Intent

- **Two outbound call styles**: **Service-account calls** use the dashboard's own kubeconfig credentials for infrastructure reads (cached `OdhApplication` lists, `OdhDashboardConfig`, notebook lifecycle helpers). **Pass-through calls** substitute the caller's bearer token (`x-forwarded-access-token`) so the API server enforces that user's RBAC (`/api/k8s/*`, Prometheus/Thanos, `/api/service/*` proxies).
- **No global auth hook**: `secureRoute` / `secureAdminRoute` invoke `getUserInfo` inside the handler; pass-through routes forward the raw access token upstream
- **User identity** resolved in `getUserInfo` — tries kube-rbac-proxy headers, OpenShift user API, `SelfSubjectReview`, JWT claims, and local kubeconfig (dev only), in that order
- **Admin** decided via `SelfSubjectAccessReview` against the dashboard `Auth` CR (`adminUtils` / `authUtils`), not the deprecated OpenShift Group API
- **ResourceWatcher** polls selected resources on an interval, keeps results in memory; handlers read the cache synchronously and can force refresh via `Cache-Control: no-cache`
- **`kube` plugin** runs first and decorates the instance with `fastify.kube` (k8s clients, namespace, cluster metadata); route modules type the instance as `KubeFastifyInstance`

## Outbound TLS trust

`utils/caBundles.ts` assembles the outbound trust set used by service proxies and Node HTTPS clients. It combines:

- Platform and Kubernetes CA bundles from the configured paths, when present. Missing optional bundles are skipped; other read failures emit a warning with the path and error.
- Node's effective default certificate set, including runtime-selected system roots and `NODE_EXTRA_CA_CERTS`

On Node runtimes that predate `tls.getCACertificates`, the fallback uses `tls.rootCertificates` plus certificates loaded from `NODE_EXTRA_CA_CERTS`.

Both proxy registration paths pass the resulting CA list to undici through `undici.connect.ca`. `server.ts` applies the same trust set to `https.globalAgent.options.ca`. Certificate verification remains enabled in the production server; the `start:dev`, `debug`, and `cypress:server:e2e` scripts explicitly set `NODE_TLS_REJECT_UNAUTHORIZED=0`, so HTTPS checks under those scripts do not exercise certificate verification. If no platform bundles are available, the helpers leave TLS options unset so Node continues using its defaults.

## Key Concepts

| Term                                | Definition                                                                                                                                    |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `KubeFastifyInstance`               | Fastify instance decorated with `fastify.kube` (k8s clients, namespace, cluster metadata)                                                     |
| `OauthFastifyRequest`               | Request type carrying user context after `getUserInfo`                                                                                        |
| `secureRoute`                       | Wraps handler: resolves user, checks access, then runs handler                                                                                |
| `secureAdminRoute`                  | Like `secureRoute` but rejects non-admins with 401                                                                                            |
| `devRoute`                          | Returns 404 outside `APP_ENV=development`                                                                                                     |
| `OdhDashboardConfig`                | Feature-flag CR; watcher-backed (see `ResourceWatcher`)                                                                                       |
| `ResourceWatcher`                   | In-memory polling cache; synchronous reads, background refresh                                                                                |
| `passThroughResource` / `proxyCall` | Forward HTTP to cluster or service URLs with the resolved token and shared outbound TLS trust (see [Outbound TLS trust](#outbound-tls-trust)) |
| `USER_ACCESS_TOKEN`                 | Header `x-forwarded-access-token` carrying the user's bearer token from the auth gateway                                                      |
| `KUBE_RBAC_USER_HEADER`             | Header `x-auth-request-user` from kube-rbac-proxy                                                                                             |
| Service-account call                | Backend → API server using the dashboard service account (kubeconfig)                                                                         |
| Pass-through call                   | Backend → API server using the end-user bearer token; cluster enforces RBAC                                                                   |
| `createSelfSubjectAccessReview`     | Permission checks: posts SSAR with the user token (see `authUtils`)                                                                           |

## Kubernetes HTTP Text Proxy

For text requests such as Pod logs, `passThroughText` uses the upstream HTTP status to distinguish errors from successful output. It preserves upstream error status codes and structured Kubernetes `Status` bodies. For other error bodies, it returns a generic Kubernetes `Status` with the same HTTP error code and logs only bounded diagnostic categories and response metadata, not the raw body. Successful text passes through unchanged, even when it resembles Kubernetes error JSON.

## Response security headers and cache policy

Every normal HTTP reply (HTML, JSON APIs, static files, `/_mf/…` Module Federation proxies) gets browser security headers via an `onSend` hook:

| Header                       | Value                                                                                                                                          |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `X-Content-Type-Options`     | `nosniff`                                                                                                                                      |
| `Cross-Origin-Opener-Policy` | `same-origin`                                                                                                                                  |
| `Referrer-Policy`            | `strict-origin-when-cross-origin`                                                                                                              |
| `X-Frame-Options`            | `DENY`                                                                                                                                         |
| `X-DNS-Prefetch-Control`     | `off`                                                                                                                                          |
| `Content-Security-Policy`    | `text/html` SPA documents only, enforcing or Report-Only per `CSP_MODE`; see [CSP architecture](../../docs/content-security-policy.md) |

`Cache-Control` is selective (not blanket `no-store`):

- **Host APIs** (`/api/…`, `/wss/…`), **SPA document** responses, and **federated module API proxies** use `no-cache, no-store, private, max-age=0, must-revalidate`.
- **Static / `/_mf` asset files** use filename-based policies (`immutable` for content-hashed bundles, `no-cache` for unhashed scripts, short TTL for media). Classification uses the URL pathname only.
  - Upstream `no-store` is preserved on every path.
  - Upstream `private` is preserved only for static assets. API-like and other non-asset paths are `no-store` even when upstream says `private`.
  - Filename policy applies to 2xx and 304, so revalidation does not evict the stored asset. Redirects and other non-success statuses are `no-store`.

Do not confuse response `Cache-Control: no-store` with the **request** header `Cache-Control: no-cache` used to force-refresh watcher-backed reads such as `GET /api/config`.

### WebSocket 101 upgrade responses

The `onSend` hook does **not** run for WebSocket routes — `@fastify/websocket` hijacks the connection before Fastify sends a response. `X-Content-Type-Options: nosniff` is added on the browser-facing `101 Switching Protocols` response via a `headers` listener on the `ws` server (see `app.ts`). Only `nosniff` is set; unrelated queued headers are not copied onto the 101.

## Known Issues / Gotchas

- **HTTP prohibited in production**: `utils/httpUtils.ts` rejects `http:` proxy targets unless `APP_ENV=development` (`ProxyError` / `SETUP_FAILURE`)
- **Group API deprecated for BYO OIDC**: `adminUtils` Group helpers are `@deprecated`; prefer SSAR via `createSelfSubjectAccessReview`
- **Service-account scope in dev**: With `APP_ENV=development`, identity follows local kubeconfig (typically needs cluster-admin); production uses the dashboard SA RBAC
- **Workbench routes**: v3+ frontends use `/notebook/{namespace}/{name}`; do not rely on backend Route assembly for notebook URLs
- **`OdhDashboardConfig` cache**: Served from `ResourceWatcher`; send `Cache-Control: no-cache` on GET `/api/config` if you need a fresh read after PATCH
- **Body limit**: `bodyLimit` is 32 MB; larger bodies get 413 before handlers
- **`DEV_IMPERSONATE_USER`**: Only affects code paths using `getDirectCallOptions`; not Thanos/Prometheus (by design)
