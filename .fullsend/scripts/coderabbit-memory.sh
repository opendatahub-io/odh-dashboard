#!/usr/bin/env bash
# shellcheck disable=SC2015,SC2016 # jq programs are single-quoted on purpose; self-test asserts use a && b || c
# CodeRabbit re-review memory. CodeRabbit's own PR-attached review looks only
# at the commits pushed since its last review. Run from Fullsend, the CLI
# reviewed the whole branch on every push and reported a different sample of
# issues each time, so older issues on untouched code kept arriving as new.
# A re-review now asks CodeRabbit only about the commits since the previous
# review (fetch-coderabbit-context.sh, given the base by pre-review.sh), and
# this script carries the earlier CodeRabbit findings that those commits did
# not touch, so the comment still lists them.
#
# Four steps, all run on the host:
#
#   capture     pre-review.sh, before the stock script rewrites
#               PRIOR_REVIEW_FILE: reads the coderabbit-memory marker
#               post-review.sh wrote into the previous review and writes
#               .run/coderabbit-prior.json. Only from a prior review whose
#               author the runner verified, and only for the head it reviewed.
#   scope-base  pre-review.sh, before the adapters run: prints the head the
#               previous review covered when this head only adds commits to
#               it, so CodeRabbit can review just those commits. Prints
#               nothing otherwise (first review, rebase, force push).
#   scope       pre-review.sh, after the adapters ran and before their
#               envelopes are aggregated: rewrites .run/coderabbit.json.
#                 - Same head as the prior review: the prior findings, as
#                   they were (the adapter does not run the CLI again).
#                 - A scoped review: every new finding, plus the prior
#                   findings whose code did not change (lines shifted to the
#                   new head). A prior finding near changed code is not
#                   carried: CodeRabbit reviewed that code again.
#                 - A full review (no usable prior, or a rebase): this run's
#                   findings as they are.
#   marker      post-review.sh: the marker line recording the CodeRabbit
#               findings this review posted, for the next run's capture.
#
# Nothing CodeRabbit reports is filtered out. Fails open to the full review.
#
# Usage:
#   coderabbit-memory.sh capture
#   coderabbit-memory.sh scope-base
#   coderabbit-memory.sh scope
#   coderabbit-memory.sh marker <result.json>
#   coderabbit-memory.sh --self-test
set -euo pipefail

_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
_RUN_DIR="${_DIR}/../.run"
# Not a "<!-- fullsend:" marker: the runner escapes every one of those it did
# not write itself (statuscomment.NeutralizeMarkers), so it would not survive
# posting. capture accepts it only on the line right after the runner's
# review-findings-v2 marker, which agent text cannot reach.
_MARKER_PREFIX='<!-- coderabbit-memory-v1:'
# Bounds on what one review records: the marker sits at the top of the
# sticky comment, and GitHub caps a comment at 65,536 characters.
_MAX_FINDINGS=30
_MAX_TEXT=800
_MAX_ENCODED=16000
# A prior finding whose line is this close to changed code is not carried:
# CodeRabbit reviewed that code again.
_PRIOR_MARGIN=3

# The shape a memory payload must have. Used on capture (untrusted input from
# a comment body) and on marker (before it is written).
memory_filter='
  def safe_path:
    type == "string" and length > 0 and length <= 512 and . != "N/A" and
    test("^[ -~]+$") and
    (test("(^/|/$|//|(^|/)\\.\\.?(/|$)|[\\\\\\r\\n<>])") | not);
  def safe_text: type == "string" and length > 0 and length <= 4000;
  if type == "object"
     and ((keys - ["version", "head_sha", "findings"]) | length == 0)
     and .version == 1
     and (.head_sha | type == "string" and test("^[0-9a-f]{40}$"))
     and (.findings | type == "array" and length <= 50)
     and all(.findings[];
       type == "object"
       and ((keys - ["severity", "file", "line", "description", "remediation"]) | length == 0)
       and (.severity | IN("info", "low", "medium", "high", "critical"))
       and (.file | safe_path)
       and (.line == null or (.line | type == "number" and . > 0 and floor == .))
       and (.description | safe_text)
       and (.remediation == null or (.remediation | safe_text)))
  then . else error("invalid coderabbit memory") end'

# capture: PRIOR_REVIEW_FILE (raw prior sticky body), PRIOR_REVIEW_PROVENANCE,
# PRIOR_REVIEW_SHA -> .run/coderabbit-prior.json, or nothing.
capture() {
  local out="${_RUN_DIR}/coderabbit-prior.json" encoded
  local -a markers
  rm -f "${out}"
  [[ -n "${PRIOR_REVIEW_FILE:-}" && -s "${PRIOR_REVIEW_FILE}" ]] || return 0
  case "${PRIOR_REVIEW_PROVENANCE:-none}" in
    app-verified|bot-verified) ;;
    *) echo "CodeRabbit memory: prior review not verified; full CodeRabbit review"; return 0 ;;
  esac
  # Only the current section: older sections in the sticky history describe
  # older heads.
  mapfile -t markers < <(awk '/<!-- sticky:history-start -->/{exit} {sub(/\r$/, ""); print}' \
    "${PRIOR_REVIEW_FILE}" \
    | awk 'after { print; after = 0 } /^<!-- fullsend:review-findings-v2:[A-Za-z0-9+\/=]+ -->$/ { after = 1 }' \
    | grep -E '^<!-- coderabbit-memory-v1:[A-Za-z0-9+/=]+ -->$' || true)
  if [[ ${#markers[@]} -ne 1 ]]; then
    echo "CodeRabbit memory: none in the prior review; full CodeRabbit review"
    return 0
  fi
  encoded="${markers[0]#"${_MARKER_PREFIX}"}"
  encoded="${encoded% -->}"
  mkdir -p "${_RUN_DIR}"
  if printf '%s' "${encoded}" | base64 --decode 2>/dev/null \
      | jq -ce --arg sha "${PRIOR_REVIEW_SHA:-}" "${memory_filter}"'
          | if $sha == "" or .head_sha == $sha then . else error("head mismatch") end' \
      > "${out}.tmp" 2>/dev/null; then
    mv "${out}.tmp" "${out}"
    echo "CodeRabbit memory: $(jq '.findings | length' "${out}") finding(s) from the review of $(jq -r '.head_sha' "${out}")"
  else
    rm -f "${out}.tmp"
    echo "::warning::CodeRabbit memory in the prior review is invalid; full CodeRabbit review"
  fi
}

# The head the captured memory describes, or nothing.
prior_sha() {
  jq -r '.head_sha // empty' "${_RUN_DIR}/coderabbit-prior.json" 2>/dev/null || true
}

# What changed between the prior head and this one, when this head only adds
# commits to it: {mode: "incremental", files: [{filename, previous_filename,
# status, patch}]}. Fails otherwise. Uses GH_TOKEN from the caller.
changes_since() {
  local repo="$1" prior="$2" head="$3" cmp
  cmp="$(gh api "repos/${repo}/compare/${prior}...${head}?per_page=100")" || return 1
  jq -ce 'if .status == "ahead" and ((.files // []) | length) < 300
          then {mode: "incremental", files: [.files[] | {filename, previous_filename, status, patch}]}
          else error("not a fast-forward of the prior head") end' <<<"${cmp}"
}

# scope-base: REPO, PR_HEAD_SHA, GH_TOKEN. Prints the prior head when this
# head only adds commits to it and its CodeRabbit findings were captured.
scope_base() {
  local prior
  prior="$(prior_sha)"
  [[ -n "${prior}" && "${prior}" != "${PR_HEAD_SHA:-}" ]] || return 0
  [[ "${REPO:-}" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ && "${PR_HEAD_SHA:-}" =~ ^[0-9a-f]{40}$ ]] || return 0
  changes_since "${REPO}" "${prior}" "${PR_HEAD_SHA}" > "${_RUN_DIR}/coderabbit-changes.json" 2>/dev/null \
    || { rm -f "${_RUN_DIR}/coderabbit-changes.json"; return 0; }
  printf '%s\n' "${prior}"
}

# The scoping itself: envelope + prior memory + changes -> envelope.
scope_filter='
  def hunks: [(.patch // "") | scan("@@ -([0-9]+)(?:,([0-9]+))? \\+([0-9]+)(?:,([0-9]+))? @@")
              | {os: (.[0] | tonumber), ol: ((.[1] // "1") | tonumber),
                 ns: (.[2] | tonumber), nl: ((.[3] // "1") | tonumber)}];
  def near($start; $len; $margin): . >= ($start - $margin) and . <= ($start + ([$len, 1] | max) + $margin);
  def sev_rank: {"critical": 0, "high": 1, "medium": 2, "low": 3, "info": 4}[.] // 5;
  def as_row: {severity, category: "coderabbit", file, description, actionable: true}
    + (if .line == null then {} else {line: (.line | tostring)} end)
    + (if .remediation == null then {} else {remediation} end);
  ($prior.findings) as $pf
  | (.findings // []) as $fresh
  | (if $changes.mode == "same-head" then $pf
     else
       ($changes.files) as $files
       | ([$files[] | .filename] + [$files[] | .previous_filename // empty]) as $touched
       | def file_of($name): first($files[] | select(.filename == $name)) // null;
         def gone($name): any($files[]; .previous_filename == $name or (.filename == $name and .status == "removed"));
         def carry_prior:
           . as $f
           | if ($touched | index($f.file)) == null then $f
             elif gone($f.file) or $f.line == null then empty
             else (file_of($f.file)) as $c
               | if $c.patch == null then empty
                 else ($c | hunks) as $h
                   | if any($h[]; . as $k | $f.line | near($k.os; $k.ol; $mprior)) then empty
                     else $f + {line: ($f.line + ([$h[] | select((if .ol == 0 then .os else .os + .ol - 1 end) < $f.line)
                                                  | .nl - .ol] | add // 0))}
                     end
                 end
             end;
       [$pf[] | carry_prior]
     end) as $carried
  | .findings = ([($carried[] | as_row), $fresh[]]
                 | to_entries | sort_by([(.value.severity | sev_rank), .key]) | map(.value) | .[0:50])
  | .review = ((.review // {}) + {memory: {
      prior_head_sha: $prior.head_sha,
      mode: $changes.mode,
      carried_from_prior: ($carried | length),
      prior_not_carried_code_changed: (($pf | length) - ($carried | length)),
      new_findings: ($fresh | length)}})'

# scope: PR_HEAD_SHA, and .run/coderabbit-changes.json from scope-base.
scope() {
  local envelope="${_RUN_DIR}/coderabbit.json" memory="${_RUN_DIR}/coderabbit-prior.json"
  local prior changes tmp
  [[ -s "${memory}" && -s "${envelope}" ]] || return 0
  if ! jq -e '.status == "ok" and (.findings | type == "array")' "${envelope}" >/dev/null 2>&1; then
    echo "CodeRabbit memory: CodeRabbit did not complete; its status is reported as it is"
    return 0
  fi
  prior="$(prior_sha)"
  if [[ "${prior}" == "${PR_HEAD_SHA:-}" ]]; then
    changes='{"mode":"same-head"}'
  elif jq -e --arg prior "${prior}" '.review.scope_base == $prior' "${envelope}" >/dev/null 2>&1 \
      && changes="$(jq -ce '.mode == "incremental" and (.files | type == "array")' \
                    "${_RUN_DIR}/coderabbit-changes.json" >/dev/null 2>&1 \
                    && cat "${_RUN_DIR}/coderabbit-changes.json")"; then
    :
  else
    echo "CodeRabbit memory: full CodeRabbit review this run; nothing carried"
    return 0
  fi
  tmp="$(mktemp)"
  if jq --slurpfile prior "${memory}" --argjson changes "${changes}" --argjson mprior "${_PRIOR_MARGIN}" \
      '$prior[0] as $prior | '"${scope_filter}" "${envelope}" > "${tmp}"; then
    mv "${tmp}" "${envelope}"
    echo "CodeRabbit memory: $(jq -c '.review.memory' "${envelope}")"
  else
    rm -f "${tmp}"
    echo "::warning::CodeRabbit memory could not be applied; CodeRabbit's findings this run are used as they are"
  fi
}

# marker <result.json>: the marker line for the CodeRabbit findings this
# review posts, or nothing when CodeRabbit did not complete (the next run
# then reviews in full). Findings the relay merged into a reviewer's finding
# belong to the reviewer ledger, not here.
marker() {
  local result="$1" payload encoded
  payload="$(jq -c --argjson max "${_MAX_FINDINGS}" --argjson text "${_MAX_TEXT}" '
    def dims: [(.dimension // "") | split(",")[] | gsub("^\\s+|\\s+$"; "") | select(length > 0)];
    def cut: if type == "string" then .[0:$text] else null end;
    def sev_rank: {"critical": 0, "high": 1, "medium": 2, "low": 3, "info": 4}[.] // 5;
    if (.head_sha | type == "string" and test("^[0-9a-f]{40}$"))
       and any(.producers.adapters[]?; .id == "coderabbit" and .status == "ok")
    then {version: 1, head_sha,
          findings: ([.findings[]? | select(dims == ["coderabbit"] and (.file | type == "string"))
                      | {severity, file, description: (.description | cut)}
                        + ((.line | tostring | tonumber? // null) as $l
                           | if $l != null and $l > 0 then {line: $l} else {} end)
                        + ((.remediation | cut) as $r | if $r != null and $r != "" then {remediation: $r} else {} end)]
                     | sort_by(.severity | sev_rank) | .[0:$max])}
    else empty end' "${result}" 2>/dev/null)" || return 0
  [[ -n "${payload}" ]] || return 0
  payload="$(jq -c "${memory_filter}" <<<"${payload}" 2>/dev/null)" || return 0
  encoded="$(printf '%s' "${payload}" | base64 | tr -d '\n')"
  if (( ${#encoded} > _MAX_ENCODED )); then
    payload="$(jq -c '.findings |= map(del(.remediation))' <<<"${payload}")"
    encoded="$(printf '%s' "${payload}" | base64 | tr -d '\n')"
  fi
  (( ${#encoded} <= _MAX_ENCODED )) || return 0
  printf '%s%s -->\n' "${_MARKER_PREFIX}" "${encoded}"
}

run_self_test() {
  local t fail=0 head prior env out
  t="$(mktemp -d)"
  trap 'rm -rf "${t:-}"' RETURN
  _RUN_DIR="${t}/run"
  mkdir -p "${_RUN_DIR}"
  ok() { echo "PASS $1"; }
  no() { echo "FAIL $1" >&2; fail=1; }
  head="$(printf 'a%.0s' {1..40})"
  prior="$(printf 'b%.0s' {1..40})"

  # marker: only CodeRabbit-only findings, and only when CodeRabbit completed.
  jq -n --arg sha "${prior}" '{head_sha: $sha, action: "comment",
    producers: {adapters: [{id: "coderabbit", status: "ok"}]},
    findings: [
      {severity: "medium", dimension: "coderabbit", category: "coderabbit", file: "a.ts", line: 10, description: "Guard the empty list.", remediation: "if (!x) return;"},
      {severity: "low", dimension: "coderabbit", category: "coderabbit", file: "b.ts", line: "4", description: "Rename the helper."},
      {severity: "high", dimension: "correctness, coderabbit", category: "logic-error", file: "c.ts", line: 3, description: "Merged into a reviewer finding."},
      {severity: "high", dimension: "correctness", category: "logic-error", file: "d.ts", line: 3, description: "Reviewer finding."}]}' > "${t}/result.json"
  out="$(marker "${t}/result.json")"
  if [[ "${out}" =~ ^'<!-- coderabbit-memory-v1:'[A-Za-z0-9+/=]+' -->'$ ]] \
     && printf '%s' "${out}" | sed -E 's/^<!-- coderabbit-memory-v1:(.*) -->$/\1/' | base64 --decode \
        | jq -e --arg sha "${prior}" '.head_sha == $sha and ([.findings[] | [.file, .line]] == [["a.ts", 10], ["b.ts", 4]])
            and .findings[0].remediation == "if (!x) return;"' >/dev/null; then
    ok "marker records the CodeRabbit-only findings"
  else
    no "marker records the CodeRabbit-only findings"
  fi
  jq '.producers.adapters[0].status = "error"' "${t}/result.json" > "${t}/result-err.json"
  [[ -z "$(marker "${t}/result-err.json")" ]] && ok "no marker when CodeRabbit did not complete" \
    || no "no marker when CodeRabbit did not complete"

  # capture: verified provenance, exactly one marker in the current section,
  # and the head the runner says the prior review evaluated.
  # As the runner posts it: its own markers first, then this one.
  v2='<!-- fullsend:review-findings-v2:e30= -->'
  printf '<!-- fullsend:review-agent -->\n%s\n%s\nbody\n<!-- sticky:history-start -->\n%s\n%s\n' "${v2}" "${out}" "${v2}" "${out}" > "${t}/prior.md"
  PRIOR_REVIEW_FILE="${t}/prior.md" PRIOR_REVIEW_PROVENANCE=bot-verified PRIOR_REVIEW_SHA="${prior}" capture >/dev/null
  [[ "$(prior_sha)" == "${prior}" ]] && ok "capture reads the current section's marker" || no "capture reads the current section's marker"
  PRIOR_REVIEW_FILE="${t}/prior.md" PRIOR_REVIEW_PROVENANCE=none PRIOR_REVIEW_SHA="${prior}" capture >/dev/null
  [[ -z "$(prior_sha)" ]] && ok "capture ignores an unverified review" || no "capture ignores an unverified review"
  PRIOR_REVIEW_FILE="${t}/prior.md" PRIOR_REVIEW_PROVENANCE=bot-verified PRIOR_REVIEW_SHA="${head}" capture >/dev/null
  [[ -z "$(prior_sha)" ]] && ok "capture ignores a marker for another head" || no "capture ignores a marker for another head"
  printf '%s\n%s\nbody\n%s\n' "${v2}" "${out}" "${out}" > "${t}/two.md"
  PRIOR_REVIEW_FILE="${t}/two.md" PRIOR_REVIEW_PROVENANCE=bot-verified PRIOR_REVIEW_SHA="${prior}" capture >/dev/null
  [[ "$(prior_sha)" == "${prior}" ]] && ok "capture reads only the line after the runner's marker" \
    || no "capture reads only the line after the runner's marker"
  printf 'Review\n%s\nbody\n' "${out}" > "${t}/loose.md"
  PRIOR_REVIEW_FILE="${t}/loose.md" PRIOR_REVIEW_PROVENANCE=bot-verified PRIOR_REVIEW_SHA="${prior}" capture >/dev/null
  [[ -z "$(prior_sha)" ]] && ok "capture ignores a marker the runner's marker does not precede" \
    || no "capture ignores a marker the runner's marker does not precede"
  printf '%s\n%s%s -->\n' "${v2}" "${_MARKER_PREFIX}" "$(jq -cn --arg sha "${prior}" '{version: 1, head_sha: $sha, findings: [{severity: "low", file: "../x", description: "Path escapes the repo."}]}' | base64 | tr -d '\n')" > "${t}/bad.md"
  PRIOR_REVIEW_FILE="${t}/bad.md" PRIOR_REVIEW_PROVENANCE=bot-verified PRIOR_REVIEW_SHA="${prior}" capture >/dev/null 2>&1
  [[ -z "$(prior_sha)" ]] && ok "capture rejects an invalid payload" || no "capture rejects an invalid payload"

  # scope, same head: the prior findings as they were (the CLI did not run).
  PRIOR_REVIEW_FILE="${t}/prior.md" PRIOR_REVIEW_PROVENANCE=bot-verified PRIOR_REVIEW_SHA="${prior}" capture >/dev/null
  printf '%s' '{"id":"coderabbit","dimension":"coderabbit","kind":"cli-adapter","output":"findings","status":"ok","review":{"outcome":"reused-prior-review"},"findings":[]}' > "${_RUN_DIR}/coderabbit.json"
  PR_HEAD_SHA="${prior}" scope >/dev/null
  jq -e '([.findings[] | [.file, .line]] == [["a.ts", "10"], ["b.ts", "4"]]) and .review.memory.mode == "same-head"' \
    "${_RUN_DIR}/coderabbit.json" >/dev/null && ok "same head keeps the prior findings" || no "same head keeps the prior findings"

  # scope-base: only when this head adds commits to the captured head.
  gh() { printf '%s' "${GH_STUB}"; }
  GH_STUB='{"status":"ahead","files":[{"filename":"a.ts","status":"modified","patch":"@@ -3,0 +3,2 @@\n+x\n+y\n@@ -38,1 +40,1 @@\n-a\n+b"},{"filename":"b.ts","status":"modified","patch":"@@ -4,1 +4,1 @@\n-a\n+b"}]}'
  [[ "$(REPO=o/r PR_HEAD_SHA="${head}" scope_base)" == "${prior}" ]] && ok "scope-base: a push that adds commits is scoped" \
    || no "scope-base: a push that adds commits is scoped"
  GH_STUB='{"status":"diverged","files":[]}'
  [[ -z "$(REPO=o/r PR_HEAD_SHA="${head}" scope_base)" && ! -e "${_RUN_DIR}/coderabbit-changes.json" ]] \
    && ok "scope-base: a rebase is a full review" || no "scope-base: a rebase is a full review"
  [[ -z "$(REPO=o/r PR_HEAD_SHA="${prior}" scope_base)" ]] && ok "scope-base: none on the same head" \
    || no "scope-base: none on the same head"
  GH_STUB='{"status":"ahead","files":[{"filename":"a.ts","status":"modified","patch":"@@ -3,0 +3,2 @@\n+x\n+y\n@@ -38,1 +40,1 @@\n-a\n+b"},{"filename":"b.ts","status":"modified","patch":"@@ -4,1 +4,1 @@\n-a\n+b"}]}'
  REPO=o/r PR_HEAD_SHA="${head}" scope_base >/dev/null

  # scope, scoped review: a.ts changed at lines 3-4 (two lines added above
  # line 10, so its finding moves to 12) and at 40; b.ts changed at line 4, so
  # its finding is not carried. Every new finding is kept.
  printf '%s' '{"id":"coderabbit","dimension":"coderabbit","kind":"cli-adapter","output":"findings","status":"ok","review":{"scope_base":"'"${prior}"'"},"findings":[
    {"severity":"low","category":"coderabbit","file":"a.ts","line":"41","description":"On the change at 40.","actionable":true},
    {"severity":"medium","category":"coderabbit","file":"b.ts","line":"4","description":"On the change at 4.","actionable":true}]}' > "${_RUN_DIR}/coderabbit.json"
  PR_HEAD_SHA="${head}" scope >/dev/null
  jq -e '([.findings[] | [.file, .line, .description]] == [
            ["a.ts", "12", "Guard the empty list."],
            ["b.ts", "4", "On the change at 4."],
            ["a.ts", "41", "On the change at 40."]])
         and .review.memory.mode == "incremental"
         and .review.memory.carried_from_prior == 1
         and .review.memory.prior_not_carried_code_changed == 1
         and .review.memory.new_findings == 2' \
    "${_RUN_DIR}/coderabbit.json" >/dev/null && ok "scoped review: prior carried and shifted, every new finding kept" \
    || { no "scoped review: prior carried and shifted, every new finding kept"; jq . "${_RUN_DIR}/coderabbit.json" >&2; }

  # A full review (not scoped to the prior head) is used as it is.
  env='{"id":"coderabbit","dimension":"coderabbit","kind":"cli-adapter","output":"findings","status":"ok","review":{},"findings":[{"severity":"medium","category":"coderabbit","file":"z.ts","line":"1","description":"From a full review.","actionable":true}]}'
  printf '%s' "${env}" > "${_RUN_DIR}/coderabbit.json"
  PR_HEAD_SHA="${head}" scope >/dev/null
  jq -e '(.findings | length == 1) and (.review | has("memory") | not)' "${_RUN_DIR}/coderabbit.json" >/dev/null \
    && ok "a full review is used as it is" || no "a full review is used as it is"
  printf '%s' '{"id":"coderabbit","status":"error","reason":"review-failed","findings":[]}' > "${_RUN_DIR}/coderabbit.json"
  PR_HEAD_SHA="${prior}" scope >/dev/null
  jq -e '.status == "error" and (.findings | length == 0)' "${_RUN_DIR}/coderabbit.json" >/dev/null \
    && ok "a failed CodeRabbit run stays failed" || no "a failed CodeRabbit run stays failed"
  unset -f gh

  [[ "${fail}" -eq 0 ]] || return 1
  echo "PASS CodeRabbit re-review memory"
}

case "${1:-}" in
  capture) capture ;;
  scope-base) scope_base ;;
  scope) scope ;;
  marker) marker "${2:?result file}" ;;
  --self-test) run_self_test ;;
  *) echo "usage: $0 capture|scope-base|scope|marker <result.json>|--self-test" >&2; exit 2 ;;
esac
