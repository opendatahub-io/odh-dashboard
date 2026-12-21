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
if [[ -n "$PRECREATED_NAMESPACE" ]]; then
  NAMESPACE="$PRECREATED_NAMESPACE"
else
  NAMESPACE="${MAAS_PORTAL_E2E_NAMESPACE:?MAAS_PORTAL_E2E_NAMESPACE is required}"
fi
KEYCLOAK_NAME="${MAAS_PORTAL_E2E_KEYCLOAK_NAME:?MAAS_PORTAL_E2E_KEYCLOAK_NAME is required}"
CLIENT_SECRET_NAME="${MAAS_PORTAL_E2E_OIDC_CLIENT_SECRET_NAME:?MAAS_PORTAL_E2E_OIDC_CLIENT_SECRET_NAME is required}"
REALM="${MAAS_PORTAL_E2E_KEYCLOAK_REALM:-tenant-a}"
CLIENT_ID="${MAAS_PORTAL_E2E_OIDC_CLIENT_ID:-portal-e2e-client}"
AUTH_PROXY_NAME="maas-consumer-portal-auth-proxy"
STATE_FILE="${MAAS_PORTAL_E2E_STATE_FILE:?MAAS_PORTAL_E2E_STATE_FILE is required}"
REALMS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/realms" && pwd)"
NAMESPACE_CREATED=false
KEYCLOAK_BASE_URL=''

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

cluster_domain() {
  oc get ingresses.config.openshift.io cluster -o jsonpath='{.spec.domain}'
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
  local original_oidc original_issuer workload_namespace tenant_json namespace_created_json
  tenant_json="$(oc get aitenant "$TENANT_NAME" -n "$TENANT_NAMESPACE" -o json)"
  original_oidc="$(jq -c '.spec.oidc // empty' <<<"$tenant_json")"
  original_issuer="$(jq -r '.spec.oidc.issuerUrl // empty' <<<"$tenant_json")"
  # Keep this generated Keycloak prefix aligned with keycloakNamePrefix in maas-portal-e2e.ts.
  if [[ "$original_issuer" == https://maas-e2e-kc-* ]]; then
    fail "AITenant ${TENANT_NAMESPACE}/${TENANT_NAME} already uses a temporary MaaS Portal E2E issuer (${original_issuer}); another run may be active or need recovery"
  fi
  # Keep this path aligned with realmPath in cypress/utils/maasPortalExistingKeycloak.ts.
  if [[ "$original_issuer" == */realms/openshift-ai-maas-portal ]]; then
    fail "AITenant ${TENANT_NAMESPACE}/${TENANT_NAME} uses the realm openshift-ai-maas-portal, and setup mode would replace it. Leave ENABLE_MAAS_PORTAL_E2E unset to test against that realm"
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

create_keycloak() {
  local domain hostname keycloak_api_version db_name db_password
  domain="$(cluster_domain)"
  hostname="${KEYCLOAK_NAME}.${domain}"
  keycloak_api_version="$(oc get crd keycloaks.k8s.keycloak.org -o json |
    jq -r '[.spec.versions[] | select(.served) | .name] |
      if index("v2beta1") then "v2beta1" elif index("v2alpha1") then "v2alpha1" else empty end')"
  [[ -n "$keycloak_api_version" ]] ||
    fail 'The installed Keycloak CRD does not serve v2beta1 or v2alpha1'
  db_name="${KEYCLOAK_NAME}-postgres"
  db_password="$(openssl rand -hex 24)"

  oc create secret generic "${db_name}-credentials" -n "$NAMESPACE" \
    --from-literal=username=keycloak \
    --from-literal=password="$db_password" >/dev/null

  oc apply -f - >/dev/null <<EOF
apiVersion: apps/v1
kind: Deployment
metadata:
  name: ${db_name}
  namespace: ${NAMESPACE}
  labels:
    app.kubernetes.io/managed-by: maas-portal-e2e
spec:
  replicas: 1
  selector:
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
          emptyDir: {}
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

  oc apply -f - >/dev/null <<EOF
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

  oc apply -f - >/dev/null <<EOF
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
  curl --fail --silent --show-error --insecure \
    --connect-timeout 10 --max-time 60 \
    -X POST "${base_url}/realms/master/protocol/openid-connect/token" \
    -H 'Content-Type: application/x-www-form-urlencoded' \
    --data-urlencode grant_type=password \
    --data-urlencode client_id=admin-cli \
    --data-urlencode "username=${username}" \
    --data-urlencode "password=${password}" | jq -r '.access_token'
}

configure_realm() {
  local base_url="$1" token portal admin_password user_password client_secret realm_file
  token="$(keycloak_admin_token "$base_url")"
  [[ -n "$token" && "$token" != null ]] ||
    fail 'Could not obtain the local Keycloak admin token'
  portal="$(portal_origin)"
  admin_password="${MAAS_PORTAL_ADMIN_USER_PASSWORD:?MAAS_PORTAL_ADMIN_USER_PASSWORD is required}"
  user_password="${MAAS_PORTAL_USER_PASSWORD:?MAAS_PORTAL_USER_PASSWORD is required}"
  client_secret="$(openssl rand -hex 24)"
  realm_file="${REALMS_DIR}/tenant-a-realm.json"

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
    ' "$realm_file" |
    curl --fail --silent --show-error --insecure \
      --connect-timeout 10 --max-time 60 -X POST \
      "${base_url}/admin/realms" \
      -H "Authorization: Bearer ${token}" \
      -H 'Content-Type: application/json' --data-binary @- >/dev/null

  oc create secret generic "$CLIENT_SECRET_NAME" -n "$(tenant_workload_namespace)" \
    --from-literal=clientSecret="$client_secret" \
    --dry-run=client -o yaml | oc apply -f - >/dev/null
}

configure_default_tenant() {
  local issuer_url="$1" client_id="$2"
  oc patch aitenant "$TENANT_NAME" -n "$TENANT_NAMESPACE" --type=merge \
    -p "$(jq -n \
      --arg issuer "$issuer_url" \
      --arg client "$client_id" \
      --arg secret "$CLIENT_SECRET_NAME" \
      '{spec:{oidc:{
        issuerUrl:$issuer,
        clientId:$client,
        audience:"maas-api",
        accessTokenPurposeClaim:"token_use",
        accessTokenPurpose:"access",
        clientSecretRef:{name:$secret,key:"clientSecret"}
      }}}')" >/dev/null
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

if [[ "$MODE" == cleanup ]]; then
  [[ -f "$STATE_FILE" ]] || fail "Cleanup state does not exist: $STATE_FILE"
  cleanup
  exit 0
fi

[[ "$MODE" == setup ]] || fail "Usage: $0 [setup|cleanup]"

trap 'status=$?; trap - EXIT; if (( status != 0 )); then cleanup; fi' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

oc wait --for=condition=Programmed "gateway/${GATEWAY_NAME}" \
  -n "$GATEWAY_NAMESPACE" --timeout=5m >/dev/null
[[ -n "$(gateway_route_host)" ]] || fail "Route ${GATEWAY_NAMESPACE}/${GATEWAY_ROUTE_NAME} has no hostname"
oc wait --for=condition=Ready "aitenant/${TENANT_NAME}" \
  -n "$TENANT_NAMESPACE" --timeout=5m >/dev/null
APPLICATIONS_NAMESPACE="$(applications_namespace)"
[[ -n "$APPLICATIONS_NAMESPACE" ]] ||
  fail 'Could not resolve the dashboard applications namespace'
oc get service maas-portal -n "$APPLICATIONS_NAMESPACE" >/dev/null

prepare_keycloak_namespace
save_state
create_keycloak
configure_realm "$KEYCLOAK_BASE_URL"
oc get secret "$CLIENT_SECRET_NAME" -n "$(tenant_workload_namespace)" >/dev/null
configure_default_tenant "${KEYCLOAK_BASE_URL}/realms/${REALM}" "$CLIENT_ID"
wait_for_portal "$KEYCLOAK_BASE_URL"
trap - EXIT
printf '%s\n' "$(portal_origin)/maas-portal/"
