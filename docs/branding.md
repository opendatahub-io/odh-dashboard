# Branding

Providers who run the product for their own customers can show their own name and logos in the RHOAI
dashboard and the MaaS portal, without a rebuild or a restart. One brand per cluster holds a product
name, an About text, light and dark logos and a tab icon, with an optional name, logos and tab icon of
its own for the portal. None of them is required: what is not set shows the default. Dashboard admins
set it on Settings > Branding; cluster admins can set the same ConfigMap with `oc` or GitOps
([Branding for Admins](branding-admin.md)).

This is the design the branding code follows. When the code and this doc disagree, one of them has a
bug: fix the code, or fix the doc in the same PR. The parts of the Branding page that are not built yet are
named in [The Branding Page](branding-settings.md#the-branding-page).

## How It Fits Together

- The brand is one ConfigMap; core-bff creates it on the first save through the settings API that stores a
  value or a file. See [Where the Brand Lives](#where-the-brand-lives).
- core-bff is the Go backend in the dashboard pod (a sidecar) and in the portal pod. One Go package in it
  decides what a valid brand is ([Brand Rules](#brand-rules)). core-bff reads the ConfigMap about every 5
  seconds ([Status](#status)), serves the brand files and writes the brand into the HTML page it serves
  ([The Page](#the-page)).
- The Node backend in the dashboard pod has no branding logic and no branding endpoints: it passes the
  page and the brand files through to the core-bff in its own pod.
- The browser calls no branding API for the brand and does not set the title or the tab icon itself:
  core-bff writes them into the page, and the mastheads and the About dialog read the brand from it
  through one shared reader in `packages/ui-core` ([The Page](#the-page)).
- The Branding page saves through the [Settings API](branding-settings.md#settings-api) with the admin's own token, so
  Kubernetes [RBAC](#rbac) decides who may change the brand.

## Where the Brand Lives

- The brand is the ConfigMap `dashboard-brand-default` in the applications namespace, the namespace the
  dashboard runs in: core-bff's own namespace for the dashboard, and the dashboard namespace parameter for
  the portal. There is exactly one brand. No browser call names a brand: no brand name or brand parameter
  on any route or file URL.
- `default` in the name marks the brand every user sees. In 3.7 it is the only brand.
- It is stored only there: no field on the Dashboard CR or the DataScienceCluster, no mounted ConfigMap,
  no environment variable, no rolling restart and no validating webhook.
- An empty or missing ConfigMap means the default look of the installed distribution. So does one with
  no value and no file, such as only a blank `productName`.
- Nothing creates the ConfigMap at install; core-bff creates it on the first save through the
  settings API that stores a value or a file. Such a save that finds it missing first asks the API
  server, with an access review as the admin, whether the admin may `update` it; only then does core-bff's
  service account create it empty, and the brand is written with the admin's own token. The rules are in
  [Settings API](branding-settings.md#settings-api).
- Deleting the ConfigMap resets to the default brand; the next save through the settings API that stores a
  value or a file creates it again.
- The settings API is served only by a core-bff with `--branding-ui=dashboard`. With only the MaaS
  portal installed there is no Branding page and nothing creates the ConfigMap: admins create it with
  `oc` ([Branding for Admins](branding-admin.md#set-a-brand-with-oc-or-gitops)).
  - The ConfigMap has no owner reference, so it survives restarts, upgrades and removal of the
    dashboard. That is on purpose: the brand is the provider's identity, not the configuration of one
    install ([Relation to ADR 0005](#relation-to-adr-0005)).
  - The ConfigMap is not in the server-side-applied manifest set and has no part-of label.

### Relation to ADR 0005

- ADR 0005 (proposed, #10901) moves the dashboard's admin settings into one settings resource. The brand
  is not one of those settings: it stays in `dashboard-brand-default` on purpose and is not moved into
  that resource.
- The lifecycles differ on purpose. RHAISTRAT-3163 requires the brand to survive upgrades and the
  removal of either UI. The settings resource in ADR 0005 configures one install and is removed with the
  Dashboard CR.
- Direction, not decided: if a settings resource later needs to know about brands, for example per
  tenant, it references brand ConfigMaps by name and does not hold the brand itself.

## Brand Rules

The same function checks a save and every read. The first violation refuses the whole brand. A refusal
names the field or slot it is about (the refusal for unknown keys names none), and never repeats a
stored value or a file's content.

The checks run in this order:

1. Any key that is not one of the three [text keys](#text-settings) or a [slot key](#file-slots) is refused: `the ConfigMap has N key(s) that are not brand settings`. Unknown keys are counted and refused before any other check.
1. A text key under `binaryData` is refused: `<key>: must be under data, not binaryData`.
1. Two files for one slot are refused: `<slot>: there are two files, "<key>" and "<key>"; keep one`.
   The two keys are named in the order of the slot's allowed types in [File Slots](#file-slots). A key
   present in both `data` and `binaryData` counts as two files.
1. A PNG or ICO file under `data` is refused: `<slot>: must be under binaryData, not data`. PNG and ICO
   are binary, and `data` holds UTF-8 text, so their bytes can be changed there. An SVG file may be
   under `data` or `binaryData`.
1. `productName`, then `portalName`, each when not blank, then `aboutText`.
1. Each file, in slot order.

- No value is required: a brand is valid with any of its values left out. A brand with no value and no file
  is no brand: the default look, status None.
- A name is blank when it holds only whitespace and invisible characters that names may hold, such as a
  zero width joiner. It counts as not set, so it never becomes a page title. Invisible characters that
  names may not hold, such as a zero width space, are refused ([Text Settings](#text-settings)). Nothing
  more is promised about how a title looks: a character that only looks empty, such as the blank Braille
  pattern U+2800, counts as text, so a name of only such characters is accepted and becomes the title and
  `appName`. A blank About text is one of only whitespace.
- Names are trimmed, and the About text gets CRLF→LF and its trailing whitespace trimmed. The stored
  values are the normalised ones.
- The brand rules set no total-size limit and no count limit other than the six slots. Kubernetes still
  limits a ConfigMap to 1 MiB ([Large Brands](branding-admin.md#large-brands)), and the settings API
  limits a request to 1 MiB.

What each UI shows:

- The dashboard: `productName`, else its own name; the About text, the dashboard logos and `favicon`. It
  never uses the portal's values.
- The portal: `portalName`, else `productName`, else its own name; the portal logos as a pair when either
  portal logo is set, else the dashboard logos; `portalFavicon`, else `favicon`. The portal shows no About
  text.
- One logo of a pair is used in both themes: a missing dark logo shows the light logo, and a missing
  light logo shows the dark logo. A dark logo alone is accepted, for the dashboard pair and for the
  portal pair.
- A brand with a name and no logo shows the stock logo with the brand's name and About text.
- A brand with a logo and no name shows the logo, and each page keeps its own title.
- A brand that sets values for one UI only is still a stored brand (status Live) for the other, which shows
  its default look.

## Text Settings

Text keys, under `data` only, all optional. Characters are counted as Unicode code points, not bytes.
"Control characters" means Go's `unicode.IsControl` (it includes C1) and the format characters and
separators named in the bullet after the table.

- Those format characters and separators are checked before trimming, so one at the start or
  the end of a name or the About text is refused too. A name that holds one is refused with
  `must not contain <, > or control characters`, even when it holds nothing else: such a name is refused,
  not ignored.
- In the About text LF is the only line break: U+2028 and U+2029 are refused.

| Key           | Rule                                                                                                                                                                           |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `productName` | when not blank, at most 64 characters after trimming, no `<`, `>` or control characters, valid UTF-8; a blank one is ignored                                                   |
| `portalName`  | the same rules as `productName`; a blank one is ignored                                                                                                                        |
| `aboutText`   | at most 1,000 characters after CRLF→LF and trimming trailing whitespace; no control characters other than newline and tab; valid UTF-8; dashboard only; a blank one is ignored |

- Refusal texts, each prefixed with the field (`productName: must be at most 64 characters`):
  `must be at most 64 characters`, `must not contain <, > or control characters`, `must be at most 1,000 characters`, `must not contain control characters other than newline and tab`, `must be valid UTF-8 text`.
- Names and the About text also refuse every format character (Unicode category Cf) except six: soft
  hyphen U+00AD, Arabic letter mark U+061C, ZWNJ U+200C, ZWJ U+200D, and the direction marks U+200E
  and U+200F; they also refuse the line and paragraph separators U+2028 and U+2029, with the control
  character refusal text. This refuses the England, Scotland and Wales flag emoji (tag sequences)
  and the Arabic, Syriac and Kaithi number and abbreviation signs; other flags and emoji with U+FE0F
  are accepted.
- The About text is plain text. The UIs show it with its line breaks, never as HTML: `<b>` in it is shown
  literally.

## File Slots

Six slots, one file each. PNG and ICO files are under `binaryData` (one under `data` is refused, see
[Brand Rules](#brand-rules)); an SVG file may be under `binaryData` or `data`
(`oc create configmap --from-file` puts UTF-8 files under `data`). The key is the slot's base name plus
the extension.

| Slot (API and form name) | Key base            | Allowed types          |
| ------------------------ | ------------------- | ---------------------- |
| `logoLight`              | `logo-light`        | `.svg`, `.png`         |
| `logoDark`               | `logo-dark`         | `.svg`, `.png`         |
| `favicon`                | `favicon`           | `.svg`, `.png`, `.ico` |
| `portalLogoLight`        | `portal-logo-light` | `.svg`, `.png`         |
| `portalLogoDark`         | `portal-logo-dark`  | `.svg`, `.png`         |
| `portalFavicon`          | `portal-favicon`    | `.svg`, `.png`, `.ico` |

- Each file is 1 to 131072 bytes (128 KiB). PNG must start with the PNG signature. ICO is allowed only in
  the two tab-icon slots and must start with the ICO header. SVG must pass [SVG Files](#svg-files).
- Content types by extension: `.svg` `image/svg+xml; charset=utf-8`, `.png` `image/png`, `.ico` `image/x-icon`.
- Refusal texts, each reported as `<slot>: <text>; upload another file or remove it`: `the file must be 1 to 131072 bytes (128 KiB)`, `the file is not a PNG image`, `the file is not an ICO icon`, and the SVG
  texts in [Branding: SVG Files](branding-svg-allow-list.md#rules).

## SVG Files

An SVG file must pass the checker in [Branding: SVG Files](branding-svg-allow-list.md): a strict XML
parse, an allow-list of elements, attributes and CSS functions, and six structure rules, each with its
refusal text. It may be under `binaryData` or `data`, and it is served as
`image/svg+xml; charset=utf-8`.

## The Page

core-bff writes the brand into the HTML page each UI serves. With no brand, the page is unchanged.

- `<title>` is the name the UI shows (see [Brand Rules](#brand-rules)), HTML-escaped. When the brand has no
  name for the UI (for the portal: neither `portalName` nor `productName`), the page keeps its own title.
  The title is never empty.
- `<link rel="icon" href="...">` is the brand's tab icon, when the brand has one. An existing
  `rel="icon"` or `rel="shortcut icon"` link is replaced.
- `<script id="branding-json" type="application/json">` right after `<title>` holds, each only
  when set for this UI, `appName`, `aboutText` (dashboard only), `logoLight`, `logoDark`, `favicon`. `<`, `>`
  and `&` inside the JSON are escaped.
- File values are URLs of the form `<publicPath>branding/<logo-light|logo-dark|favicon>.<ext>?v=<first 16 hex chars of the file's SHA-256>`. `<publicPath>` is `/` for the dashboard and `/maas-portal/` for
  the portal.
- A page that carries a brand is never cacheable (`no-store`), on both the Node path and core-bff's own
  index.

Who writes it. Both write the brand before the CSP nonce is substituted (the per-request random value
the Content-Security-Policy uses to allow the page's own scripts):

- The portal: its core-bff serves its own `index.html` and writes the brand into it on every request.
- The dashboard: the Node backend renders the index template, then POSTs the page to the core-bff in its
  own pod at `/page-branding`, with a 1 s timeout (`PAGE_BRANDING_TIMEOUT_MS`).
  - 200 `text/plain`: serve the returned page. 204: serve the page unchanged, no log. 404: treat like 204, no log.
  - A core-bff without the route answers from its page fallback: 200 `text/html`, or 500 `text/plain`
    with the body `document unavailable` when it has no `index.html`. Node treats both like 204, no log.
  - Any other status, an error or a timeout: serve the page unbranded and log one warning `Page branding skipped, serving the page unbranded: <reason>`.
  - Node skips pages larger than 4 Mi characters, with the warning. core-bff answers 413 above 4 MiB,
    which Node treats as any other status.
  - The page keeps the `no-store` cache headers Node already sets on it.
  - Branding is on in Node only when the core-bff entry (`coreBff`) of the module federation config has
    a proxy for `/core-bff/api`; otherwise there is no `/page-branding` call and no `/branding` route.
- Both paths write the brand with the same render function in core-bff. The Core BFF promotion
  (RHAISTRAT-4447, planned for 3.8) removes Fastify. Once core-bff serves the
  dashboard's `index.html` itself, the dashboard takes the portal's path, and `/page-branding` and Node's
  `/branding` proxy go away.
- Node proxies `/branding` to the core-bff in its own pod for GET and HEAD only, with a 2 s timeout
  (`BRANDING_ASSET_TIMEOUT_MS`), above core-bff's 1 s catch-up read ([Routes](#routes)). The timeout
  applies to each step (connecting, waiting for the response headers, gaps in the body), not to the
  whole request.
- The dashboard's Node backend sends `/core-bff/api` calls to the core-bff in its own pod, so a save and
  the next read reach the same pod. TLS verification stays on; the certificate is checked against the
  core-bff Service name. The proxy keeps its headers, authorization and `no-store` rewrite, and every
  other proxy keeps its Service upstream.
- Local development shows no brand. The page at `http://localhost:4010` comes from the dashboard's frontend
  dev server, not from Node, so it never goes through `/page-branding`, and that server does not proxy
  `/branding`. For a page Node does serve in `DEV_MODE`, Node calls port 9112, where the core-bff frontend
  dev server answers `/page-branding` with 404 `text/html`, so that page stays unbranded too, with no log.

In the browser:

- The UIs read the `branding-json` block once at load. A missing or unparseable block means no brand,
  with no error in the console; only non-blank strings are kept. The shared reader is in ui-core under
  its own import path (`@odh-dashboard/ui-core/utilities/branding`), not in the utilities barrel.
- The dashboard masthead reads the brand in the dashboard's own header; the MaaS portal reads it through
  the existing `app.masthead/brand` extension point. The only thing the shared shell reads is whether the
  page has a brand logo, so that its default logo does not show first; otherwise it only falls back to its
  default logo.
- Masthead: the brand logo for the current theme (a missing logo of the pair falls back to the other in
  the browser too, as a guard), else the stock logo. A logo wider than the masthead allows gets smaller
  and keeps its shape. The alt text is the block's `logoAltText` when there is one, else the visible
  product name.
- A brand logo that cannot be loaded gives way to the stock logo, in the masthead and the About dialog,
  until the page is reloaded; the brand's logo for the other theme is not used instead, because it can be
  invisible on this background. A page that was open during a reset can still ask for the removed logos.
- Portal logo alt text: the block's `logoAltText`, else the brand's name, else `MaaS Portal`, as a
  default: UX decides the portal's default alt text. The shell's default logo keeps its own alt text when
  the block has neither. UX also decides the portal logo's height cap (36 px is the value used so far).
  While the masthead extension loads: nothing when the page has a brand logo, else the shell's default
  logo.
- Logos and previews are shown only through `<img src>` (PatternFly Brand), never as inline SVG,
  `<object>`, `<iframe>` or `dangerouslySetInnerHTML`.

## Product Name in the UI

- `ODH_PRODUCT_NAME`, in the frontend and in ui-core, is the visible name: the brand's name when there is
  one, else the build's name.
- `PRODUCT_IDENTITY_NAME` holds the build's name and is never branded. Code that decides behaviour must not
  compare the visible name: a behaviour check (for example "is this app supported") gives the same answer
  with and without a brand. No product-name constant other than these two.
- Lint rule: `no-restricted-syntax` on string literals, JSX text and template elements that match
  `OpenShift AI` or `Open Data Hub`, case-insensitive, whole words. Mocks, tests, Cypress and upstream
  paths (`packages/notebooks/upstream`, `packages/model-registry/upstream`) are excluded.
- Named exceptions, each with `eslint-disable-next-line no-restricted-syntax -- <reason>`: the formal
  product in a documentation link title or a support or entitlement statement; the release-name enums
  (`frontend/src/types.ts`, `backend/src/types.ts`); the default About text and default release names in
  `frontend/src/app/AboutDialog.tsx`.
- A package that sets its own `no-restricted-syntax` replaces the shared one. For each frontend with its
  own ESLint root config, check with `eslint --print-config` that the rule carries the product-name
  selectors.

## Routes

All branding routes are core-bff routes.

| Route                                                                                                                               | Who                                                                                                           | Answers                                                                                                                                                                                                                                                                       |
| ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/branding/config` (browser: dashboard `/core-bff/api/v1/branding/config`, portal `/maas-portal/api/v1/branding/config`) | any signed-in user; present whenever `--branding-ui` is set                                                   | 200 JSON `{version, status:{state,message}, page?:{appName?, aboutText?, logoLight?, logoDark?, favicon?}}`, `Cache-Control: no-cache, no-store, private, max-age=0, must-revalidate`, no ETag, never 304. Takes no parameter; a query string is ignored. 401 without a token |
| `GET /api/v1/branding/settings` and the routes in [Settings API](branding-settings.md#settings-api)                                 | dashboard admins                                                                                              | see [Settings API](branding-settings.md#settings-api)                                                                                                                                                                                                                         |
| `GET/HEAD /branding/<file>?v=<hash>`                                                                                                | public: core-bff does no token check on this path                                                             | the file; `Cache-Control: public, max-age=31536000, immutable` only when `v` equals the served file's hash, else `no-store`; 404 (with `no-store`) when the brand has no such file; 405 with `Allow: GET, HEAD` for other methods                                             |
| `POST /page-branding`                                                                                                               | loopback only: decided by the TCP peer address (`RemoteAddr`), forwarded headers are not read; no token check | 200 with the branded page, or 204 when there is no brand or branding is off; 413 above 4 MiB; 405 for other methods; 404 from a non-loopback peer. Response `text/plain`, `nosniff`, `no-store`                                                                               |

- The config route exists so people and tests can see which brand version each core-bff serves, and the
  state of its last load, without reading logs. No page calls it.
- `/page-branding`: `127.0.0.1` and `::1` are allowed; `10.x`, `fd00::` and an unparseable peer address
  are refused (404). A request from a non-loopback peer with `X-Forwarded-For: 127.0.0.1` or
  `Forwarded: for=127.0.0.1` is still 404.
- `/api/v1/branding/config/x` and `/api/v1/branding/default` are 404; `?brand=x` on the read route gives
  the same body.
- Content-Security-Policy on `/branding/<file>` and on the settings files route: `default-src 'none'; style-src 'unsafe-inline'; sandbox`. On `/page-branding`: `default-src 'none'; sandbox`.
- Brand files also carry `X-Content-Type-Options: nosniff`, `Cross-Origin-Resource-Policy: same-origin`
  and `Content-Length`, and no ETag.
- Catch-up read: a request for a `?v=` this pod has not read yet triggers one read, shared by all waiting
  requests, with a 1 s timeout and at least 1 s from the end of one such read to the start of the next. A
  request whose own context ends stops waiting. The catch-up deadline is not counted as a read failure.
  Only a name a brand file is served under (`logo-light`, `logo-dark` or `favicon` plus an extension its
  slots accept) starts one; any other name, a storage key such as `portal-favicon.png` included, is
  answered without a read. When the read fails or is skipped, the pod answers with the file it serves and `no-store`, or 404 when
  it has none, so old bytes are never cached under the new URL.

## Settings API

The admin API behind the Branding page, and the page itself, are in
[Branding: Settings API and Page](branding-settings.md): its routes, how a save is merged and written, the
audit log line, the refusal texts, and what the page does with them.

## Status

Each core-bff pod reports its own state, on the config route and in the settings response:

| State   | Meaning                                                                                                                                                |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| None    | no brand stored (no value and no file): the default look                                                                                               |
| Live    | this pod serves the stored version                                                                                                                     |
| Loading | this pod has not read the stored version yet, or its read failed                                                                                       |
| Invalid | this pod refused the stored version; it keeps the brand it served before, or shows the default look if it never served one; `message` holds the reason |

How a pod follows the ConfigMap:

- The first read runs before the server starts answering. A failed first read is logged, and the pod
  serves the default look until a read works. A new pod serves the stored brand from its first request.
- Every 5 s a metadata-only read of the `resourceVersion`; a full read only when the version changed; a
  10 s timeout per read.
- Only the one named ConfigMap is read: no cluster-wide watch, cache or list of ConfigMaps. Each pod polls
  on its own (no session affinity is assumed); nothing restarts, rolls out or signals other pods.
- A valid brand replaces the served one in one step. An invalid brand or a failed read keeps the last
  valid one; a pod that has none shows the default look.
- A change is served by every core-bff within about 5 seconds; an open page shows it after a reload.
  Nothing reloads open pages.

## Logs

core-bff logs these structured messages:

- `brand loaded`, with version, UI and assets;
- `no brand stored; serving the default page`;
- `stored brand refused`;
- `keeping the brand served before`, with version, reason and the served version;
- `brand read failed; keeping the current brand` (logged again only after a read works);
- `brand read works again`;
- `branding off: no --branding-ui, no loader, no reads`.

A refused brand is logged with the reason once per version. A failed read is logged once per run of
failures and once when reads work again. A pod that starts while the stored brand is invalid logs that it
serves the default, not `keeping the brand served before`. The settings API's audit line and refusal logs
are in [Settings API](branding-settings.md#settings-api).

## RBAC

- Dashboard admins (members of the admin groups): `update` and `patch` on the ConfigMap
  `dashboard-brand-default` by name, granted by one rule in opendatahub-operator's data science admin
  group role. No `create`, `delete`, `list` or `watch`: `resourceNames` cannot restrict `create`, so
  core-bff's service account creates the ConfigMap, empty, when a save finds it missing and the
  admin's access review for `update` on it allows the save.
- That rule covers saving from the Branding page only. It does not let an admin read the ConfigMap, so
  `oc get`, `oc patch` and client-side `oc apply` are refused for a user who has only that rule.
  Managing the brand with `oc` or GitOps needs that user's or tool's own permissions on the ConfigMap.
- MaaS portal service account: `get` on that one ConfigMap, through the Role and RoleBinding
  `maas-portal-dashboard-brand`. The Role: apiGroups `""`, resources `configmaps`, resourceNames
  `dashboard-brand-default`, verbs `get`. The RoleBinding binds it to the `maas-portal` service account;
  the kustomization sets the namespace like the other portal objects. Both are removed with the rest of
  the portal's labelled RBAC when the portal is removed.
- The dashboard service account already reads and creates ConfigMaps in its namespace; no change.
- The settings API is behind the dashboard-admin check: a SelfSubjectAccessReview for `patch` on
  `auths/auth` in `services.platform.opendatahub.io`. The write itself is then decided by the API server
  with the caller's token; there is no service-account fallback. core-bff's code has the service
  account write no brand content (its Role would allow it); it only creates a missing ConfigMap empty,
  after a SelfSubjectAccessReview with the caller's token allows `update` on `dashboard-brand-default`.
  The review and the caller's update are separate calls. When the update fails after the create (a
  403 because the caller's access changed in between, or the update failing or running out of time),
  the empty ConfigMap stays unless another write or a delete came first; readers treat it as the
  default look.

## The Flag

Branding has no dashboard feature flag. `--branding-ui` (env `BRANDING_UI`) on core-bff turns it on:

| Value       | Meaning                                                                                         |
| ----------- | ----------------------------------------------------------------------------------------------- |
| `dashboard` | the dashboard pod's core-bff sidecar                                                            |
| `portal`    | the portal pod's core-bff                                                                       |
| empty       | branding off: no reads, no `/api/v1/branding/*` routes, `/branding/*` 404, `/page-branding` 204 |

- The value is case-sensitive. Any other value stops core-bff at start with `BRANDING_UI/--branding-ui is not a supported value (value omitted); it must be "dashboard", "portal", or empty for no branding`. The given value is
  not echoed.
- The manifests set `--branding-ui=dashboard` on the dashboard pod's core-bff sidecar and
  `--branding-ui=portal` on the portal's core-bff.

## Cluster Tests

- The test cluster runs the dashboard with two replicas, and the MaaS portal.
- Branding tests run serially, in their own run or tag, apart from suites that assert the product name,
  the page title or the masthead logo, because the brand is cluster-global. The tag is documented in the
  test file.
- Two saves 300 ms apart, the second with the first's new `resourceVersion`: both succeed, and every pod
  (both dashboard replicas and the portal) ends on the second within about 5 s.

## Known Limits

- Open pages change only after a reload.
- With more than one replica, a reload in the first seconds after a save can reach a pod that has not
  read the new brand yet and show the old one.
- A pod that starts while the stored brand is invalid shows the default look, while pods that were
  already running keep the last valid brand, so replicas can differ until the brand is fixed.
- A failed read is only logged; the status in the settings GET is Loading, without a reason.
- That status is the one of the dashboard pod that answered. Whether the MaaS portal read the brand is
  visible only on its config route and in its logs.
- Colors and themes are not part of the brand.

## Out of Scope

- Colors and themes (they need PatternFly theme support).
- A brand per tenant, organization, user or namespace; sign-in pages; navigation or menu changes.
  Direction, not decided: when a brand per tenant comes, the brand lookup uses the tenant context the
  shell and core-bff carry, not a lookup written only for branding.
- xKS (RHAII) is not part of branding in 3.7. The [RHAII distribution](../distributions/rhaii/distribution.yaml)
  bundles the Model Serving and LLM-d deployment extensions, which omit the Settings area. In this design the
  [settings API](branding-settings.md#settings-api) is registered on OpenShift only, and the manifests
  set `--branding-ui` only for the dashboard pod and the portal ([The Flag](#the-flag)), not in the RHAII
  manifests. If branding is wanted there later, the cheap path is CLI only: the Helm chart creates the
  ConfigMap and the `get` Role and sets the flag.
- External asset URLs, custom CSS, style injection.
- A stored record of who changed the brand: nothing in the ConfigMap or the UI keeps one. core-bff logs
  one line per change with the user ([Settings API](branding-settings.md#settings-api)).
- Any field on the Dashboard CR or the DataScienceCluster; the Dashboard validating webhook.

## Open Decisions

These may change parts of this design. Each item says what is built now and what changes if the
decision goes the other way.

- Status and version on the config route, and per-pod status in the settings response. The page does not
  show the status. If dropped: the config route keeps `page` only; the settings response loses `status`
  and the read-before-status step; the page keeps its post-save message.
- `changedAt` (the `dashboard.opendatahub.io/branding-changed-at` annotation). The page
  does not show it. If dropped: the annotation write and the field go.
- The catch-up read for an unknown file version. If dropped: an unknown version gets the current file
  with `no-store` (or 404 when there is none), and Node's 2 s file timeout goes back to the normal
  proxy timeout.
- Detection that the brand changed elsewhere, on the page: built only if the status model keeps
  refreshes. The conflict path is required either way.
- A warning for a very wide logo on the page: not built yet; comes with the logo fields (RHAI-151233) if UX
  keeps it.
- Polling instead of a watch. Built now: a metadata read every 5 s, which needs only `get`. To revisit
  once core-bff is the only dashboard backend: a watch on the one ConfigMap. It needs `list` and `watch`
  on that name (RBAC allows them by `resourceNames` only when the request selects `metadata.name`), so
  the portal's Role gains both verbs and the dashboard's role gains `watch`.
