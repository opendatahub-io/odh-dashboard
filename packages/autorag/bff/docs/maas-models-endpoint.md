# Hosted MaaS Models Endpoint

## Endpoint

```text
GET /api/v1/maas/models?namespace=<namespace>&secretName=<secret>
GET /api/v1/maas/models?namespace=<namespace>&subscription=<subscription>
GET /api/v1/maas/subscriptions?namespace=<namespace>
```

The endpoints are protected by the same namespace and service-access middleware as the other
service-backed endpoints.

`secretName` and `subscription` are mutually exclusive. The manual Secret path calls the hosted
MaaS API directly. The subscription path calls the MaaS BFF with the authenticated user token,
requests the enriched all-model response, and filters models whose returned `subscriptions`
metadata contains the selected subscription. AutoRAG does not rely on `X-MaaS-Subscription`
because the MaaS BFF intentionally does not forward that header.

## Subscription source

`GET /api/v1/maas/subscriptions` returns the user's visible subscriptions in deterministic
priority order:

```json
{
  "data": {
    "subscriptions": [
      {
        "name": "enterprise-subscription",
        "display_name": "Enterprise Subscription",
        "priority": 10,
        "secret_name": "autorag-maas-enterprise-subscription-user-a1b2c3d4"
      }
    ]
  }
}
```

The `secret_name` is a DNS-safe deterministic name used for namespace-scoped generated Secrets.
It is metadata only and never exposes credentials. Subscription automation requires a forwarded
user bearer token; manual Secret access remains available without one.

When a pipeline is submitted with `maas_subscription`, AutoRAG uses a generated Secret scoped to
the namespace, subscription, and authenticated principal. A valid generated key is reused only
when its remaining lifetime meets the configured run runway. Near-expiry preparation creates a
new regular key and writes its expiration timestamp and non-secret ownership metadata to the new
principal-scoped Secret.

Normal AutoRAG cleanup does not revoke a previous key before natural expiry. This prevents one
overlapping run from invalidating credentials used by another run. If key creation may have
succeeded but the response is inconclusive, AutoRAG searches existing MaaS API-key metadata for
the deterministic key name and never writes a plaintext key that it did not receive. If a Secret
write response and its verification read are both inconclusive, the installed credential state is
unknown; AutoRAG returns lifecycle recovery pending rather than claiming that the previous Secret
was preserved. An unresolved new key may remain until natural expiry.

The user-writable lifecycle journal, rollback snapshots, and lifecycle Lease are no longer
authoritative parts of the subscription path. Existing legacy resources are not automatically
adopted by the principal-scoped flow. Never print or copy `MAAS_API_KEY` or any Secret `data`
field into logs or tickets.

In `user_token` mode, generated Secret preparation requires namespace-scoped `get`, `create`, and
`patch` access to the principal-scoped Secret. No lifecycle ConfigMap or Lease permissions are
required by the expiry-based flow. Subscription automation remains unsupported in `internal`
auth mode until a separate MaaS credential/identity contract is approved.

### Expiry and recovery operations

The following annotations are safe to inspect because they contain no Secret data:

```bash
kubectl -n "$NAMESPACE" get secret "$SECRET_NAME" \
  -o jsonpath='{.metadata.annotations.autorag\.opendatahub\.io/maas-principal}{"\n"}{.metadata.annotations.autorag\.opendatahub\.io/maas-key-id}{"\n"}{.metadata.annotations.autorag\.opendatahub\.io/maas-expires-at}{"\n"}'
```

AutoRAG requests the current 24-hour regular-key lifetime and rotates when the MaaS-reported
expiration leaves less than 12 hours of runway. Reuse is based on the actual expiration timestamp
returned by MaaS, not only the requested lifetime. Runs are bounded by the key lifetime; updating
a Secret does not refresh credentials already loaded into a running workload.

Emergency revocation remains an administrator/MaaS operation. AutoRAG does not replay
user-writable records to revoke keys automatically.

## Selected Secret

For a `secretName` request, the selected Kubernetes Secret must contain:

| Key             | Required value                                                        |
| --------------- | --------------------------------------------------------------------- |
| `MAAS_BASE_URL` | MaaS gateway origin, such as `https://maas.apps.example.com:443`      |
| `MAAS_API_KEY`  | API key used for the upstream `Authorization: Bearer` header          |

Both values must be non-empty for this endpoint. Other Secret keys do not affect this per-request credential validation.

`MAAS_BASE_URL` must contain only the MaaS gateway origin; do not append `/maas-api`. The `/maas-api/v1/models` form remains a supported MaaS management URL, but AutoRAG uses the shared Secret value for both model discovery and OpenAI-compatible inference requests.

The BFF calls:

```text
GET {MAAS_BASE_URL}/v1/models
Authorization: Bearer <MAAS_API_KEY>
```

The `/maas-api` path must not be included in `MAAS_BASE_URL`.

## Response

The response is an AutoRAG-owned envelope containing the model list for the selected source:

```json
{
  "data": {
    "models": [
      {
        "id": "granite-3-8b-instruct",
        "display_name": "Granite 3 8B Instruct",
        "description": "IBM Granite 3 8B instruction-tuned language model.",
        "owned_by": "maas-models",
        "ready": true
      }
    ]
  }
}
```

Only `id`, optional display metadata, optional `owned_by`, and `ready` are exposed. URLs, subscriptions, raw metadata, capabilities, categories, and pagination are not exposed. The BFF does not classify or filter models by category.

## Errors and Security

- `400`: missing or invalid query parameters, incomplete selected Secret, or invalid MaaS URL
- `401`/`403`: upstream or Kubernetes authorization failure
- `404`: selected Secret or upstream resource not found
- `500`: unexpected internal failure
- `502`: invalid or unreachable upstream response/connection
- `503`: MaaS temporarily unavailable or timed out

The BFF requires HTTPS for MaaS URLs and rejects embedded credentials, query strings, fragments, unsafe paths, blocked address resolutions, redirects, oversized responses, and timed-out operations. For a private disconnected-cluster ingress address, AutoRAG calls the in-cluster MaaS BFF `GET /api/v1/gateway-url` and accepts a private resolution only when the selected Secret's exact HTTPS origin matches the discovered `maas-default-gateway` origin. The discovery result is cached for five minutes; an expired or unavailable result never grants private-host access. A short negative cache avoids repeatedly hammering an unavailable MaaS BFF. Public MaaS URLs continue under the normal SSRF policy. The BFF synchronizes only `openshift-ingress-operator/router-ca/tls.crt` into `autorag-router-ca-bundle`, adds it to the in-memory trust pool, and refreshes the trust bundle periodically; private keys are not used, copied, persisted, or logged, and Secret values, API keys, and raw upstream response bodies are not logged.

## Local Mock

For local contract testing without a hosted MaaS service:

```bash
cd packages/autorag/bff
make run DEV_MODE=true MOCK_K8S_CLIENT=true MOCK_MAAS_CLIENT=true
```
