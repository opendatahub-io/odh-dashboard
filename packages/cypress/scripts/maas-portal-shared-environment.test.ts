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
  wait|rollout) exit 0 ;;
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
    mkdir -p "$objects/$normalized/$manifest_namespace"
    jq -n --arg k "$manifest_kind" --arg n "$manifest_name" --arg ns "$manifest_namespace" \
      '{kind: $k, metadata: {name: $n, namespace: $ns}}' > "$target"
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
      json=$(cat "$objects"/dsci/_/*.json | jq -c '{data: {"odh-ca-bundle.crt": (.spec.trustedCABundle.customCABundle // "")}}')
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
    if [ "$kind" = secret ] && [ "$name" = generic ]; then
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
    jq --argjson p "$patch" '. * $p' "$target" > "$target.tmp"
    mv "$target.tmp" "$target"
    if [ "$kind" = aitenant ]; then
      rewrite '.metadata.generation += 1'
      for part in oidc proxy mode policy observed enforced; do
        printf '%s\n' "$(printenv "FAKE_LAG_$part" || echo 0)" > "$FAKE_STATE/lag-$part"
        rm -f "$FAKE_STATE/served-$part"
      done
    fi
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
fail_on_error=false
while [ "$#" -gt 0 ]; do
  case "$1" in
    -X) method=$2; shift ;;
    -o) output=$2; shift ;;
    -w) write_out=$2; shift ;;
    --data-binary) data=$2; shift ;;
    -H|--cacert|--connect-timeout|--max-time|--data-urlencode) shift ;;
    --fail) fail_on_error=true ;;
    https://*) url=$1 ;;
  esac
  shift
done
payload=''
case "$data" in
  @*) payload=$(cat "$(printf '%s' "$data" | cut -c2-)") ;;
esac
status=200
body='{}'
case "$method $url" in
  "POST "*/realms/master/protocol/openid-connect/token) body='{"access_token":"admin-token"}' ;;
  "POST "*/protocol/openid-connect/token) body='{"access_token":"user-token"}' ;;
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
    body=$(jq -cn --arg u "$user" '[{id: ("uid-" + $u), username: $u}]') ;;
  "PUT "*/reset-password)
    printf '%s\n' "$url" >> "$FAKE_STATE/password-resets"
    status=204 ;;
  "GET "*/maas-api/v1/models)
    status=$FAKE_MODELS_STATUS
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
  lags?: Partial<Record<'oidc' | 'proxy' | 'mode' | 'policy' | 'observed' | 'enforced', number>>;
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

  writeObject('ingress', '_', 'cluster', { spec: { domain: 'apps.example.test' } });
  // A Route host that differs from the AITenant's Portal URL, so a Route lookup shows.
  writeObject('route', 'openshift-ingress', 'maas-gateway-route', {
    spec: { host: 'route.apps.example.test' },
  });
  writeObject('aitenant', 'ai-tenants', 'models-as-a-service', {
    metadata: { generation: 1 },
    spec: options.issuerUrl ? { oidc: { issuerUrl: options.issuerUrl } } : {},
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
    spec: {
      applicationsNamespace: 'opendatahub',
      ...(options.customCABundle
        ? {
            trustedCABundle: { managementState: 'Managed', customCABundle: options.customCABundle },
          }
        : {}),
    },
  });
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
  writeObject('deployment', 'maas-infra', 'maas-consumer-portal-auth-proxy', {});

  const environment: NodeJS.ProcessEnv = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('MAAS_PORTAL_E2E_')),
  );
  const runMode = (mode: string, extra: NodeJS.ProcessEnv = {}) =>
    spawnSync('bash', [script, mode], {
      encoding: 'utf8',
      env: {
        ...environment,
        ...Object.fromEntries(
          Object.entries(options.lags ?? {}).map(([part, value]) => [
            `FAKE_LAG_${part}`,
            String(value),
          ]),
        ),
        PATH: `${bin}:${process.env.PATH ?? ''}`,
        TMPDIR: tmp,
        FAKE_STATE: state,
        FAKE_MODELS_STATUS: options.modelsStatus ?? '200',
        MAAS_PORTAL_E2E_KEYCLOAK_NAMESPACE: ensureNamespace,
        ...extra,
      },
    });
  const run = () => runMode('ensure');
  const setupStateFile = path.join(directory, 'keycloak-state.json');
  const runSetup = () =>
    runMode('setup', {
      MAAS_PORTAL_E2E_KEYCLOAK_NAME: 'maas-e2e-kc-test',
      MAAS_PORTAL_E2E_OIDC_CLIENT_SECRET_NAME: 'maas-e2e-oidc-test',
      MAAS_PORTAL_E2E_STATE_FILE: setupStateFile,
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
    secretValue,
    realmFile: path.join(state, 'keycloak-realm.json'),
    remove: () => fs.rmSync(directory, { recursive: true, force: true }),
  };
};

const disablesTlsVerification = (call: string): boolean =>
  call.split(' ').some((argument) => argument === '--insecure' || argument === '-k');
const changesCluster = (call: string): boolean => /^(create|apply|patch) /.test(call);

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
      expect(first.stderr).toBe('');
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
      expect(second.stderr).toBe('');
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

  test('keeps a trusted CA bundle that already holds the ingress CA', () => {
    const cluster = createCluster({
      ingressBundle: certificates.intBundle,
      customCABundle: `${certificates.corporateCa}${certificates.ingressCa}`,
    });
    try {
      const result = cluster.run();
      expect(result.stderr).toBe('');
      expect(result.status).toBe(0);
      expect(
        cluster.takeLog('oc-calls').filter((call) => call.startsWith('patch dscinitializations')),
      ).toEqual([]);
    } finally {
      cluster.remove();
    }
  });

  test('uses the system trust store when the ingress certificate is publicly signed', () => {
    const cluster = createCluster({ ingressBundle: certificates.publicBundle });
    try {
      const result = cluster.run();
      expect(result.stderr).toBe('');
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
        }),
      );
      const result = cluster.run();
      expect(result.stderr).toBe('');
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
      expect(result.stderr).toContain('the database password is lost');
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
      expect(result.stderr).not.toContain('user-token');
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
      expect(result.stderr).toBe('');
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
  ])('waits for $gate before the single MaaS API request', ({ part }) => {
    const cluster = createCluster({ ingressBundle: certificates.intBundle, lags: { [part]: 3 } });
    try {
      const result = cluster.run();
      expect(result.stderr).toBe('');
      expect(result.status).toBe(0);
      expect(cluster.takeLog('sleep-calls').length).toBeGreaterThan(0);
      expect(
        cluster.takeLog('curl-calls').filter((call) => call.endsWith('/maas-api/v1/models')),
      ).toHaveLength(1);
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
