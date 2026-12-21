import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, test } from '@jest/globals';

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

test.each([
  ['our realm', 'https://keycloak.example.test/realms/openshift-ai-maas-portal', false],
  ['a temporary issuer', 'https://maas-e2e-kc-test.example.test/realms/tenant-a', true],
])('refuses a tenant that uses %s', (_, issuerUrl, printsIssuer) => {
  const scriptSource = fs.readFileSync(script, 'utf8');
  const functionStart = scriptSource.indexOf('save_state() {');
  const functionEnd = scriptSource.indexOf('\nprepare_keycloak_namespace() {', functionStart);
  expect(functionStart).toBeGreaterThanOrEqual(0);
  expect(functionEnd).toBeGreaterThan(functionStart);

  const result = spawnSync(
    'bash',
    [
      '-c',
      `set -euo pipefail
TENANT_NAME=models-as-a-service
TENANT_NAMESPACE=ai-tenants
fail() { printf '%s\\n' "$*" >&2; exit 1; }
oc() { printf '%s\\n' "$TENANT_JSON"; }
${scriptSource.slice(functionStart, functionEnd)}
save_state`,
    ],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        TENANT_JSON: JSON.stringify({ spec: { oidc: { issuerUrl } } }),
      },
    },
  );

  expect(result.status).toBe(1);
  expect(result.stderr).toContain('AITenant ai-tenants/models-as-a-service');
  expect(result.stderr.includes(issuerUrl)).toBe(printsIssuer);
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
