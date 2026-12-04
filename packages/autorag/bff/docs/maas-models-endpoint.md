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
        "secret_name": "autorag-maas-enterprise-subscription-a1b2c3d4"
      }
    ]
  }
}
```

The `secret_name` is a DNS-safe deterministic name used for namespace-scoped generated Secrets.
It is metadata only and never exposes credentials. Subscription automation requires a forwarded
user bearer token; manual Secret access remains available without one.

When a pipeline is submitted with `maas_subscription`, AutoRAG creates a regular 24-hour MaaS key
and stores it in the deterministic Secret. The Secret is marked with non-secret ownership,
subscription, and key-ID annotations. Existing unmarked Secrets with the deterministic name are
never overwritten. A failed pipeline submission restores the prior generated Secret (or deletes a
newly-created one) and revokes the new key. Rotations are serialized within a BFF process and use
Kubernetes resourceVersion preconditions; a concurrent rotation that has already revoked the
previous key is never rolled back onto. After a successful submission, the previous key is revoked
best-effort; failures are recorded in non-secret pending/revoked-key annotations and in the
namespace-scoped `autorag-maas-lifecycle` ConfigMap, then retried on the next rotation without
failing the run. The journal stores key IDs, subscription names, Secret names, and lifecycle state
only — never credential values or expiration data. Rollback snapshots are Kubernetes Secrets with
explicit AutoRAG ownership markers; they remain server-side and are deleted after recovery.

The pipeline lifecycle intentionally preserves two product decisions: an ambiguous pipeline-create
error is treated as a failed create and triggers rollback, and the previous key is revoked after a
successful create. A future idempotency/credential-retention design is required to distinguish a
request accepted by KFP whose response was lost or to retain credentials for already-running
pipelines.

In `user_token` mode, generated Secret lifecycle operations use the forwarded user's Kubernetes
token. The user therefore needs namespace-scoped `get`, `create`, `patch`, and `delete` access to
the generated Secret, plus `get`, `create`, `patch`, and `delete` access to the lifecycle ConfigMap
and `get`, `create`, and `patch` access to Lease resources. The AutoRAG service-account RoleBinding is for internal/service-account mode;
it does not grant permissions to forwarded users. Platform administrators deploying with
`user_token` must bind the separate, Secret-free `odh-dashboard-autorag-user-lifecycle` Role to
the approved user or group and grant the existing namespace Secret permissions through their normal
RBAC overlay. The service-account lifecycle Role must not be bound to end users. Custom deployments
must apply equivalent namespace-scoped rules before enabling subscription-backed runs.

In-process rotation locks serialize requests within a BFF replica. A renewing, subscription-scoped
Kubernetes Lease (`autorag-lease-*`) coordinates replicas, while resourceVersion preconditions and
conservative ownership checks protect the Secret if requests overlap or a pod restarts. The
`lifecycle-role.yaml` is namespace-scoped and is bound only to the AutoRAG service account for
coordination in service-account mode. `user-lifecycle-role.yaml` is the Secret-free user/group
migration Role for forwarded-token mode; both modes still require their existing namespace-scoped
Secret permissions, which are deliberately not granted by this coordination Role.

### Rotation operations and recovery

The following annotations are safe to inspect because they contain no Secret data:

```bash
kubectl -n "$NAMESPACE" get secret "$SECRET_NAME" \
  -o jsonpath='{.metadata.annotations.autorag\.opendatahub\.io/maas-key-id}{"\n"}{.metadata.annotations.autorag\.opendatahub\.io/maas-pending-revocations}{"\n"}{.metadata.annotations.autorag\.opendatahub\.io/maas-rollback-pending}{"\n"}'
```

Manual monitoring recommendation: alert when `maas-pending-revocations`,
`maas-rollback-pending`, or a journal record remains across a 24-hour key lifetime, or when the
`failed to revoke` / `failed to persist MaaS key lifecycle state` log messages repeat. The current
deployment does not install a Prometheus alert; operators should implement the recommendation in
their log/ConfigMap monitoring system. Retry the pipeline/rotation first; recovery consumes the
journal before creating another key. Never print or copy `MAAS_API_KEY`, a rollback snapshot's
`data`, or any Secret `data` field into logs or tickets.

The journal can be inspected without reading Secret data:

```bash
kubectl -n "$NAMESPACE" get configmap autorag-maas-lifecycle \
  -o jsonpath='{.data.journal}{"\n"}'
```

If recovery remains pending, preserve the journal and retry a subscription-backed pipeline
submission after the MaaS API and namespace RBAC are healthy. Do not manually delete a snapshot or
journal record; the next rotation uses ownership and resource-version checks to finish cleanup.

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
