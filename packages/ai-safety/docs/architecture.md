# Guardrails Architecture

A developer guide to the Guardrails feature: the UI surfaces, the Kubernetes
resources they manage, the server creation flow, and how models associate
with configurations and servers. Read this alongside the
[package README](../README.md) (setup) and the
[BFF endpoint table](../AGENTS.md) (API surface).

## The Four Resources

| Resource             | Kind / shape                                               | Where it lives                           | Who owns it                    |
| -------------------- | ---------------------------------------------------------- | ---------------------------------------- | ------------------------------ |
| Platform template    | ConfigMap, keys `config.yaml`, `rails.co`, `actions.py`, … | `redhat-ods-applications` (configurable) | TrustyAI operator              |
| Configuration        | ConfigMap, same multi-file shape                           | User's project namespace                 | Dashboard (or user YAML)       |
| Guardrails server    | `NemoGuardrails` CR (`trustyai.opendatahub.io/v1alpha1`)   | User's project namespace                 | Dashboard                      |
| AIGuardrail (future) | `AIGuardrail` CR (`aigateway.opendatahub.io/v1alpha1`)     | Consumer namespace                       | Not built yet — see RHAI-59917 |

### Platform templates

- Operator-shipped ConfigMaps labeled `nemo-guardrails-config=true` in the
  template namespace (`redhat-ods-applications` by default;
  `GUARDRAILS_TEMPLATE_NAMESPACE`).
- Multi-file: `config.yaml` is the NeMo Guardrails config; `rails.co` and
  `actions.py` carry custom flows/actions (for example the windowed
  classifiers). The catalog is read with the BFF's service-account client
  after the requester's token is verified — users do not need namespace
  access to browse it.
- Operator annotations (`guardrail-description`, `guardrail-actions`,
  `guardrail-locations`, `guardrail-tags`) drive the card gallery pills.

### Configurations

- Any ConfigMap in the user's namespace carrying
  `opendatahub.io/guardrails-configuration=true` appears in the
  Configurations tab, regardless of origin: cloned from a template,
  authored as YAML, or left behind by a deleted server ("detached"). This
  is the dashboard's own label — deliberately distinct from the
  operator's `nemo-guardrails-config=true` template label, so the two
  pools are differentiated by label as well as namespace and the
  operator's label semantics cannot sweep up dashboard configurations.
- **Labels are discovery conventions, not Nemo requirements.** The
  operator mounts whatever ConfigMaps the CR names — by plain name, no
  label check (its own samples create unlabeled ConfigMaps). Its
  `nemo-guardrails-config=true` label marks the platform templates it
  ships so consumers can find them; the dashboard reads that label for
  the catalog but never applies it. Configurations instead carry the
  dashboard's own `opendatahub.io/guardrails-configuration=true` label. A
  backend-created ConfigMap without the label is therefore a real, hosted
  configuration the configurations tab does not list — the gen-ai
  playground's placeholder ConfigMap is the in-repo example. Such
  configurations are still visible on the server detail page, which lists
  hosted entries from the CR with a by-name lookup; an unlabeled
  ConfigMap joins the configurations tab when the dashboard's label is
  applied to it.
- Configurations created through the dashboard — template clones and
  YAML authored in the save modal — carry `opendatahub.io/dashboard=true`
  and are fully managed. ConfigMaps created outside the dashboard (for
  example with `kubectl`) are visible but rejected for mutation: the API
  only edits what it created.
- `opendatahub.io/template-source: <namespace>/<name>` records the template a
  copy came from, powering the "Template" column and detail-page origin.
- **Cloning copies the entire file set**, not just `config.yaml`: the
  `nemoConfigs` entry on a CR references ConfigMaps by plain name — the CRD
  cannot reference ConfigMaps across namespaces, so the user-namespace copy
  is structurally required. An edited `config.yaml` replaces the template's;
  the other files ride along unchanged.

### The NemoGuardrails CR (the server)

One CR is one _server_ (one pod, one endpoint) hosting **many**
configurations:

```yaml
apiVersion: trustyai.opendatahub.io/v1alpha1
kind: NemoGuardrails
metadata:
  annotations:
    opendatahub.io/integration-mode: gateway # dashboard record of intent
spec:
  aiGatewayMode: true # operator-consumed field
  replicas: 1
  exposeRoute: true
  nemoConfigs:
    - name: my-pii-guardrail # entry ID == the config_id clients select
      configMaps: [my-pii-guardrail]
      default: true
    - name: my-injection-guardrail
      configMaps: [my-injection-guardrail]
  env:
    - name: MAIN_MODEL_BASE_URL # server-wide model (see below)
      value: https://my-model.my-ns.svc.cluster.local:8000/v1
    - name: MAIN_MODEL_ENGINE
      value: openai
status:
  phase: Ready
  endpoint: https://my-guardrails.my-ns.svc.cluster.local
```

Key points:

- **Hosting, not composition.** The `nemoConfigs` list is multi-tenant
  hosting: each request selects exactly one configuration via
  `guardrails.config_id` (or the `default` entry). There is no chaining or
  sequencing — ordering in the list has no runtime meaning.
- Entry IDs are stable identities: the editor matches existing entries by
  their ConfigMap references and preserves IDs, because consumers address
  configurations by `config_id`.
- **One ConfigMap per entry is the ecosystem convention.** The CRD permits
  several ConfigMaps per entry ("all files from these configmaps will be
  mounted within /app/config/$Name"), but nothing exercises it: the
  operator's samples, the demo configurations, and the platform templates
  all reference exactly one ConfigMap per entry, carrying multi-file
  content as ConfigMap _keys_ (`config.yaml`, `rails.co`, `actions.py`).
  The controller also mounts whole ConfigMaps at the same path without
  per-key subPath mounts, so the advertised multi-ConfigMap composition
  would shadow rather than merge. The dashboard follows the convention —
  one configuration = one ConfigMap = one entry — and treats richer
  hand-authored structures as opaque: preserved, never split.
- Status lags mutations: after any edit the operator rolls the deployment,
  and the CR briefly still reports the old (Ready) phase. The UI tracks a
  post-mutation "Updating" window and polls instead of trusting the stale
  status.

### The AIGuardrail CR (future consumer)

Where the NemoGuardrails CR is the _hosting_ layer, `AIGuardrail`
(`aigateway.opendatahub.io/v1alpha1`) is the _composition_ layer — and the
only place ordering is semantic:

- `spec.checks`: ordered list (max 64) of `{name, configId, phases:
[Input, Output]}` — all must pass.
- `spec.provider.nemo.ref`: **singular** reference to one NemoGuardrails
  server; every check's `configId` resolves on that server. This is why
  multi-config hosting matters: without it every AIGuardrail is a single
  check.
- Multi-config hosting is therefore the enabler of ordered multi-check
  pipelines. The dashboard does not create AIGuardrails yet (RHAI-59917);
  no live CRs existed at the time of writing, though the gateway
  controller is deployed and running — confirm ownership with the AI
  Gateway team before building that surface.

## UI Surfaces ↔ Resources

| Surface                    | Component                              | Reads                            | Writes                  |
| -------------------------- | -------------------------------------- | -------------------------------- | ----------------------- |
| Catalog tab (card gallery) | `TemplatesTab`                         | Platform templates               | — (read-only)           |
| Template detail page       | `GuardrailDetailPage` (catalog)        | Platform template + files        | —                       |
| Create configuration       | `ManageTemplateModal`                  | Template (prefill)               | Configuration ConfigMap |
| Configurations tab         | `ConfigurationsTab`                    | Configurations + attachment info | —                       |
| Configuration detail       | `GuardrailDetailPage` (configurations) | Configuration + files            | Edit, attach, delete    |
| Servers tab                | `ServersTab`                           | NemoGuardrails CRs               | —                       |
| Server detail (3 tabs)     | `ServerDetailPage`                     | Server CR + configurations       | Test, delete server     |
| Server editor (tearsheet)  | `AttachConfigurationModal`             | Configurations + servers         | NemoGuardrails CR       |
| Test modal                 | `TestGuardrailModal`                   | —                                | Runs a test request     |

The tearsheet is the only configuration-mutation surface for servers —
removing a configuration and changing the default both ride its atomic
apply (there are no per-config mutation calls in the UI). Invoked from a
configuration's "Attach to server" action it is scoped: the configuration
is fixed, the target's hosted set is locked (add-only), and the default
designation is not offered. Attach-flow requests carry `attachOnly`:
the BFF merges the named configuration into the server's _current_
hosted set — rebuilt from the freshly read CR on every conflict retry —
so configurations added after the modal loaded are never dropped by a
stale snapshot. It
submits one atomic request — `PUT /api/v1/guardrails/servers/{name}` —
carrying the complete desired state: the hosted configuration list, the
default designation, the integration mode, and (on creation) the
server-wide model. There are no per-config API calls in the UI, which is
what eliminates the update race with the operator: the BFF also rebuilds
the desired state from a freshly read CR on every conflict retry.

## Server Creation Flow

Two steps, deliberately:

1. **Create a configuration** — clone from a catalog template (full file
   set, optional `config.yaml` override, optional per-configuration model)
   or author YAML. No CR exists yet; nothing is running.
2. **Create a server** hosting configurations — the tearsheet: pick a name
   or an existing server, select configurations, designate the default,
   choose the integration mode, optionally set a server-wide model.

The first attach creates the CR; every later save through the tearsheet is
the same atomic apply (an upsert — the UI blocks names colliding with
existing servers while the servers list is loading, since a collision would
silently replace that server's configuration list).

### Integration modes

|                      | AI Gateway                                                                                                    | Direct                                                                                                                                                                                   |
| -------------------- | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Who calls the server | An AI Gateway, for message screening                                                                          | Client applications, directly                                                                                                                                                            |
| `spec.aiGatewayMode` | `true` — operator runs workloads in the **gateway infra namespace** and manages copied ConfigMaps there       | unset — workloads in the CR's own namespace                                                                                                                                              |
| Model association    | Never — configurations run checks only                                                                        | Only for configurations whose rails call the main LLM (self-check); checks-only configurations need none — a direct server hosting only classifiers/masking works model-free (see below) |
| Config mutations     | **Locked** (409): add/remove/set-default all refused; delete and recreate the server to change configurations | Full edit, remove, set-default                                                                                                                                                           |
| Default designation  | Mostly irrelevant — gateway consumers always name `config_id`                                                 | Meaningful — serves requests that omit `guardrails.config_id`                                                                                                                            |

The gateway lock is enforced at the API level (`GatewayManagedError` → 409) across apply, attach, remove, and set-default, not just hidden in the
UI. The `opendatahub.io/integration-mode` annotation is the dashboard's
record of intent (it distinguishes dashboard-created direct servers from
unknown-origin ones); `spec.aiGatewayMode` is the field the operator
consumes — the annotation alone does nothing at runtime.

## Model Association

Models can be wired at two levels, and they answer different questions.

### Configuration level — "which model does this config's rails use?"

- Stored as the `models: - type: main` entry **inside the
  configuration's `config.yaml`** — and it is self-contained: the model
  _name_ and its _endpoint_ (base_url) together. A configuration with
  its own model entry needs no server-level wiring. The file travels
  with the ConfigMap, so the association holds wherever the
  configuration is hosted.
- Chosen at creation time in the save modal (the `GuardrailModelPicker`,
  which captures name and endpoint as a pair). The BFF injects/merges
  both into the cloned YAML (`injectMainModel`).
- At request time, the model _name_ the config declares is what the server
  sends to the model endpoint.

### Server level — "where do model-less messages go on this server?"

- The alternative to configuration-level wiring, for a server hosting
  model-less configurations: stored as `spec.env` on the CR —
  `MAIN_MODEL_BASE_URL` holds the endpoint URL (+ `MAIN_MODEL_ENGINE`,
  default `openai`). Set once at server creation, for Direct servers.
  Only the _endpoint_ is persisted; no model name is (see below).
- The NeMo server builds a main model **per request** from these env vars —
  the _name_ still comes from the request's `model` field (standard
  OpenAI-compatible clients always send one), the _endpoint_ comes from the
  env. `GET <server>/v1/models` reports what the server is wired to.
- A configuration without its own model inherits the server-wide endpoint.

### Which configurations need a model at all?

The rails decide, and the dashboard mirrors the BFF's analysis
(`railFlowRequiresModel` — flows prefixed `self check`):

- **Checks-only configurations** (classifiers, detection, masking —
  `hf classifier check input`, `mask sensitive data on input`, …) never
  call the main LLM. The check verdict _is_ the result. Fully functional —
  and fully testable — with **no model anywhere**.
- **Self-check configurations** (`self check input/output/facts`) prompt
  the main LLM as the judge. Without a model the server cannot evaluate
  them.

### Validation matrix (Direct servers, enforced in the tearsheet and the BFF)

| Configurations selected          | Config-level model | Server-wide model | Result                                               |
| -------------------------------- | ------------------ | ----------------- | ---------------------------------------------------- |
| All checks-only                  | —                  | —                 | Allowed                                              |
| Some model-less, non-checks-only | no                 | no                | **Blocked** (inline error naming them)               |
| Some model-less                  | no                 | yes               | Allowed — they resolve through `MAIN_MODEL_BASE_URL` |
| All have config-level models     | yes                | —                 | Allowed (server-wide model optional)                 |

Gateway servers skip all of this: checks only, no model, ever.

### Runtime behavior without a model

- **Checks still run.** `/v1/checks` returns a structured verdict
  (`passed`/`blocked`, the rail that fired, the block message) with zero
  LLM calls — a checks-only guardrail is a working guardrail.
- **Chat fails.** `/v1/chat/completions` needs a model; a passthrough
  configuration without one surfaces the server's internal-error refusal.
- **The BFF's test flow** resolves the model in order: request override →
  the configuration's own main model → `GET <server>/v1/models` (first
  reported id). Only when all three fail does it refuse — and the refusal
  distinguishes _unwired_ (400 `ModelNotWired`/`ModelNameRequired`) from
  _unreachable_ (502 upstream error), so an outage is never misreported as
  a wiring problem.

### Where the picker's models come from

`GET /api/v1/models?namespace=` lists KServe `InferenceServices` and
`LLMInferenceServices` the user may list, deriving each in-cluster
OpenAI-compatible endpoint:

- `status.address.url` (falling back to `status.addresses` for
  in-cluster URLs), never the external route;
- `https` only when the resource terminates TLS itself
  (`security.opendatahub.io/enable-auth`), plain `http` otherwise;
- a `/v1` suffix; portless `https` keeps its default 443, portless `http`
  (port 80) is dropped — headless predictors serve on 8080/8000 and fall
  back to manual entry.

## Testing a Configuration

The Test action (server detail → Configurations tab) sends a message
through exactly one configuration:

1. The BFF validates the CR is Ready and its endpoint is an in-cluster
   HTTPS service URL, then resolves the model as above.
2. `POST <endpoint>/v1/checks` with `guardrails.config_id` selecting the
   configuration — a structured verdict, using the user's token
   (kube-rbac-proxy on the guardrail authorizes the caller) and the
   service-serving CA from the `<cr-name>-ca-bundle` ConfigMap. Every
   test runs this call; configurations that do not support it (Colang
   2.0) answer 422 and the verdict is reported as unknown.
3. Unless the check blocked or no model was resolved,
   `POST <endpoint>/v1/chat/completions` for the model's answer — the
   chat endpoint runs the rails _and_ forwards to the model, so a
   checks-only configuration that carries a model still shows the
   guarded response. A model-less configuration skips this call; the
   check verdict is the whole result.

Without a model, the outcome depends on the configuration's rails.
Checks-only configurations test normally: the checks request carries an
inert placeholder model name (the endpoint requires the field even when
the rails never use it) and the verdict is the whole result.
Configurations whose rails need a model (self-check) are refused before
any upstream call — 400 naming what is missing (`ModelNotWired` when
nothing is wired, `ModelNameRequired` when the server is env-wired but
no model name could be determined), or 502 when model discovery itself
failed, distinguishing an outage from a wiring gap. The modal surfaces
whichever message applies.

The modal shows the verdict, the rail that fired, the block message, and
the model response. Testing is disabled while a rollout is in flight.

## Known Issues / Gotchas

- **Separate labels, separate pools**: the catalog selects on the
  operator's `nemo-guardrails-config=true` in the operator-owned platform
  template namespace (read with the BFF's credentials after the
  requester's token is verified; users cannot write there); the
  configurations tab selects on the dashboard's
  `opendatahub.io/guardrails-configuration=true` in the user's project.
  The by-name template reads additionally require the operator's label,
  so an arbitrary ConfigMap in the platform namespace cannot be fetched
  through the catalog API.
- **Unmanageable hosted entries**: a server may host ConfigMaps that exist
  but are not in the configurations catalog (unlabeled). Edits preserve
  those entries server-side — the request only carries catalog
  configurations the user can see and check.
- **Ambiguous edits are rejected**: the editor works at ConfigMap
  granularity (select configurations), while the CR addresses entries
  (`config_id`s). Normally one entry per ConfigMap makes these line up,
  but a hand-authored CR can reference one ConfigMap from several
  entries. Keeping both is well-defined for membership, but the request
  cannot say which entry the default designation belongs to — and an
  earlier implementation's last-match-wins behavior silently dropped the
  other entries of a _selected_ configuration. The apply therefore fails
  with an error naming the ConfigMap and both entry IDs, directing the
  operator to remove the duplicate reference from the CR first.
- **Single-file authoring for net-new configurations**: the create modal
  edits `config.yaml` only — prompts for hand-authored configurations
  must be declared inline (config.yaml's `prompts:` key). The separate
  `prompts.yml` layout is reachable by cloning a template that carries
  one or by editing the ConfigMap out-of-band; NeMo loads it by filename
  convention within the config directory, and there is no cross-config
  prompt reference — each configuration directory is self-contained.
  Multi-file authoring in the UI is a follow-up. Save-time validation
  counts prompt tasks from sibling files when they exist.
- **ConfigMap edits are not live**: the running server caches loaded
  configurations per `(config_id, model)`; an edited ConfigMap propagates
  on the next rollout/restart (the server has an `--auto-reload` flag we
  do not set). The edit modal warns when the configuration is attached.
- **Deleted servers leave their ConfigMaps behind** as detached
  configurations — deletion of a configuration is blocked while any server
  references it.
