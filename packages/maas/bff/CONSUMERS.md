# MaaS BFF — downstream consumers

The MaaS BFF is used by the Mod Arch UI **and** by other packages that call it over HTTP (inter-BFF). The endpoints and JSON shapes below are a **stable contract**: changing them without coordinating with **every listed consumer** can be a breaking change.

Field-level documentation: [`openapi.yaml`](./openapi.yaml) in this directory.

---

## Contract endpoints (MaaS BFF)

These paths represent the **standardized inter-BFF API** for all odh-dashboard packages. Please update this table whenever a new consumer requires additional routes.

| Method | Path               | Role                                                |
| :----- | :----------------- | :-------------------------------------------------- |
| `POST` | `/api/v1/api-keys` | Create API key (including ephemeral keys)           |
| `POST` | `/api/v1/api-keys/search` | Search API-key metadata for the authenticated user |
| `GET`  | `/api/v1/models`   | List models using the authenticated request identity |
| `GET`  | `/api/v1/subscriptions` | List subscriptions visible to the authenticated user |
| `GET`  | `/api/v1/gateway-url` | Get the externally reachable MaaS API base URL for the default or requested tenant   |
| `GET`  | `/api/v1/gateways` | List caller-visible gateways with MaaS tenant availability                         |

---

## Known consumers

Keep this list current: **add a row in the same PR** that introduces or changes a dependency on the contract endpoints above.

| Consumer package      | Notes (public routes, client, PRs)                                                                    |
| :-------------------- | :---------------------------------------------------------------------------------------------------- |
| `packages/gen-ai/bff` | `POST …/bff/maas/tokens` → `POST /api/v1/api-keys` <br> `GET …/bff/maas/models` → `GET /api/v1/models`|
| `packages/autorag/bff` | Uses `/subscriptions`, enriched `/models`, `/api-keys`, `/api-keys/search`, and `/gateway-url` to provide subscription-aware model discovery and principal-scoped Secret preparation. It does not call `/api-keys/:id`; generated credentials expire naturally. |

---

## Integration notes (any consumer)

- **Base URL:** Callers typically use a base URL ending in **`/api/v1`** and append the path (e.g. `POST …/api-keys` relative to that base).
- **Create key:** Request body uses the mod-arch envelope; include **`ephemeral: true`** when the use case is short-lived keys (callers may hardcode this in middleware so end users do not need to).
- **Search keys:** The search route returns key metadata only; plaintext API keys are never recoverable after creation. AutoRAG uses deterministic name, principal, subscription, and active-status filters to reconcile an ambiguous create response without writing an unknown credential.
- **List models:** Only **`X-MaaS-Return-All-Models`** is forwarded to MaaS API, preserving enriched model results for Gen-AI consumers. Other incoming headers, including gateway-added headers and cookies, are not forwarded. As with API-key requests, the MaaS BFF sets `Content-Type` and derives `Authorization` from the authenticated request identity.
- **Tenant selection:** All MaaS gateway-backed routes accept the optional **`X-MaaS-Tenant`** header: `/models`, `/whoami`, `/usage-dashboards`, `/api-keys`, `/api-keys-config`, `/api-keys/search`, `/api-keys/search/tenant`, `/api-keys/bulk-revoke`, `/api-keys/:id`, `/subscriptions`, `/subscriptions/:id`, `/admin-subscriptions`, and `/gateway-url`. The MaaS BFF consumes the header to select a tenant-specific gateway and never forwards it to MaaS API. Without the header, callers use the current default gateway. With the header, tenant resolution fails closed with **`503 tenant_lookup_unavailable`** when discovery cannot confirm the tenant.
- **Subscription filtering:** AutoRAG requests the enriched all-model response and filters by each model's returned `subscriptions` metadata. Consumers must not assume that an `X-MaaS-Subscription` header is forwarded.
- **Auth:** Each consumer must send credentials the MaaS BFF expects (e.g. token header for `user_token` mode, or Kubeflow identity headers for `internal` mode).
- **Availability:** Contract routes may return **`503 Service Unavailable`** while the upstream `maas-api` is not yet discoverable (for example MaaS is not installed on the cluster). The BFF process itself stays up and retries discovery in the background.
- **Gateway authorization:** When `X-MaaS-Tenant` selects a tenant, a MaaS gateway `403` is returned as `404 tenant_forbidden_mapped` so callers cannot distinguish tenant existence. Requests without the tenant header retain normal upstream authorization errors, and Kubernetes authorization failures retain their Kubernetes status.

### `GET /api/v1/gateway-url`

Returns the externally reachable MaaS API base URL discovered from the `maas-default-gateway` tenant. The URL includes the `/maas-api` path and is appropriate for workload-to-MaaS calls such as `/v1/api-keys`.

Send the optional `x-maas-tenant` header to resolve a tenant from the BFF's shared service-account-backed tenant cache. The BFF trims the value and matches it case-insensitively. Without the header, callers receive the current default MaaS gateway URL.

**Success `200 OK`**

```json
{
  "data": {
    "url": "https://maas.apps.example.com/maas-api"
  }
}
```

Returns **`503 Service Unavailable`** while MaaS gateway discovery has not completed.

**Tenant-scoped errors**

- **`400 Bad Request`** with `tenant_header_invalid`: the header is empty or contains more than one value.
- **`404 Not Found`** with `tenant_not_found`: the requested tenant is absent from the tenant cache.
- **`409 Conflict`** with `tenant_no_route_host`: the tenant exists but has no externally reachable gateway URL.

If tenant discovery cannot confirm a requested tenant, the BFF returns **`503 tenant_lookup_unavailable`** instead of falling back to the default gateway.

### `GET /api/v1/gateways`

Calls the existing model-serving gateway-list endpoint and adds `maas: true` when the gateway
name and namespace match a gateway in the MaaS service-account tenant cache. The response keeps
the existing gateway-list shape and adds the boolean field. If MaaS is unavailable, callers can
fall back to `/api/service/model-serving/api/v1/gateways`.
The cache is populated with the service account's caller-visible tenant list; until the BFF can
read all tenants, gateways owned by other tenants are reported as `maas: false`.

---

## AutoRAG BFF — lifecycle consumer (`packages/autorag/bff`)

- AutoRAG creates regular keys with `expiresIn: "24h"` and retains generated credentials until their natural expiry so overlapping runs are not invalidated. Normal AutoRAG success or failure does not revoke keys; emergency revocation remains an administrator/MaaS operation.

## Gen-AI BFF — reference consumer (`packages/gen-ai/bff`)

The Gen-AI and AutoRAG BFFs call the contract endpoints in production. The bullets below describe the Gen-AI integration specifically.

- **`ephemeral: true`** is intended to be set when creating keys through this path so keys are short-lived; callers of Gen-AI need not send it if the BFF always sets it.
- Inter-BFF middleware sets **`X-MaaS-Return-All-Models: true`** to request enriched model results, including aggregated subscription metadata. This header is explicitly allowlisted by the MaaS BFF; Gen-AI callers do not need to change.
- Auth to the MaaS BFF uses the Gen-AI BFF’s configured token header (often **`x-forwarded-access-token`**).

---

## Expected request and response shapes (MaaS BFF)

### `POST /api/v1/api-keys`

**Request headers** — the optional `X-MaaS-Tenant` header selects a tenant-specific MaaS gateway. It is consumed by the MaaS BFF and is not forwarded upstream.

**Request body** — mod-arch envelope:

```json
{
  "data": {
    "name": "string (required)",
    "description": "string (optional)",
    "expiresIn": "string (optional, e.g. duration accepted by maas-api)",
    "subscription": "string (required)",
    "ephemeral": true
  }
}
```

**Success `201 Created`**

```json
{
  "data": {
    "key": "string",
    "keyPrefix": "string",
    "id": "string",
    "name": "string",
    "createdAt": "RFC3339 date-time",
    "expiresAt": "RFC3339 date-time or omitted"
  }
}
```

### `GET /api/v1/models`

**Request:** no body. The optional `X-MaaS-Tenant` header selects a tenant-specific MaaS gateway and is not forwarded upstream. The optional `X-MaaS-Return-All-Models` header is forwarded to MaaS API; other incoming headers are excluded. The BFF sets `Content-Type` and derives `Authorization` from the authenticated request identity.

**Success `200 OK`**

```json
{
  "data": {
    "object": "list",
    "data": [
      {
        "id": "string",
        "object": "model",
        "created": 0,
        "owned_by": "string (e.g. namespace/name)",
        "ready": true,
        "url": "string (optional)",
        "modelDetails": { },
        "kind": "string (optional)",
        "subscriptions": [ ]
      }
    ]
  }
}
```

Each item’s optional fields match **`components/schemas/Model`** (and related schemas) in `openapi.yaml`.

---

## Breaking-change policy

1. **Do not** remove, rename, or change the semantics of the **contract endpoints** or their JSON shapes in a way that breaks existing consumers without a **coordinated** release.
2. **Coordinate** with the maintainers of every package listed under **Known consumers** (and any you know rely on the same paths) before shipping incompatible changes; treat these surfaces like a **versioned public API**.
3. Prefer additive changes (new optional fields, new endpoints) when possible.
4. Update **`openapi.yaml`**, this file, and **each affected consumer’s** contracts or tests when the agreement changes.

---

## Contact and escalation

- **New dependency:** If your package starts calling the MaaS BFF for production flows, add it to **Known consumers** in a PR.
- **Ownership:** Consumer packages own their clients and middleware; MaaS BFF owners own `packages/maas/bff`. Cross-cutting work can be tracked in your team’s Jira (e.g. epic for inter-BFF MaaS alignment).
