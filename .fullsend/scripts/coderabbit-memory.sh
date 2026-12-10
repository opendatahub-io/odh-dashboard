#!/usr/bin/env bash
# shellcheck disable=SC2015,SC2016 # jq programs are single-quoted on purpose; self-test asserts use a && b || c
# CodeRabbit re-review memory: a re-review keeps what CodeRabbit already said
# about code that has not changed, and takes new findings only where the
# code changed. CodeRabbit's own PR-attached review works this way (it
# reviews the commits pushed since its last review). Run from Fullsend, the
# CLI reviews the whole branch from scratch every time and reports a
# different sample of issues each run, so every push surfaced older issues
# as new ones.
#
# Three steps, all run on the host:
#
#   capture  pre-review.sh, before the stock script rewrites
#            PRIOR_REVIEW_FILE: reads the coderabbit-memory marker
#            post-review.sh wrote into the previous review and writes
#            .run/coderabbit-prior.json. Only from a prior review whose
#            author the runner verified, and only for the head it reviewed.
#   scope    pre-review.sh, after the adapters ran and before their envelopes
#            are aggregated: rewrites .run/coderabbit.json.
#              - Same head as the prior review: the prior findings, as they
#                were (the adapter does not run the CLI again).
#              - A push that only adds commits: prior findings are kept
#                unless the code near them changed (their lines are shifted
#                to the new head); new findings are kept only near the
#                changed lines.
#              - A rebase or force push: per file. A file whose change
#                against the base is identical keeps its prior findings;
#                a file whose change differs takes this run's findings.
#   marker   post-review.sh: the marker line recording the CodeRabbit
#            findings this review posted, for the next run's capture.
#
# Fails open: without a usable prior review, or when GitHub cannot say what
# changed, CodeRabbit's full review is used as it is today.
#
# Usage:
#   coderabbit-memory.sh capture
#   coderabbit-memory.sh scope
#   coderabbit-memory.sh marker <result.json>
#   coderabbit-memory.sh --self-test
set -euo pipefail

_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
_RUN_DIR="${_DIR}/../.run"
_MARKER_PREFIX='<!-- fullsend:coderabbit-memory-v1:'
# Bounds on what one review records: the marker sits at the top of the
# sticky comment, and GitHub caps a comment at 65,536 characters.
_MAX_FINDINGS=30
_MAX_TEXT=800
_MAX_ENCODED=16000
# A prior finding whose line is this close to changed code is dropped; a new
# finding is kept when its line is this close to changed code.
_PRIOR_MARGIN=3
_FRESH_MARGIN=5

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
    "${PRIOR_REVIEW_FILE}" | grep -E '^<!-- fullsend:coderabbit-memory-v1:[A-Za-z0-9+/=]+ -->$' || true)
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

# What changed between the prior head and this one, as JSON:
#   {mode: "incremental", files: [{filename, previous_filename, status, patch}]}
#   {mode: "file-level", before: {file: change}, now: {file: change}}
# Fails when GitHub cannot say. Uses GH_TOKEN from the caller.
changes_since() {
  local repo="$1" base_ref="$2" prior="$3" head="$4" cmp before now
  cmp="$(gh api "repos/${repo}/compare/${prior}...${head}?per_page=100")" || return 1
  if jq -e '.status == "ahead" and ((.files // []) | length) < 300' <<<"${cmp}" >/dev/null; then
    jq -c '{mode: "incremental", files: [.files[] | {filename, previous_filename, status, patch}]}' <<<"${cmp}"
    return 0
  fi
  # Rebased or force-pushed: compare each file's change against the base.
  [[ "${base_ref}" =~ ^[A-Za-z0-9._/-]+$ ]] || return 1
  before="$(gh api "repos/${repo}/compare/${base_ref}...${prior}?per_page=100")" || return 1
  now="$(gh api "repos/${repo}/compare/${base_ref}...${head}?per_page=100")" || return 1
  jq -cn --argjson before "${before}" --argjson now "${now}" '
    def changes: [(.files // [])[] | {key: .filename,
      value: ((.patch // ("nopatch:" + (.sha // ""))) | split("\n")
              | map(select(test("^[-+]") and (test("^(\\+\\+\\+|---) ") | not))) | join("\n"))}]
      | from_entries;
    if (($before.files // []) | length) >= 300 or (($now.files // []) | length) >= 300
    then error("compare truncated")
    else {mode: "file-level", before: ($before | changes), now: ($now | changes)} end'
}

# The scoping itself: envelope + prior memory + changes -> envelope.
scope_filter='
  def hunks: [(.patch // "") | scan("@@ -([0-9]+)(?:,([0-9]+))? \\+([0-9]+)(?:,([0-9]+))? @@")
              | {os: (.[0] | tonumber), ol: ((.[1] // "1") | tonumber),
                 ns: (.[2] | tonumber), nl: ((.[3] // "1") | tonumber)}];
  def near($start; $len; $margin): . >= ($start - $margin) and . <= ($start + ([$len, 1] | max) + $margin);
  def lineno: if . == null then null else (tostring | tonumber? // null) end;
  def sev_rank: {"critical": 0, "high": 1, "medium": 2, "low": 3, "info": 4}[.] // 5;
  # A new high or critical finding is kept wherever it is: the first review
  # missing a serious bug is no reason to keep it hidden.
  def serious: .severity | IN("high", "critical");
  def as_row: {severity, category: "coderabbit", file, description, actionable: true}
    + (if .line == null then {} else {line: (.line | tostring)} end)
    + (if .remediation == null then {} else {remediation} end);
  ($prior.findings) as $pf
  | (.findings // []) as $fresh
  | (if $changes.mode == "same-head" then
       {carried: $pf, kept: [$fresh[] | select(serious)], dropped_fresh: [$fresh[] | select(serious | not)], dropped_prior: []}
     elif $changes.mode == "incremental" then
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
         def keep_fresh:
           . as $f | ($f.line | lineno) as $ln
           | (file_of($f.file)) as $c
           | if serious then true
             elif $c == null then false
             elif $c.patch == null or $ln == null then true
             else any(($c | hunks)[]; . as $k | $ln | near($k.ns; $k.nl; $mfresh)) end;
       {carried: [$pf[] | carry_prior],
        kept: [$fresh[] | select(keep_fresh)],
        dropped_fresh: [$fresh[] | select(keep_fresh | not)],
        dropped_prior: [$pf[] | select([carry_prior] | length == 0)]}
     else
       def same($file): ($changes.before[$file] != null) and $changes.before[$file] == $changes.now[$file];
       {carried: [$pf[] | select(same(.file))],
        kept: [$fresh[] | select(serious or (same(.file) | not))],
        dropped_fresh: [$fresh[] | select(same(.file) and (serious | not))],
        dropped_prior: [$pf[] | select(same(.file) | not)]}
     end) as $s
  | .findings = ([($s.carried[] | as_row), $s.kept[]]
                 | to_entries | sort_by([(.value.severity | sev_rank), .key]) | map(.value) | .[0:50])
  | .review = ((.review // {}) + {memory: {
      prior_head_sha: $prior.head_sha,
      mode: $changes.mode,
      carried_from_prior: ($s.carried | length),
      prior_dropped_code_changed: ($s.dropped_prior | length),
      new_kept_on_changed_code: ($s.kept | length),
      new_dropped_on_unchanged_code: ($s.dropped_fresh | length),
      new_dropped: [$s.dropped_fresh[] | {severity, file, line, description: (.description | .[0:300])}]}})'

# scope: REPO, PR_BASE_REF, PR_HEAD_SHA, GH_TOKEN.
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
  elif [[ ! "${REPO:-}" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ || ! "${PR_HEAD_SHA:-}" =~ ^[0-9a-f]{40}$ ]] \
      || ! changes="$(changes_since "${REPO}" "${PR_BASE_REF:-}" "${prior}" "${PR_HEAD_SHA}")"; then
    echo "::warning::CodeRabbit memory: could not tell what changed since ${prior}; full CodeRabbit review"
    return 0
  fi
  tmp="$(mktemp)"
  if jq --slurpfile prior "${memory}" --argjson changes "${changes}" \
      --argjson mprior "${_PRIOR_MARGIN}" --argjson mfresh "${_FRESH_MARGIN}" \
      '$prior[0] as $prior | '"${scope_filter}" "${envelope}" > "${tmp}"; then
    mv "${tmp}" "${envelope}"
    echo "CodeRabbit memory: $(jq -c '.review.memory | del(.new_dropped)' "${envelope}")"
  else
    rm -f "${tmp}"
    echo "::warning::CodeRabbit memory could not be applied; full CodeRabbit review"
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
  if [[ "${out}" =~ ^'<!-- fullsend:coderabbit-memory-v1:'[A-Za-z0-9+/=]+' -->'$ ]] \
     && printf '%s' "${out}" | sed -E 's/^<!-- fullsend:coderabbit-memory-v1:(.*) -->$/\1/' | base64 --decode \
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
  printf 'Review\n%s\nbody\n<!-- sticky:history-start -->\n%s\n' "${out}" "${out}" > "${t}/prior.md"
  PRIOR_REVIEW_FILE="${t}/prior.md" PRIOR_REVIEW_PROVENANCE=bot-verified PRIOR_REVIEW_SHA="${prior}" capture >/dev/null
  [[ "$(prior_sha)" == "${prior}" ]] && ok "capture reads the current section's marker" || no "capture reads the current section's marker"
  PRIOR_REVIEW_FILE="${t}/prior.md" PRIOR_REVIEW_PROVENANCE=none PRIOR_REVIEW_SHA="${prior}" capture >/dev/null
  [[ -z "$(prior_sha)" ]] && ok "capture ignores an unverified review" || no "capture ignores an unverified review"
  PRIOR_REVIEW_FILE="${t}/prior.md" PRIOR_REVIEW_PROVENANCE=bot-verified PRIOR_REVIEW_SHA="${head}" capture >/dev/null
  [[ -z "$(prior_sha)" ]] && ok "capture ignores a marker for another head" || no "capture ignores a marker for another head"
  printf '%s\n%s\n' "${out}" "${out}" > "${t}/two.md"
  PRIOR_REVIEW_FILE="${t}/two.md" PRIOR_REVIEW_PROVENANCE=bot-verified PRIOR_REVIEW_SHA="${prior}" capture >/dev/null
  [[ -z "$(prior_sha)" ]] && ok "capture ignores two markers" || no "capture ignores two markers"
  printf '%s%s -->\n' "${_MARKER_PREFIX}" "$(jq -cn --arg sha "${prior}" '{version: 1, head_sha: $sha, findings: [{severity: "low", file: "../x", description: "Path escapes the repo."}]}' | base64 | tr -d '\n')" > "${t}/bad.md"
  PRIOR_REVIEW_FILE="${t}/bad.md" PRIOR_REVIEW_PROVENANCE=bot-verified PRIOR_REVIEW_SHA="${prior}" capture >/dev/null 2>&1
  [[ -z "$(prior_sha)" ]] && ok "capture rejects an invalid payload" || no "capture rejects an invalid payload"

  # scope, same head: the prior findings as they were; this run's are unused.
  PRIOR_REVIEW_FILE="${t}/prior.md" PRIOR_REVIEW_PROVENANCE=bot-verified PRIOR_REVIEW_SHA="${prior}" capture >/dev/null
  env='{"id":"coderabbit","dimension":"coderabbit","kind":"cli-adapter","output":"findings","status":"ok","review":{},"findings":[{"severity":"medium","category":"coderabbit","file":"z.ts","line":"1","description":"A new sample on the same code.","actionable":true}]}'
  printf '%s' "${env}" > "${_RUN_DIR}/coderabbit.json"
  PR_HEAD_SHA="${prior}" scope >/dev/null
  jq -e '([.findings[] | [.file, .line]] == [["a.ts", "10"], ["b.ts", "4"]])
         and .review.memory.mode == "same-head" and .review.memory.new_dropped_on_unchanged_code == 1' \
    "${_RUN_DIR}/coderabbit.json" >/dev/null && ok "same head keeps the prior findings" || no "same head keeps the prior findings"

  # scope, added commits: a.ts changed at lines 3-4 (two lines added above
  # line 10, so its finding moves to 12) and at 40; b.ts changed at line 4,
  # so its finding is dropped; c.ts is untouched.
  changes_since() {
    jq -cn '{mode: "incremental", files: [
      {filename: "a.ts", status: "modified", patch: "@@ -3,0 +3,2 @@\n+x\n+y\n@@ -38,1 +40,1 @@\n-a\n+b"},
      {filename: "b.ts", status: "modified", patch: "@@ -4,1 +4,1 @@\n-a\n+b"}]}'
  }
  printf '%s' '{"id":"coderabbit","dimension":"coderabbit","kind":"cli-adapter","output":"findings","status":"ok","review":{},"findings":[
    {"severity":"low","category":"coderabbit","file":"a.ts","line":"41","description":"Near the change at 40.","actionable":true},
    {"severity":"medium","category":"coderabbit","file":"a.ts","line":"80","description":"Old code, new sample.","actionable":true},
    {"severity":"medium","category":"coderabbit","file":"c.ts","line":"5","description":"Untouched file, new sample.","actionable":true},
    {"severity":"low","category":"coderabbit","file":"b.ts","description":"No line on a changed file.","actionable":true},
    {"severity":"high","category":"coderabbit","file":"c.ts","line":"9","description":"A serious bug the first review missed.","actionable":true}]}' > "${_RUN_DIR}/coderabbit.json"
  REPO=o/r PR_BASE_REF=main PR_HEAD_SHA="${head}" scope >/dev/null
  jq -e '([.findings[] | [.file, .line, .description]] == [
            ["c.ts", "9", "A serious bug the first review missed."],
            ["a.ts", "12", "Guard the empty list."],
            ["a.ts", "41", "Near the change at 40."],
            ["b.ts", null, "No line on a changed file."]])
         and .review.memory.mode == "incremental"
         and .review.memory.prior_dropped_code_changed == 1
         and .review.memory.new_dropped_on_unchanged_code == 2' \
    "${_RUN_DIR}/coderabbit.json" >/dev/null && ok "added commits: prior kept and shifted, new kept near changes or when serious" \
    || { no "added commits: prior kept and shifted, new kept near changes or when serious"; jq . "${_RUN_DIR}/coderabbit.json" >&2; }

  # scope, rebase: a.ts's change against the base is identical (keeps the
  # prior finding), b.ts's differs (takes this run's).
  changes_since() { jq -cn '{mode: "file-level", before: {"a.ts": "+x", "b.ts": "+y"}, now: {"a.ts": "+x", "b.ts": "+z"}}'; }
  printf '%s' '{"id":"coderabbit","dimension":"coderabbit","kind":"cli-adapter","output":"findings","status":"ok","review":{},"findings":[
    {"severity":"medium","category":"coderabbit","file":"a.ts","line":"30","description":"New sample on an unchanged file.","actionable":true},
    {"severity":"medium","category":"coderabbit","file":"b.ts","line":"9","description":"On the changed file.","actionable":true}]}' > "${_RUN_DIR}/coderabbit.json"
  REPO=o/r PR_BASE_REF=main PR_HEAD_SHA="${head}" scope >/dev/null
  jq -e '([.findings[] | [.file, .line]] == [["a.ts", "10"], ["b.ts", "9"]]) and .review.memory.mode == "file-level"' \
    "${_RUN_DIR}/coderabbit.json" >/dev/null && ok "rebase: per-file memory" || no "rebase: per-file memory"

  # Fails open: GitHub cannot say what changed, or CodeRabbit failed.
  changes_since() { return 1; }
  printf '%s' "${env}" > "${_RUN_DIR}/coderabbit.json"
  REPO=o/r PR_BASE_REF=main PR_HEAD_SHA="${head}" scope >/dev/null 2>&1
  jq -e '(.findings | length == 1) and (.review | has("memory") | not)' "${_RUN_DIR}/coderabbit.json" >/dev/null \
    && ok "fails open to the full review" || no "fails open to the full review"
  printf '%s' '{"id":"coderabbit","status":"error","reason":"review-failed","findings":[]}' > "${_RUN_DIR}/coderabbit.json"
  PR_HEAD_SHA="${prior}" scope >/dev/null
  jq -e '.status == "error" and (.findings | length == 0)' "${_RUN_DIR}/coderabbit.json" >/dev/null \
    && ok "a failed CodeRabbit run stays failed" || no "a failed CodeRabbit run stays failed"

  [[ "${fail}" -eq 0 ]] || return 1
  echo "PASS CodeRabbit re-review memory"
}

case "${1:-}" in
  capture) capture ;;
  scope) scope ;;
  marker) marker "${2:?result file}" ;;
  --self-test) run_self_test ;;
  *) echo "usage: $0 capture|scope|marker <result.json>|--self-test" >&2; exit 2 ;;
esac
