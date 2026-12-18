#!/usr/bin/env bash
# Regression tests for the classification and fail-closed behavior of the
# manifest lint engine. The fake go binary keeps these tests offline and
# deterministic while exercising the same pipeline boundaries as production.
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$repo_root"

# Keep caller exports from changing individual case expectations or writing
# into the caller's GitHub step output.
unset KUBE_LINTER_FAIL_ON_FINDINGS KUBE_LINTER_SARIF_DIR KUBE_LINTER_HELM_BIN_DIR GITHUB_OUTPUT

tmp="$(mktemp -d "${TMPDIR:-/tmp}/lint-manifests-test.XXXXXX")"
trap 'rm -rf -- "$tmp"' EXIT

entry="$tmp/entry.yaml"
printf 'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: fixture\n' > "$entry"

bin="$tmp/bin"
mkdir -p "$bin"

cat > "$bin/go" <<'SH'
#!/usr/bin/env bash
set -euo pipefail
if [ "${1-}" = install ]; then
  shift
  [ "${1-}" = "helm.sh/helm/v4/cmd/helm@v4.3.2" ] || {
    printf 'unexpected Helm install invocation: %s\n' "${1-}" >&2
    exit 2
  }
  [ -n "${GOBIN-}" ] || { printf 'GOBIN must be set for fake install\n' >&2; exit 2; }
  mkdir -p "$GOBIN"
  cat > "$GOBIN/helm" <<'HELM'
#!/usr/bin/env bash
exit 0
HELM
  chmod +x "$GOBIN/helm"
  exit 0
fi
[ "${1-}" = run ] || { printf 'unexpected fake go invocation\n' >&2; exit 2; }
shift
module="${1-}"
shift || true
if [[ "$module" == golang.stackrox.io/kube-linter* ]]; then
  exec "$FAKE_LINTER" "$@"
fi
exec "$FAKE_RENDERER" "$@"
SH
chmod +x "$bin/go"

cat > "$tmp/render.sh" <<'SH'
#!/usr/bin/env bash
set -euo pipefail
case "${RENDER_MODE:-clean}" in
  clean)
    cat <<'YAML'
apiVersion: v1
kind: ConfigMap
metadata:
  name: fixture
YAML
    ;;
  empty) ;;
  partial)
    printf 'apiVersion: v1\n'
    printf 'renderer failed after partial output\n' >&2
    exit 1
    ;;
  sigpipe)
    printf 'apiVersion: v1\n'
    exit 141
    ;;
  mixed)
    cat <<'YAML'
---
# comment-only document
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: first
---
# comment attached to a real object
apiVersion: v1
kind: Secret
metadata:
  name: second
YAML
    ;;
  *)
    printf 'unknown render mode %s\n' "$RENDER_MODE" >&2
    exit 2
    ;;
esac
SH
chmod +x "$tmp/render.sh"

cat > "$tmp/lint.sh" <<'SH'
#!/usr/bin/env bash
set -euo pipefail

text_out=""
sarif_out=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --output)
      shift
      if [ -z "$text_out" ]; then
        text_out="$1"
      else
        sarif_out="$1"
      fi
      ;;
  esac
  shift
done

[ -n "$text_out" ] || { printf 'missing plain output path\n' >&2; exit 2; }
[ -n "$sarif_out" ] || { printf 'missing sarif output path\n' >&2; exit 2; }
cat > "$FAKE_LINTER_STDIN"
printf 'KubeLinter\n' > "$text_out"

write_report() {
  local successful="$1"
  local results="$2"
  jq -n --argjson successful "$successful" --argjson results "$results" '{
    version: "2.1.0",
    runs: [{
      tool: {driver: {rules: [{id: "test-rule"}]}},
      invocations: [{executionSuccessful: $successful}],
      results: $results
    }]
  }' > "$sarif_out"
}

finding='[{"ruleId":"test-rule","message":{"text":"test finding"},"locations":[{"logicalLocations":[{"kind":"GVK/Kind","name":"ConfigMap"},{"kind":"Object Namespace","name":"fixture"},{"kind":"Object Name","name":"fixture"}]}]}]'
container_findings='[{"ruleId":"test-rule","message":{"text":"container \"first\" is not set to runAsNonRoot"},"locations":[{"logicalLocations":[{"kind":"GVK/Kind","name":"Deployment"},{"kind":"Object Namespace","name":"fixture"},{"kind":"Object Name","name":"fixture"}]}]},{"ruleId":"test-rule","message":{"text":"container \"second\" is not set to runAsNonRoot"},"locations":[{"logicalLocations":[{"kind":"GVK/Kind","name":"Deployment"},{"kind":"Object Namespace","name":"fixture"},{"kind":"Object Name","name":"fixture"}]}]}]'

case "${LINT_MODE:-clean}" in
  clean)
    write_report true '[]'
    ;;
  toolchain)
    write_report true '[]'
    printf 'go: golang.stackrox.io/kube-linter@v0.8.3 requires go >= 1.25.5; switching to go1.26.11\n' >&2
    ;;
  findings)
    write_report false "$finding"
    printf 'Error: found 1 lint errors\n' >&2
    exit 1
    ;;
  container-findings)
    write_report false "$container_findings"
    printf 'Error: found 2 lint errors\n' >&2
    exit 1
    ;;
  cel)
    write_report true '[{"ruleId":"test-rule","message":{"text":"error evaluating CEL check expression: boom"},"locations":[{"logicalLocations":[{"kind":"GVK/Kind","name":"ConfigMap"}]}]}]'
    printf 'Error: found 1 lint errors\n' >&2
    exit 1
    ;;
  operational)
    write_report false '[]'
    printf 'Error: found 0 lint errors\n' >&2
    exit 1
    ;;
  malformed)
    printf '{not json\n' > "$sarif_out"
    ;;
  missing)
    rm -f -- "$sarif_out"
    ;;
  no-objects)
    printf 'Error: no valid objects found\n' >&2
    exit 1
    ;;
  *)
    printf 'unknown lint mode %s\n' "$LINT_MODE" >&2
    exit 2
    ;;
esac
SH
chmod +x "$tmp/lint.sh"

mkdir -p "$tmp/awk-fail"
cat > "$tmp/awk-fail/awk" <<'SH'
#!/usr/bin/env bash
cat >/dev/null
exit 1
SH
chmod +x "$tmp/awk-fail/awk"

export FAKE_RENDERER="$tmp/render.sh"
export FAKE_LINTER="$tmp/lint.sh"
export FAKE_LINTER_STDIN="$tmp/linter-stdin"
test_path="$bin:$PATH"

passes=0
failures=0

run_case() {
  local name="$1"
  local want_status="$2"
  local want_pattern="$3"
  shift 3

  local output status
  set +e
  output="$(env PATH="$test_path" "$@" bash ./hack/lint-manifests.sh test-profile "$entry" fake-renderer 2>&1)"
  status=$?
  set -e

  if [ "$status" -ne "$want_status" ]; then
    printf 'not ok - %s: exit %s, want %s\n%s\n' "$name" "$status" "$want_status" "$output"
    failures=$((failures + 1))
    return
  fi
  if [ -n "$want_pattern" ] && ! grep -Fq -- "$want_pattern" <<<"$output"; then
    printf 'not ok - %s: output missing %s\n%s\n' "$name" "$want_pattern" "$output"
    failures=$((failures + 1))
    return
  fi
  printf 'ok - %s\n' "$name"
  passes=$((passes + 1))
}

run_case "clean profile" 0 "[test-profile] clean" \
  RENDER_MODE=clean LINT_MODE=clean
run_case "Go toolchain switch is informational" 0 "[test-profile] clean" \
  RENDER_MODE=clean LINT_MODE=toolchain
run_case "enforcing findings fail" 1 "ERROR [test-profile] 1 finding(s)" \
  RENDER_MODE=clean LINT_MODE=findings
run_case "advisory findings warn" 0 "WARNING [test-profile] 1 finding(s)" \
  RENDER_MODE=clean LINT_MODE=findings KUBE_LINTER_FAIL_ON_FINDINGS=false
run_case "partial render fails" 1 "render failed" \
  RENDER_MODE=partial LINT_MODE=clean
run_case "renderer failure stays fatal in advisory mode" 1 "render failed" \
  RENDER_MODE=sigpipe LINT_MODE=findings KUBE_LINTER_FAIL_ON_FINDINGS=false
run_case "empty render fails" 1 "render produced no objects" \
  RENDER_MODE=empty LINT_MODE=no-objects
run_case "malformed report fails" 1 "missing or invalid lint report" \
  RENDER_MODE=clean LINT_MODE=malformed
run_case "missing report fails" 1 "missing or invalid lint report" \
  RENDER_MODE=clean LINT_MODE=missing
run_case "CEL evaluation failure fails" 1 "lint could not complete" \
  RENDER_MODE=clean LINT_MODE=cel
run_case "operational failure fails" 1 "lint could not complete" \
  RENDER_MODE=clean LINT_MODE=operational
run_case "invalid advisory mode fails" 1 "KUBE_LINTER_FAIL_ON_FINDINGS must be" \
  RENDER_MODE=clean LINT_MODE=clean KUBE_LINTER_FAIL_ON_FINDINGS=maybe

set +e
output="$(env PATH="$test_path" RENDER_MODE=mixed LINT_MODE=clean \
  bash ./hack/lint-manifests.sh test-profile "$entry" fake-renderer 2>&1)"
status=$?
set -e
object_count="$(grep -c '^apiVersion:' "$FAKE_LINTER_STDIN" || true)"
if [ "$status" -eq 0 ] &&
  [ "$object_count" -eq 2 ] &&
  grep -qx 'kind: ConfigMap' "$FAKE_LINTER_STDIN" &&
  grep -qx 'kind: Secret' "$FAKE_LINTER_STDIN" &&
  grep -Fq '# comment attached to a real object' "$FAKE_LINTER_STDIN" &&
  ! grep -Fq '# comment-only document' "$FAKE_LINTER_STDIN"; then
  printf 'ok - normalization preserves objects and drops comment-only documents\n'
  passes=$((passes + 1))
else
  printf 'not ok - normalization preserves objects and drops comment-only documents: exit %s, objects %s\n%s\n' \
    "$status" "$object_count" "$output"
  failures=$((failures + 1))
fi

sarif_dir="$tmp/sarif"
github_output="$tmp/github-output"
mkdir -p "$sarif_dir"
: > "$github_output"
set +e
output="$(env PATH="$test_path" RENDER_MODE=clean LINT_MODE=findings \
  KUBE_LINTER_FAIL_ON_FINDINGS=false KUBE_LINTER_SARIF_DIR="$sarif_dir" \
  GITHUB_OUTPUT="$github_output" \
  bash ./hack/lint-manifests.sh test-profile "$entry" fake-renderer 2>&1)"
status=$?
set -e
if [ "$status" -eq 0 ] &&
  jq -e --arg entry "$entry" '
    .runs[0].automationDetails.id == "kube-linter/test-profile/"
    and .runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri == $entry
    and .runs[0].results[0].partialFingerprints.primaryLocationLineHash == "test-rule:ConfigMap/fixture/fixture:test finding"
  ' "$sarif_dir/test-profile.sarif" >/dev/null &&
  grep -qx 'sarif-ready=true' "$github_output"; then
  printf 'ok - SARIF attribution and output marker\n'
  passes=$((passes + 1))
else
  printf 'not ok - SARIF attribution and output marker: exit %s\n%s\n' "$status" "$output"
  failures=$((failures + 1))
fi

: > "$github_output"
set +e
output="$(env PATH="$test_path" RENDER_MODE=clean LINT_MODE=container-findings \
  KUBE_LINTER_FAIL_ON_FINDINGS=false KUBE_LINTER_SARIF_DIR="$sarif_dir" \
  GITHUB_OUTPUT="$github_output" \
  bash ./hack/lint-manifests.sh test-profile "$entry" fake-renderer 2>&1)"
status=$?
set -e
if [ "$status" -eq 0 ] &&
  jq -e --arg entry "$entry" '
    .runs[0].results | length == 2
    and ([.[].locations[0].physicalLocation.artifactLocation.uri] | unique == [$entry])
    and ([.[].partialFingerprints.primaryLocationLineHash] | unique | length == 2)
    and (.[0].partialFingerprints.primaryLocationLineHash
      | startswith("test-rule:Deployment/fixture/fixture:") and contains("first"))
    and (.[1].partialFingerprints.primaryLocationLineHash
      | startswith("test-rule:Deployment/fixture/fixture:") and contains("second"))
  ' "$sarif_dir/test-profile.sarif" >/dev/null; then
  printf 'ok - SARIF fingerprints distinguish per-container results\n'
  passes=$((passes + 1))
else
  printf 'not ok - SARIF fingerprints distinguish per-container results: exit %s\n%s\n' "$status" "$output"
  failures=$((failures + 1))
fi

output=""
set +e
output="$(env PATH="$tmp/awk-fail:$bin:$PATH" RENDER_MODE=sigpipe LINT_MODE=clean \
  bash ./hack/lint-manifests.sh test-profile "$entry" fake-renderer 2>&1)"
status=$?
set -e
if [ "$status" -eq 1 ] && grep -Fq -- "render normalization failed" <<<"$output"; then
  printf 'ok - normalization failure fails closed\n'
  passes=$((passes + 1))
else
  printf 'not ok - normalization failure fails closed: exit %s\n%s\n' "$status" "$output"
  failures=$((failures + 1))
fi

printf '\n%s passed, %s failed\n' "$passes" "$failures"
[ "$failures" -eq 0 ]
