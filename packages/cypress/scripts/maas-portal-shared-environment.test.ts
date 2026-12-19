import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';
import YAML from 'yaml';

const script = path.join(__dirname, 'maas-portal-shared-environment.sh');

describe('MaaS Portal shared environment cleanup', () => {
  test.each([
    { caseName: 'pre-created namespace', namespaceCreated: false, deletesNamespace: false },
    { caseName: 'generated namespace', namespaceCreated: true, deletesNamespace: true },
    { caseName: 'legacy state', namespaceCreated: undefined, deletesNamespace: true },
  ])('cleans up the $caseName correctly', ({ namespaceCreated, deletesNamespace }) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'maas-portal-cleanup-'));
    const stateFile = path.join(directory, 'keycloak-state.json');
    const ocCallsFile = path.join(directory, 'oc-calls');
    const originalOidc = { issuerUrl: 'https://original.example.test' };

    try {
      fs.writeFileSync(
        stateFile,
        JSON.stringify({
          namespace: 'keycloak-operator',
          namespaceCreated,
          tenantName: 'models-as-a-service',
          tenantNamespace: 'ai-tenants',
          workloadNamespace: 'tenant-workload',
          keycloakName: 'maas-e2e-kc-test',
          clientSecretName: 'maas-e2e-oidc-test',
          originalOidc: JSON.stringify(originalOidc),
        }),
      );
      fs.writeFileSync(
        path.join(directory, 'oc'),
        `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$OC_CALLS_FILE"
if [[ "$1" == get && "$2" == aitenant ]]; then
  printf '%s\\n' '{"spec":{"oidc":{"issuerUrl":"https://original.example.test"}}}'
fi
`,
        { mode: 0o700 },
      );

      const result = spawnSync('bash', [script, 'cleanup'], {
        encoding: 'utf8',
        env: {
          ...process.env,
          PATH: `${directory}:${process.env.PATH ?? ''}`,
          OC_CALLS_FILE: ocCallsFile,
          MAAS_PORTAL_E2E_STATE_FILE: stateFile,
          MAAS_PORTAL_E2E_NAMESPACE: 'keycloak-operator',
          MAAS_PORTAL_E2E_KEYCLOAK_NAME: 'maas-e2e-kc-test',
          MAAS_PORTAL_E2E_OIDC_CLIENT_SECRET_NAME: 'maas-e2e-oidc-test',
        },
      });

      expect(result.status).toBe(0);
      const calls = fs.readFileSync(ocCallsFile, 'utf8').trim().split('\n');
      expect(
        calls.includes('delete namespace keycloak-operator --ignore-not-found --wait=true'),
      ).toBe(deletesNamespace);
      if (!deletesNamespace) {
        expect(calls).toContain(
          'delete keycloak maas-e2e-kc-test -n keycloak-operator --ignore-not-found --wait=true --timeout=5m',
        );
        expect(calls).toContain(
          'delete deployment maas-e2e-kc-test-postgres -n keycloak-operator --ignore-not-found --wait=true',
        );
      }
      expect(fs.existsSync(stateFile)).toBe(false);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
});

test('waits for the Portal proxy once and polls the discovered route by namespace', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'maas-portal-wait-'));
  const scriptSource = fs.readFileSync(script, 'utf8');
  const functionStart = scriptSource.indexOf('wait_for_portal() {');
  const functionEnd = scriptSource.indexOf('\ncleanup() {', functionStart);
  expect(functionStart).toBeGreaterThanOrEqual(0);
  expect(functionEnd).toBeGreaterThan(functionStart);
  const waitForPortalSource = scriptSource.slice(functionStart, functionEnd);
  const ocCallsFile = path.join(directory, 'oc-calls');

  try {
    const result = spawnSync(
      'bash',
      [
        '-c',
        `set -euo pipefail
AUTH_PROXY_NAME=maas-consumer-portal-auth-proxy
GATEWAY_NAME=maas-default-gateway
GATEWAY_NAMESPACE=openshift-ingress
REALM=tenant-a
route='{"metadata":{"name":"maas-consumer-portal","namespace":"portal-namespace"},"spec":{"parentRefs":[{"name":"maas-default-gateway","namespace":"openshift-ingress"}],"rules":[{"matches":[{"path":{"value":"/maas-portal"}}]}]}}'
portal_origin() { printf '%s\\n' 'https://gateway.example.test'; }
sleep() { :; }
fail() { printf '%s\\n' "$*" >&2; return 1; }
oc() {
  printf '%s\\n' "$*" >> "$OC_CALLS_FILE"
  if [[ "$1" == get && "$2" == deployments ]]; then
    if [[ ! -f "$PROXY_MARKER" ]]; then
      touch "$PROXY_MARKER"
      printf '%s\\n' '{"items":[]}'
    else
      printf '%s\\n' '{"items":[{"metadata":{"name":"maas-consumer-portal-auth-proxy","namespace":"portal-namespace"}}]}'
    fi
  elif [[ "$1" == get && "$2" == httproutes ]]; then
    if [[ ! -f "$ROUTE_MARKER" ]]; then
      touch "$ROUTE_MARKER"
      printf '%s\\n' '{"items":[]}'
    else
      printf '{"items":[%s]}\\n' "$route"
    fi
  elif [[ "$1" == get && "$2" == httproute ]]; then
    printf '%s\\n' "$route"
  elif [[ "$1" == rollout ]]; then
    return 0
  else
    return 1
  fi
}
curl() {
  if [[ ! -f "$CURL_MARKER" ]]; then
    touch "$CURL_MARKER"
    printf '%s\\n' '200 unused https://other.example.test/login'
  else
    printf '%s\\n' '200 unused https://keycloak.example.test/realms/tenant-a/login'
  fi
}
${waitForPortalSource}
wait_for_portal 'https://keycloak.example.test'`,
      ],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          OC_CALLS_FILE: ocCallsFile,
          PROXY_MARKER: path.join(directory, 'proxy-discovered'),
          ROUTE_MARKER: path.join(directory, 'route-discovered'),
          CURL_MARKER: path.join(directory, 'curl-polled'),
        },
      },
    );

    expect(result.status).toBe(0);
    const calls = fs.readFileSync(ocCallsFile, 'utf8').trim().split('\n');
    expect(calls.filter((call) => call.startsWith('get deployments -A'))).toHaveLength(2);
    expect(calls.filter((call) => call.startsWith('rollout status'))).toHaveLength(1);
    expect(calls.filter((call) => call.startsWith('get httproutes -A'))).toHaveLength(2);
    expect(
      calls.filter((call) => call.startsWith('get httproute maas-consumer-portal')),
    ).toHaveLength(2);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

// A fake `oc` that keeps cluster objects as JSON files under $FAKE_STATE/objects.
const fakeOc = String.raw`#!/usr/bin/env bash
set -euo pipefail
# Call the real jq directly, so the jq log holds only the calls of the script under test.
jq() { "$FAKE_REAL_JQ" "$@"; }
printf '%s\n' "$*" >> "$FAKE_STATE/oc-calls"
verb=$1
shift
case "$verb" in
  wait)
    # During Keycloak wait, when realm JSON is missing, pull tenant-a out of
    # ConfigMap keycloak-test-realms (same shape as --import-realm would).
    case " $* " in
      *" keycloak/"*)
        realms=$(find "$FAKE_STATE/objects/configmap" -name keycloak-test-realms.json 2>/dev/null | head -n 1)
        if [ -n "$realms" ] && [ ! -f "$FAKE_STATE/keycloak-realm.json" ]; then
          jq -r '.manifest' "$realms" |
            awk '/^  tenant-a-realm.json: [|]$/ { on = 1; next } on && /^  [^ ]/ { on = 0 } on { sub(/^    /, ""); print }' \
            > "$FAKE_STATE/keycloak-realm.json"
        fi
        ;;
    esac
    exit 0
    ;;
  rollout|label) exit 0 ;;
esac
objects="$FAKE_STATE/objects"
ns=_
output=''
patch=''
ignore=false
kind=''
name=''
extra=''
data='{}'
while [ "$#" -gt 0 ]; do
  case "$1" in
    -n) ns=$2; shift ;;
    -o) output=$2; shift ;;
    -p) patch=$2; shift ;;
    -f) shift ;;
    --ignore-not-found) ignore=true ;;
    --from-literal=*)
      literal=$(printf '%s' "$1" | sed 's/^--from-literal=//')
      key=$(printf '%s' "$literal" | cut -d= -f1)
      value=$(printf '%s' "$literal" | cut -d= -f2-)
      data=$(jq -c --arg k "$key" --arg v "$value" '. + {($k): ($v | @base64)}' <<<"$data")
      ;;
    --from-file=*)
      entry=$(printf '%s' "$1" | sed 's/^--from-file=//')
      key=$(printf '%s' "$entry" | cut -d= -f1)
      file=$(printf '%s' "$entry" | cut -d= -f2-)
      data=$(jq -c --arg k "$key" --rawfile v "$file" '. + {($k): ($v | @base64)}' <<<"$data")
      ;;
    --patch-file=*) patch=$(cat "$(printf '%s' "$1" | sed 's/^--patch-file=//')") ;;
    -*) ;;
    *)
      if [ -z "$kind" ]; then kind=$1
      elif [ -z "$name" ]; then name=$1
      else extra=$1
      fi
      ;;
  esac
  shift
done
normalize() {
  case "$1" in
    secret|secrets) echo secret ;;
    configmap|configmaps|ConfigMap) echo configmap ;;
    deployment|deployments|Deployment) echo deployment ;;
    service|services|Service) echo service ;;
    route|routes|Route) echo route ;;
    keycloak|keycloaks|Keycloak) echo keycloak ;;
    pvc|persistentvolumeclaim|persistentvolumeclaims|PersistentVolumeClaim) echo persistentvolumeclaim ;;
    storageclass|storageclasses) echo storageclass ;;
    dscinitializations.dscinitialization.opendatahub.io) echo dsci ;;
    ingresses.config.openshift.io) echo ingress ;;
    authpolicy|authpolicies|authpolicies.kuadrant.io) echo authpolicy ;;
    authorino|authorinos|authorinos.operator.authorino.kuadrant.io) echo authorino ;;
    *) echo "$1" ;;
  esac
}
kind=$(normalize "$kind")
case "$kind" in
  */*)
    name=$(printf '%s' "$kind" | cut -d/ -f2)
    kind=$(normalize "$(printf '%s' "$kind" | cut -d/ -f1)")
    ;;
esac
# Fake controller lag: an AITenant patch sets FAKE_LAG_<part>, and for the next N
# get calls on AITenant or AuthPolicy one status field stays unstaged.
lag() {
  file="$FAKE_STATE/lag-$1"
  value=0
  if [ -f "$file" ]; then value=$(cat "$file"); fi
  if [ "$value" -gt 0 ]; then echo $((value - 1)) > "$file"; fi
  echo "$value"
}
rewrite() {
  jq "$@" "$target" > "$target.tmp"
  mv "$target.tmp" "$target"
}
reconcile() {
  target="$objects/aitenant/ai-tenants/models-as-a-service.json"
  issuer=$(jq -r '.spec.oidc.issuerUrl // empty' "$target")
  [ -n "$issuer" ] || return 0
  generation=$(jq '.metadata.generation' "$target")
  upsert='.status.conditions = ([.status.conditions[]? | select(.type != $t)] + [{type: $t, status: "True", observedGeneration: $g}])'
  if [ "$(lag oidc)" = 0 ]; then
    rewrite --arg t OIDCReady --argjson g "$generation" "$upsert"
    touch "$FAKE_STATE/served-oidc"
  fi
  if [ "$(lag proxy)" = 0 ]; then
    rewrite --arg t ConsumerPortalProxyReady --argjson g "$generation" "$upsert"
    touch "$FAKE_STATE/served-proxy"
  fi
  if [ "$(lag mode)" = 0 ]; then
    rewrite '.status.consumerPortal.authMode = "OIDC"'
    touch "$FAKE_STATE/served-mode"
  fi
  target="$objects/authpolicy/openshift-ingress/maas-gateway-auth.json"
  if [ "$(lag policy)" = 0 ]; then
    if [ "$(jq -r '.spec.defaults.rules.authentication["oidc-identities"].jwt.issuerUrl // empty' "$target")" != "$issuer" ]; then
      rewrite --arg i "$issuer" '.spec.defaults.rules.authentication["oidc-identities"].jwt.issuerUrl = $i
        | .metadata.generation += 1
        | .status.conditions = [{type: "Accepted", status: "True"}, {type: "Enforced", status: "False"}]'
    fi
    touch "$FAKE_STATE/served-policy"
    if [ "$(lag observed)" = 0 ]; then
      rewrite '.status.observedGeneration = .metadata.generation'
      touch "$FAKE_STATE/served-observed"
    fi
    if [ "$(lag enforced)" = 0 ]; then
      rewrite '.status.conditions = [{type: "Accepted", status: "True"}, {type: "Enforced", status: "True"}]'
      touch "$FAKE_STATE/served-enforced"
    fi
  fi
}
store_manifests() {
  printf '=== %s\n%s\n' "$verb" "$1" >> "$FAKE_STATE/manifests"
  # Copy metadata.annotations from the incoming manifest into stored JSON.
  annotations=$(printf '%s\n' "$1" | awk '
    /^metadata:/ { meta = 1; next }
    /^[^ ]/ { meta = 0; notes = 0 }
    meta && /^  annotations:/ { notes = 1; next }
    meta && /^  [^ ]/ { notes = 0 }
    notes && /^    [^ ]/ { line = $0; sub(/^    /, "", line); key = line; sub(/: .*$/, "", key); value = line; sub(/^[^ ]*: /, "", value); print key "\t" value }
  ' | jq -Rn '[inputs | split("\t") | {(.[0]): .[1]}] | add // {}')
  printf '%s\n' "$1" | awk '
    /^---/ { if (kind != "") print kind, name, namespace; kind = ""; name = ""; namespace = ""; meta = 0; next }
    /^kind:/ { kind = $2 }
    /^metadata:/ { meta = 1; next }
    /^[^ ]/ { meta = 0 }
    meta && /^  name:/ { name = $2 }
    meta && /^  namespace:/ { namespace = $2 }
    END { if (kind != "") print kind, name, namespace }
  ' | while read -r manifest_kind manifest_name manifest_namespace; do
    normalized=$(normalize "$manifest_kind")
    target="$objects/$normalized/$manifest_namespace/$manifest_name.json"
    if [ "$verb" = create ] && [ -f "$target" ]; then
      echo "AlreadyExists: $normalized $manifest_name" >&2
      exit 1
    fi
    # Print created / configured / unchanged per object like oc apply.
    result=created
    if [ -f "$target" ]; then
      if [ "$(jq -r '.manifest // empty' "$target")" = "$1" ]; then result=unchanged; else result=configured; fi
    fi
    mkdir -p "$objects/$normalized/$manifest_namespace"
    jq -n --arg k "$manifest_kind" --arg n "$manifest_name" --arg ns "$manifest_namespace" --arg m "$1" \
      --argjson a "$annotations" \
      '{kind: $k, metadata: {name: $n, namespace: $ns, annotations: $a}, manifest: $m}' > "$target"
    printf '%s/%s %s\n' "$normalized" "$manifest_name" "$result"
    # With FAKE_SWITCH_DURING_RUN, Keycloak create in switch-mode injects the competing issuer.
    if [ "$normalized" = keycloak ] && [ -n "$FAKE_SWITCH_DURING_RUN" ]; then
      target="$objects/aitenant/ai-tenants/models-as-a-service.json"
      rewrite --arg i "$FAKE_SWITCH_DURING_RUN" '.spec.oidc = {issuerUrl: $i} | .metadata.resourceVersion = (.metadata.resourceVersion | tonumber + 1 | tostring)'
    fi
    admin="$objects/secret/$manifest_namespace/$manifest_name-initial-admin.json"
    if [ "$normalized" = keycloak ] && [ ! -f "$admin" ]; then
      mkdir -p "$objects/secret/$manifest_namespace"
      jq -n '{data: {username: ("admin" | @base64), password: ("admin-password" | @base64)}}' > "$admin"
    fi
  done
}
case "$verb" in
  get)
    if [ "$kind" = configmap ] && [ "$name" = odh-trusted-ca-bundle ]; then
      # Like the operator: Managed DSCI fills this ConfigMap from customCABundle;
      # FAKE_LAG_cabundle defers that for N reads post-patch; else return what is stored.
      target="$objects/configmap/$ns/odh-trusted-ca-bundle.json"
      dsci=$(cat "$objects"/dsci/_/*.json 2>/dev/null || true)
      if [ "$(lag cabundle)" = 0 ] && [ -n "$dsci" ] &&
        [ "$(jq -r '.spec.trustedCABundle.managementState // empty' <<<"$dsci")" = Managed ]; then
        mkdir -p "$objects/configmap/$ns"
        jq -c '{kind: "ConfigMap", data: {"odh-ca-bundle.crt": (.spec.trustedCABundle.customCABundle // "")}}' <<<"$dsci" > "$target"
      fi
      if [ ! -f "$target" ]; then
        if [ "$ignore" = true ]; then exit 0; fi
        echo "Error from server (NotFound): configmap $name not found" >&2
        exit 1
      fi
      json=$(cat "$target")
    elif [ -n "$name" ]; then
      if [ "$kind" = aitenant ] || [ "$kind" = authpolicy ]; then reconcile; fi
      target="$objects/$kind/$ns/$name.json"
      if [ ! -f "$target" ]; then
        if [ "$ignore" = true ]; then exit 0; fi
        echo "Error from server (NotFound): $kind $name not found" >&2
        exit 1
      fi
      json=$(cat "$target")
    else
      json=$({ find "$objects/$kind" -name '*.json' -exec cat {} + 2>/dev/null || true; } | jq -cs '{items: .}')
    fi
    case "$output" in
      name) printf '%s/%s\n' "$kind" "$name" ;;
      jsonpath=*)
        expression=$(printf '%s' "$output" | sed 's/^jsonpath=//; s/^{//; s/}$//; s/\[\*\]/[]/g')
        printf '%s' "$json" | jq -r "$expression // empty" | paste -sd ' ' - ;;
      *) printf '%s\n' "$json" ;;
    esac
    ;;
  create)
    if [ "$kind" = namespace ]; then
      mkdir -p "$objects/namespace/_"
      jq -n --arg n "$name" '{kind: "Namespace", metadata: {name: $n}, status: {phase: "Active"}}' \
        > "$objects/namespace/_/$name.json"
    elif [ "$kind" = secret ] && [ "$name" = generic ]; then
      target="$objects/secret/$ns/$extra.json"
      if [ -f "$target" ]; then
        echo "AlreadyExists: secret $extra" >&2
        exit 1
      fi
      mkdir -p "$objects/secret/$ns"
      jq -n --arg n "$extra" --arg ns "$ns" --argjson d "$data" \
        '{kind: "Secret", metadata: {name: $n, namespace: $ns}, data: $d}' > "$target"
    else
      store_manifests "$(cat)"
    fi
    ;;
  apply) store_manifests "$(cat)" ;;
  patch)
    target="$objects/$kind/$ns/$name.json"
    if [ "$kind" = aitenant ]; then
      # FAKE_TENANT_RACE: a concurrent update assigns the issuer right before this patch.
      if [ -n "$FAKE_TENANT_RACE" ] && [ ! -f "$FAKE_STATE/raced" ]; then
        touch "$FAKE_STATE/raced"
        rewrite --arg i "$FAKE_TENANT_RACE" '.spec.oidc = {issuerUrl: $i} | .metadata.resourceVersion = (.metadata.resourceVersion | tonumber + 1 | tostring)'
      fi
      wanted=$(jq -r '.metadata.resourceVersion // empty' <<<"$patch")
      if [ -n "$wanted" ] && [ "$wanted" != "$(jq -r '.metadata.resourceVersion' "$target")" ]; then
        echo "Error from server (Conflict): Operation cannot be fulfilled on aitenants \"$name\": the object has been modified; please apply your changes to the latest version and try again" >&2
        exit 1
      fi
    fi
    if [ "$kind" = dsci ]; then
      # FAKE_DSCI_RACE: bump DSCI resourceVersion concurrently, immediately ahead of patch.
      if [ -n "$FAKE_DSCI_RACE" ]; then
        rewrite '.metadata.resourceVersion = (.metadata.resourceVersion | tonumber + 1 | tostring)'
      fi
      wanted=$(jq -r '.metadata.resourceVersion // empty' <<<"$patch")
      if [ -n "$wanted" ] && [ "$wanted" != "$(jq -r '.metadata.resourceVersion' "$target")" ]; then
        echo "Error from server (Conflict): Operation cannot be fulfilled on dscinitializations.dscinitialization.opendatahub.io \"$name\": the object has been modified; please apply your changes to the latest version and try again" >&2
        exit 1
      fi
    fi
    jq --argjson p "$patch" '. * $p' "$target" > "$target.tmp"
    mv "$target.tmp" "$target"
    if [ "$kind" = dsci ]; then
      rewrite '.metadata.resourceVersion = (.metadata.resourceVersion | tonumber + 1 | tostring)'
      printf '%s\n' "$FAKE_LAG_cabundle" > "$FAKE_STATE/lag-cabundle"
    fi
    if [ "$kind" = aitenant ]; then
      rewrite '.metadata.generation += 1 | .metadata.resourceVersion = (.metadata.resourceVersion | tonumber + 1 | tostring)'
      for part in oidc proxy mode policy observed enforced; do
        printf '%s\n' "$(printenv "FAKE_LAG_$part" || echo 0)" > "$FAKE_STATE/lag-$part"
        rm -f "$FAKE_STATE/served-$part"
      done
    fi
    ;;
  delete)
    rm -f "$objects/$kind/$ns/$name.json"
    ;;
  *)
    echo "fake oc: unsupported verb $verb" >&2
    exit 1
    ;;
esac
`;

// A fake `curl` that answers the Keycloak admin API, the token endpoints and the MaaS API.
const fakeCurl = String.raw`#!/usr/bin/env bash
set -euo pipefail
jq() { "$FAKE_REAL_JQ" "$@"; }
printf '%s\n' "$*" >> "$FAKE_STATE/curl-calls"
realm="$FAKE_STATE/keycloak-realm.json"
method=GET
output=''
write_out=''
data=''
url=''
form=''
fail_on_error=false
headers=''
while [ "$#" -gt 0 ]; do
  case "$1" in
    -X) method=$2; shift ;;
    -o) output=$2; shift ;;
    -w) write_out=$2; shift ;;
    --data-binary) data=$2; shift ;;
    -H)
      # -H @file reads header content from the given path.
      case "$2" in
        @*) header=$(cat "$(printf '%s' "$2" | cut -c2-)") ;;
        *) header=$2 ;;
      esac
      headers=$(printf '%s\n%s' "$headers" "$header")
      shift
      ;;
    --cacert|--connect-timeout|--max-time) shift ;;
    --data-urlencode)
      # key=value, or key@path if the argument contains no equals.
      case "$2" in
        *=*) entry=$2 ;;
        *@*) entry="$(printf '%s' "$2" | cut -d@ -f1)=$(cat "$(printf '%s' "$2" | cut -d@ -f2-)")" ;;
        *) entry=$2 ;;
      esac
      form=$(printf '%s\n%s' "$form" "$entry")
      shift
      ;;
    --fail) fail_on_error=true ;;
    https://*) url=$1 ;;
  esac
  shift
done
field() { printf '%s\n' "$form" | sed -n "s/^$1=//p" | head -n 1; }
payload=''
case "$data" in
  @*) payload=$(cat "$(printf '%s' "$data" | cut -c2-)") ;;
esac
status=200
body='{}'
case "$method $url" in
  "POST "*/realms/master/protocol/openid-connect/token)
    status=$FAKE_ADMIN_TOKEN_STATUS
    body='{"access_token":"admin-token"}' ;;
  "POST "*/protocol/openid-connect/token)
    # Password grant: validate client, secret, and user against realm JSON on disk.
    user=$(field username)
    if [ -n "$FAKE_TOKEN_STATUS" ]; then
      status=$FAKE_TOKEN_STATUS
      body='{"error":"server_error"}'
    elif ! jq -e --arg c "$(field client_id)" --arg s "$(field client_secret)" \
      'any(.clients[]; .clientId == $c and .secret == $s)' "$realm" >/dev/null; then
      status=401
      body='{"error":"unauthorized_client","error_description":"Invalid client or Invalid client credentials"}'
    elif jq -e --arg u "$user" 'any(.users[]?; .username == $u and .enabled == false)' "$realm" >/dev/null; then
      status=400
      body='{"error":"invalid_grant","error_description":"Account disabled"}'
    elif jq -e --arg u "$user" --arg p "$(field password)" \
      'any(.users[]?; .username == $u and any(.credentials[]?; .type == "password" and .value == $p))' \
      "$realm" >/dev/null; then
      body=$(jq -cn --arg u "$user" '{access_token: ("token-for-" + $u)}')
    else
      status=$FAKE_INVALID_GRANT_STATUS
      body='{"error":"invalid_grant","error_description":"Invalid user credentials"}'
    fi ;;
  "POST "*/admin/realms)
    printf '%s\n' "$payload" > "$realm"
    status=201 ;;
  "GET "*/maas-api/v1/models)
    if [ "$FAKE_MODELS_CURL_EXIT" != 0 ]; then
      printf '000'
      echo "curl: ($FAKE_MODELS_CURL_EXIT) SSL certificate problem: unable to get local issuer certificate" >&2
      exit "$FAKE_MODELS_CURL_EXIT"
    fi
    if printf '%s\n' "$headers" | grep -qx 'Authorization: Bearer token-for-grid_non_admin'; then
      status=$FAKE_MODELS_STATUS
    else
      status=401
    fi
    for part in oidc proxy mode policy observed enforced; do
      if [ ! -f "$FAKE_STATE/served-$part" ]; then status=401; fi
    done
    body='{"data":[]}' ;;
  *)
    echo "fake curl: unexpected $method $url" >&2
    exit 2 ;;
esac
if [ "$fail_on_error" = true ] && [ "$status" -ge 400 ]; then exit 22; fi
if [ -n "$output" ]; then printf '%s' "$body" > "$output"; else printf '%s' "$body"; fi
case "$write_out" in
  *http_code*) printf '%s' "$status" ;;
esac
`;

type Certificates = {
  intBundle: string;
  ingressCa: string;
  intLeaf: string;
  publicBundle: string;
  corporateCa: string;
};

const createCertificates = (directory: string): Certificates => {
  fs.writeFileSync(path.join(directory, 'openssl.cnf'), '[req]\ndistinguished_name = dn\n[dn]\n');
  const certificate = (name: string, subject: string, ca: boolean, issuer?: string): string => {
    const result = spawnSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'ec',
        '-pkeyopt',
        'ec_paramgen_curve:prime256v1',
        '-nodes',
        '-keyout',
        `${name}.key`,
        '-out',
        `${name}.pem`,
        '-days',
        '2',
        '-subj',
        subject,
        '-config',
        'openssl.cnf',
        '-addext',
        `basicConstraints=critical,CA:${ca ? 'TRUE' : 'FALSE'}`,
        ...(issuer ? ['-CA', `${issuer}.pem`, '-CAkey', `${issuer}.key`] : []),
      ],
      { cwd: directory, encoding: 'utf8' },
    );
    if (result.status !== 0) {
      throw new Error(`openssl could not create ${name}: ${result.stderr}`);
    }
    return fs.readFileSync(path.join(directory, `${name}.pem`), 'utf8');
  };
  // Operator-generated ingress: the wildcard certificate and its self-signed CA.
  const ingressCa = certificate('ingress-ca', '/CN=ingress-operator@1700000000', true);
  const intLeaf = certificate('int-leaf', '/CN=*.apps.example.test', false, 'ingress-ca');
  // Publicly signed ingress: leaf, intermediate and a cross-signed root, none self-signed.
  certificate('old-root', '/CN=Example Old Root', true);
  certificate('cross-root', '/CN=Example Root R2', true, 'old-root');
  certificate('intermediate', '/CN=Example Intermediate', true, 'cross-root');
  const publicLeaf = certificate('public-leaf', '/CN=*.apps.example.test', false, 'intermediate');
  const publicBundle = [
    publicLeaf,
    fs.readFileSync(path.join(directory, 'intermediate.pem'), 'utf8'),
    fs.readFileSync(path.join(directory, 'cross-root.pem'), 'utf8'),
  ].join('');
  return {
    intBundle: `${intLeaf}${ingressCa}`,
    ingressCa,
    intLeaf,
    publicBundle,
    corporateCa: certificate('corporate-ca', '/CN=Corporate CA', true),
  };
};

type ClusterOptions = {
  ingressBundle: string;
  customCABundle?: string;
  issuerUrl?: string;
  defaultStorageClass?: boolean;
  modelsStatus?: string;
  consumerPortalUrl?: string | null;
  lags?: Partial<
    Record<'oidc' | 'proxy' | 'mode' | 'policy' | 'observed' | 'enforced' | 'cabundle', number>
  >;
  tenantOidc?: Record<string, string>;
  trustManagement?: string;
  trustedConfigMapData?: Record<string, string> | null;
  proxyDeployment?: boolean;
  opensslWithoutExt?: boolean;
  opensslRandFails?: boolean;
  // null: no Authorino resource. Otherwise its spec.volumes and its Deployment's SSL_CERT_DIR
  // (null: unset); the defaults are what ods-ci RHAI-155099 sets up.
  authorino?: { volumes?: Record<string, unknown>; sslCertDir?: string | null } | null;
};

const authorinoTrustedCaVolumes = {
  defaultMode: 420,
  items: [
    {
      name: 'trusted-ca-bundle',
      mountPath: '/etc/authorino-trusted-ca',
      configMaps: ['odh-trusted-ca-bundle', 'openshift-service-ca.crt'],
    },
  ],
};

// Ensure mode's default namespace, and the pre-created namespace of the switch-mode tests.
const ensureNamespace = 'keycloak-system';
const setupNamespace = 'keycloak-e2e';
const ensureIssuer = 'https://keycloak.apps.example.test/realms/tenant-a';
const portalUrl = 'https://maas.apps.example.test/maas-portal/';
const portalOrigin = 'https://maas.apps.example.test';
const tenantClientSecretName = 'maas-portal-e2e-oidc';

// Credential fixtures with characters that exercise URL, JSON, and YAML escaping.
const credentials = {
  MAAS_PORTAL_KEYCLOAK_CLIENT_SECRET: 'client-secret-7f3a=&+"/',
  MAAS_PORTAL_ADMIN_USER_USERNAME: 'grid_admin',
  MAAS_PORTAL_ADMIN_USER_PASSWORD: "admin pass-9c1e: '#x",
  MAAS_PORTAL_USER_USERNAME: 'grid_non_admin',
  MAAS_PORTAL_USER_PASSWORD: 'user-pass-4b2d&a=b%20\\c',
  MAAS_PORTAL_KEYCLOAK_OTHER_USERS_PASSWORD: 'other-pass-6e8f|"y"',
};
const credentialValues = [
  credentials.MAAS_PORTAL_KEYCLOAK_CLIENT_SECRET,
  credentials.MAAS_PORTAL_ADMIN_USER_PASSWORD,
  credentials.MAAS_PORTAL_USER_PASSWORD,
  credentials.MAAS_PORTAL_KEYCLOAK_OTHER_USERS_PASSWORD,
];
const realJq = spawnSync('bash', ['-c', 'command -v jq'], { encoding: 'utf8' }).stdout.trim();

type RealmUser = {
  username: string;
  credentials?: { type: string; value?: string }[];
};
type RealmClient = {
  clientId: string;
  secret?: string;
  redirectUris?: string[];
  webOrigins?: string[];
};
type Realm = {
  realm: string;
  accessTokenLifespan?: number;
  users: RealmUser[];
  clients: RealmClient[];
};
const parseRealm = (text: string): Realm => JSON.parse(text);
const pinnedRealm = (file: string): Realm =>
  parseRealm(fs.readFileSync(path.join(__dirname, 'realms', 'test-realms', file), 'utf8'));

const createCluster = (options: ClusterOptions) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'maas-portal-ensure-'));
  const bin = path.join(directory, 'bin');
  const state = path.join(directory, 'state');
  const tmp = path.join(directory, 'tmp');
  fs.mkdirSync(bin);
  fs.mkdirSync(tmp);
  fs.writeFileSync(path.join(bin, 'oc'), fakeOc, { mode: 0o700 });
  fs.writeFileSync(path.join(bin, 'curl'), fakeCurl, { mode: 0o700 });
  // Log every jq argument on its own line, then hand off to the real jq binary.
  fs.writeFileSync(
    path.join(bin, 'jq'),
    `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >> "$FAKE_STATE/jq-calls"\nexec "$FAKE_REAL_JQ" "$@"\n`,
    { mode: 0o700 },
  );
  fs.writeFileSync(
    path.join(bin, 'sleep'),
    `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >> "$FAKE_STATE/sleep-calls"\n`,
    { mode: 0o700 },
  );
  if (options.opensslWithoutExt) {
    // An openssl that cannot read extensions, as LibreSSL's x509 has no -ext option.
    const realOpenssl = spawnSync('bash', ['-c', 'command -v openssl'], {
      encoding: 'utf8',
    }).stdout.trim();
    fs.writeFileSync(
      path.join(bin, 'openssl'),
      `#!/usr/bin/env bash\nfor argument in "$@"; do\n  if [ "$argument" = -ext ]; then echo 'unknown option -ext' >&2; exit 1; fi\ndone\nexec '${realOpenssl}' "$@"\n`,
      { mode: 0o700 },
    );
  }
  if (options.opensslRandFails) {
    // An openssl whose rand command fails, so no password can be generated.
    const realOpenssl = spawnSync('bash', ['-c', 'command -v openssl'], {
      encoding: 'utf8',
    }).stdout.trim();
    fs.writeFileSync(
      path.join(bin, 'openssl'),
      `#!/usr/bin/env bash\nif [ "$1" = rand ]; then echo 'rand failed' >&2; exit 1; fi\nexec '${realOpenssl}' "$@"\n`,
      { mode: 0o700 },
    );
  }
  const objectPath = (kind: string, namespace: string, name: string): string =>
    path.join(state, 'objects', kind, namespace, `${name}.json`);
  const writeObject = (
    kind: string,
    namespace: string,
    name: string,
    object: Record<string, unknown>,
  ): void => {
    fs.mkdirSync(path.dirname(objectPath(kind, namespace, name)), { recursive: true });
    fs.writeFileSync(
      objectPath(kind, namespace, name),
      JSON.stringify({ ...object, metadata: { name, namespace, ...(object.metadata ?? {}) } }),
    );
  };
  const readObject = (kind: string, namespace: string, name: string) =>
    JSON.parse(fs.readFileSync(objectPath(kind, namespace, name), 'utf8'));
  const removeObject = (kind: string, namespace: string, name: string): void =>
    fs.rmSync(objectPath(kind, namespace, name));

  writeObject('ingress', '_', 'cluster', { spec: { domain: 'apps.example.test' } });
  // A Route host that differs from the AITenant's Portal URL, so a Route lookup shows.
  writeObject('route', 'openshift-ingress', 'maas-gateway-route', {
    spec: { host: 'route.apps.example.test' },
  });
  writeObject('aitenant', 'ai-tenants', 'models-as-a-service', {
    metadata: { generation: 1, resourceVersion: '1' },
    spec: options.tenantOidc
      ? { oidc: options.tenantOidc }
      : options.issuerUrl
      ? { oidc: { issuerUrl: options.issuerUrl } }
      : {},
    status: {
      tenantNamespace: 'tenant-workload',
      // True for generation 1 only, so a gate that ignores observedGeneration passes too early.
      conditions: [
        { type: 'OIDCReady', status: 'True', observedGeneration: 1 },
        { type: 'ConsumerPortalProxyReady', status: 'True', observedGeneration: 1 },
      ],
      ...(options.consumerPortalUrl === null
        ? {}
        : {
            consumerPortal: {
              url: options.consumerPortalUrl ?? portalUrl,
              authMode: 'OpenShift',
            },
          }),
    },
  });
  writeObject('authpolicy', 'openshift-ingress', 'maas-gateway-auth', {
    metadata: { generation: 1 },
    spec: { defaults: { rules: { authentication: {} } } },
    status: {
      observedGeneration: 1,
      conditions: [
        { type: 'Accepted', status: 'True' },
        { type: 'Enforced', status: 'True' },
      ],
    },
  });
  writeObject('dsci', '_', 'default-dsci', {
    metadata: { resourceVersion: '1' },
    spec: {
      applicationsNamespace: 'opendatahub',
      ...(options.customCABundle
        ? {
            trustedCABundle: {
              managementState: options.trustManagement ?? 'Managed',
              customCABundle: options.customCABundle,
            },
          }
        : {}),
    },
  });
  // What the operator last wrote to odh-trusted-ca-bundle in the proxy namespace.
  const trustedData =
    options.trustedConfigMapData === undefined
      ? options.customCABundle
        ? { 'odh-ca-bundle.crt': options.customCABundle }
        : null
      : options.trustedConfigMapData;
  if (trustedData) {
    writeObject('configmap', 'maas-infra', 'odh-trusted-ca-bundle', { data: trustedData });
  }
  writeObject('service', 'opendatahub', 'maas-portal', {});
  writeObject('namespace', '_', ensureNamespace, { status: { phase: 'Active' } });
  writeObject('namespace', '_', setupNamespace, { status: { phase: 'Active' } });
  writeObject('crd', '_', 'keycloaks.k8s.keycloak.org', {
    spec: { versions: [{ name: 'v2beta1', served: true }] },
  });
  writeObject('configmap', 'openshift-config-managed', 'default-ingress-cert', {
    data: { 'ca-bundle.crt': options.ingressBundle },
  });
  writeObject('storageclass', '_', 'block', {
    metadata:
      options.defaultStorageClass === false
        ? {}
        : { annotations: { 'storageclass.kubernetes.io/is-default-class': 'true' } },
  });
  if (options.proxyDeployment !== false) {
    writeObject('deployment', 'maas-infra', 'maas-consumer-portal-auth-proxy', {});
  }
  if (options.authorino !== null) {
    writeObject('authorino', 'kuadrant-system', 'authorino', {
      spec: { volumes: options.authorino?.volumes ?? authorinoTrustedCaVolumes },
    });
    const sslCertDir =
      options.authorino?.sslCertDir === undefined
        ? '/etc/authorino-trusted-ca:/etc/ssl/certs'
        : options.authorino.sslCertDir;
    writeObject('deployment', 'kuadrant-system', 'authorino', {
      spec: {
        template: {
          spec: {
            containers: [
              {
                name: 'authorino',
                ...(sslCertDir === null
                  ? {}
                  : { env: [{ name: 'SSL_CERT_DIR', value: sslCertDir }] }),
              },
            ],
          },
        },
      },
    });
  }

  const environment: NodeJS.ProcessEnv = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('MAAS_PORTAL_')),
  );
  const runMode = (mode: string, extra: NodeJS.ProcessEnv = {}) =>
    spawnSync('bash', [script, mode], {
      encoding: 'utf8',
      env: {
        ...environment,
        // By default odh-trusted-ca-bundle lags two reads behind a DSCI patch.
        ...Object.fromEntries(
          Object.entries({ cabundle: 2, ...options.lags }).map(([part, value]) => [
            `FAKE_LAG_${part}`,
            String(value),
          ]),
        ),
        PATH: `${bin}:${process.env.PATH ?? ''}`,
        TMPDIR: tmp,
        FAKE_STATE: state,
        FAKE_MODELS_STATUS: options.modelsStatus ?? '200',
        FAKE_MODELS_CURL_EXIT: '0',
        FAKE_ADMIN_TOKEN_STATUS: '200',
        FAKE_TOKEN_STATUS: '',
        FAKE_INVALID_GRANT_STATUS: '400',
        FAKE_SWITCH_DURING_RUN: '',
        FAKE_TENANT_RACE: '',
        FAKE_DSCI_RACE: '',
        FAKE_REAL_JQ: realJq,
        ...credentials,
        ...extra,
      },
    });
  // run() invokes ensure against the built-in namespace unless the test overrides it.
  const run = (extra: NodeJS.ProcessEnv = {}) => runMode('ensure', extra);
  const setupStateFile = path.join(directory, 'keycloak-state.json');
  const runSetup = (extra: NodeJS.ProcessEnv = {}) =>
    runMode('setup', {
      MAAS_PORTAL_E2E_KEYCLOAK_NAMESPACE: setupNamespace,
      MAAS_PORTAL_E2E_KEYCLOAK_NAME: 'maas-e2e-kc-test',
      MAAS_PORTAL_E2E_OIDC_CLIENT_SECRET_NAME: 'maas-e2e-oidc-test',
      MAAS_PORTAL_E2E_STATE_FILE: setupStateFile,
      ...extra,
    });
  // Return a log's lines and clear it, so each run is checked on its own.
  const takeLog = (name: string): string[] => {
    const file = path.join(state, name);
    if (!fs.existsSync(file)) {
      return [];
    }
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
    fs.rmSync(file);
    return lines;
  };
  const takeManifests = (): { verb: string; body: string }[] => {
    const file = path.join(state, 'manifests');
    if (!fs.existsSync(file)) {
      return [];
    }
    const entries = fs
      .readFileSync(file, 'utf8')
      .split('=== ')
      .filter(Boolean)
      .map((entry) => {
        const newline = entry.indexOf('\n');
        return { verb: entry.slice(0, newline), body: entry.slice(newline + 1) };
      });
    fs.rmSync(file);
    return entries;
  };
  const secretValue = (namespace: string, name: string, key: string): string =>
    Buffer.from(readObject('secret', namespace, name).data[key], 'base64').toString('utf8');
  // The keycloak-test-realms ConfigMap that ensure mode applied, parsed from its manifest.
  const realmsConfigMap = (
    namespace = ensureNamespace,
  ): {
    metadata: { name: string; namespace: string; labels: Record<string, string> };
    data: Record<string, string>;
  } => YAML.parse(readObject('configmap', namespace, 'keycloak-test-realms').manifest);
  // Gather every call log from a run to scan for leaked credential substrings.
  const takeAllLogs = (): string[] => [
    ...takeLog('oc-calls'),
    ...takeLog('curl-calls'),
    ...takeLog('jq-calls'),
  ];

  return {
    run,
    runSetup,
    setupStateFile,
    takeLog,
    takeAllLogs,
    takeManifests,
    readObject,
    writeObject,
    removeObject,
    secretValue,
    realmsConfigMap,
    realmFile: path.join(state, 'keycloak-realm.json'),
    remove: () => fs.rmSync(directory, { recursive: true, force: true }),
  };
};

// Switch-mode manifests as the script rendered them at 08a87bc5cc, before
// apply_keycloak_resources was split out, for KEYCLOAK_NAME maas-e2e-kc-test in
// the pre-created namespace keycloak-e2e.
const setupManifestsBeforeSplit = [
  `apiVersion: apps/v1
kind: Deployment
metadata:
  name: maas-e2e-kc-test-postgres
  namespace: keycloak-e2e
  labels:
    app.kubernetes.io/managed-by: maas-portal-e2e
spec:
  replicas: 1
  selector:
    matchLabels:
      app: maas-e2e-kc-test-postgres
  template:
    metadata:
      labels:
        app: maas-e2e-kc-test-postgres
    spec:
      containers:
        - name: postgres
          image: quay.io/sclorg/postgresql-15-c9s
          ports:
            - containerPort: 5432
          env:
            - name: POSTGRESQL_USER
              valueFrom:
                secretKeyRef:
                  name: maas-e2e-kc-test-postgres-credentials
                  key: username
            - name: POSTGRESQL_PASSWORD
              valueFrom:
                secretKeyRef:
                  name: maas-e2e-kc-test-postgres-credentials
                  key: password
            - name: POSTGRESQL_DATABASE
              value: keycloak
          volumeMounts:
            - name: data
              mountPath: /var/lib/pgsql/data
      volumes:
        - name: data
          emptyDir: {}
---
apiVersion: v1
kind: Service
metadata:
  name: maas-e2e-kc-test-postgres
  namespace: keycloak-e2e
spec:
  selector:
    app: maas-e2e-kc-test-postgres
  ports:
    - name: postgres
      port: 5432
      targetPort: 5432
`,
  `apiVersion: k8s.keycloak.org/v2beta1
kind: Keycloak
metadata:
  name: maas-e2e-kc-test
  namespace: keycloak-e2e
  labels:
    app.kubernetes.io/managed-by: maas-portal-e2e
spec:
  instances: 1
  db:
    vendor: postgres
    host: maas-e2e-kc-test-postgres
    usernameSecret:
      name: maas-e2e-kc-test-postgres-credentials
      key: username
    passwordSecret:
      name: maas-e2e-kc-test-postgres-credentials
      key: password
  ingress:
    enabled: false
  hostname:
    hostname: maas-e2e-kc-test.apps.example.test
    strict: false
  proxy:
    headers: xforwarded
  http:
    httpEnabled: true
`,
  `apiVersion: route.openshift.io/v1
kind: Route
metadata:
  name: maas-e2e-kc-test
  namespace: keycloak-e2e
  labels:
    app.kubernetes.io/managed-by: maas-portal-e2e
spec:
  host: maas-e2e-kc-test.apps.example.test
  port:
    targetPort: 8080
  to:
    kind: Service
    name: maas-e2e-kc-test-service
  tls:
    termination: edge
    insecureEdgeTerminationPolicy: Redirect
`,
];

// Expected ensure-mode Keycloak CR: setup-keycloak.sh:176-197 in models-as-a-service,
// postgres db stanza, ownership annotation, plus podTemplate from apply-test-realms.sh:81-115.
const ensureKeycloak = {
  apiVersion: 'k8s.keycloak.org/v2alpha1',
  kind: 'Keycloak',
  metadata: {
    name: 'maas-keycloak',
    namespace: ensureNamespace,
    labels: { app: 'keycloak', purpose: 'maas-oidc' },
    annotations: { 'opendatahub.io/maas-portal-e2e': 'ensure' },
  },
  spec: {
    instances: 1,
    db: {
      vendor: 'postgres',
      host: 'maas-keycloak-postgres',
      usernameSecret: { name: 'maas-keycloak-postgres-credentials', key: 'username' },
      passwordSecret: { name: 'maas-keycloak-postgres-credentials', key: 'password' },
    },
    hostname: { hostname: 'keycloak.apps.example.test', strict: false },
    proxy: { headers: 'xforwarded' },
    http: { httpEnabled: true },
    unsupported: {
      podTemplate: {
        spec: {
          containers: [
            {
              name: 'keycloak',
              args: ['--verbose', 'start', '--import-realm'],
              volumeMounts: [{ name: 'test-realms', mountPath: '/opt/keycloak/data/import' }],
            },
          ],
          volumes: [{ name: 'test-realms', configMap: { name: 'keycloak-test-realms' } }],
        },
      },
    },
  },
};

const disablesTlsVerification = (call: string): boolean =>
  call.split(' ').some((argument) => argument === '--insecure' || argument === '-k');
const changesCluster = (call: string): boolean =>
  /^(create|apply|patch|rollout restart) /.test(call);
const changeSummary = /^\[MaaS Portal shared environment\] ensure changed: [^\n]+\n$/;
const tenantPatches = (calls: string[]): string[] =>
  calls.filter((call) => call.startsWith('patch aitenant'));
const restarts = (calls: string[]): string[] =>
  calls.filter((call) => call.startsWith('rollout restart statefulset'));
const authorinoRollouts = (calls: string[]): string[] =>
  calls.filter((call) => /^rollout (restart|status) deployment\/authorino /.test(call));
const authorinoRestartCalls = [
  'rollout restart deployment/authorino -n kuadrant-system',
  'rollout status deployment/authorino -n kuadrant-system --timeout=300s',
];
const statefulSetWaits = (calls: string[]): string[] =>
  calls.filter((call) => call.startsWith('rollout status statefulset'));
const tokenRequests = (calls: string[]): string[] =>
  calls.filter((call) => call.includes('/realms/tenant-a/protocol/openid-connect/token '));
const modelsRequests = (calls: string[]): string[] =>
  calls.filter((call) => call.endsWith('/maas-api/v1/models'));
const expectNoCredentialValue = (texts: string[]): void => {
  const leaks = credentialValues.filter((value) => texts.some((text) => text.includes(value)));
  expect(leaks).toEqual([]);
};
// A tenant-a realm that already exists; the realm import must leave it as it is.
const existingRealm = (adminPassword: string, userPassword: string): string =>
  JSON.stringify({
    realm: 'tenant-a',
    clients: [
      {
        clientId: 'maas-consumer-portal',
        secret: credentials.MAAS_PORTAL_KEYCLOAK_CLIENT_SECRET,
      },
    ],
    users: [
      { username: 'grid_admin', credentials: [{ type: 'password', value: adminPassword }] },
      { username: 'grid_non_admin', credentials: [{ type: 'password', value: userPassword }] },
    ],
  });

describe('MaaS Portal shared environment ensure mode', () => {
  let certificateDirectory = '';
  let certificates: Certificates;

  beforeAll(() => {
    certificateDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'maas-portal-certs-'));
    certificates = createCertificates(certificateDirectory);
  });

  afterAll(() => {
    fs.rmSync(certificateDirectory, { recursive: true, force: true });
  });

  test('creates the environment on the first run and changes nothing on the second', () => {
    const cluster = createCluster({
      ingressBundle: certificates.intBundle,
      customCABundle: certificates.corporateCa,
    });
    try {
      const first = cluster.run();
      expect(first.stderr).toMatch(changeSummary);
      [
        'created Secret keycloak-system/maas-keycloak-postgres-credentials',
        'created PersistentVolumeClaim keycloak-system/maas-keycloak-postgres-data',
        'deployment/maas-keycloak-postgres created',
        'configmap/keycloak-test-realms created',
        'keycloak/maas-keycloak created',
        `created Secret tenant-workload/${tenantClientSecretName}`,
        'added the ingress CA to DSCInitialization default-dsci spec.trustedCABundle.customCABundle',
        'set spec.oidc of AITenant ai-tenants/models-as-a-service',
      ].forEach((change) => expect(first.stderr).toContain(change));
      // The created CR rolls the pod itself, so there is no explicit restart.
      expect(first.stderr).not.toContain('restarted StatefulSet');
      // odh-trusted-ca-bundle lags behind the DSCI patch, so the CA wait polled.
      expect(cluster.takeLog('sleep-calls').length).toBeGreaterThan(0);
      expect(first.status).toBe(0);
      expect(first.stdout.trim()).toBe(portalUrl);

      const firstManifests = cluster.takeManifests();
      const claim = firstManifests.find(({ body }) => body.includes('kind: PersistentVolumeClaim'));
      expect(claim?.verb).toBe('create');
      expect(claim?.body).toContain('storage: 1Gi');
      expect(claim?.body).not.toContain('storageClassName');
      const database = firstManifests.find(({ body }) => body.includes('kind: Deployment'));
      expect(database?.body).toContain('type: Recreate');
      expect(database?.body).toContain('claimName: maas-keycloak-postgres-data');
      expect(database?.body).not.toContain('emptyDir');
      const keycloak = firstManifests.find(({ body }) => body.includes('kind: Keycloak'));
      expect(keycloak?.verb).toBe('apply');
      // Exactly the expected object: no ingress field, no other change.
      expect(YAML.parse(keycloak?.body ?? '')).toEqual(ensureKeycloak);
      expect(firstManifests.filter(({ body }) => /^kind: (Route|HTTPRoute)$/m.test(body))).toEqual(
        [],
      );
      const configMap = cluster.realmsConfigMap();
      expect(configMap.metadata).toEqual({
        name: 'keycloak-test-realms',
        namespace: ensureNamespace,
        labels: { app: 'keycloak', purpose: 'test-realms' },
      });
      expect(Object.keys(configMap.data).toSorted()).toEqual([
        'tenant-a-realm.json',
        'tenant-b-realm.json',
      ]);

      const trustedCa = cluster.readObject('dsci', '_', 'default-dsci').spec.trustedCABundle;
      expect(trustedCa.managementState).toBe('Managed');
      expect(trustedCa.customCABundle).toContain(certificates.corporateCa.trim());
      expect(trustedCa.customCABundle).toContain(certificates.ingressCa.trim());
      expect(trustedCa.customCABundle).not.toContain(certificates.intLeaf.trim());

      const { oidc } = cluster.readObject('aitenant', 'ai-tenants', 'models-as-a-service').spec;
      expect(oidc).toEqual({
        issuerUrl: ensureIssuer,
        clientId: 'maas-consumer-portal',
        audience: 'maas-api',
        accessTokenPurposeClaim: 'token_use',
        accessTokenPurpose: 'access',
        clientSecretRef: { name: tenantClientSecretName, key: 'clientSecret' },
      });
      expect(cluster.secretValue('tenant-workload', tenantClientSecretName, 'clientSecret')).toBe(
        credentials.MAAS_PORTAL_KEYCLOAK_CLIENT_SECRET,
      );

      const firstOcCalls = cluster.takeLog('oc-calls');
      // No API-version lookup: the CR uses v2alpha1 as setup-keycloak.sh does.
      expect(firstOcCalls).not.toContain('get crd keycloaks.k8s.keycloak.org -o json');
      expect(restarts(firstOcCalls)).toEqual([]);
      // The first run adds the ingress CA to the DSCI, so Authorino restarts once.
      expect(authorinoRollouts(firstOcCalls)).toEqual(authorinoRestartCalls);
      expect(statefulSetWaits(firstOcCalls)).toEqual([
        'rollout status statefulset maas-keycloak -n keycloak-system --timeout=300s',
      ]);
      const firstCurlCalls = cluster.takeLog('curl-calls');
      expect(firstCurlCalls.every((call) => call.includes('--cacert'))).toBe(true);
      expect(firstCurlCalls.some(disablesTlsVerification)).toBe(false);
      // No Keycloak admin API: the realm comes from the ConfigMap import.
      expect(firstCurlCalls.some((call) => call.includes('/admin/'))).toBe(false);
      expect(firstCurlCalls.some((call) => call.includes('/realms/master/'))).toBe(false);
      // Both named users before the tenant patch, the regular user again for the API check.
      expect(tokenRequests(firstCurlCalls)).toHaveLength(3);
      expect(modelsRequests(firstCurlCalls)).toHaveLength(1);

      const second = cluster.run();
      expect(second.stderr).toBe('[MaaS Portal shared environment] ensure: no change\n');
      expect(second.status).toBe(0);
      expect(second.stdout.trim()).toBe(portalUrl);
      const secondOcCalls = cluster.takeLog('oc-calls');
      expect(secondOcCalls.filter((call) => /^(create|patch) /.test(call))).toEqual([]);
      expect(restarts(secondOcCalls)).toEqual([]);
      expect(authorinoRollouts(secondOcCalls)).toEqual([]);
      expect(statefulSetWaits(secondOcCalls)).toEqual([]);
      const secondManifests = cluster.takeManifests();
      expect(secondManifests.every(({ verb }) => verb === 'apply')).toBe(true);
      expect(secondManifests).toEqual(firstManifests.filter(({ verb }) => verb === 'apply'));
      const secondCurlCalls = cluster.takeLog('curl-calls');
      expect(secondCurlCalls.some((call) => call.includes('/admin/'))).toBe(false);
      expect(secondCurlCalls.some(disablesTlsVerification)).toBe(false);
    } finally {
      cluster.remove();
    }
  });

  test('renders both realms with the test credentials and changes nothing else', () => {
    const cluster = createCluster({ ingressBundle: certificates.intBundle });
    try {
      const result = cluster.run();
      expect(result.status).toBe(0);
      const { data } = cluster.realmsConfigMap();
      const expectedPassword = (realm: string, username: string): string => {
        if (realm === 'tenant-a' && username === 'grid_admin') {
          return credentials.MAAS_PORTAL_ADMIN_USER_PASSWORD;
        }
        if (realm === 'tenant-a' && username === 'grid_non_admin') {
          return credentials.MAAS_PORTAL_USER_PASSWORD;
        }
        return credentials.MAAS_PORTAL_KEYCLOAK_OTHER_USERS_PASSWORD;
      };
      // Drop the fields ensure mode replaces, so the rest can be compared with the pinned file.
      const withoutReplacedFields = (realm: Realm) => ({
        ...realm,
        accessTokenLifespan: undefined,
        users: realm.users.map((user) => ({
          ...user,
          credentials: user.credentials?.map(({ value, ...credential }) =>
            credential.type === 'password' ? credential : { value, ...credential },
          ),
        })),
        clients: realm.clients.map(({ secret, redirectUris, webOrigins, ...client }) =>
          client.clientId === 'maas-consumer-portal'
            ? client
            : { secret, redirectUris, webOrigins, ...client },
        ),
      });
      ['tenant-a-realm.json', 'tenant-b-realm.json'].forEach((file) => {
        const rendered = parseRealm(data[file]);
        const pinned = pinnedRealm(file);
        expect(withoutReplacedFields(rendered)).toEqual(withoutReplacedFields(pinned));
        rendered.users.forEach(({ username, credentials: userCredentials }) =>
          userCredentials
            ?.filter(({ type }) => type === 'password')
            .forEach(({ value }) => expect(value).toBe(expectedPassword(rendered.realm, username))),
        );
        expect(
          rendered.clients.find(({ clientId }) => clientId === 'maas-consumer-portal'),
        ).toMatchObject({
          secret: credentials.MAAS_PORTAL_KEYCLOAK_CLIENT_SECRET,
          redirectUris: [`${portalOrigin}/oauth2/callback`],
          webOrigins: [portalOrigin],
        });
      });
      // All three password groups are present.
      const tenantA = parseRealm(data['tenant-a-realm.json']);
      const values = tenantA.users.flatMap(
        ({ credentials: userCredentials }) => userCredentials?.map(({ value }) => value) ?? [],
      );
      expect(new Set(values)).toEqual(
        new Set([
          credentials.MAAS_PORTAL_ADMIN_USER_PASSWORD,
          credentials.MAAS_PORTAL_USER_PASSWORD,
          credentials.MAAS_PORTAL_KEYCLOAK_OTHER_USERS_PASSWORD,
        ]),
      );
    } finally {
      cluster.remove();
    }
  });

  test('sets the access token lifetime of both realms to 600 seconds', () => {
    const cluster = createCluster({ ingressBundle: certificates.intBundle });
    try {
      expect(cluster.run().status).toBe(0);
      const { data } = cluster.realmsConfigMap();
      // The pinned tenant-a realm has 60 seconds, shorter than the 4m refreshInterval default.
      expect(pinnedRealm('tenant-a-realm.json').accessTokenLifespan).toBe(60);
      ['tenant-a-realm.json', 'tenant-b-realm.json'].forEach((file) => {
        expect(parseRealm(data[file]).accessTokenLifespan).toBe(600);
      });
    } finally {
      cluster.remove();
    }
  });

  test('restarts Keycloak once when only the realm ConfigMap changes', () => {
    const cluster = createCluster({ ingressBundle: certificates.intBundle });
    try {
      expect(cluster.run().status).toBe(0);
      cluster.takeAllLogs();
      const changedPassword = { MAAS_PORTAL_KEYCLOAK_OTHER_USERS_PASSWORD: 'other-pass-changed' };
      const changed = cluster.run(changedPassword);
      expect(changed.status).toBe(0);
      expect(changed.stderr).toContain('configmap/keycloak-test-realms configured');
      expect(changed.stderr).toContain('restarted StatefulSet keycloak-system/maas-keycloak');
      expect(changed.stderr).not.toContain('keycloak/maas-keycloak configured');
      const calls = cluster.takeLog('oc-calls');
      expect(restarts(calls)).toEqual([
        'rollout restart statefulset maas-keycloak -n keycloak-system',
      ]);
      expect(statefulSetWaits(calls)).toHaveLength(1);
      // The restart comes before the wait for the rollout.
      expect(calls.findIndex((call) => call.startsWith('rollout restart'))).toBeLessThan(
        calls.findIndex((call) => call.startsWith('rollout status statefulset')),
      );

      const again = cluster.run(changedPassword);
      expect(again.stderr).toBe('[MaaS Portal shared environment] ensure: no change\n');
      expect(restarts(cluster.takeLog('oc-calls'))).toEqual([]);
    } finally {
      cluster.remove();
    }
  });

  test('does not restart Keycloak when its CR changes in the same run', () => {
    const cluster = createCluster({ ingressBundle: certificates.intBundle });
    try {
      cluster.writeObject('keycloak', ensureNamespace, 'maas-keycloak', {
        metadata: { annotations: { 'opendatahub.io/maas-portal-e2e': 'ensure' } },
        manifest: 'an older manifest',
      });
      const result = cluster.run();
      expect(result.status).toBe(0);
      expect(result.stderr).toContain('configmap/keycloak-test-realms created');
      expect(result.stderr).toContain('keycloak/maas-keycloak configured');
      const calls = cluster.takeLog('oc-calls');
      expect(restarts(calls)).toEqual([]);
      expect(statefulSetWaits(calls)).toHaveLength(1);
    } finally {
      cluster.remove();
    }
  });

  test.each([
    { caseName: 'no annotations', metadata: {} },
    {
      caseName: 'another owner annotation value',
      metadata: { annotations: { 'opendatahub.io/maas-portal-e2e': 'manual' } },
    },
  ])('refuses an existing maas-keycloak with $caseName before any change', ({ metadata }) => {
    const cluster = createCluster({ ingressBundle: certificates.intBundle });
    try {
      cluster.writeObject('keycloak', ensureNamespace, 'maas-keycloak', { metadata });
      const result = cluster.run();
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(
        'Keycloak keycloak-system/maas-keycloak exists without the annotation opendatahub.io/maas-portal-e2e: ensure',
      );
      expect(cluster.takeLog('oc-calls').filter(changesCluster)).toEqual([]);
      expect(cluster.takeManifests()).toEqual([]);
      expect(cluster.takeLog('curl-calls')).toEqual([]);
    } finally {
      cluster.remove();
    }
  });

  test.each(Object.keys(credentials))(
    'fails before any cluster read when %s is empty',
    (variable) => {
      const cluster = createCluster({ ingressBundle: certificates.intBundle });
      try {
        const result = cluster.run({ [variable]: '' });
        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain(`${variable} is required in ensure mode`);
        expect(cluster.takeLog('oc-calls')).toEqual([]);
        expect(cluster.takeLog('curl-calls')).toEqual([]);
        expectNoCredentialValue([result.stdout, result.stderr]);
      } finally {
        cluster.remove();
      }
    },
  );

  test('fails before any change when a named user is not in realm tenant-a', () => {
    const cluster = createCluster({ ingressBundle: certificates.intBundle });
    try {
      // charlie_sec_lead is a tenant-b user.
      const result = cluster.run({ MAAS_PORTAL_USER_USERNAME: 'charlie_sec_lead' });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(
        'MAAS_PORTAL_ADMIN_USER_USERNAME and MAAS_PORTAL_USER_USERNAME must name users of realm tenant-a',
      );
      expect(result.stderr).not.toContain('charlie_sec_lead');
      expect(cluster.takeLog('oc-calls').filter(changesCluster)).toEqual([]);
    } finally {
      cluster.remove();
    }
  });

  test('keeps every credential value off command lines and out of the output', () => {
    const cluster = createCluster({
      ingressBundle: certificates.intBundle,
      customCABundle: certificates.corporateCa,
    });
    try {
      cluster.writeObject('secret', 'tenant-workload', tenantClientSecretName, {
        data: { clientSecret: Buffer.from('old-client-secret').toString('base64') },
      });
      const runs = [
        cluster.run(),
        cluster.run(),
        cluster.run({ MAAS_PORTAL_KEYCLOAK_OTHER_USERS_PASSWORD: 'other-pass-changed' }),
        cluster.run({ MAAS_PORTAL_USER_PASSWORD: 'user-pass-not-in-the-realm' }),
      ];
      expect(runs.map(({ status }) => status)).toEqual([0, 0, 0, 1]);
      const logs = cluster.takeAllLogs();
      expect(logs.some((call) => call.startsWith('patch secret'))).toBe(true);
      expect(logs.some((call) => call.includes('/protocol/openid-connect/token'))).toBe(true);
      expectNoCredentialValue([...logs, ...runs.flatMap(({ stdout, stderr }) => [stdout, stderr])]);
      expect(logs.join('\n')).not.toContain('user-pass-not-in-the-realm');
    } finally {
      cluster.remove();
    }
  });

  test.each(['400', '401'])(
    'fails with the realm-deletion advice when Keycloak answers invalid_grant with HTTP %s',
    (invalidGrantStatus) => {
      const cluster = createCluster({ ingressBundle: certificates.intBundle });
      try {
        fs.mkdirSync(path.dirname(cluster.realmFile), { recursive: true });
        fs.writeFileSync(
          cluster.realmFile,
          existingRealm('an-older-admin-password', credentials.MAAS_PORTAL_USER_PASSWORD),
        );
        const result = cluster.run({ FAKE_INVALID_GRANT_STATUS: invalidGrantStatus });
        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain(
          "Keycloak refused the admin user's password in realm tenant-a (invalid_grant): the realm's passwords differ from the test configuration",
        );
        expect(result.stderr).toContain(
          'The realm import only creates realms; Keycloak skips a realm that already exists',
        );
        expect(result.stderr).toContain('Delete realm tenant-a by hand');
        expect(result.stderr).toContain(
          'Deleting the Keycloak alone keeps the realm in PostgreSQL',
        );
        // The existing realm was not replaced, and the tenant was not touched.
        expect(
          parseRealm(fs.readFileSync(cluster.realmFile, 'utf8')).users[0].credentials?.[0].value,
        ).toBe('an-older-admin-password');
        const calls = cluster.takeLog('oc-calls');
        expect(tenantPatches(calls)).toEqual([]);
        expect(calls.some((call) => call.startsWith('create secret generic maas-portal-e2e'))).toBe(
          false,
        );
      } finally {
        cluster.remove();
      }
    },
  );

  test.each(['500', '401'])(
    'fails with the HTTP status when a password grant answers HTTP %s without invalid_grant',
    (tokenStatus) => {
      const cluster = createCluster({ ingressBundle: certificates.intBundle });
      try {
        const result = cluster.run({ FAKE_TOKEN_STATUS: tokenStatus });
        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain(
          `The token request for the admin user in realm tenant-a returned HTTP ${tokenStatus} (error: server_error)`,
        );
        const calls = cluster.takeLog('oc-calls');
        expect(tenantPatches(calls)).toEqual([]);
        expect(modelsRequests(cluster.takeLog('curl-calls'))).toEqual([]);
      } finally {
        cluster.remove();
      }
    },
  );

  test.each(['Managed', 'Unmanaged'])(
    'does not patch a DSCI whose customCABundle holds the ingress CA (managementState %s)',
    (trustManagement) => {
      const cluster = createCluster({
        ingressBundle: certificates.intBundle,
        customCABundle: `${certificates.corporateCa}${certificates.ingressCa}`,
        trustManagement,
      });
      try {
        const result = cluster.run();
        expect(result.stderr).toMatch(changeSummary);
        expect(result.status).toBe(0);
        const calls = cluster.takeLog('oc-calls');
        expect(calls.filter((call) => call.startsWith('patch dscinitializations'))).toEqual([]);
        expect(authorinoRollouts(calls)).toEqual([]);
        expect(
          cluster.readObject('dsci', '_', 'default-dsci').spec.trustedCABundle.managementState,
        ).toBe(trustManagement);
      } finally {
        cluster.remove();
      }
    },
  );

  test('uses the system trust store when the ingress certificate is publicly signed', () => {
    // No Authorino resource: with a public ingress certificate ensure mode does not need one.
    const cluster = createCluster({ ingressBundle: certificates.publicBundle, authorino: null });
    try {
      const result = cluster.run();
      expect(result.stderr).toMatch(changeSummary);
      expect(result.status).toBe(0);
      const curlCalls = cluster.takeLog('curl-calls');
      expect(curlCalls.length).toBeGreaterThan(0);
      expect(curlCalls.some((call) => call.includes('--cacert'))).toBe(false);
      expect(curlCalls.some(disablesTlsVerification)).toBe(false);
      const calls = cluster.takeLog('oc-calls');
      expect(calls.filter((call) => call.startsWith('patch dscinitializations'))).toEqual([]);
      expect(calls.some((call) => call.includes('authorino'))).toBe(false);
    } finally {
      cluster.remove();
    }
  });

  test('uses the namespace from MAAS_PORTAL_E2E_KEYCLOAK_NAMESPACE when it is set', () => {
    const cluster = createCluster({ ingressBundle: certificates.intBundle });
    try {
      cluster.writeObject('namespace', '_', 'keycloak-other', { status: { phase: 'Active' } });
      const result = cluster.run({ MAAS_PORTAL_E2E_KEYCLOAK_NAMESPACE: 'keycloak-other' });
      expect(result.status).toBe(0);
      expect(result.stderr).toContain('configmap/keycloak-test-realms created');
      expect(cluster.readObject('keycloak', 'keycloak-other', 'maas-keycloak').manifest).toContain(
        'namespace: keycloak-other',
      );
      expect(cluster.realmsConfigMap('keycloak-other').metadata.namespace).toBe('keycloak-other');
    } finally {
      cluster.remove();
    }
  });

  test.each([
    {
      caseName: 'an active switch-mode run',
      issuerUrl: 'https://maas-e2e-kc-1a2b3c4d.apps.example.test/realms/tenant-a',
    },
    { caseName: 'a foreign issuer', issuerUrl: 'https://sso.example.test/realms/corporate' },
  ])('refuses $caseName before changing anything', ({ issuerUrl }) => {
    const cluster = createCluster({ ingressBundle: certificates.intBundle, issuerUrl });
    try {
      const result = cluster.run();
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(issuerUrl);
      expect(cluster.takeLog('oc-calls').filter(changesCluster)).toEqual([]);
      expect(cluster.takeLog('curl-calls')).toEqual([]);
    } finally {
      cluster.remove();
    }
  });

  test('fails closed when the default ingress certificate ConfigMap is empty', () => {
    const cluster = createCluster({ ingressBundle: '' });
    try {
      const result = cluster.run();
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('default-ingress-cert has no certificate');
      expect(cluster.takeLog('oc-calls').filter(changesCluster)).toEqual([]);
      expect(cluster.takeLog('curl-calls')).toEqual([]);
    } finally {
      cluster.remove();
    }
  });

  test('refuses a database claim whose credentials Secret is missing', () => {
    const cluster = createCluster({ ingressBundle: certificates.intBundle });
    try {
      cluster.writeObject(
        'persistentvolumeclaim',
        ensureNamespace,
        'maas-keycloak-postgres-data',
        {},
      );
      const result = cluster.run();
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(
        'does not create a new database password for an existing claim and does not delete the claim',
      );
      const changes = cluster.takeLog('oc-calls').filter(changesCluster);
      expect(changes.some((call) => call.includes('maas-keycloak-postgres-credentials'))).toBe(
        false,
      );
      expect(changes.some((call) => call.startsWith('apply '))).toBe(false);
    } finally {
      cluster.remove();
    }
  });

  test('fails when the cluster has no default StorageClass', () => {
    const cluster = createCluster({
      ingressBundle: certificates.intBundle,
      defaultStorageClass: false,
    });
    try {
      const result = cluster.run();
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('no default StorageClass');
      expect(cluster.takeManifests()).toEqual([]);
    } finally {
      cluster.remove();
    }
  });

  test.each([
    {
      caseName: 'no Authorino resource',
      authorino: null,
      message: 'No Authorino resource was found.',
    },
    {
      caseName: 'an Authorino without the odh-trusted-ca-bundle volume',
      authorino: { volumes: {} },
      message:
        'Authorino kuadrant-system/authorino does not mount ConfigMap odh-trusted-ca-bundle in a directory it reads CA certificates from (/etc/authorino-trusted-ca:/etc/ssl/certs).',
    },
    {
      caseName: 'an Authorino whose bundle directory is not in SSL_CERT_DIR',
      authorino: { sslCertDir: '/etc/ssl/certs' },
      message:
        'Authorino kuadrant-system/authorino does not mount ConfigMap odh-trusted-ca-bundle in a directory it reads CA certificates from (/etc/ssl/certs).',
    },
    {
      caseName:
        'an Authorino with SSL_CERT_DIR unset and the bundle outside the default directories',
      authorino: { sslCertDir: null },
      message:
        'Authorino kuadrant-system/authorino does not mount ConfigMap odh-trusted-ca-bundle in a directory it reads CA certificates from (/etc/ssl/certs:/etc/pki/tls/certs).',
    },
  ])('refuses a private ingress CA with $caseName before any change', ({ authorino, message }) => {
    const cluster = createCluster({ ingressBundle: certificates.intBundle, authorino });
    try {
      const result = cluster.run();
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(message);
      expect(result.stderr).toContain('the MaaS Gateway answers HTTP 401');
      expect(result.stderr).toContain('RHAI-155099');
      expect(result.stderr).toContain('Nothing was changed.');
      expect(result.stderr).not.toContain('ensure changed before failing');
      expect(cluster.takeLog('oc-calls').filter(changesCluster)).toEqual([]);
      expect(cluster.takeManifests()).toEqual([]);
      expect(cluster.takeLog('curl-calls')).toEqual([]);
    } finally {
      cluster.remove();
    }
  });

  test('accepts the bundle mounted at /etc/ssl/certs when SSL_CERT_DIR is unset', () => {
    const cluster = createCluster({
      ingressBundle: certificates.intBundle,
      authorino: {
        volumes: {
          items: [
            { name: 'ca', mountPath: '/etc/ssl/certs/', configMaps: ['odh-trusted-ca-bundle'] },
          ],
        },
        sslCertDir: null,
      },
    });
    try {
      const result = cluster.run();
      expect(result.stderr).toMatch(changeSummary);
      expect(result.status).toBe(0);
      expect(result.stderr).toContain(
        'restarted deployment/kuadrant-system/authorino to load the ingress CA',
      );
      const calls = cluster.takeLog('oc-calls');
      expect(authorinoRollouts(calls)).toEqual(authorinoRestartCalls);
      // The restart comes after the CA reached odh-trusted-ca-bundle in Authorino's namespace.
      expect(
        calls.findIndex((call) =>
          call.startsWith('get configmap odh-trusted-ca-bundle -n kuadrant-system'),
        ),
      ).toBeLessThan(calls.indexOf(authorinoRestartCalls[0]));
    } finally {
      cluster.remove();
    }
  });

  test('reports a non-200 MaaS API answer after one request', () => {
    const cluster = createCluster({ ingressBundle: certificates.intBundle, modelsStatus: '401' });
    try {
      const result = cluster.run();
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('returned HTTP 401');
      expect(result.stderr).toContain('Authorino does not trust that CA');
      expect(result.stderr).toContain('RHAI-155099');
      expect(result.stderr).not.toContain('token-for-');
      expect(modelsRequests(cluster.takeLog('curl-calls'))).toHaveLength(1);
    } finally {
      cluster.remove();
    }
  });

  test('switch mode refuses a tenant that uses the ensure-mode issuer', () => {
    const cluster = createCluster({
      ingressBundle: certificates.intBundle,
      issuerUrl: ensureIssuer,
    });
    try {
      const result = cluster.runSetup();
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(`uses the ensure-mode issuer (${ensureIssuer})`);
      expect(cluster.takeLog('oc-calls').filter(changesCluster)).toEqual([]);
      expect(cluster.takeLog('curl-calls')).toEqual([]);
      expect(fs.existsSync(cluster.setupStateFile)).toBe(false);
      expect(cluster.readObject('aitenant', 'ai-tenants', 'models-as-a-service').spec.oidc).toEqual(
        { issuerUrl: ensureIssuer },
      );
    } finally {
      cluster.remove();
    }
  });

  test('takes the Portal URL and Gateway origin from the AITenant status, not a Route', () => {
    const cluster = createCluster({ ingressBundle: certificates.intBundle });
    try {
      const result = cluster.run();
      expect(result.stderr).toMatch(changeSummary);
      expect(result.status).toBe(0);
      expect(result.stdout.trim()).toBe(portalUrl);
      expect(cluster.takeLog('oc-calls').some((call) => call.startsWith('get route '))).toBe(false);
      const curlCalls = cluster.takeLog('curl-calls');
      expect(curlCalls.some((call) => call.includes('route.apps.example.test'))).toBe(false);
      expect(
        curlCalls.filter((call) =>
          call.endsWith(' https://maas.apps.example.test/maas-api/v1/models'),
        ),
      ).toHaveLength(1);
      const portalClient = parseRealm(
        cluster.realmsConfigMap().data['tenant-a-realm.json'],
      ).clients.find(({ clientId }) => clientId === 'maas-consumer-portal');
      expect(portalClient?.redirectUris).toEqual([
        'https://maas.apps.example.test/oauth2/callback',
      ]);
    } finally {
      cluster.remove();
    }
  });

  test.each([
    { caseName: 'is missing', consumerPortalUrl: null },
    { caseName: 'has no /maas-portal/ path', consumerPortalUrl: 'https://maas.apps.example.test/' },
  ])('fails before any change when the AITenant Portal URL $caseName', ({ consumerPortalUrl }) => {
    const cluster = createCluster({ ingressBundle: certificates.intBundle, consumerPortalUrl });
    try {
      const result = cluster.run();
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(
        'status.consumerPortal.url is not https://<host>/maas-portal/',
      );
      expect(cluster.takeLog('oc-calls').filter(changesCluster)).toEqual([]);
      expect(cluster.takeLog('curl-calls')).toEqual([]);
    } finally {
      cluster.remove();
    }
  });

  test.each([
    { part: 'oidc' as const, gate: 'OIDCReady for the patched generation' },
    { part: 'proxy' as const, gate: 'ConsumerPortalProxyReady for the patched generation' },
    { part: 'mode' as const, gate: 'the OIDC sign-in mode' },
    { part: 'policy' as const, gate: 'the new issuer in the Gateway AuthPolicy' },
    { part: 'observed' as const, gate: 'the AuthPolicy status for its generation' },
    { part: 'enforced' as const, gate: 'the Enforced AuthPolicy' },
  ])(
    'polls until the fake controllers report $gate, then sends one MaaS API request',
    ({ part }) => {
      // No CA-bundle lag, so every sleep comes from the gate wait.
      const cluster = createCluster({
        ingressBundle: certificates.intBundle,
        lags: { [part]: 3, cabundle: 0 },
      });
      try {
        const result = cluster.run();
        expect(result.stderr).toMatch(changeSummary);
        expect(result.status).toBe(0);
        expect(cluster.takeLog('sleep-calls').length).toBeGreaterThan(0);
        expect(modelsRequests(cluster.takeLog('curl-calls'))).toHaveLength(1);
      } finally {
        cluster.remove();
      }
    },
  );

  test('updates a tenant client Secret that holds another secret', () => {
    const cluster = createCluster({ ingressBundle: certificates.intBundle });
    try {
      cluster.writeObject('secret', 'tenant-workload', tenantClientSecretName, {
        data: { clientSecret: Buffer.from('old-client-secret').toString('base64') },
      });
      const result = cluster.run();
      expect(result.stderr).toMatch(changeSummary);
      expect(result.stderr).toContain(
        `set clientSecret in Secret tenant-workload/${tenantClientSecretName}`,
      );
      expect(result.status).toBe(0);
      const patches = cluster
        .takeLog('oc-calls')
        .filter((call) => call.startsWith(`patch secret ${tenantClientSecretName}`));
      expect(patches).toHaveLength(1);
      expect(patches[0]).toContain('--patch-file=');
      expect(cluster.secretValue('tenant-workload', tenantClientSecretName, 'clientSecret')).toBe(
        credentials.MAAS_PORTAL_KEYCLOAK_CLIENT_SECRET,
      );
    } finally {
      cluster.remove();
    }
  });

  test('takes over its own issuer when the tenant names another clientId', () => {
    const cluster = createCluster({
      ingressBundle: certificates.intBundle,
      tenantOidc: { issuerUrl: ensureIssuer, clientId: 'other-client' },
    });
    try {
      const result = cluster.run();
      expect(result.stderr).toContain('set spec.oidc of AITenant ai-tenants/models-as-a-service');
      expect(result.status).toBe(0);
      expect(
        cluster.readObject('aitenant', 'ai-tenants', 'models-as-a-service').spec.oidc.clientId,
      ).toBe('maas-consumer-portal');
    } finally {
      cluster.remove();
    }
  });

  test('ignores MAAS_PORTAL_E2E_OIDC_CLIENT_ID in ensure mode', () => {
    const cluster = createCluster({ ingressBundle: certificates.intBundle });
    try {
      const result = cluster.run({ MAAS_PORTAL_E2E_OIDC_CLIENT_ID: 'other-client' });
      expect(result.status).toBe(0);
      expect(
        cluster.readObject('aitenant', 'ai-tenants', 'models-as-a-service').spec.oidc.clientId,
      ).toBe('maas-consumer-portal');
    } finally {
      cluster.remove();
    }
  });

  test('refuses a switch-mode issuer that appears while Keycloak starts', () => {
    const raceIssuer = 'https://maas-e2e-kc-0a1b2c3d.apps.example.test/realms/tenant-a';
    const cluster = createCluster({ ingressBundle: certificates.intBundle });
    try {
      const result = cluster.run({ FAKE_SWITCH_DURING_RUN: raceIssuer });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(`uses a temporary MaaS Portal E2E issuer (${raceIssuer})`);
      expect(tenantPatches(cluster.takeLog('oc-calls'))).toEqual([]);
      expect(
        cluster.readObject('aitenant', 'ai-tenants', 'models-as-a-service').spec.oidc.issuerUrl,
      ).toBe(raceIssuer);
    } finally {
      cluster.remove();
    }
  });

  test('fails without retry when the tenant changes between its read and the patch', () => {
    const raceIssuer = 'https://maas-e2e-kc-4e5f6a7b.apps.example.test/realms/tenant-a';
    const cluster = createCluster({ ingressBundle: certificates.intBundle });
    try {
      const result = cluster.run({ FAKE_TENANT_RACE: raceIssuer });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(
        'AITenant ai-tenants/models-as-a-service changed during the run (resourceVersion 1 is no longer current); ensure mode did not patch it',
      );
      expect(tenantPatches(cluster.takeLog('oc-calls'))).toHaveLength(1);
      expect(
        cluster.readObject('aitenant', 'ai-tenants', 'models-as-a-service').spec.oidc.issuerUrl,
      ).toBe(raceIssuer);
    } finally {
      cluster.remove();
    }
  });

  test('fails without retry and writes nothing when the DSCI changes between its read and the patch', () => {
    const cluster = createCluster({
      ingressBundle: certificates.intBundle,
      customCABundle: certificates.corporateCa,
    });
    try {
      const result = cluster.run({ FAKE_DSCI_RACE: 'true' });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(
        'DSCInitialization default-dsci changed during the run (resourceVersion 1 is no longer current); ensure mode did not patch it, and a rerun is safe',
      );
      expect(result.stderr).not.toContain('added the ingress CA');
      const dsci = cluster.readObject('dsci', '_', 'default-dsci');
      expect(dsci.metadata.resourceVersion).toBe('2');
      expect(dsci.spec.trustedCABundle).toEqual({
        managementState: 'Managed',
        customCABundle: certificates.corporateCa,
      });
      const calls = cluster.takeLog('oc-calls');
      expect(calls.filter((call) => call.startsWith('patch dscinitializations'))).toHaveLength(1);
      expect(tenantPatches(calls)).toEqual([]);
    } finally {
      cluster.remove();
    }
  });

  test.each([
    {
      caseName: 'managementState Removed, the CA in customCABundle and no ConfigMap',
      options: (c: Certificates): Partial<ClusterOptions> => ({
        customCABundle: `${c.corporateCa}${c.ingressCa}`,
        trustManagement: 'Removed',
        trustedConfigMapData: null,
      }),
      patched: false,
      message:
        'DSCInitialization default-dsci: spec.trustedCABundle.managementState is Removed, and spec.trustedCABundle.customCABundle holds the ingress CA. The ConfigMap does not exist.',
    },
    {
      caseName: 'managementState Unmanaged and a ConfigMap without the key',
      options: (c: Certificates): Partial<ClusterOptions> => ({
        customCABundle: `${c.corporateCa}${c.ingressCa}`,
        trustManagement: 'Unmanaged',
        trustedConfigMapData: {},
      }),
      patched: false,
      message:
        'spec.trustedCABundle.managementState is Unmanaged, and spec.trustedCABundle.customCABundle holds the ingress CA. The ConfigMap has no key odh-ca-bundle.crt.',
    },
    {
      caseName: 'a patched DSCI whose ConfigMap is not updated yet',
      options: (c: Certificates): Partial<ClusterOptions> => ({
        customCABundle: c.corporateCa,
        lags: { cabundle: 5 },
      }),
      patched: true,
      message:
        'spec.trustedCABundle.managementState is Managed, and spec.trustedCABundle.customCABundle holds the ingress CA. The ConfigMap has the key odh-ca-bundle.crt without the ingress CA.',
    },
  ])('names the DSCI and ConfigMap state when the CA wait times out: $caseName', (scenario) => {
    const cluster = createCluster({
      ingressBundle: certificates.intBundle,
      ...scenario.options(certificates),
    });
    try {
      const result = cluster.run({ MAAS_PORTAL_E2E_WAIT_TIMEOUT_SECONDS: '0' });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(
        'ConfigMap maas-infra/odh-trusted-ca-bundle did not receive the ingress CA within 0s.',
      );
      expect(result.stderr).toContain(scenario.message);
      const calls = cluster.takeLog('oc-calls');
      expect(calls.filter((call) => call.startsWith('patch dscinitializations'))).toHaveLength(
        scenario.patched ? 1 : 0,
      );
      expect(tenantPatches(calls)).toEqual([]);
    } finally {
      cluster.remove();
    }
  });

  test('a failed run reports what it changed before failing', () => {
    const cluster = createCluster({
      ingressBundle: certificates.intBundle,
      customCABundle: certificates.corporateCa,
      lags: { cabundle: 5 },
    });
    try {
      const result = cluster.run({ MAAS_PORTAL_E2E_WAIT_TIMEOUT_SECONDS: '0' });
      expect(result.status).not.toBe(0);
      expect(result.stdout).toBe('');
      const summary = result.stderr
        .split('\n')
        .filter((line) => line.includes('ensure changed before failing: '));
      expect(summary).toHaveLength(1);
      expect(summary[0]).toContain(
        'added the ingress CA to DSCInitialization default-dsci spec.trustedCABundle.customCABundle',
      );
      expect(result.stderr).not.toContain('ensure changed: ');
    } finally {
      cluster.remove();
    }
  });

  test('a failed run that changed nothing prints no change summary', () => {
    const cluster = createCluster({ ingressBundle: certificates.intBundle });
    try {
      expect(cluster.run().status).toBe(0);
      const result = cluster.run({ FAKE_MODELS_STATUS: '500' });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('returned HTTP 500');
      expect(result.stderr).not.toContain('changed before failing');
      expect(result.stderr).not.toContain('no change');
    } finally {
      cluster.remove();
    }
  });

  test.each(['10m', '08'])('refuses the wait timeout %s before any read or write', (value) => {
    const cluster = createCluster({ ingressBundle: certificates.intBundle });
    try {
      const result = cluster.run({ MAAS_PORTAL_E2E_WAIT_TIMEOUT_SECONDS: value });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(
        `MAAS_PORTAL_E2E_WAIT_TIMEOUT_SECONDS must be a whole number of seconds without a leading zero (got '${value}')`,
      );
      expect(cluster.takeLog('oc-calls')).toEqual([]);
      expect(cluster.takeLog('curl-calls')).toEqual([]);
    } finally {
      cluster.remove();
    }
  });

  test('names the pending gate when the OIDC gates time out', () => {
    const cluster = createCluster({
      ingressBundle: certificates.intBundle,
      customCABundle: certificates.ingressCa,
      lags: { oidc: 3 },
    });
    try {
      const result = cluster.run({ MAAS_PORTAL_E2E_WAIT_TIMEOUT_SECONDS: '0' });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(
        'The OIDC configuration was not served within 0s: AITenant OIDCReady is not True for generation 2',
      );
      expect(modelsRequests(cluster.takeLog('curl-calls'))).toEqual([]);
    } finally {
      cluster.remove();
    }
  });

  test('fails before the tenant patch when no DSCInitialization exists', () => {
    const cluster = createCluster({ ingressBundle: certificates.intBundle });
    try {
      cluster.removeObject('dsci', '_', 'default-dsci');
      const result = cluster.run({ MAAS_PORTAL_E2E_APPLICATIONS_NAMESPACE: 'opendatahub' });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('No DSCInitialization holds the trusted CA bundle');
      expect(tenantPatches(cluster.takeLog('oc-calls'))).toEqual([]);
    } finally {
      cluster.remove();
    }
  });

  test('fails before the tenant patch when the Portal auth proxy Deployment does not exist', () => {
    const cluster = createCluster({
      ingressBundle: certificates.intBundle,
      proxyDeployment: false,
    });
    try {
      const result = cluster.run();
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('The shared Portal auth proxy deployment/');
      expect(result.stderr).toContain('does not exist');
      expect(tenantPatches(cluster.takeLog('oc-calls'))).toEqual([]);
    } finally {
      cluster.remove();
    }
  });

  test('reports another HTTP error from the MaaS API without pointing at RHAI-155099', () => {
    const cluster = createCluster({ ingressBundle: certificates.intBundle, modelsStatus: '500' });
    try {
      const result = cluster.run();
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('returned HTTP 500');
      expect(result.stderr).not.toContain('RHAI-155099');
    } finally {
      cluster.remove();
    }
  });

  test('tells a TLS failure of the MaaS API request apart from an HTTP answer', () => {
    const cluster = createCluster({ ingressBundle: certificates.intBundle });
    try {
      const result = cluster.run({ FAKE_MODELS_CURL_EXIT: '60' });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(
        'failed in the TLS handshake (curl exit 60): the certificate of maas.apps.example.test was not verified with the self-signed CA from ConfigMap openshift-config-managed/default-ingress-cert',
      );
      expect(result.stderr).toContain('passthrough Route');
      expect(result.stderr).not.toContain('RHAI-155099');
    } finally {
      cluster.remove();
    }
  });

  test('refuses a Keycloak namespace that the e2e pipeline cleanup would delete', () => {
    const cluster = createCluster({ ingressBundle: certificates.intBundle });
    try {
      const result = cluster.run({ MAAS_PORTAL_E2E_KEYCLOAK_NAMESPACE: 'keycloak-e2e-12345' });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('ends in a hyphen and five or more digits');
      expect(cluster.takeLog('oc-calls').filter(changesCluster)).toEqual([]);
      expect(cluster.takeLog('curl-calls')).toEqual([]);
    } finally {
      cluster.remove();
    }
  });

  test('fails when openssl cannot read certificate extensions', () => {
    const cluster = createCluster({
      ingressBundle: certificates.intBundle,
      opensslWithoutExt: true,
    });
    try {
      const result = cluster.run();
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('cannot read certificate extensions');
      expect(result.stderr).toContain('unknown option -ext');
      expect(cluster.takeLog('oc-calls').filter(changesCluster)).toEqual([]);
      expect(cluster.takeLog('curl-calls')).toEqual([]);
    } finally {
      cluster.remove();
    }
  });

  test.each(['ensure', 'setup'])('%s mode creates no Secret when openssl rand fails', (mode) => {
    const cluster = createCluster({
      ingressBundle: certificates.intBundle,
      opensslRandFails: true,
    });
    try {
      const result = mode === 'ensure' ? cluster.run() : cluster.runSetup();
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('openssl rand produced no password for Secret');
      expect(
        cluster.takeLog('oc-calls').filter((call) => call.startsWith('create secret')),
      ).toEqual([]);
    } finally {
      cluster.remove();
    }
  });

  test('switch mode still renders the manifests it rendered before the ensure-mode split', () => {
    const cluster = createCluster({ ingressBundle: certificates.intBundle });
    try {
      // The admin token fails, so the run stops after the Keycloak manifests.
      const result = cluster.runSetup({ FAKE_ADMIN_TOKEN_STATUS: '401' });
      expect(result.status).not.toBe(0);
      expect(cluster.takeManifests()).toEqual(
        setupManifestsBeforeSplit.map((body) => ({ verb: 'apply', body })),
      );
    } finally {
      cluster.remove();
    }
  });

  test('switch mode deletes the namespace it created when it refuses the ensure-mode issuer', () => {
    const cluster = createCluster({
      ingressBundle: certificates.intBundle,
      issuerUrl: ensureIssuer,
    });
    try {
      const result = cluster.runSetup({
        MAAS_PORTAL_E2E_KEYCLOAK_NAMESPACE: '',
        MAAS_PORTAL_E2E_NAMESPACE: 'maas-e2e-generated',
      });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(`uses the ensure-mode issuer (${ensureIssuer})`);
      const calls = cluster.takeLog('oc-calls');
      expect(calls).toContain('create namespace maas-e2e-generated');
      expect(calls).toContain('delete namespace maas-e2e-generated --ignore-not-found --wait=true');
      expect(calls.filter((call) => /^(apply|patch) /.test(call))).toEqual([]);
      expect(fs.existsSync(cluster.setupStateFile)).toBe(false);
      expect(cluster.readObject('aitenant', 'ai-tenants', 'models-as-a-service').spec.oidc).toEqual(
        { issuerUrl: ensureIssuer },
      );
    } finally {
      cluster.remove();
    }
  });

  test('keeps the ensure-mode Keycloak name outside the switch-mode prefix', () => {
    const name = /^ENSURE_KEYCLOAK_NAME=(\S+)$/m.exec(fs.readFileSync(script, 'utf8'))?.[1];
    expect(name).toBe('maas-keycloak');
    expect(ensureIssuer.startsWith('https://maas-e2e-kc-')).toBe(false);
  });
});
