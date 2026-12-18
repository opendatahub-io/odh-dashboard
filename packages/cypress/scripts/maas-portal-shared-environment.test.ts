import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';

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
printf '%s\n' "$*" >> "$FAKE_STATE/oc-calls"
verb=$1
shift
case "$verb" in
  wait|rollout|label) exit 0 ;;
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
    configmap|configmaps) echo configmap ;;
    deployment|deployments|Deployment) echo deployment ;;
    service|services|Service) echo service ;;
    route|routes|Route) echo route ;;
    keycloak|keycloaks|Keycloak) echo keycloak ;;
    pvc|persistentvolumeclaim|persistentvolumeclaims|PersistentVolumeClaim) echo persistentvolumeclaim ;;
    storageclass|storageclasses) echo storageclass ;;
    dscinitializations.dscinitialization.opendatahub.io) echo dsci ;;
    ingresses.config.openshift.io) echo ingress ;;
    authpolicy|authpolicies|authpolicies.kuadrant.io) echo authpolicy ;;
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
# Simulated controllers. After a tenant patch, FAKE_LAG_<part> holds back one
# part of the status for that many AITenant or AuthPolicy reads.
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
    # Like oc apply, print created, configured or unchanged per object.
    result=created
    if [ -f "$target" ]; then
      if [ "$(jq -r '.manifest // empty' "$target")" = "$1" ]; then result=unchanged; else result=configured; fi
    fi
    mkdir -p "$objects/$normalized/$manifest_namespace"
    jq -n --arg k "$manifest_kind" --arg n "$manifest_name" --arg ns "$manifest_namespace" --arg m "$1" \
      '{kind: $k, metadata: {name: $n, namespace: $ns}, manifest: $m}' > "$target"
    printf '%s/%s %s\n' "$normalized" "$manifest_name" "$result"
    # FAKE_SWITCH_DURING_RUN: a switch-mode run sets its issuer while Keycloak starts.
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
      # Simulated operator: copies a Managed customCABundle into this ConfigMap,
      # FAKE_LAG_cabundle reads after a DSCI patch. Otherwise the stored copy stays.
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
      # FAKE_TENANT_RACE: another writer sets this issuer just before the patch.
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
      # FAKE_DSCI_RACE: another writer changes the DSCI just before the patch.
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
    -H) headers=$(printf '%s\n%s' "$headers" "$2"); shift ;;
    --cacert|--connect-timeout|--max-time) shift ;;
    --data-urlencode) form=$(printf '%s\n%s' "$form" "$2"); shift ;;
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
    # Checks the client, its secret and the user's password in the stored realm.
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
  "GET "*/admin/realms/tenant-a)
    if [ -f "$realm" ]; then body=$(cat "$realm"); else status=404; fi ;;
  "POST "*/admin/realms)
    printf '%s\n' "$payload" > "$realm"
    status=201 ;;
  "GET "*/clients\?clientId=*)
    client=$(printf '%s' "$url" | sed 's/.*clientId=//')
    body=$(jq -c --arg c "$client" '[.clients[] | select(.clientId == $c) | .id = ("uuid-" + .clientId)]' "$realm") ;;
  "GET "*/client-secret)
    client=$(printf '%s' "$url" | sed 's|.*/clients/uuid-||; s|/client-secret$||')
    body=$(jq -c --arg c "$client" '{type: "secret", value: (.clients[] | select(.clientId == $c) | .secret)}' "$realm") ;;
  "PUT "*/clients/uuid-*)
    client=$(printf '%s' "$url" | sed 's|.*/clients/uuid-||')
    jq --arg c "$client" --argjson rep "$payload" '.clients |= map(if .clientId == $c then $rep else . end)' "$realm" > "$realm.tmp"
    mv "$realm.tmp" "$realm"
    status=204 ;;
  "GET "*/users\?username=*)
    user=$(printf '%s' "$url" | sed 's/.*username=//; s/&.*//')
    body=$(jq -c --arg u "$user" '[.users[]? | select(.username == $u) | {id: ("uid-" + .username), username}]' "$realm") ;;
  "PUT "*/reset-password)
    printf '%s\n' "$url" >> "$FAKE_STATE/password-resets"
    user=$(printf '%s' "$url" | sed 's|.*/users/uid-||; s|/reset-password$||')
    jq --arg u "$user" --arg v "$(jq -r '.value' <<<"$payload")" \
      '.users |= map(if .username == $u then .credentials = [{type: "password", value: $v}] else . end)' \
      "$realm" > "$realm.tmp"
    mv "$realm.tmp" "$realm"
    status=204 ;;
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
};

const ensureNamespace = 'keycloak-e2e';
const ensureIssuer = 'https://maas-portal-e2e-keycloak.apps.example.test/realms/tenant-a';
const portalUrl = 'https://maas.apps.example.test/maas-portal/';

const createCluster = (options: ClusterOptions) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'maas-portal-ensure-'));
  const bin = path.join(directory, 'bin');
  const state = path.join(directory, 'state');
  const tmp = path.join(directory, 'tmp');
  fs.mkdirSync(bin);
  fs.mkdirSync(tmp);
  fs.writeFileSync(path.join(bin, 'oc'), fakeOc, { mode: 0o700 });
  fs.writeFileSync(path.join(bin, 'curl'), fakeCurl, { mode: 0o700 });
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

  const environment: NodeJS.ProcessEnv = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('MAAS_PORTAL_E2E_')),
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
        MAAS_PORTAL_E2E_KEYCLOAK_NAMESPACE: ensureNamespace,
        ...extra,
      },
    });
  const run = (extra: NodeJS.ProcessEnv = {}) => runMode('ensure', extra);
  const setupStateFile = path.join(directory, 'keycloak-state.json');
  const runSetup = (extra: NodeJS.ProcessEnv = {}) =>
    runMode('setup', {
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

  return {
    run,
    runSetup,
    setupStateFile,
    takeLog,
    takeManifests,
    readObject,
    writeObject,
    removeObject,
    secretValue,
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

const disablesTlsVerification = (call: string): boolean =>
  call.split(' ').some((argument) => argument === '--insecure' || argument === '-k');
const changesCluster = (call: string): boolean => /^(create|apply|patch) /.test(call);
const changeSummary = /^\[MaaS Portal shared environment\] ensure changed: [^\n]+\n$/;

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
        'created Secret keycloak-e2e/maas-portal-e2e-users',
        'created Secret keycloak-e2e/maas-portal-e2e-keycloak-postgres-credentials',
        'created PersistentVolumeClaim keycloak-e2e/maas-portal-e2e-keycloak-postgres-data',
        'deployment/maas-portal-e2e-keycloak-postgres created',
        'keycloak/maas-portal-e2e-keycloak created',
        'imported realm tenant-a',
        'created Secret tenant-workload/maas-portal-e2e-oidc',
        'added the ingress CA to DSCInitialization default-dsci spec.trustedCABundle.customCABundle',
        'set spec.oidc of AITenant ai-tenants/models-as-a-service',
      ].forEach((change) => expect(first.stderr).toContain(change));
      // odh-trusted-ca-bundle lags behind the DSCI patch, so the CA wait polled.
      expect(cluster.takeLog('sleep-calls').length).toBeGreaterThan(0);
      expect(first.status).toBe(0);
      expect(first.stdout.trim()).toBe(portalUrl);

      expect(
        Object.keys(
          cluster.readObject('secret', ensureNamespace, 'maas-portal-e2e-users').data,
        ).toSorted(),
      ).toEqual(['adminPassword', 'adminUsername', 'userPassword', 'userUsername']);
      expect(cluster.secretValue(ensureNamespace, 'maas-portal-e2e-users', 'adminUsername')).toBe(
        'grid_admin',
      );
      expect(cluster.secretValue(ensureNamespace, 'maas-portal-e2e-users', 'userUsername')).toBe(
        'grid_non_admin',
      );

      const firstManifests = cluster.takeManifests();
      const claim = firstManifests.find(({ body }) => body.includes('kind: PersistentVolumeClaim'));
      expect(claim?.verb).toBe('create');
      expect(claim?.body).toContain('storage: 1Gi');
      expect(claim?.body).not.toContain('storageClassName');
      const database = firstManifests.find(({ body }) => body.includes('kind: Deployment'));
      expect(database?.body).toContain('type: Recreate');
      expect(database?.body).toContain('claimName: maas-portal-e2e-keycloak-postgres-data');
      expect(database?.body).not.toContain('emptyDir');

      const trustedCa = cluster.readObject('dsci', '_', 'default-dsci').spec.trustedCABundle;
      expect(trustedCa.managementState).toBe('Managed');
      expect(trustedCa.customCABundle).toContain(certificates.corporateCa.trim());
      expect(trustedCa.customCABundle).toContain(certificates.ingressCa.trim());
      expect(trustedCa.customCABundle).not.toContain(certificates.intLeaf.trim());

      const { oidc } = cluster.readObject('aitenant', 'ai-tenants', 'models-as-a-service').spec;
      expect(oidc.issuerUrl).toBe(ensureIssuer);
      expect(oidc.clientSecretRef).toEqual({ name: 'maas-portal-e2e-oidc', key: 'clientSecret' });
      const realm = JSON.parse(fs.readFileSync(cluster.realmFile, 'utf8'));
      const portalClient = realm.clients.find(
        ({ clientId }: { clientId: string }) => clientId === 'portal-e2e-client',
      );
      expect(cluster.secretValue('tenant-workload', 'maas-portal-e2e-oidc', 'clientSecret')).toBe(
        portalClient.secret,
      );

      const firstCurlCalls = cluster.takeLog('curl-calls');
      expect(firstCurlCalls.every((call) => call.includes('--cacert'))).toBe(true);
      expect(firstCurlCalls.some(disablesTlsVerification)).toBe(false);
      expect(firstCurlCalls.filter((call) => call.endsWith('/maas-api/v1/models'))).toHaveLength(1);
      cluster.takeLog('oc-calls');

      const second = cluster.run();
      expect(second.stderr).toBe('[MaaS Portal shared environment] ensure: no change\n');
      expect(second.status).toBe(0);
      expect(second.stdout.trim()).toBe(portalUrl);
      expect(cluster.takeLog('oc-calls').filter((call) => /^(create|patch) /.test(call))).toEqual(
        [],
      );
      const secondManifests = cluster.takeManifests();
      expect(secondManifests.every(({ verb }) => verb === 'apply')).toBe(true);
      expect(secondManifests).toEqual(firstManifests.filter(({ verb }) => verb === 'apply'));
      const secondCurlCalls = cluster.takeLog('curl-calls');
      expect(
        secondCurlCalls.some((call) => call.includes('-X POST') && call.endsWith('/admin/realms')),
      ).toBe(false);
      expect(secondCurlCalls.some(disablesTlsVerification)).toBe(false);
      expect(cluster.takeLog('password-resets')).toEqual([]);
    } finally {
      cluster.remove();
    }
  });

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
        expect(
          cluster.takeLog('oc-calls').filter((call) => call.startsWith('patch dscinitializations')),
        ).toEqual([]);
        expect(
          cluster.readObject('dsci', '_', 'default-dsci').spec.trustedCABundle.managementState,
        ).toBe(trustManagement);
      } finally {
        cluster.remove();
      }
    },
  );

  test('uses the system trust store when the ingress certificate is publicly signed', () => {
    const cluster = createCluster({ ingressBundle: certificates.publicBundle });
    try {
      const result = cluster.run();
      expect(result.stderr).toMatch(changeSummary);
      expect(result.status).toBe(0);
      const curlCalls = cluster.takeLog('curl-calls');
      expect(curlCalls.length).toBeGreaterThan(0);
      expect(curlCalls.some((call) => call.includes('--cacert'))).toBe(false);
      expect(curlCalls.some(disablesTlsVerification)).toBe(false);
      expect(
        cluster.takeLog('oc-calls').filter((call) => call.startsWith('patch dscinitializations')),
      ).toEqual([]);
    } finally {
      cluster.remove();
    }
  });

  test('adopts an existing realm and sets the passwords from a new users Secret', () => {
    const cluster = createCluster({ ingressBundle: certificates.intBundle });
    try {
      fs.mkdirSync(path.dirname(cluster.realmFile), { recursive: true });
      fs.writeFileSync(
        cluster.realmFile,
        JSON.stringify({
          realm: 'tenant-a',
          clients: [
            {
              clientId: 'portal-e2e-client',
              secret: 'existing-client-secret',
              redirectUris: ['https://old.example.test/oauth2/callback'],
              webOrigins: ['https://old.example.test'],
            },
          ],
          users: [
            { username: 'grid_admin', credentials: [{ type: 'password', value: 'old-admin' }] },
            { username: 'grid_non_admin', credentials: [{ type: 'password', value: 'old-user' }] },
          ],
        }),
      );
      const result = cluster.run();
      expect(result.stderr).toMatch(changeSummary);
      expect(result.status).toBe(0);
      const curlCalls = cluster.takeLog('curl-calls');
      expect(
        curlCalls.some((call) => call.includes('-X POST') && call.endsWith('/admin/realms')),
      ).toBe(false);
      expect(
        curlCalls.filter(
          (call) => call.includes('-X PUT') && call.includes('/clients/uuid-portal-e2e-client'),
        ),
      ).toHaveLength(1);
      const realm = JSON.parse(fs.readFileSync(cluster.realmFile, 'utf8'));
      expect(realm.clients[0].redirectUris).toEqual([
        'https://maas.apps.example.test/oauth2/callback',
      ]);
      expect(realm.clients[0].webOrigins).toEqual(['https://maas.apps.example.test']);
      expect(cluster.takeLog('password-resets').map((url) => url.split('/users/')[1])).toEqual([
        'uid-grid_admin/reset-password',
        'uid-grid_non_admin/reset-password',
      ]);
      expect(cluster.secretValue('tenant-workload', 'maas-portal-e2e-oidc', 'clientSecret')).toBe(
        'existing-client-secret',
      );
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
        'maas-portal-e2e-keycloak-postgres-data',
        {},
      );
      const result = cluster.run();
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(
        'does not create a new database password for an existing claim and does not delete the claim',
      );
      const changes = cluster.takeLog('oc-calls').filter(changesCluster);
      expect(
        changes.some((call) => call.includes('maas-portal-e2e-keycloak-postgres-credentials')),
      ).toBe(false);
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

  test('reports a non-200 MaaS API answer after one request', () => {
    const cluster = createCluster({ ingressBundle: certificates.intBundle, modelsStatus: '401' });
    try {
      const result = cluster.run();
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('returned HTTP 401');
      expect(result.stderr).toContain('RHAI-154680');
      expect(result.stderr).not.toContain('token-for-');
      expect(
        cluster.takeLog('curl-calls').filter((call) => call.endsWith('/maas-api/v1/models')),
      ).toHaveLength(1);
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
      const realm = JSON.parse(fs.readFileSync(cluster.realmFile, 'utf8'));
      const portalClient = realm.clients.find(
        ({ clientId }: { clientId: string }) => clientId === 'portal-e2e-client',
      );
      expect(portalClient.redirectUris).toEqual(['https://maas.apps.example.test/oauth2/callback']);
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
        expect(
          cluster.takeLog('curl-calls').filter((call) => call.endsWith('/maas-api/v1/models')),
        ).toHaveLength(1);
      } finally {
        cluster.remove();
      }
    },
  );

  const adoptedRealm = (
    users: { username: string; password: string; enabled?: boolean }[],
    clientIds: string[] = ['portal-e2e-client'],
  ) =>
    JSON.stringify({
      realm: 'tenant-a',
      clients: clientIds.map((clientId) => ({
        clientId,
        secret: 'existing-client-secret',
        redirectUris: ['https://maas.apps.example.test/oauth2/callback'],
        webOrigins: ['https://maas.apps.example.test'],
      })),
      users: users.map(({ username, password, enabled }) => ({
        username,
        ...(enabled === false ? { enabled } : {}),
        credentials: [{ type: 'password', value: password }],
      })),
    });
  const writeUsersSecret = (cluster: ReturnType<typeof createCluster>): void =>
    cluster.writeObject('secret', ensureNamespace, 'maas-portal-e2e-users', {
      data: {
        adminUsername: Buffer.from('grid_admin').toString('base64'),
        adminPassword: Buffer.from('kept-admin').toString('base64'),
        userUsername: Buffer.from('grid_non_admin').toString('base64'),
        userPassword: Buffer.from('kept-user').toString('base64'),
      },
    });
  const writeRealm = (cluster: ReturnType<typeof createCluster>, realm: string): void => {
    fs.mkdirSync(path.dirname(cluster.realmFile), { recursive: true });
    fs.writeFileSync(cluster.realmFile, realm);
  };
  const tenantPatches = (calls: string[]): string[] =>
    calls.filter((call) => call.startsWith('patch aitenant'));

  test.each([
    { caseName: 'HTTP 400 (Keycloak 26.6.0 and later)', invalidGrantStatus: '400' },
    { caseName: 'HTTP 401 (Keycloak before 26.6.0)', invalidGrantStatus: '401' },
  ])(
    'on a rerun, resets only the password Keycloak refuses with invalid_grant and $caseName',
    ({ invalidGrantStatus }) => {
      const cluster = createCluster({ ingressBundle: certificates.intBundle });
      try {
        writeUsersSecret(cluster);
        writeRealm(
          cluster,
          adoptedRealm([
            { username: 'grid_admin', password: 'kept-admin' },
            { username: 'grid_non_admin', password: 'stale-user' },
          ]),
        );
        const result = cluster.run({ FAKE_INVALID_GRANT_STATUS: invalidGrantStatus });
        expect(result.stderr).toMatch(changeSummary);
        expect(result.stderr).toContain('reset the password of user grid_non_admin');
        expect(result.status).toBe(0);
        expect(cluster.takeLog('password-resets').map((url) => url.split('/users/')[1])).toEqual([
          'uid-grid_non_admin/reset-password',
        ]);
        const realm = JSON.parse(fs.readFileSync(cluster.realmFile, 'utf8'));
        expect(
          realm.users.map(
            ({ credentials }: { credentials: { value: string }[] }) => credentials[0].value,
          ),
        ).toEqual(['kept-admin', 'kept-user']);
      } finally {
        cluster.remove();
      }
    },
  );

  test.each(['500', '401'])(
    'fails without a reset when a password grant answers HTTP %s without invalid_grant',
    (tokenStatus) => {
      const cluster = createCluster({ ingressBundle: certificates.intBundle });
      try {
        writeUsersSecret(cluster);
        writeRealm(cluster, adoptedRealm([{ username: 'grid_admin', password: 'stale-admin' }]));
        const result = cluster.run({ FAKE_TOKEN_STATUS: tokenStatus });
        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain(
          `The token request for user grid_admin in realm tenant-a returned HTTP ${tokenStatus} (error: server_error)`,
        );
        expect(cluster.takeLog('password-resets')).toEqual([]);
        expect(tenantPatches(cluster.takeLog('oc-calls'))).toEqual([]);
      } finally {
        cluster.remove();
      }
    },
  );

  test('fails when the grant after a password reset still fails', () => {
    const cluster = createCluster({ ingressBundle: certificates.intBundle });
    try {
      writeUsersSecret(cluster);
      writeRealm(
        cluster,
        adoptedRealm([
          { username: 'grid_admin', password: 'kept-admin' },
          { username: 'grid_non_admin', password: 'kept-user', enabled: false },
        ]),
      );
      const result = cluster.run();
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(
        'The token request for user grid_non_admin in realm tenant-a returned HTTP 400 after the password reset (Account disabled)',
      );
      expect(cluster.takeLog('password-resets')).toHaveLength(1);
      expect(
        cluster
          .takeLog('curl-calls')
          .filter((call) => call.includes('--data-urlencode username=grid_non_admin')),
      ).toHaveLength(2);
      expect(tenantPatches(cluster.takeLog('oc-calls'))).toEqual([]);
    } finally {
      cluster.remove();
    }
  });

  test('fails when the realm exists without the tenant client', () => {
    const cluster = createCluster({ ingressBundle: certificates.intBundle });
    try {
      writeRealm(cluster, adoptedRealm([], ['test-client']));
      const result = cluster.run();
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(
        'Realm tenant-a exists without client portal-e2e-client; ensure mode does not add clients to an existing realm',
      );
      expect(tenantPatches(cluster.takeLog('oc-calls'))).toEqual([]);
    } finally {
      cluster.remove();
    }
  });

  test('updates a tenant client Secret that holds another secret', () => {
    const cluster = createCluster({ ingressBundle: certificates.intBundle });
    try {
      writeUsersSecret(cluster);
      writeRealm(
        cluster,
        adoptedRealm([
          { username: 'grid_admin', password: 'kept-admin' },
          { username: 'grid_non_admin', password: 'kept-user' },
        ]),
      );
      cluster.writeObject('secret', 'tenant-workload', 'maas-portal-e2e-oidc', {
        data: { clientSecret: Buffer.from('old-client-secret').toString('base64') },
      });
      const result = cluster.run();
      expect(result.stderr).toMatch(changeSummary);
      expect(result.stderr).toContain(
        'set clientSecret in Secret tenant-workload/maas-portal-e2e-oidc',
      );
      expect(result.status).toBe(0);
      expect(
        cluster
          .takeLog('oc-calls')
          .filter((call) => call.startsWith('patch secret maas-portal-e2e-oidc')),
      ).toHaveLength(1);
      expect(cluster.secretValue('tenant-workload', 'maas-portal-e2e-oidc', 'clientSecret')).toBe(
        'existing-client-secret',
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
      ).toBe('portal-e2e-client');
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
      ).toBe('portal-e2e-client');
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
      expect(
        cluster.takeLog('curl-calls').filter((call) => call.endsWith('/maas-api/v1/models')),
      ).toEqual([]);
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

  test.each([
    {
      caseName: 'the admin token request fails',
      extra: { FAKE_ADMIN_TOKEN_STATUS: '401' },
      message: 'Could not obtain the local Keycloak admin token',
    },
    {
      caseName: 'the grid_non_admin token request fails',
      extra: { FAKE_TOKEN_STATUS: '503' },
      message: 'The token request for user grid_non_admin in realm tenant-a returned HTTP 503',
    },
  ])('reports its own message when $caseName', ({ extra, message }) => {
    const cluster = createCluster({ ingressBundle: certificates.intBundle });
    try {
      const result = cluster.run(extra);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(message);
      expect(
        cluster.takeLog('curl-calls').filter((call) => call.endsWith('/maas-api/v1/models')),
      ).toEqual([]);
    } finally {
      cluster.remove();
    }
  });

  test('reports another HTTP error from the MaaS API without pointing at RHAI-154680', () => {
    const cluster = createCluster({ ingressBundle: certificates.intBundle, modelsStatus: '500' });
    try {
      const result = cluster.run();
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('returned HTTP 500');
      expect(result.stderr).not.toContain('RHAI-154680');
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
      expect(result.stderr).not.toContain('RHAI-154680');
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
    expect(name).toBe('maas-portal-e2e-keycloak');
    expect(ensureIssuer.startsWith('https://maas-e2e-kc-')).toBe(false);
  });
});
