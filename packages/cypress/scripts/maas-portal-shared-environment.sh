#!/usr/bin/env bash
set -euo pipefail

# Configure the existing default MaaS Gateway and consumer-Portal proxy for a
# temporary Keycloak realm. This mode intentionally shares the default tenant
# and must not run concurrently with other MaaS/Portal E2E specs.

MODE="${1:-setup}"
APPLICATIONS_NAMESPACE="${MAAS_PORTAL_E2E_APPLICATIONS_NAMESPACE:-}"
# Keep this default aligned with defaultTenantControlPlaneNamespace in maas-portal-e2e.ts.
TENANT_NAMESPACE="${MAAS_PORTAL_E2E_TENANT_NAMESPACE:-ai-tenants}"
GATEWAY_NAMESPACE="${MAAS_PORTAL_E2E_GATEWAY_NAMESPACE:-openshift-ingress}"
GATEWAY_NAME="${MAAS_PORTAL_E2E_API_GATEWAY_NAME:-maas-default-gateway}"
GATEWAY_ROUTE_NAME="${MAAS_PORTAL_E2E_GATEWAY_ROUTE_NAME:-maas-gateway-route}"
TENANT_NAME="${MAAS_PORTAL_E2E_TENANT_NAME:-models-as-a-service}"
PRECREATED_NAMESPACE="${MAAS_PORTAL_E2E_KEYCLOAK_NAMESPACE:-}"
# Stable identifiers for the persistent Keycloak ensure mode provisions or reuses.
# Ensure mode mirrors models-as-a-service 129dd82080 scripts/setup-keycloak.sh
# (SK) and docs/samples/install/keycloak/test-realms/apply-test-realms.sh (AP).
# Do not prefix KEYCLOAK_NAME with switch mode's maas-e2e-kc-: either mode's
# checks classify issuers bearing that prefix as belonging to a switch workflow.
# Namespace and Keycloak name as SK:37-38.
ENSURE_DEFAULT_NAMESPACE=keycloak-system
ENSURE_KEYCLOAK_NAME=maas-keycloak
ENSURE_CLIENT_SECRET_NAME=maas-portal-e2e-oidc
ENSURE_POSTGRES_STORAGE=1Gi
ENSURE_REALM=tenant-a
# Confidential Portal client defined in the MaaS test realms.
ENSURE_CLIENT_ID='maas-consumer-portal'
# Realms ConfigMap called out at AP:27.
ENSURE_REALMS_CONFIGMAP=keycloak-test-realms
# Ensure mode is allowed to change a maas-keycloak Keycloak only when this annotation exists.
ENSURE_OWNER_ANNOTATION=opendatahub.io/maas-portal-e2e
# Credential env vars that ensure mode loads. They are not written to stderr and
# are not supplied as shell arguments.
ENSURE_CREDENTIAL_VARIABLES=(
  MAAS_PORTAL_KEYCLOAK_CLIENT_SECRET
  MAAS_PORTAL_ADMIN_USER_USERNAME
  MAAS_PORTAL_ADMIN_USER_PASSWORD
  MAAS_PORTAL_USER_USERNAME
  MAAS_PORTAL_USER_PASSWORD
  MAAS_PORTAL_KEYCLOAK_OTHER_USERS_PASSWORD
)
# How long ensure mode waits for odh-trusted-ca-bundle to hold the ingress CA,
# and then for the OIDC gates. models-as-a-service rhoai-3.7 78a4def,
# docs/content/advanced-administration/external-oidc.md: OIDCReady "is
# re-probed every 5 minutes while the condition is `False`" (:208), and a CA
# added "to the DSCInitialization `spec.trustedCABundle.customCABundle`" is
# "picked up within ~5 minutes" (:219).
TRUSTED_CA_TIMEOUT_SECONDS="${MAAS_PORTAL_E2E_WAIT_TIMEOUT_SECONDS:-600}"
if [[ "$MODE" == ensure ]]; then
  NAMESPACE="${MAAS_PORTAL_E2E_KEYCLOAK_NAMESPACE:-$ENSURE_DEFAULT_NAMESPACE}"
  KEYCLOAK_NAME="$ENSURE_KEYCLOAK_NAME"
  CLIENT_SECRET_NAME="$ENSURE_CLIENT_SECRET_NAME"
  REALM="$ENSURE_REALM"
  CLIENT_ID="$ENSURE_CLIENT_ID"
else
  if [[ -n "$PRECREATED_NAMESPACE" ]]; then
    NAMESPACE="$PRECREATED_NAMESPACE"
  else
    NAMESPACE="${MAAS_PORTAL_E2E_NAMESPACE:?MAAS_PORTAL_E2E_NAMESPACE is required}"
  fi
  KEYCLOAK_NAME="${MAAS_PORTAL_E2E_KEYCLOAK_NAME:?MAAS_PORTAL_E2E_KEYCLOAK_NAME is required}"
  CLIENT_SECRET_NAME="${MAAS_PORTAL_E2E_OIDC_CLIENT_SECRET_NAME:?MAAS_PORTAL_E2E_OIDC_CLIENT_SECRET_NAME is required}"
  REALM="${MAAS_PORTAL_E2E_KEYCLOAK_REALM:-tenant-a}"
  CLIENT_ID="${MAAS_PORTAL_E2E_OIDC_CLIENT_ID:-portal-e2e-client}"
fi
AUTH_PROXY_NAME="maas-consumer-portal-auth-proxy"
# Set by check_authorino_trusts_ingress_ca on a cluster with a private ingress CA.
AUTHORINO_NAMESPACE=''
AUTHORINO_NAME=''
if [[ "$MODE" == ensure ]]; then
  # Resources created in ensure mode are left in place; no rollback state file.
  STATE_FILE=''
else
  STATE_FILE="${MAAS_PORTAL_E2E_STATE_FILE:?MAAS_PORTAL_E2E_STATE_FILE is required}"
fi
REALMS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/realms" && pwd)"
TEST_REALMS_DIR="${REALMS_DIR}/test-realms"
NAMESPACE_CREATED=false
KEYCLOAK_BASE_URL=''
# Setup still uses --insecure as today; ensure overwrites CURL_TLS_ARGS inside
# prepare_ingress_trust and does not disable certificate checks.
CURL_TLS_ARGS=(--insecure)
WORK_DIR=''
INGRESS_CA_FILES=()
ENSURE_CHANGES=()
LAST_APPLY_OUTPUT=''
ENSURE_PORTAL_URL=''
ENSURE_PORTAL_ORIGIN=''

require_command() {
  command -v "$1" >/dev/null 2>&1 || {
    echo "Required command is missing: $1" >&2
    exit 1
  }
}

require_command oc
require_command jq
require_command curl
require_command openssl

fail() {
  echo "[MaaS Portal shared environment] $*" >&2
  exit 1
}

# Note one object that ensure mode created or changed, for the summary on stderr.
record_change() {
  ENSURE_CHANGES+=("$1")
}

cluster_domain() {
  oc get ingresses.config.openshift.io cluster -o jsonpath='{.spec.domain}'
}

# Durable Keycloak host in ensure mode: keycloak.<domain> (SK:145).
ensure_keycloak_hostname() {
  local domain
  domain="$(cluster_domain)"
  [[ -n "$domain" ]] || fail 'Could not read the cluster ingress domain'
  printf 'keycloak.%s\n' "$domain"
}

# Issuer URL derived from that hostname. Switch mode rejects it; ensure mode accepts
# no other issuer.
ensure_issuer_url() {
  local hostname
  hostname="$(ensure_keycloak_hostname)" || exit 1
  printf 'https://%s/realms/%s\n' "$hostname" "$ENSURE_REALM"
}

applications_namespace() {
  if [[ -n "$APPLICATIONS_NAMESPACE" ]]; then
    printf '%s\n' "$APPLICATIONS_NAMESPACE"
    return 0
  fi
  printf '%s\n' "$(oc get dscinitializations.dscinitialization.opendatahub.io \
    -A -o jsonpath='{.items[*].spec.applicationsNamespace}' | awk '{print $1}')"
}

gateway_route_host() {
  local host
  host="$(oc get route "$GATEWAY_ROUTE_NAME" -n "$GATEWAY_NAMESPACE" \
    -o jsonpath='{.spec.host}' 2>/dev/null || true)"
  if [[ -z "$host" ]]; then
    host="$(oc get route "$GATEWAY_NAME" -n "$GATEWAY_NAMESPACE" \
      -o jsonpath='{.spec.host}' 2>/dev/null || true)"
  fi
  printf '%s\n' "$host"
}

portal_origin() {
  printf 'https://%s\n' "$(gateway_route_host)"
}

tenant_workload_namespace() {
  oc get aitenant "$TENANT_NAME" -n "$TENANT_NAMESPACE" \
    -o jsonpath='{.status.tenantNamespace}'
}

save_state() {
  local original_oidc original_issuer workload_namespace tenant_json namespace_created_json ensure_issuer
  tenant_json="$(oc get aitenant "$TENANT_NAME" -n "$TENANT_NAMESPACE" -o json)"
  original_oidc="$(jq -c '.spec.oidc // empty' <<<"$tenant_json")"
  original_issuer="$(jq -r '.spec.oidc.issuerUrl // empty' <<<"$tenant_json")"
  # Keep this generated Keycloak prefix aligned with keycloakNamePrefix in maas-portal-e2e.ts.
  if [[ "$original_issuer" == https://maas-e2e-kc-* ]]; then
    fail "AITenant ${TENANT_NAMESPACE}/${TENANT_NAME} already uses a temporary MaaS Portal E2E issuer (${original_issuer}); another run may be active or need recovery"
  fi
  ensure_issuer="$(ensure_issuer_url)"
  if [[ "$original_issuer" == "$ensure_issuer" ]]; then
    fail "AITenant ${TENANT_NAMESPACE}/${TENANT_NAME} uses the ensure-mode issuer (${original_issuer}); switch mode does not replace it"
  fi
  workload_namespace="$(jq -r '.status.tenantNamespace // empty' <<<"$tenant_json")"
  [[ -n "$workload_namespace" ]] || fail 'The default MaaS AITenant has no tenant namespace'
  if [[ "$NAMESPACE_CREATED" == true ]]; then
    namespace_created_json=true
  else
    namespace_created_json=false
  fi
  mkdir -p "$(dirname "$STATE_FILE")"
  jq -n \
    --arg namespace "$NAMESPACE" \
    --argjson namespaceCreated "$namespace_created_json" \
    --arg tenantName "$TENANT_NAME" \
    --arg tenantNamespace "$TENANT_NAMESPACE" \
    --arg workloadNamespace "$workload_namespace" \
    --arg keycloakName "$KEYCLOAK_NAME" \
    --arg clientSecretName "$CLIENT_SECRET_NAME" \
    --arg originalOidc "$original_oidc" \
    '{namespace:$namespace,namespaceCreated:$namespaceCreated,
      tenantName:$tenantName,tenantNamespace:$tenantNamespace,
      workloadNamespace:$workloadNamespace,
      keycloakName:$keycloakName,clientSecretName:$clientSecretName,
      originalOidc:$originalOidc}' >"$STATE_FILE"
  chmod 600 "$STATE_FILE"
}

prepare_keycloak_namespace() {
  [[ "$NAMESPACE" =~ ^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$ ]] ||
    fail "Invalid Keycloak namespace name: $NAMESPACE"
  oc get crd keycloaks.k8s.keycloak.org >/dev/null 2>&1 ||
    fail 'The Keycloak Operator CRD keycloaks.k8s.keycloak.org is not installed'

  if [[ -n "$PRECREATED_NAMESPACE" ]]; then
    local phase
    phase="$(oc get namespace "$NAMESPACE" -o jsonpath='{.status.phase}' 2>/dev/null)" ||
      fail "Pre-created Keycloak namespace $NAMESPACE does not exist or is not accessible"
    [[ "$phase" == Active ]] ||
      fail "Pre-created Keycloak namespace $NAMESPACE is not Active (phase: ${phase:-unknown})"
  else
    oc create namespace "$NAMESPACE" >/dev/null
    NAMESPACE_CREATED=true
    oc label namespace "$NAMESPACE" app.kubernetes.io/managed-by=maas-portal-e2e --overwrite >/dev/null
  fi

  local db_name workload_namespace resource
  db_name="${KEYCLOAK_NAME}-postgres"
  workload_namespace="$(tenant_workload_namespace)"
  [[ -n "$workload_namespace" ]] || fail 'The default MaaS AITenant has no tenant namespace'
  for resource in \
    "deployment/${db_name}" \
    "service/${db_name}" \
    "secret/${db_name}-credentials" \
    "keycloak/${KEYCLOAK_NAME}" \
    "route/${KEYCLOAK_NAME}"; do
    if oc get "$resource" -n "$NAMESPACE" >/dev/null 2>&1; then
      fail "Refusing to overwrite existing resource $NAMESPACE/$resource"
    fi
  done
  if oc get secret "$CLIENT_SECRET_NAME" -n "$workload_namespace" >/dev/null 2>&1; then
    fail "Refusing to overwrite existing OIDC client Secret $workload_namespace/$CLIENT_SECRET_NAME"
  fi
}

restore_tenant() {
  local original_oidc current_oidc tenant_json
  original_oidc="$(jq -er '
    if (.originalOidc | type) == "string" then .originalOidc
    else error("state file has no string originalOidc") end
  ' "$STATE_FILE")" || return 1
  if [[ -n "$original_oidc" ]]; then
    jq -ne --argjson oidc "$original_oidc" '($oidc | type) == "object"' \
      >/dev/null || return 1
  fi
  tenant_json="$(oc get aitenant "$TENANT_NAME" -n "$TENANT_NAMESPACE" -o json)" || return 1
  current_oidc="$(jq -c '.spec.oidc // empty' <<<"$tenant_json")" || return 1
  if [[ -n "$original_oidc" ]]; then
    if [[ "$original_oidc" != "$current_oidc" ]]; then
      oc patch aitenant "$TENANT_NAME" -n "$TENANT_NAMESPACE" --type=json \
        -p "$(jq -n --argjson oidc "$original_oidc" '[{op:"replace",path:"/spec/oidc",value:$oidc}]')" >/dev/null
    fi
  elif [[ -n "$current_oidc" ]]; then
    oc patch aitenant "$TENANT_NAME" -n "$TENANT_NAMESPACE" --type=json \
      -p '[{"op":"remove","path":"/spec/oidc"}]' >/dev/null
  fi
}

# Print a random password. Return non-zero when openssl fails or prints nothing.
random_password() {
  local password
  password="$(openssl rand -hex 24)" || return 1
  [[ -n "$password" ]] || return 1
  printf '%s' "$password"
}

create_keycloak() {
  local db_name db_password
  db_name="${KEYCLOAK_NAME}-postgres"
  db_password="$(random_password)" ||
    fail "openssl rand produced no password for Secret ${NAMESPACE}/${db_name}-credentials"
  oc create secret generic "${db_name}-credentials" -n "$NAMESPACE" \
    --from-literal=username=keycloak \
    --from-literal=password="$db_password" >/dev/null
  apply_keycloak_resources
}

# Apply the manifests on stdin. oc apply prints one line per object that ends
# in created, configured or unchanged (kubernetes 241d4f5fce,
# staging/src/k8s.io/kubectl/pkg/cmd/apply/apply.go:711, :754 and :768). Ensure
# mode notes every line that does not end in unchanged, and keeps the output in
# LAST_APPLY_OUTPUT.
apply_manifest() {
  local output line
  output="$(oc apply -f -)"
  LAST_APPLY_OUTPUT="$output"
  [[ "$MODE" == ensure ]] || return 0
  while IFS= read -r line; do
    if [[ -n "$line" && "$line" != *' unchanged' ]]; then
      record_change "$line"
    fi
  done <<<"$output"
}

# PostgreSQL Deployment and Service behind Keycloak; setup and ensure both use them.
apply_postgres_resources() {
  local db_name strategy volume_source
  db_name="${KEYCLOAK_NAME}-postgres"
  if [[ "$MODE" == ensure ]]; then
    # A ReadWriteOnce volume attaches to one node at a time. Recreate stops the
    # old database pod first, so a new pod on another node can attach it, and two
    # PostgreSQL servers never share one data directory.
    strategy=$'  strategy:\n    type: Recreate\n'
    volume_source=$'          persistentVolumeClaim:\n            claimName: '"${db_name}-data"
  else
    strategy=''
    volume_source='          emptyDir: {}'
  fi

  apply_manifest <<EOF
apiVersion: apps/v1
kind: Deployment
metadata:
  name: ${db_name}
  namespace: ${NAMESPACE}
  labels:
    app.kubernetes.io/managed-by: maas-portal-e2e
spec:
  replicas: 1
${strategy}  selector:
    matchLabels:
      app: ${db_name}
  template:
    metadata:
      labels:
        app: ${db_name}
    spec:
      containers:
        - name: postgres
          image: ${MAAS_PORTAL_E2E_POSTGRES_IMAGE:-quay.io/sclorg/postgresql-15-c9s}
          ports:
            - containerPort: 5432
          env:
            - name: POSTGRESQL_USER
              valueFrom:
                secretKeyRef:
                  name: ${db_name}-credentials
                  key: username
            - name: POSTGRESQL_PASSWORD
              valueFrom:
                secretKeyRef:
                  name: ${db_name}-credentials
                  key: password
            - name: POSTGRESQL_DATABASE
              value: keycloak
          volumeMounts:
            - name: data
              mountPath: /var/lib/pgsql/data
      volumes:
        - name: data
${volume_source}
---
apiVersion: v1
kind: Service
metadata:
  name: ${db_name}
  namespace: ${NAMESPACE}
spec:
  selector:
    app: ${db_name}
  ports:
    - name: postgres
      port: 5432
      targetPort: 5432
EOF

  oc rollout status "deployment/${db_name}" -n "$NAMESPACE" --timeout=5m >/dev/null
}

# Keycloak in switch mode picks the newest served CRD version, its own Route, and
# leaves operator-managed ingress off.
apply_keycloak_resources() {
  local domain hostname keycloak_api_version db_name
  domain="$(cluster_domain)"
  hostname="${KEYCLOAK_NAME}.${domain}"
  keycloak_api_version="$(oc get crd keycloaks.k8s.keycloak.org -o json |
    jq -r '[.spec.versions[] | select(.served) | .name] |
      if index("v2beta1") then "v2beta1" elif index("v2alpha1") then "v2alpha1" else empty end')"
  [[ -n "$keycloak_api_version" ]] ||
    fail 'The installed Keycloak CRD does not serve v2beta1 or v2alpha1'
  db_name="${KEYCLOAK_NAME}-postgres"
  apply_postgres_resources

  apply_manifest <<EOF
apiVersion: k8s.keycloak.org/${keycloak_api_version}
kind: Keycloak
metadata:
  name: ${KEYCLOAK_NAME}
  namespace: ${NAMESPACE}
  labels:
    app.kubernetes.io/managed-by: maas-portal-e2e
spec:
  instances: 1
  db:
    vendor: postgres
    host: ${db_name}
    usernameSecret:
      name: ${db_name}-credentials
      key: username
    passwordSecret:
      name: ${db_name}-credentials
      key: password
  ingress:
    enabled: false
  hostname:
    hostname: ${hostname}
    strict: false
  proxy:
    headers: xforwarded
  http:
    httpEnabled: true
EOF

  apply_manifest <<EOF
apiVersion: route.openshift.io/v1
kind: Route
metadata:
  name: ${KEYCLOAK_NAME}
  namespace: ${NAMESPACE}
  labels:
    app.kubernetes.io/managed-by: maas-portal-e2e
spec:
  host: ${hostname}
  port:
    targetPort: 8080
  to:
    kind: Service
    name: ${KEYCLOAK_NAME}-service
  tls:
    termination: edge
    insecureEdgeTerminationPolicy: Redirect
EOF

  oc wait --for=condition=Ready "keycloak/${KEYCLOAK_NAME}" \
    -n "$NAMESPACE" --timeout=10m >/dev/null
  KEYCLOAK_BASE_URL="https://${hostname}"
}

keycloak_admin_token() {
  local base_url="$1" username password
  username="$(oc get secret "${KEYCLOAK_NAME}-initial-admin" -n "$NAMESPACE" \
    -o jsonpath='{.data.username}' | base64 -d)"
  password="$(oc get secret "${KEYCLOAK_NAME}-initial-admin" -n "$NAMESPACE" \
    -o jsonpath='{.data.password}' | base64 -d)"
  curl --fail --silent --show-error ${CURL_TLS_ARGS[@]+"${CURL_TLS_ARGS[@]}"} \
    --connect-timeout 10 --max-time 60 \
    -X POST "${base_url}/realms/master/protocol/openid-connect/token" \
    -H 'Content-Type: application/x-www-form-urlencoded' \
    --data-urlencode grant_type=password \
    --data-urlencode client_id=admin-cli \
    --data-urlencode "username=${username}" \
    --data-urlencode "password=${password}" | jq -r '.access_token'
}

render_realm() {
  local portal="$1" admin_password="$2" user_password="$3" client_secret="$4"
  jq -e \
    --arg adminPass "$admin_password" \
    --arg userPass "$user_password" \
    --arg client "$CLIENT_ID" \
    --arg clientSecret "$client_secret" \
    --arg redirect "${portal}/oauth2/callback" \
    --arg origin "$portal" \
    --arg extraGroup "portal-e2e-users" '
      .accessTokenLifespan = 600 |
      .users |= map(
        . as $user |
        .email = (.username + "@portal-e2e.test") | .emailVerified = true |
        .credentials |= map(
          if .type == "password" then
            .value = (if $user.username == "grid_admin" then $adminPass else $userPass end)
          else . end
        )
      ) |
      .clients |= map(if .clientId == "test-client" then
        .redirectUris = [$redirect] | .webOrigins = [$origin]
      else . end) |
      if .realm == "tenant-a" then
        .groups += [
          {name:"ai-grid-users"},
          {name:$extraGroup}
        ] |
        .users |= map(
          if .username == "grid_admin" then
            .groups += ["ai-grid-users", $extraGroup]
          elif .username == "grid_non_admin" then
            .groups = [$extraGroup]
          else . end
        ) |
        .clients += [(.clients[] | select(.clientId == "test-client") |
          del(.id) | .clientId = $client | .publicClient = false |
          .secret = $clientSecret | .redirectUris = [$redirect] |
          .webOrigins = [$origin])]
      else . end
    ' "${REALMS_DIR}/tenant-a-realm.json"
}

configure_realm() {
  local base_url="$1" token portal admin_password user_password client_secret
  token="$(keycloak_admin_token "$base_url")"
  [[ -n "$token" && "$token" != null ]] ||
    fail 'Could not obtain the local Keycloak admin token'
  portal="$(portal_origin)"
  admin_password="${MAAS_PORTAL_ADMIN_USER_PASSWORD:?MAAS_PORTAL_ADMIN_USER_PASSWORD is required}"
  user_password="${MAAS_PORTAL_USER_PASSWORD:?MAAS_PORTAL_USER_PASSWORD is required}"
  client_secret="$(openssl rand -hex 24)"

  render_realm "$portal" "$admin_password" "$user_password" "$client_secret" |
    curl --fail --silent --show-error ${CURL_TLS_ARGS[@]+"${CURL_TLS_ARGS[@]}"} \
      --connect-timeout 10 --max-time 60 -X POST \
      "${base_url}/admin/realms" \
      -H "Authorization: Bearer ${token}" \
      -H 'Content-Type: application/json' --data-binary @- >/dev/null

  oc create secret generic "$CLIENT_SECRET_NAME" -n "$(tenant_workload_namespace)" \
    --from-literal=clientSecret="$client_secret" \
    --dry-run=client -o yaml | oc apply -f - >/dev/null
}

tenant_oidc_json() {
  jq -cnS \
    --arg issuer "$1" \
    --arg client "$2" \
    --arg secret "$CLIENT_SECRET_NAME" \
    '{
      issuerUrl:$issuer,
      clientId:$client,
      audience:"maas-api",
      accessTokenPurposeClaim:"token_use",
      accessTokenPurpose:"access",
      clientSecretRef:{name:$secret,key:"clientSecret"}
    }'
}

configure_default_tenant() {
  local issuer_url="$1" client_id="$2"
  oc patch aitenant "$TENANT_NAME" -n "$TENANT_NAMESPACE" --type=merge \
    -p "$(jq -n --argjson oidc "$(tenant_oidc_json "$issuer_url" "$client_id")" \
      '{spec:{oidc:$oidc}}')" >/dev/null
}

wait_for_portal() {
  local url route_json redirect_url effective_url response_code proxy_json proxy_namespace proxy_issuer route_found route_namespace
  url="$(portal_origin)/maas-portal/"
  proxy_namespace=''
  for _ in {1..60}; do
    proxy_namespace="$(oc get deployments -A -o json | jq -r \
      --arg name "$AUTH_PROXY_NAME" \
      '[.items[] | select(.metadata.name == $name) | .metadata.namespace] | first // empty')"
    [[ -n "$proxy_namespace" ]] && break
    sleep 2
  done
  [[ -n "$proxy_namespace" ]] ||
    fail "The shared Portal auth proxy deployment/$AUTH_PROXY_NAME was not created"
  oc rollout status "deployment/${AUTH_PROXY_NAME}" -n "$proxy_namespace" \
    --timeout=5m >/dev/null

  route_found=false
  route_namespace=''
  for _ in {1..60}; do
    if [[ -z "$route_namespace" ]]; then
      route_namespace="$(oc get httproutes -A -o json | jq -r \
        --arg gateway "$GATEWAY_NAME" \
        --arg namespace "$GATEWAY_NAMESPACE" \
        '[.items[] |
          . as $route |
          select(.metadata.name == "maas-consumer-portal" and
            any(.spec.parentRefs[]?;
              .name == $gateway and
              ((.namespace // $route.metadata.namespace) == $namespace))) |
          .metadata.namespace] | first // empty')"
    fi
    if [[ -n "$route_namespace" ]]; then
      route_json="$(oc get httproute maas-consumer-portal -n "$route_namespace" -o json 2>/dev/null)" || route_json=''
    else
      route_json=''
    fi
    if [[ -n "$route_json" ]] && jq -e \
      --arg gateway "$GATEWAY_NAME" \
      --arg namespace "$GATEWAY_NAMESPACE" \
      '[. |
        . as $route |
        select(.metadata.name == "maas-consumer-portal" and
          any(.spec.parentRefs[]?;
            .name == $gateway and
            ((.namespace // $route.metadata.namespace) == $namespace))) |
        .spec.rules[]?.matches[]?.path.value |
        select(startswith("/maas-portal"))] | length > 0' \
      <<<"$route_json" >/dev/null; then
      route_found=true
      response_code="$(curl --silent --insecure --location --max-redirs 5 \
        --connect-timeout 5 --max-time 10 \
        -o /dev/null -w '%{http_code} %{redirect_url} %{url_effective}' "$url" || true)"
      redirect_url="$(awk '{print $2}' <<<"$response_code")"
      effective_url="$(awk '{print $3}' <<<"$response_code")"
      if [[ "$redirect_url" == "${1}/realms/${REALM}/"* ]] ||
        [[ "$effective_url" == "${1}/realms/${REALM}/"* ]]; then
        return 0
      fi
    fi
    sleep 2
  done
  [[ "$route_found" == true ]] ||
    fail "HTTPRoute/maas-consumer-portal does not attach /maas-portal to Gateway ${GATEWAY_NAMESPACE}/${GATEWAY_NAME}"
  proxy_json="$(oc get deployment "$AUTH_PROXY_NAME" -n "$proxy_namespace" -o json)"
  proxy_issuer="$(jq -r '
    [.spec.template.spec.containers[]?.args[]? |
      select(startswith("--oidc-issuer-url=")) |
      sub("^--oidc-issuer-url="; "")] | first // empty
  ' <<<"$proxy_json")"
  fail "The Portal did not redirect to the temporary Keycloak at $url (HTTP response: '${response_code:-none}'). Auth proxy ${proxy_namespace}/${AUTH_PROXY_NAME} reports issuer '${proxy_issuer:-<unset>}', expected '${1}/realms/${REALM}'. Check ai-gateway-controller reconciliation and the proxy rollout."
}

cleanup() {
  local cleanup_failed=0 client_secret_name workload_namespace namespace namespace_created db_name
  if [[ -f "$STATE_FILE" ]]; then
    jq -e '
      (.namespace | (type == "string" and length > 0)) and
      (.namespaceCreated == null or (.namespaceCreated | type == "boolean")) and
      (.tenantName | (type == "string" and length > 0)) and
      (.tenantNamespace | (type == "string" and length > 0)) and
      (.workloadNamespace | (type == "string" and length > 0)) and
      (.keycloakName | (type == "string" and length > 0)) and
      (.clientSecretName | (type == "string" and length > 0)) and
      (.originalOidc | type == "string")
    ' "$STATE_FILE" >/dev/null ||
      fail "Cleanup state is invalid; preserving it for recovery: $STATE_FILE"
    namespace="$(jq -r '.namespace' "$STATE_FILE")"
    # `//` treats false as missing; preserve false for pre-created namespaces.
    namespace_created="$(jq -r 'if .namespaceCreated == null then true else .namespaceCreated end' "$STATE_FILE")"
    TENANT_NAME="$(jq -r '.tenantName' "$STATE_FILE")"
    TENANT_NAMESPACE="$(jq -r '.tenantNamespace' "$STATE_FILE")"
    workload_namespace="$(jq -r '.workloadNamespace' "$STATE_FILE")"
    KEYCLOAK_NAME="$(jq -r '.keycloakName' "$STATE_FILE")"
    client_secret_name="$(jq -r '.clientSecretName' "$STATE_FILE")"
    # If restoring OIDC fails, retain the issuer, Secret, and state for retry.
    restore_tenant || fail "Could not restore AITenant OIDC; recovery state remains in $STATE_FILE"
    oc delete secret "$client_secret_name" \
      -n "$workload_namespace" \
      --ignore-not-found >/dev/null || cleanup_failed=1
    if [[ "$namespace_created" == true ]]; then
      oc delete namespace "$namespace" \
        --ignore-not-found --wait=true >/dev/null || cleanup_failed=1
    else
      db_name="${KEYCLOAK_NAME}-postgres"
      oc delete route "$KEYCLOAK_NAME" -n "$namespace" \
        --ignore-not-found >/dev/null || cleanup_failed=1
      if oc delete keycloak "$KEYCLOAK_NAME" -n "$namespace" \
        --ignore-not-found --wait=true --timeout=5m >/dev/null; then
        oc delete service "$db_name" -n "$namespace" \
          --ignore-not-found >/dev/null || cleanup_failed=1
        oc delete deployment "$db_name" -n "$namespace" \
          --ignore-not-found --wait=true >/dev/null || cleanup_failed=1
        oc delete secret "${db_name}-credentials" -n "$namespace" \
          --ignore-not-found >/dev/null || cleanup_failed=1
      else
        cleanup_failed=1
      fi
    fi
    if (( ! cleanup_failed )); then
      rm -f "$STATE_FILE"
    fi
  elif [[ "$NAMESPACE_CREATED" == true ]]; then
    oc delete namespace "$NAMESPACE" --ignore-not-found --wait=true >/dev/null || cleanup_failed=1
  fi
  if (( cleanup_failed )); then
    fail 'One or more shared-environment resources failed to restore or delete'
  fi
}

check_shared_prerequisites() {
  oc wait --for=condition=Programmed "gateway/${GATEWAY_NAME}" \
    -n "$GATEWAY_NAMESPACE" --timeout=5m >/dev/null
  # Ensure mode reads the Portal URL from the AITenant instead of a Route.
  if [[ "$MODE" != ensure ]]; then
    [[ -n "$(gateway_route_host)" ]] || fail "Route ${GATEWAY_NAMESPACE}/${GATEWAY_ROUTE_NAME} has no hostname"
  fi
  oc wait --for=condition=Ready "aitenant/${TENANT_NAME}" \
    -n "$TENANT_NAMESPACE" --timeout=5m >/dev/null
  APPLICATIONS_NAMESPACE="$(applications_namespace)"
  [[ -n "$APPLICATIONS_NAMESPACE" ]] ||
    fail 'Could not resolve the dashboard applications namespace'
  oc get service maas-portal -n "$APPLICATIONS_NAMESPACE" >/dev/null
}

# --- ensure mode ---------------------------------------------------------------
# Ensure mode keeps one Keycloak per cluster and points the default AITenant at
# it. It creates what is missing and updates what it owns; it never deletes and
# never restores the tenant. Secrets holding generated values are made with
# `oc create`, so a second ensure run started at the same time fails at the API
# server instead of overwriting them.

resource_exists() {
  local found
  found="$(oc get "$1" "$2" -n "$3" --ignore-not-found -o name)" ||
    fail "Could not read $1 $3/$2"
  [[ -n "$found" ]]
}

secret_value() {
  oc get secret "$2" -n "$1" -o json | jq -r --arg key "$3" '.data[$key] // empty' | base64 -d
}

# Fail unless the AITenant JSON $2 names no issuer or the ensure-mode issuer $1.
check_issuer_is_ours() {
  local own_issuer="$1" current_issuer
  current_issuer="$(jq -r '.spec.oidc.issuerUrl // empty' <<<"$2")"
  # Keep this prefix aligned with keycloakNamePrefix in maas-portal-e2e.ts.
  if [[ "$current_issuer" == https://maas-e2e-kc-* ]]; then
    fail "AITenant ${TENANT_NAMESPACE}/${TENANT_NAME} uses a temporary MaaS Portal E2E issuer (${current_issuer}); a switch-mode run may be active or need recovery"
  fi
  if [[ -n "$current_issuer" && "$current_issuer" != "$own_issuer" ]]; then
    fail "AITenant ${TENANT_NAMESPACE}/${TENANT_NAME} uses issuer ${current_issuer}, not ${own_issuer}; ensure mode does not replace another issuer"
  fi
}

ensure_fail_if_foreign_issuer() {
  local tenant_json
  tenant_json="$(oc get aitenant "$TENANT_NAME" -n "$TENANT_NAMESPACE" -o json)" ||
    fail "Could not read AITenant ${TENANT_NAMESPACE}/${TENANT_NAME}"
  check_issuer_is_ours "$1" "$tenant_json"
}

# Abort on an empty credential; stderr shows only the variable name.
require_ensure_inputs() {
  local variable
  for variable in "${ENSURE_CREDENTIAL_VARIABLES[@]}"; do
    [[ -n "${!variable:-}" ]] ||
      fail "${variable} is required in ensure mode (MAAS_PORTAL_KEYCLOAK in CY_TEST_CONFIG; see scripts/maas-portal-keycloak-ensure.ts)"
  done
}

validate_ensure_namespace_name() {
  [[ "$NAMESPACE" =~ ^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$ ]] ||
    fail "Invalid Keycloak namespace name: $NAMESPACE"
  # The dashboard e2e pipeline deletes every namespace whose name ends in a
  # hyphen and five or more digits.
  if [[ "$NAMESPACE" =~ -[0-9]{5,}$ ]]; then
    fail "Keycloak namespace $NAMESPACE ends in a hyphen and five or more digits; the dashboard e2e pipeline deletes such namespaces"
  fi
}

# Read-only guard: abort if Keycloak $NAMESPACE/$KEYCLOAK_NAME is present but
# lacks the annotation ensure mode applies to its own Keycloak, for instance one
# created manually via SK. Ensure mode will not modify it.
ensure_fail_if_foreign_keycloak() {
  local keycloak_json owner
  oc get crd keycloaks.k8s.keycloak.org >/dev/null 2>&1 ||
    fail 'The Keycloak Operator CRD keycloaks.k8s.keycloak.org is not installed'
  keycloak_json="$(oc get keycloak "$KEYCLOAK_NAME" -n "$NAMESPACE" --ignore-not-found -o json)" ||
    fail "Could not read Keycloak ${NAMESPACE}/${KEYCLOAK_NAME}"
  [[ -n "$keycloak_json" ]] || return 0
  owner="$(jq -r --arg key "$ENSURE_OWNER_ANNOTATION" '.metadata.annotations[$key] // empty' <<<"$keycloak_json")"
  [[ "$owner" == ensure ]] ||
    fail "Keycloak ${NAMESPACE}/${KEYCLOAK_NAME} exists without the annotation ${ENSURE_OWNER_ANNOTATION}: ensure, so ensure mode did not create it and does not change it. Remove it by hand, or set MAAS_PORTAL_E2E_KEYCLOAK_NAMESPACE to another namespace."
}

ensure_keycloak_namespace() {
  local phase
  phase="$(oc get namespace "$NAMESPACE" -o json 2>/dev/null | jq -r '.status.phase // empty')" ||
    fail "Keycloak namespace $NAMESPACE does not exist or is not accessible"
  [[ "$phase" == Active ]] ||
    fail "Keycloak namespace $NAMESPACE is not Active (phase: ${phase:-unknown})"
}

# Write each PEM certificate of file $1 to its own file named $2<n>.pem.
split_certificates() {
  awk -v prefix="$2" '
    /-----BEGIN CERTIFICATE-----/ { count++; file = prefix count ".pem" }
    file != "" { print > file }
    /-----END CERTIFICATE-----/ { close(file); file = "" }
  ' "$1"
}

# Print the SHA-256 fingerprint of every certificate in PEM file $1.
certificate_fingerprints() {
  local directory cert
  directory="$(mktemp -d "${WORK_DIR}/split.XXXXXX")"
  split_certificates "$1" "${directory}/cert-"
  for cert in "$directory"/cert-*.pem; do
    [[ -e "$cert" ]] || continue
    openssl x509 -in "$cert" -noout -fingerprint -sha256
  done
}

# Trust the default ingress certificate without turning off TLS verification.
# With the operator-generated ingress CA, default-ingress-cert holds the wildcard
# certificate and a self-signed CA (subject equals issuer, CA:TRUE); curl then
# gets the bundle with --cacert. With a publicly signed ingress certificate it
# holds no self-signed CA, and curl uses the system trust store. An empty or
# unreadable ConfigMap fails in both cases.
prepare_ingress_trust() {
  local bundle cert subject issuer constraints
  bundle="$(oc get configmap default-ingress-cert -n openshift-config-managed -o json |
    jq -r '.data["ca-bundle.crt"] // empty')" ||
    fail 'Could not read ConfigMap openshift-config-managed/default-ingress-cert'
  [[ "$bundle" == *'-----BEGIN CERTIFICATE-----'* ]] ||
    fail 'ConfigMap openshift-config-managed/default-ingress-cert has no certificate in ca-bundle.crt'
  printf '%s\n' "$bundle" >"${WORK_DIR}/ingress-ca-bundle.crt"
  split_certificates "${WORK_DIR}/ingress-ca-bundle.crt" "${WORK_DIR}/ingress-cert-"
  INGRESS_CA_FILES=()
  for cert in "${WORK_DIR}"/ingress-cert-*.pem; do
    subject="$(openssl x509 -in "$cert" -noout -subject -nameopt RFC2253)" ||
      fail 'ConfigMap openshift-config-managed/default-ingress-cert holds a certificate openssl cannot read'
    issuer="$(openssl x509 -in "$cert" -noout -issuer -nameopt RFC2253)"
    constraints="$(openssl x509 -in "$cert" -noout -ext basicConstraints 2>"${WORK_DIR}/openssl-ext.err")" ||
      fail "This openssl ($(openssl version)) cannot read certificate extensions (openssl x509 -ext: $(head -n 1 "${WORK_DIR}/openssl-ext.err")), so ensure mode cannot tell a self-signed ingress CA apart"
    if [[ "${subject#subject=}" == "${issuer#issuer=}" && "$constraints" == *CA:TRUE* ]]; then
      INGRESS_CA_FILES+=("$cert")
    fi
  done
  if ((${#INGRESS_CA_FILES[@]} > 0)); then
    CURL_TLS_ARGS=(--cacert "${WORK_DIR}/ingress-ca-bundle.crt")
  else
    CURL_TLS_ARGS=()
  fi
}

authorino_trust_fail() {
  fail "$1. On a cluster with a private ingress CA, Authorino then cannot verify the Keycloak issuer and the MaaS Gateway answers HTTP 401. Configure Authorino to trust the ingress CA as ods-ci does (RHAI-155099). Nothing was changed."
}

# Authorino validates the Gateway's tokens and fetches the issuer's OIDC
# configuration itself, trusting only CA files in its container. Go reads CA
# files from the directories in SSL_CERT_DIR, or from /etc/ssl/certs and
# /etc/pki/tls/certs when it is unset (crypto/x509 root_unix.go and
# root_linux.go). So with a private ingress CA, an Authorino resource must mount
# odh-trusted-ca-bundle in one of those directories, as ods-ci sets it up
# (RHAI-155099). Read only; it runs before any change.
check_authorino_trusts_ingress_ca() {
  local authorino_json cert_dirs
  ((${#INGRESS_CA_FILES[@]} > 0)) || return 0
  authorino_json="$(oc get authorinos.operator.authorino.kuadrant.io -A -o json 2>/dev/null |
    jq -c '[.items[]?] | (map(select(.metadata.name == "authorino")) + .) | first // empty')" ||
    authorino_json=''
  [[ -n "$authorino_json" ]] || authorino_trust_fail 'No Authorino resource was found'
  AUTHORINO_NAMESPACE="$(jq -r '.metadata.namespace' <<<"$authorino_json")"
  AUTHORINO_NAME="$(jq -r '.metadata.name' <<<"$authorino_json")"
  cert_dirs="$(oc get deployment "$AUTHORINO_NAME" -n "$AUTHORINO_NAMESPACE" --ignore-not-found -o json |
    jq -r '[.spec.template.spec.containers[]?.env[]? | select(.name == "SSL_CERT_DIR") | .value] | first // empty')"
  cert_dirs="${cert_dirs:-/etc/ssl/certs:/etc/pki/tls/certs}"
  jq -e --arg dirs "$cert_dirs" '
    ($dirs | split(":") | map(rtrimstr("/")) | map(select(. != ""))) as $dirs |
    any(.spec.volumes.items[]?;
      any(.configMaps[]?; . == "odh-trusted-ca-bundle") and
      ((.mountPath | rtrimstr("/")) as $path | $dirs | index($path) != null))
  ' <<<"$authorino_json" >/dev/null ||
    authorino_trust_fail "Authorino ${AUTHORINO_NAMESPACE}/${AUTHORINO_NAME} does not mount ConfigMap odh-trusted-ca-bundle in a directory it reads CA certificates from (${cert_dirs})"
}

# The sclorg image keeps PGDATA in the userdata subdirectory of the mount
# (postgresql-container 1a57f08e04, 15/root/usr/share/container-scripts/postgresql/common.sh:267
# with HOME=/var/lib/pgsql from 15/Dockerfile.c9s:15) and moves files only when
# PG_VERSION is at the mount root (common.sh:270-276). A lost+found directory on
# a new volume therefore needs no subPath.
ensure_postgres_storage() {
  local db_name default_class db_password
  db_name="${KEYCLOAK_NAME}-postgres"
  if ! resource_exists secret "${db_name}-credentials" "$NAMESPACE"; then
    if resource_exists persistentvolumeclaim "${db_name}-data" "$NAMESPACE"; then
      fail "PersistentVolumeClaim ${NAMESPACE}/${db_name}-data exists but its credentials Secret ${NAMESPACE}/${db_name}-credentials does not; ensure mode does not create a new database password for an existing claim and does not delete the claim"
    fi
    db_password="$(random_password)" ||
      fail "openssl rand produced no password for Secret ${NAMESPACE}/${db_name}-credentials"
    printf '%s' "$db_password" >"${WORK_DIR}/database-password"
    oc create secret generic "${db_name}-credentials" -n "$NAMESPACE" \
      --from-literal=username=keycloak \
      --from-file=password="${WORK_DIR}/database-password" >/dev/null
    record_change "created Secret ${NAMESPACE}/${db_name}-credentials"
  fi
  if ! resource_exists persistentvolumeclaim "${db_name}-data" "$NAMESPACE"; then
    default_class="$(oc get storageclass -o json | jq -r '
      [.items[] |
        select(.metadata.annotations["storageclass.kubernetes.io/is-default-class"] == "true") |
        .metadata.name] | first // empty')"
    [[ -n "$default_class" ]] ||
      fail "The cluster has no default StorageClass for PersistentVolumeClaim ${NAMESPACE}/${db_name}-data"
    oc create -f - >/dev/null <<EOF
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: ${db_name}-data
  namespace: ${NAMESPACE}
  labels:
    app.kubernetes.io/managed-by: maas-portal-e2e
spec:
  accessModes:
    - ReadWriteOnce
  resources:
    requests:
      storage: ${ENSURE_POSTGRES_STORAGE}
EOF
    record_change "created PersistentVolumeClaim ${NAMESPACE}/${db_name}-data"
  fi
}

# Write the client secret and the two named users' passwords to private files
# in WORK_DIR, so curl and oc read them from a file and never from a command line.
# printf is a shell builtin and starts no process.
write_ensure_credential_files() {
  # curl reads name@file from --data-urlencode only when the argument holds no "=".
  [[ "$WORK_DIR" != *=* ]] ||
    fail "The temporary directory ${WORK_DIR} contains '='; set TMPDIR to a path without it"
  printf '%s' "$MAAS_PORTAL_KEYCLOAK_CLIENT_SECRET" >"${WORK_DIR}/client-secret"
  printf '%s' "$MAAS_PORTAL_ADMIN_USER_PASSWORD" >"${WORK_DIR}/admin-password"
  printf '%s' "$MAAS_PORTAL_USER_PASSWORD" >"${WORK_DIR}/user-password"
}

# Print realm file $1 with the test credentials: the user named by
# MAAS_PORTAL_ADMIN_USER_USERNAME gets MAAS_PORTAL_ADMIN_USER_PASSWORD, the user
# named by MAAS_PORTAL_USER_USERNAME gets MAAS_PORTAL_USER_PASSWORD, every other
# user MAAS_PORTAL_KEYCLOAK_OTHER_USERS_PASSWORD. The maas-consumer-portal client
# gets MAAS_PORTAL_KEYCLOAK_CLIENT_SECRET, and the Portal callback as its only
# redirect URI and the Portal origin as its only web origin
# (models-as-a-service docs/content/advanced-administration/external-oidc.md:39).
# The realm's accessTokenLifespan becomes 600 seconds, as setup mode's
# render_realm sets it (this file, :464): the tenant leaves
# spec.oidc.refreshInterval at its default of 4m, and external-oidc.md:40 says
# that interval must be shorter than the identity provider's access token
# lifetime (the pinned tenant-a realm has 60 seconds).
# Nothing else changes. jq reads the values from its environment ($ENV).
render_test_realm() {
  jq -e \
    --arg client "$CLIENT_ID" \
    --arg redirect "${ENSURE_PORTAL_ORIGIN}/oauth2/callback" \
    --arg origin "$ENSURE_PORTAL_ORIGIN" '
    def password($username):
      if $username == $ENV.MAAS_PORTAL_ADMIN_USER_USERNAME then $ENV.MAAS_PORTAL_ADMIN_USER_PASSWORD
      elif $username == $ENV.MAAS_PORTAL_USER_USERNAME then $ENV.MAAS_PORTAL_USER_PASSWORD
      else $ENV.MAAS_PORTAL_KEYCLOAK_OTHER_USERS_PASSWORD end;
    if any(.clients[]?; .clientId == $client) | not then
      error("the realm has no client \($client)")
    else . end |
    .accessTokenLifespan = 600 |
    .users |= map(
      .username as $username |
      .credentials |= map(if .type == "password" then .value = password($username) else . end)
    ) |
    .clients |= map(
      if .clientId == $client then
        .secret = $ENV.MAAS_PORTAL_KEYCLOAK_CLIENT_SECRET |
        .redirectUris = [$redirect] |
        .webOrigins = [$origin]
      else . end
    )' "$1"
}

# Write the manifest of ConfigMap keycloak-test-realms (AP:49-66) with both
# rendered realms to file $1. Read only; it runs before any cluster change.
write_test_realms_configmap() {
  local realm_file
  jq -e '
    [.users[]?.username] as $names |
    ($names | index($ENV.MAAS_PORTAL_ADMIN_USER_USERNAME)) != null and
    ($names | index($ENV.MAAS_PORTAL_USER_USERNAME)) != null
  ' "${TEST_REALMS_DIR}/tenant-a-realm.json" >/dev/null ||
    fail "MAAS_PORTAL_ADMIN_USER_USERNAME and MAAS_PORTAL_USER_USERNAME must name users of realm tenant-a in realms/test-realms/tenant-a-realm.json"
  {
    cat <<EOF
apiVersion: v1
kind: ConfigMap
metadata:
  name: ${ENSURE_REALMS_CONFIGMAP}
  namespace: ${NAMESPACE}
  labels:
    app: keycloak
    purpose: test-realms
data:
EOF
    for realm_file in tenant-a-realm.json tenant-b-realm.json; do
      printf '  %s: |\n' "$realm_file"
      render_test_realm "${TEST_REALMS_DIR}/${realm_file}" >"${WORK_DIR}/${realm_file}" ||
        fail "Could not render realms/test-realms/${realm_file}"
      sed 's/^/    /' "${WORK_DIR}/${realm_file}"
    done
  } >"$1"
}

# Apply the realm ConfigMap and the Keycloak CR, and restart Keycloak only when
# the ConfigMap changed and the CR did not. Keycloak imports a realm from
# /opt/keycloak/data/import only when that realm does not exist yet.
ensure_keycloak() {
  local db_name hostname configmap_changed=false keycloak_changed=false
  db_name="${KEYCLOAK_NAME}-postgres"
  hostname="$(ensure_keycloak_hostname)" || exit 1
  apply_postgres_resources

  # AP:52-66. The ConfigMap is applied first, so the pod can mount it.
  apply_manifest <"${WORK_DIR}/test-realms-configmap.yaml"
  [[ "$LAST_APPLY_OUTPUT" == *' unchanged' ]] || configmap_changed=true

  # SK:176-197 with the db block (PostgreSQL), the ownership annotation and
  # AP:81-115's podTemplate. No ingress field: the operator then creates its
  # default Ingress for spec.hostname, which OpenShift serves as an edge Route
  # on the router.
  apply_manifest <<EOF
apiVersion: k8s.keycloak.org/v2alpha1
kind: Keycloak
metadata:
  name: ${KEYCLOAK_NAME}
  namespace: ${NAMESPACE}
  labels:
    app: keycloak
    purpose: maas-oidc
  annotations:
    ${ENSURE_OWNER_ANNOTATION}: ensure
spec:
  instances: 1
  db:
    vendor: postgres
    host: ${db_name}
    usernameSecret:
      name: ${db_name}-credentials
      key: username
    passwordSecret:
      name: ${db_name}-credentials
      key: password
  hostname:
    hostname: ${hostname}
    strict: false
  proxy:
    headers: xforwarded
  http:
    httpEnabled: true
  unsupported:
    podTemplate:
      spec:
        containers:
          - name: keycloak
            args:
              - --verbose
              - start
              - --import-realm
            volumeMounts:
              - name: test-realms
                mountPath: /opt/keycloak/data/import
        volumes:
          - name: test-realms
            configMap:
              name: ${ENSURE_REALMS_CONFIGMAP}
EOF
  [[ "$LAST_APPLY_OUTPUT" == *' unchanged' ]] || keycloak_changed=true

  # A created or changed CR already makes the operator roll the pod. AP:123
  # restarts on every run; ensure mode restarts only for a ConfigMap change, so
  # a rerun changes nothing.
  if [[ "$configmap_changed" == true && "$keycloak_changed" == false ]]; then
    oc rollout restart statefulset "$KEYCLOAK_NAME" -n "$NAMESPACE" >/dev/null
    record_change "restarted StatefulSet ${NAMESPACE}/${KEYCLOAK_NAME}"
  fi
  # The operator creates the StatefulSet before the CR is Ready, so rollout
  # status below finds it after a create.
  oc wait --for=condition=Ready "keycloak/${KEYCLOAK_NAME}" \
    -n "$NAMESPACE" --timeout=10m >/dev/null
  if [[ "$configmap_changed" == true || "$keycloak_changed" == true ]]; then
    # AP:128.
    oc rollout status statefulset "$KEYCLOAK_NAME" -n "$NAMESPACE" --timeout=300s >/dev/null
  fi
  KEYCLOAK_BASE_URL="https://${hostname}"
}

# Print the HTTP status of a password grant for user $1 with the password in
# file $2 at client maas-consumer-portal; the response body goes to file $3.
keycloak_password_grant() {
  curl --silent --show-error ${CURL_TLS_ARGS[@]+"${CURL_TLS_ARGS[@]}"} \
    --connect-timeout 10 --max-time 60 -o "$3" -w '%{http_code}' \
    -X POST "${KEYCLOAK_BASE_URL}/realms/${REALM}/protocol/openid-connect/token" \
    -H 'Content-Type: application/x-www-form-urlencoded' \
    --data-urlencode grant_type=password \
    --data-urlencode "client_id=${CLIENT_ID}" \
    --data-urlencode "client_secret@${WORK_DIR}/client-secret" \
    --data-urlencode "username=$1" \
    --data-urlencode "password@$2"
}

# Get a token for user $2 (its role $1 in messages) with the password in file
# $3, into file $4. Keycloak answers a wrong password with error invalid_grant:
# HTTP 400 at tag 26.6.0 and HTTP 401 at tag 26.5.0 (keycloak/keycloak,
# services/src/main/java/org/keycloak/authentication/authenticators/directgrant/ValidatePassword.java,
# 26.6.0:54 and 26.5.0:53), so both codes are read as invalid_grant.
keycloak_token() {
  local role="$1" username="$2" password_file="$3" output="$4" code error
  code="$(keycloak_password_grant "$username" "$password_file" "$output")" ||
    fail "The token request for the ${role} user in realm ${REALM} got no HTTP answer"
  [[ "$code" == 200 ]] && return 0
  error="$(jq -r '.error // empty' "$output" 2>/dev/null || true)"
  if [[ ("$code" == 400 || "$code" == 401) && "$error" == invalid_grant ]]; then
    fail "Keycloak refused the ${role} user's password in realm ${REALM} (invalid_grant): the realm's passwords differ from the test configuration (MAAS_PORTAL_KEYCLOAK in CY_TEST_CONFIG). The realm import only creates realms; Keycloak skips a realm that already exists, so ensure mode does not change passwords. Delete realm ${REALM} by hand and restart StatefulSet ${NAMESPACE}/${KEYCLOAK_NAME}, or delete Keycloak ${NAMESPACE}/${KEYCLOAK_NAME} together with Deployment ${NAMESPACE}/${KEYCLOAK_NAME}-postgres and PersistentVolumeClaim ${NAMESPACE}/${KEYCLOAK_NAME}-postgres-data, then run ensure again. Deleting the Keycloak alone keeps the realm in PostgreSQL."
  fi
  fail "The token request for the ${role} user in realm ${REALM} returned HTTP ${code} (error: ${error:-none})"
}

# One token request per named user before the tenant changes, so passwords that
# differ from the test configuration fail the run first. These requests are
# also the TLS-verified readiness check of the realm (AP:154-182 polls with
# curl -sk instead).
ensure_realm_passwords() {
  keycloak_token admin "$MAAS_PORTAL_ADMIN_USER_USERNAME" "${WORK_DIR}/admin-password" "${WORK_DIR}/admin-token.json"
  keycloak_token regular "$MAAS_PORTAL_USER_USERNAME" "${WORK_DIR}/user-password" "${WORK_DIR}/user-token.json"
}

# The tenant client Secret holds the client secret from the test configuration.
ensure_tenant_client_secret() {
  local workload_namespace
  workload_namespace="$(tenant_workload_namespace)"
  [[ -n "$workload_namespace" ]] || fail 'The default MaaS AITenant has no tenant namespace'
  if ! resource_exists secret "$CLIENT_SECRET_NAME" "$workload_namespace"; then
    oc create secret generic "$CLIENT_SECRET_NAME" -n "$workload_namespace" \
      --from-file=clientSecret="${WORK_DIR}/client-secret" >/dev/null
    record_change "created Secret ${workload_namespace}/${CLIENT_SECRET_NAME}"
  elif [[ "$(secret_value "$workload_namespace" "$CLIENT_SECRET_NAME" clientSecret)" != "$MAAS_PORTAL_KEYCLOAK_CLIENT_SECRET" ]]; then
    jq -n '{data:{clientSecret:($ENV.MAAS_PORTAL_KEYCLOAK_CLIENT_SECRET | @base64)}}' \
      >"${WORK_DIR}/client-secret-patch.json"
    oc patch secret "$CLIENT_SECRET_NAME" -n "$workload_namespace" --type=merge \
      --patch-file="${WORK_DIR}/client-secret-patch.json" >/dev/null
    record_change "set clientSecret in Secret ${workload_namespace}/${CLIENT_SECRET_NAME}"
  fi
}

# Print the files of the ingress CAs whose fingerprint is missing from PEM file $1.
missing_ingress_cas() {
  local present cert
  present="$(certificate_fingerprints "$1")"
  for cert in ${INGRESS_CA_FILES[@]+"${INGRESS_CA_FILES[@]}"}; do
    if [[ "$present" != *"$(openssl x509 -in "$cert" -noout -fingerprint -sha256)"* ]]; then
      printf '%s\n' "$cert"
    fi
  done
}

# Say why ConfigMap $2/odh-trusted-ca-bundle still lacks the ingress CA: the
# DSCInitialization $1 as read now, and the ConfigMap JSON $3 (empty when the
# ConfigMap does not exist).
trusted_ca_timeout_message() {
  local dsci_name="$1" proxy_namespace="$2" configmap_json="$3" dsci_json management ca_state configmap_state
  dsci_json="$(oc get dscinitializations.dscinitialization.opendatahub.io "$dsci_name" -o json)"
  management="$(jq -r '.spec.trustedCABundle.managementState // "unset"' <<<"$dsci_json")"
  jq -r '.spec.trustedCABundle.customCABundle // empty' <<<"$dsci_json" >"${WORK_DIR}/custom-ca-bundle.crt"
  if [[ -z "$(missing_ingress_cas "${WORK_DIR}/custom-ca-bundle.crt")" ]]; then
    ca_state='holds the ingress CA'
  else
    ca_state='does not hold the ingress CA'
  fi
  if [[ -z "$configmap_json" ]]; then
    configmap_state='does not exist'
  elif jq -e '(.data // {}) | has("odh-ca-bundle.crt")' <<<"$configmap_json" >/dev/null; then
    configmap_state='has the key odh-ca-bundle.crt without the ingress CA'
  else
    configmap_state='has no key odh-ca-bundle.crt'
  fi
  printf 'ConfigMap %s/odh-trusted-ca-bundle did not receive the ingress CA within %ss. DSCInitialization %s: spec.trustedCABundle.managementState is %s, and spec.trustedCABundle.customCABundle %s. The ConfigMap %s.\n' \
    "$proxy_namespace" "$TRUSTED_CA_TIMEOUT_SECONDS" "$dsci_name" "$management" "$ca_state" "$configmap_state"
}

# The Portal auth proxy verifies the issuer with the platform's
# odh-trusted-ca-bundle ConfigMap (ai-gateway-controller rhoai-3.7 0291d3a,
# pkg/consumerportal/render.go:28-31). The operator stores the DSCI
# customCABundle in its odh-ca-bundle.crt key (opendatahub-operator main
# 7e4f722d1, api/dscinitialization/v2/dscinitialization_types.go:40-41), and
# models-as-a-service adds the ingress CA there the same way in its own e2e
# (rhoai-3.7 78a4def, test/e2e/scripts/deploy-maas-portal.sh:103-125). The
# proxy runs in the tenant's infra namespace (render.go:127, :159 and
# :289-293). The DSCI is patched only when an ingress CA is missing from
# customCABundle, and that patch also sets managementState to Managed. The
# patch carries the resourceVersion of the DSCI it read, as
# ensure_default_tenant_oidc does for the AITenant.
# Wait until ConfigMap $2/odh-trusted-ca-bundle holds every ingress CA; $1 is
# the DSCInitialization, named in the timeout message.
wait_for_trusted_ca_bundle() {
  local dsci_name="$1" namespace="$2" deadline configmap_json
  deadline=$((SECONDS + TRUSTED_CA_TIMEOUT_SECONDS))
  while :; do
    configmap_json="$(oc get configmap odh-trusted-ca-bundle -n "$namespace" --ignore-not-found -o json)" ||
      fail "Could not read ConfigMap ${namespace}/odh-trusted-ca-bundle"
    jq -r '.data["odh-ca-bundle.crt"] // empty' <<<"${configmap_json:-null}" >"${WORK_DIR}/trusted-ca-bundle.crt"
    if [[ -z "$(missing_ingress_cas "${WORK_DIR}/trusted-ca-bundle.crt")" ]]; then
      return 0
    fi
    ((SECONDS < deadline)) ||
      fail "$(trusted_ca_timeout_message "$dsci_name" "$namespace" "$configmap_json")"
    sleep 5
  done
}

ensure_trusted_ingress_ca() {
  local dsci_json dsci_name existing missing proxy_namespace cert ca_added=false
  local resource_version error newline=$'\n'
  ((${#INGRESS_CA_FILES[@]} > 0)) || return 0
  dsci_json="$(oc get dscinitializations.dscinitialization.opendatahub.io -o json | jq -c '.items[0] // empty')"
  [[ -n "$dsci_json" ]] || fail 'No DSCInitialization holds the trusted CA bundle'
  dsci_name="$(jq -r '.metadata.name' <<<"$dsci_json")"
  existing="$(jq -r '.spec.trustedCABundle.customCABundle // empty' <<<"$dsci_json")"
  printf '%s\n' "$existing" >"${WORK_DIR}/custom-ca-bundle.crt"
  missing="$(missing_ingress_cas "${WORK_DIR}/custom-ca-bundle.crt")"
  if [[ -n "$missing" ]]; then
    while IFS= read -r cert; do
      [[ -n "$cert" ]] || continue
      existing="${existing:+${existing}${newline}}$(cat "$cert")"
    done <<<"$missing"
    resource_version="$(jq -r '.metadata.resourceVersion // empty' <<<"$dsci_json")"
    [[ -n "$resource_version" ]] ||
      fail "DSCInitialization ${dsci_name} has no metadata.resourceVersion"
    if ! error="$(oc patch dscinitializations.dscinitialization.opendatahub.io "$dsci_name" --type=merge \
      -p "$(jq -n --arg version "$resource_version" --arg ca "$existing" \
        '{metadata:{resourceVersion:$version},spec:{trustedCABundle:{managementState:"Managed",customCABundle:$ca}}}')" 2>&1 >/dev/null)"; then
      if [[ "$error" == *'the object has been modified'* ]]; then
        fail "DSCInitialization ${dsci_name} changed during the run (resourceVersion ${resource_version} is no longer current); ensure mode did not patch it, and a rerun is safe"
      fi
      fail "Patching DSCInitialization ${dsci_name} failed: ${error}"
    fi
    record_change "added the ingress CA to DSCInitialization ${dsci_name} spec.trustedCABundle.customCABundle"
    ca_added=true
  fi

  proxy_namespace="$(oc get deployments -A -o json | jq -r \
    --arg name "$AUTH_PROXY_NAME" \
    '[.items[] | select(.metadata.name == $name) | .metadata.namespace] | first // empty')"
  [[ -n "$proxy_namespace" ]] ||
    fail "The shared Portal auth proxy deployment/$AUTH_PROXY_NAME does not exist"
  wait_for_trusted_ca_bundle "$dsci_name" "$proxy_namespace"

  # Go loads trusted roots once per process, so Authorino reads a new CA only
  # after a restart (odh-gitops 96bffd15b7bb,
  # charts/rhai-on-openshift-chart/README.md:916). Only a run that added the CA
  # restarts it.
  [[ "$ca_added" == true ]] || return 0
  wait_for_trusted_ca_bundle "$dsci_name" "$AUTHORINO_NAMESPACE"
  oc rollout restart "deployment/${AUTHORINO_NAME}" -n "$AUTHORINO_NAMESPACE" >/dev/null
  record_change "restarted deployment/${AUTHORINO_NAMESPACE}/${AUTHORINO_NAME} to load the ingress CA"
  oc rollout status "deployment/${AUTHORINO_NAME}" -n "$AUTHORINO_NAMESPACE" --timeout=300s >/dev/null
}

# Read the AITenant once, repeat the issuer guard on that object (a switch-mode
# run may have started since the first check), and patch it with that object's
# resourceVersion. The API server refuses a write whose resourceVersion is no
# longer current with "the object has been modified" (kubernetes 241d4f5fce,
# staging/src/k8s.io/apiserver/pkg/registry/generic/registry/store.go:269 and
# :880-881).
ensure_default_tenant_oidc() {
  local issuer_url="$1" tenant_json current desired resource_version error
  tenant_json="$(oc get aitenant "$TENANT_NAME" -n "$TENANT_NAMESPACE" -o json)" ||
    fail "Could not read AITenant ${TENANT_NAMESPACE}/${TENANT_NAME}"
  check_issuer_is_ours "$issuer_url" "$tenant_json"
  current="$(jq -cS '
    .spec.oidc // {} |
    {issuerUrl, clientId, audience, accessTokenPurposeClaim, accessTokenPurpose, clientSecretRef}' <<<"$tenant_json")"
  desired="$(tenant_oidc_json "$issuer_url" "$CLIENT_ID")"
  if [[ "$current" == "$desired" ]]; then
    return 0
  fi
  resource_version="$(jq -r '.metadata.resourceVersion // empty' <<<"$tenant_json")"
  [[ -n "$resource_version" ]] ||
    fail "AITenant ${TENANT_NAMESPACE}/${TENANT_NAME} has no metadata.resourceVersion"
  if ! error="$(oc patch aitenant "$TENANT_NAME" -n "$TENANT_NAMESPACE" --type=merge \
    -p "$(jq -n --arg version "$resource_version" --argjson oidc "$desired" \
      '{metadata:{resourceVersion:$version},spec:{oidc:$oidc}}')" 2>&1 >/dev/null)"; then
    if [[ "$error" == *'the object has been modified'* ]]; then
      fail "AITenant ${TENANT_NAMESPACE}/${TENANT_NAME} changed during the run (resourceVersion ${resource_version} is no longer current); ensure mode did not patch it"
    fi
    fail "Patching AITenant ${TENANT_NAMESPACE}/${TENANT_NAME} failed: ${error}"
  fi
  record_change "set spec.oidc of AITenant ${TENANT_NAMESPACE}/${TENANT_NAME}"
}

# One request, no retry: get a token for the regular user from the tenant
# client and call the MaaS API through the Gateway (models-as-a-service
# rhoai-3.7 78a4def, docs/content/advanced-administration/external-oidc.md:142-150).
# Tokens must carry an azp claim equal to the tenant's clientId
# (external-oidc.md:34), so use that client. The token is fetched here, not
# reused from ensure_realm_passwords, because the test realm's access tokens
# live 60 seconds. curl reads the Authorization header from a file.
ensure_token_check() {
  local token models_url code rc=0 trust
  keycloak_token regular "$MAAS_PORTAL_USER_USERNAME" "${WORK_DIR}/user-password" "${WORK_DIR}/token.json"
  token="$(jq -r '.access_token // empty' "${WORK_DIR}/token.json")"
  [[ -n "$token" ]] ||
    fail "The token response for the regular user in realm $REALM has no access_token"
  printf 'Authorization: Bearer %s\n' "$token" >"${WORK_DIR}/models-request-headers"
  models_url="${ENSURE_PORTAL_ORIGIN}/maas-api/v1/models"
  code="$(curl --silent --show-error ${CURL_TLS_ARGS[@]+"${CURL_TLS_ARGS[@]}"} \
    --connect-timeout 10 --max-time 60 -o /dev/null -w '%{http_code}' \
    -H "@${WORK_DIR}/models-request-headers" "$models_url")" || rc=$?
  if ((rc != 0)) || [[ "$code" == 000 ]]; then
    if ((${#INGRESS_CA_FILES[@]} > 0)); then
      trust='the self-signed CA from ConfigMap openshift-config-managed/default-ingress-cert'
    else
      trust='the system trust store, because ConfigMap openshift-config-managed/default-ingress-cert holds no self-signed CA'
    fi
    case "$rc" in
      35 | 51 | 60)
        fail "GET ${models_url} failed in the TLS handshake (curl exit ${rc}): the certificate of ${ENSURE_PORTAL_ORIGIN#https://} was not verified with ${trust}. The Gateway host may serve a certificate other than the router's, for example through a passthrough Route."
        ;;
      *)
        fail "GET ${models_url} got no HTTP answer (curl exit ${rc})"
        ;;
    esac
  fi
  case "$code" in
    200) ;;
    401 | 403)
      fail "GET ${models_url} with a token of the regular user returned HTTP ${code}. With a private ingress CA, the usual cause is that Authorino does not trust that CA and cannot read the Keycloak issuer's OIDC configuration; configure its trust as ods-ci does (RHAI-155099). This script does not work around it."
      ;;
    *)
      fail "GET ${models_url} with a token of the regular user returned HTTP ${code}"
      ;;
  esac
}

# AITenant status.consumerPortal.url is the public Portal URL including the
# /maas-portal/ path, for example https://maas.apps.example.com/maas-portal/
# (models-as-a-service rhoai-3.7 78a4def,
# maas-controller/api/maas/v1alpha1/aitenant_types.go:178-206).
# ai-gateway-controller writes it as https://<Gateway hostname>/maas-portal/
# (rhoai-3.7 0291d3a, pkg/consumerportal/portalstatus.go:32-38). Ensure mode
# takes the Portal URL and the Gateway origin from it, not from a Route.
read_ensure_portal_url() {
  local url
  url="$(oc get aitenant "$TENANT_NAME" -n "$TENANT_NAMESPACE" -o json |
    jq -r '.status.consumerPortal.url // empty')"
  [[ "$url" =~ ^(https://[^/]+)/maas-portal/$ ]] ||
    fail "AITenant ${TENANT_NAMESPACE}/${TENANT_NAME} status.consumerPortal.url is not https://<host>/maas-portal/ (got '${url}')"
  ENSURE_PORTAL_URL="$url"
  ENSURE_PORTAL_ORIGIN="${BASH_REMATCH[1]}"
}

# Name of the Gateway AuthPolicy that carries the tenant's JWT rule:
# maas-gateway-auth for the default Gateway, <gateway>-maas-auth otherwise
# (models-as-a-service rhoai-3.7 78a4def,
# maas-controller/pkg/controller/maas/maasauthpolicy_controller.go:1633-1641).
gateway_auth_policy_name() {
  if [[ "$GATEWAY_NAME" == maas-default-gateway && "$GATEWAY_NAMESPACE" == openshift-ingress ]]; then
    printf '%s\n' maas-gateway-auth
  else
    printf '%s\n' "${GATEWAY_NAME}-maas-auth"
  fi
}

# Print what still keeps the patched OIDC configuration from being served,
# or nothing when every gate holds. Sources (models-as-a-service rhoai-3.7
# 78a4def, ai-gateway-controller rhoai-3.7 0291d3a):
# - OIDCReady carries the observedGeneration of the spec the issuer probe ran
#   for (maas-controller/pkg/controller/maas/aitenant_oidc.go:162-168).
# - ConsumerPortalProxyReady carries the generation it was assessed from and is
#   written only while that generation is live (pkg/consumerportal/proxyhealth.go:401-405
#   and :426-433); it is True only once the rollout of the current proxy
#   template is complete (proxyhealth.go:185-195).
# - status.consumerPortal.authMode is OIDC when the proxy signs in with
#   spec.oidc (aitenant_types.go:200-205) and is written only for the live
#   generation (portalstatus.go:40-46 and :104-110).
# - The Gateway AuthPolicy holds the tenant issuer in its oidc-identities JWT rule
#   (maasauthpolicy_controller.go:992-997, :1308 and :1546-1555), and it is
#   enforced when status.observedGeneration equals metadata.generation and
#   Accepted and Enforced are True, the check maas-controller itself makes
#   (maasauthpolicy_controller.go:1644-1681 and :2412-2452).
oidc_gate_pending() {
  local issuer="$1" policy_name="$2" tenant_json="$3" policy_json="$4"
  jq -rn --arg issuer "$issuer" --arg policyName "$policy_name" \
    --argjson tenant "$tenant_json" --argjson policy "$policy_json" '
    def fresh($object; $type):
      ([$object.status.conditions[]? | select(.type == $type)] | first) as $condition |
      $condition != null and $condition.status == "True" and
        $condition.observedGeneration == $object.metadata.generation;
    def true_condition($object; $type):
      any($object.status.conditions[]?; .type == $type and .status == "True");
    if (fresh($tenant; "OIDCReady") | not) then
      "AITenant OIDCReady is not True for generation \($tenant.metadata.generation)"
    elif (fresh($tenant; "ConsumerPortalProxyReady") | not) then
      "AITenant ConsumerPortalProxyReady is not True for generation \($tenant.metadata.generation)"
    elif $tenant.status.consumerPortal.authMode != "OIDC" then
      "AITenant status.consumerPortal.authMode is \($tenant.status.consumerPortal.authMode // "unset"), not OIDC"
    elif $policy == null then
      "AuthPolicy \($policyName) was not found"
    elif $policy.spec.defaults.rules.authentication["oidc-identities"].jwt.issuerUrl != $issuer then
      "AuthPolicy \($policyName) does not carry the issuer \($issuer) yet"
    elif $policy.status.observedGeneration != $policy.metadata.generation then
      "AuthPolicy \($policyName) status is for generation \($policy.status.observedGeneration // "none"), not \($policy.metadata.generation)"
    elif (true_condition($policy; "Accepted") and true_condition($policy; "Enforced")) | not then
      "AuthPolicy \($policyName) is not both Accepted and Enforced"
    else empty end'
}

# Poll the API server (no request to the Gateway) until every gate holds.
wait_for_oidc_enforced() {
  local issuer="$1" policy_name tenant_json policy_json pending deadline
  policy_name="$(gateway_auth_policy_name)"
  deadline=$((SECONDS + TRUSTED_CA_TIMEOUT_SECONDS))
  while :; do
    tenant_json="$(oc get aitenant "$TENANT_NAME" -n "$TENANT_NAMESPACE" -o json)"
    policy_json="$(oc get authpolicies.kuadrant.io "$policy_name" -n "$GATEWAY_NAMESPACE" \
      --ignore-not-found -o json)"
    pending="$(oidc_gate_pending "$issuer" "$policy_name" "$tenant_json" "${policy_json:-null}")"
    [[ -z "$pending" ]] && return 0
    ((SECONDS < deadline)) ||
      fail "The OIDC configuration was not served within ${TRUSTED_CA_TIMEOUT_SECONDS}s: ${pending}"
    sleep 5
  done
}

# One line on stderr: what this run created or changed, or "no change".
report_changes() {
  local summary
  if ((${#ENSURE_CHANGES[@]} == 0)); then
    echo '[MaaS Portal shared environment] ensure: no change' >&2
    return 0
  fi
  summary="$(printf '%s; ' "${ENSURE_CHANGES[@]}")"
  echo "[MaaS Portal shared environment] ensure changed: ${summary%; }" >&2
}

# On a failed run (exit status $1), say on stderr what the run had already
# created or changed; print nothing when that list is empty.
report_changes_before_failure() {
  local summary
  (($1 != 0 && ${#ENSURE_CHANGES[@]} > 0)) || return 0
  summary="$(printf '%s; ' "${ENSURE_CHANGES[@]}")"
  echo "[MaaS Portal shared environment] ensure changed before failing: ${summary%; }" >&2
}

ensure_environment() {
  local own_issuer
  [[ "$TRUSTED_CA_TIMEOUT_SECONDS" =~ ^(0|[1-9][0-9]*)$ ]] ||
    fail "MAAS_PORTAL_E2E_WAIT_TIMEOUT_SECONDS must be a whole number of seconds without a leading zero (got '${TRUSTED_CA_TIMEOUT_SECONDS}')"
  # Before any cluster read.
  require_ensure_inputs
  validate_ensure_namespace_name
  own_issuer="$(ensure_issuer_url)"
  # Refuse a foreign or switch-mode issuer, and a Keycloak ensure mode did not
  # create, before reading or changing anything else.
  ensure_fail_if_foreign_issuer "$own_issuer"
  ensure_fail_if_foreign_keycloak
  check_shared_prerequisites
  read_ensure_portal_url
  ensure_keycloak_namespace
  # Files in WORK_DIR hold credentials: only this user may read them.
  umask 077
  WORK_DIR="$(mktemp -d)"
  trap 'report_changes_before_failure "$?"; rm -rf "$WORK_DIR"' EXIT
  prepare_ingress_trust
  check_authorino_trusts_ingress_ca
  write_ensure_credential_files
  write_test_realms_configmap "${WORK_DIR}/test-realms-configmap.yaml"
  ensure_postgres_storage
  ensure_keycloak
  ensure_realm_passwords
  ensure_tenant_client_secret
  # The proxy must trust the issuer before the tenant points at it.
  ensure_trusted_ingress_ca
  ensure_default_tenant_oidc "$own_issuer"
  wait_for_oidc_enforced "$own_issuer"
  ensure_token_check
  report_changes
  printf '%s\n' "$ENSURE_PORTAL_URL"
}

if [[ "$MODE" == cleanup ]]; then
  [[ -f "$STATE_FILE" ]] || fail "Cleanup state does not exist: $STATE_FILE"
  cleanup
  exit 0
fi

if [[ "$MODE" == ensure ]]; then
  ensure_environment
  exit 0
fi

[[ "$MODE" == setup ]] || fail "Usage: $0 [setup|ensure|cleanup]"

trap 'status=$?; trap - EXIT; if (( status != 0 )); then cleanup; fi' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

check_shared_prerequisites
prepare_keycloak_namespace
save_state
create_keycloak
configure_realm "$KEYCLOAK_BASE_URL"
oc get secret "$CLIENT_SECRET_NAME" -n "$(tenant_workload_namespace)" >/dev/null
configure_default_tenant "${KEYCLOAK_BASE_URL}/realms/${REALM}" "$CLIENT_ID"
wait_for_portal "$KEYCLOAK_BASE_URL"
trap - EXIT
printf '%s\n' "$(portal_origin)/maas-portal/"
