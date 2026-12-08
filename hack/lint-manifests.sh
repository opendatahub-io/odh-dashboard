#!/usr/bin/env bash
# Generic single-profile manifest lint engine for kube-linter.
#
# usage: lint-manifests.sh <profile> <entry-file> <renderer-module> [renderer args...]
#
# One invocation lints exactly one profile: the renderer's manifest output
# streams through a comment-only-document normalizer into kube-linter's
# stdin, so rendered manifests never touch disk. Only tool reports
# (plain-text findings, SARIF, diagnostics) use temporary files, deleted on
# exit; the SARIF report is kept only in KUBE_LINTER_SARIF_DIR when set, one
# file per profile.
#
# The profile registry (lint-manifests.mk) defines one make target per
# profile and calls this engine; the engine itself never changes when
# profiles change. Run from any directory.
set -euo pipefail

config=".kube-linter.yaml"
kube_linter_version="v0.8.3"
helm_version="v4.3.2"

die() {
  printf 'kube-linter: ERROR: %s\n' "$1"
  exit 1
}

case "${KUBE_LINTER_FAIL_ON_FINDINGS-true}" in
  true) findings_level=ERROR ;;
  false) findings_level=WARNING ;;
  *) die "KUBE_LINTER_FAIL_ON_FINDINGS must be 'true' or 'false'" ;;
esac

if grep -qE '__PLACEHOLDER_[A-Z]' "${BASH_SOURCE[0]}"; then
  die "specialize the lint template before running it"
fi
cd "$(dirname "${BASH_SOURCE[0]}")/.." || die "cannot enter the repository root"
[ -f "$config" ] || die "lint configuration file is missing"
command -v go >/dev/null || die "Go is required"
command -v jq >/dev/null || die "jq is required"

[ "$#" -ge 3 ] || die "usage: lint-manifests.sh <profile> <entry-file> <renderer-module> [renderer args...]"
profile="$1"
entry="$2"
shift 2
case "$profile" in ''|.*|*[!A-Za-z0-9._-]*) die "invalid lint profile name" ;; esac
[ -f "$entry" ] ||
  die "profile $profile entry is not a committed file ($entry); SARIF findings are attributed to the entry file"

sarif_dir="${KUBE_LINTER_SARIF_DIR:-}"
if [ -n "$sarif_dir" ]; then
  mkdir -p -- "$sarif_dir" || die "cannot create the SARIF output directory"
fi

text="$(mktemp "${TMPDIR:-/tmp}/kube-linter.XXXXXX")" || die "cannot create temporary report"
report="$(mktemp "${TMPDIR:-/tmp}/kube-linter.XXXXXX")" || die "cannot create temporary report"
render_err="$(mktemp "${TMPDIR:-/tmp}/kube-linter.XXXXXX")" || die "cannot create temporary report"
lint_err="$(mktemp "${TMPDIR:-/tmp}/kube-linter.XXXXXX")" || die "cannot create temporary report"
helm_err="$(mktemp "${TMPDIR:-/tmp}/kube-linter.XXXXXX")" || die "cannot create temporary report"
helm_bin_dir="${KUBE_LINTER_HELM_BIN_DIR:-}"
helm_owned_dir=""
trap 'rm -f -- "$text" "$report" "$render_err" "$lint_err" "$helm_err" 2>/dev/null || printf "%s\n" "kube-linter: WARNING: report cleanup failed"; [ -z "$helm_owned_dir" ] || rm -rf -- "$helm_owned_dir" 2>/dev/null || printf "%s\n" "kube-linter: WARNING: Helm cleanup failed"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

tool_log() {
  # Prefix tool text and neutralize legacy Actions command syntax.
  sed 's/[[:cntrl:]]/ /g; s/##\[/# #[/g; s/^/kube-linter:   /' "$1"
}

# Kustomize inflates helmCharts by exec'ing helm from PATH. Install the same
# pinned Helm used by the operator-chart target even when the current corpus
# has no chart generators: chart reach is not locally enumerable, and a host
# Helm must never silently change the rendered profile.
if [ -z "$helm_bin_dir" ]; then
  helm_bin_dir="$(mktemp -d "${TMPDIR:-/tmp}/kube-linter-helm.XXXXXX")" ||
    die "cannot create the pinned Helm directory"
  helm_owned_dir="$helm_bin_dir"
fi
mkdir -p -- "$helm_bin_dir" || die "cannot create the pinned Helm directory"
if [ ! -x "$helm_bin_dir/helm" ]; then
  if ! env GOFLAGS= GOWORK=off GOBIN="$helm_bin_dir" go install "helm.sh/helm/v4/cmd/helm@$helm_version" 2> "$helm_err"; then
    printf 'kube-linter: ERROR: failed to install pinned Helm %s\n' "$helm_version" >&2
    tool_log "$helm_err"
    exit 1
  fi
fi
PATH="$helm_bin_dir:$PATH"
export PATH

# Helm emits a "---\n# Source: <file>" header for each source file. A
# controller-generated CRD that itself starts with "---" therefore produces a
# comment-only document, which --fail-on-invalid-resource reports as a null
# object. The document contains no object; dropping it changes no assessed
# resource. Keep this filter in the stream so rendered manifests never touch
# disk.
normalize_render() {
  awk '
    function flushdoc() {
      if (has_content) {
        print "---"
        printf "%s", doc
      }
      doc = ""
      has_content = 0
    }
    BEGIN { doc = ""; has_content = 0 }
    /^---[[:space:]]*$/ { flushdoc(); next }
    {
      doc = doc $0 "\n"
      if ($0 !~ /^[[:space:]]*#/ && $0 !~ /^[[:space:]]*$/) has_content = 1
    }
    END { flushdoc() }
  '
}

# Render and lint as one stream. PIPESTATUS keeps the renderer's exit
# status visible: a renderer that dies mid-render fails the profile even
# when the linter reports clean findings for the partial stream.
set +e
env GOFLAGS= GOWORK=off go run "$@" 2> "$render_err" |
  normalize_render |
  env GOFLAGS= GOWORK=off go run "golang.stackrox.io/kube-linter/cmd/kube-linter@$kube_linter_version" lint \
    --config "$config" --fail-if-no-objects-found --fail-on-invalid-resource \
    --format plain --output "$text" --format sarif --output "$report" - \
    > "$lint_err" 2>&1
statuses=("${PIPESTATUS[@]}")
set -e
render_status="${statuses[0]}"
normalize_status="${statuses[1]}"
lint_status="${statuses[2]}"

if [ "$normalize_status" -ne 0 ]; then
  printf 'kube-linter: ERROR [%s] render normalization failed (%s)\n' "$profile" "$entry"
  exit 1
fi

if [ "$render_status" -ne 0 ]; then
  # A renderer killed by SIGPIPE means the linter exited before draining
  # stdin — usually a configuration error, whose failure is the root
  # cause: fall through to the linter classification below, which fails
  # closed. Any other renderer failure fails here, whatever the linter
  # said about the partial stream.
  if [ "$lint_status" -eq 0 ] ||
    { [ "$render_status" -ne 141 ] && ! grep -q 'signal: broken pipe' "$render_err"; }; then
    printf 'kube-linter: ERROR [%s] render failed (exit %s, %s)\n' "$profile" "$render_status" "$entry"
    tool_log "$render_err"
    exit 1
  fi
fi
tool_log "$render_err"

if grep -q '^Error: no valid objects found$' "$lint_err"; then
  printf 'kube-linter: ERROR [%s] render produced no objects (%s)\n' "$profile" "$entry"
  tool_log "$lint_err"
  exit 1
fi

status="$lint_status"
if [ ! -s "$text" ] || ! IFS=$'\t' read -r summary operational count < <(jq -ers '
  select(length == 1) | .[0]
  | select(.version == "2.1.0" and (.runs | type == "array" and length == 1))
  | .runs[0]
  | select((.tool.driver.rules | type == "array" and length > 0)
      and all(.tool.driver.rules[]; .id | type == "string" and length > 0)
      and (.invocations[0].executionSuccessful | type == "boolean")
      and (.results == null or (.results | type == "array")))
  | (.tool.driver.rules | map(.id)) as $rules
  | (.results // []) as $results
  | select(all($results[]; (.message.text | type == "string")
      and (.ruleId as $id | $id == "failed-to-load-object" or ($rules | index($id) != null))))
  | [.invocations[0].executionSuccessful,
     ([$results[] | select(.ruleId == "failed-to-load-object" or
         (.message.text | startswith("error evaluating CEL check expression:")
                        or startswith("error while processing resource:")))] | length),
     ($results | length)] | @tsv
' "$report" 2>/dev/null); then
  printf 'kube-linter: ERROR [%s] missing or invalid lint report (%s)\n' "$profile" "$entry"
  tool_log "$text"
  tool_log "$lint_err"
  exit 1
fi

# go run can return 1 for both findings and tool failures. Check stderr
# against the messages expected from pinned kube-linter v0.8.3.
known=true
if ! awk -v status="$status" -v count="$count" '
  !NF || /^go: downloading / || /^go: toolchain / || /^go: .* requires go >= .*; switching to go[0-9.]+$/ || /^Wrote (plain|sarif) output to / { next }
  /^Flag --fail-on-invalid-resource has been deprecated, Use \047schema-validation\047 builtin check or kubeconform template for better schema validation\.$/ { next }
  /^Error: found [0-9]+ lint errors?$/ && status == 1 && $3 == count && count > 0 { next }
  /^exit status 1$/ && status == 1 && count > 0 { next }
  { bad=1 }
  END { exit bad }
' "$lint_err"; then
  known=false
  tool_log "$lint_err"
fi

case "$known:$status:$summary:$operational:$count" in
  true:0:true:0:0)
    printf 'kube-linter: [%s] clean (%s)\n' "$profile" "$entry"
    ;;
  true:1:false:0:[1-9]*)
    printf 'kube-linter: %s [%s] %s finding(s) (%s)\n' "$findings_level" "$profile" "$count" "$entry"
    ;;
  *)
    printf 'kube-linter: ERROR [%s] lint could not complete (%s, exit %s)\n' "$profile" "$entry" "$status"
    exit 1
    ;;
esac
tool_log "$text"

if [ -n "$sarif_dir" ]; then
  # Results must point at files committed to the repository: the render is
  # a stream that is never materialized, and Code Scanning can neither
  # display nor fingerprint locations that reference it. The profile's
  # entry file stands in for its rendered corpus — an approximation, as a
  # render combines several source files. Every result in the profile
  # would otherwise share the mapped file's line-1 hash, so two objects
  # failing the same check would merge into a single alert (and a
  # dismissal would apply to both); the primaryLocationLineHash partial
  # fingerprint — the only key Code Scanning consumes, and one the upload
  # action never overwrites — is built from the result's own rule ID, object
  # identity, and diagnostic message. The message keeps per-container results
  # distinct when one object violates the same rule more than once.
  jq --arg profile "$profile" --arg entry "$entry" '
    def loc($k): [.locations[0].logicalLocations[]? | select(.kind == $k) | .name] | first // "";
    .runs[0].automationDetails.id = "kube-linter/\($profile)/"
    | .runs[0].results |= ((. // []) | map(
        .partialFingerprints.primaryLocationLineHash =
          ((.ruleId // "") + ":" + (loc("GVK/Kind") + "/" + loc("Object Namespace") + "/" + loc("Object Name")) + ":" + (.message.text // ""))
        | .locations |= ((. // []) | map(.physicalLocation.artifactLocation.uri = $entry))))
  ' "$report" > "$sarif_dir/$profile.sarif" || die "cannot write the SARIF report"
  if [ -n "${GITHUB_OUTPUT:-}" ]; then
    printf 'sarif-ready=true\n' >> "$GITHUB_OUTPUT" || die "cannot publish the SARIF step output"
  fi
fi

if [ "$findings_level" = ERROR ] && [ "$status" -eq 1 ]; then
  exit 1
fi
exit 0
