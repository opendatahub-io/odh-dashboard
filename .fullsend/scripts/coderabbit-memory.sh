#!/usr/bin/env bash
# shellcheck disable=SC2015,SC2016 # jq programs are single-quoted on purpose; self-test asserts use a && b || c
# CodeRabbit re-review checkpoint. CodeRabbit's own PR-attached review looks
# only at the commits pushed since its last review. Run from Fullsend, the CLI
# reviewed the whole branch on every push and reported a different sample of
# issues each time, so older issues on untouched code kept arriving as new.
# A re-review now asks CodeRabbit only about the commits since the last head
# it reviewed (fetch-coderabbit-context.sh, given the base by pre-review.sh).
# CodeRabbit's earlier findings are not kept here: they are in the review
# ledger with the reviewers' findings (post-review.sh), and the review answers
# them there like any other prior finding.
#
# Four steps, all run on the host:
#
#   capture     pre-review.sh, before the stock script rewrites
#               PRIOR_REVIEW_FILE: reads the checkpoint marker post-review.sh
#               wrote into the previous review (the head CodeRabbit reviewed
#               through) into .run/coderabbit-prior.json. Only from a prior
#               review whose author the runner verified, and only for the
#               head it reviewed.
#   check-base  pre-review.sh, before scope-base: records the PR's base
#               branch for marker, and drops the captured checkpoint when it
#               was written for another base branch (the PR was retargeted),
#               so CodeRabbit reviews the whole PR again.
#   scope-base  pre-review.sh, before the adapters run: prints that head when
#               this head only adds commits to it, so CodeRabbit reviews just
#               those commits. Prints nothing otherwise (first review, no
#               head CodeRabbit ever finished, rebase, force push).
#   scope       pre-review.sh, after the adapters ran: records on
#               .run/coderabbit.json how the review was scoped. It never adds
#               or removes a finding.
#   marker      post-review.sh: the checkpoint marker. When CodeRabbit
#               completed in this review, the head it reviewed. When it did
#               not (fetch-coderabbit-context.sh retries a quick failure
#               first), the checkpoint this review started from, carried to
#               this head, so the next run reviews every commit since the last
#               head CodeRabbit finished instead of the whole PR.
#
# Nothing CodeRabbit reports is filtered out. Fails open to the full review.
#
# Usage:
#   coderabbit-memory.sh capture
#   coderabbit-memory.sh check-base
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

# The shape a memory payload must have. Used on capture (untrusted input from
# a comment body) and on marker (before it is written).
memory_filter='
  def safe_path:
    type == "string" and length > 0 and length <= 512 and . != "N/A" and
    test("^[ -~]+$") and
    (test("(^/|/$|//|(^|/)\\.\\.?(/|$)|[\\\\\\r\\n<>])") | not);
  def safe_text: type == "string" and length > 0 and length <= 4000;
  if type == "object"
     and ((keys - ["version", "head_sha", "carried_to", "base_ref", "base_sha", "findings"]) | length == 0)
     and .version == 1
     and (.head_sha | type == "string" and test("^[0-9a-f]{40}$"))
     and (.carried_to == null or (.carried_to | type == "string" and test("^[0-9a-f]{40}$")))
     and (.base_ref == null or (.base_ref | type == "string" and test("^[A-Za-z0-9._/-]{1,255}$")))
     and (.base_sha == null or (.base_sha | type == "string" and test("^[0-9a-f]{40}$")))
     and (.findings | type == "array" and length == 0)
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
  local -a markers=()
  local line
  rm -f "${out}"
  [[ -n "${PRIOR_REVIEW_FILE:-}" && -s "${PRIOR_REVIEW_FILE}" ]] || return 0
  case "${PRIOR_REVIEW_PROVENANCE:-none}" in
    app-verified|bot-verified) ;;
    *) echo "CodeRabbit memory: prior review not verified; full CodeRabbit review"; return 0 ;;
  esac
  # Only the current section: older sections in the sticky history describe
  # older heads.
  # A read loop, not mapfile: macOS still ships bash 3.2.
  while IFS= read -r line; do
    markers+=("${line}")
  done < <(awk '/<!-- sticky:history-start -->/{exit} {sub(/\r$/, ""); print}' \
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
          | if $sha == "" or .head_sha == $sha or .carried_to == $sha then . else error("head mismatch") end' \
      > "${out}.tmp" 2>/dev/null; then
    mv "${out}.tmp" "${out}"
    echo "CodeRabbit memory: CodeRabbit last reviewed through $(jq -r '.head_sha' "${out}")"
  else
    rm -f "${out}.tmp"
    echo "::warning::CodeRabbit memory in the prior review is invalid; full CodeRabbit review"
  fi
}

# The commit the PR diff is taken from (merge base of the base branch tip and
# the head), or nothing. Uses GH_TOKEN from the caller.
merge_base() {
  [[ "${REPO:-}" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ && "${PR_BASE_SHA:-}" =~ ^[0-9a-f]{40}$ \
     && "${PR_HEAD_SHA:-}" =~ ^[0-9a-f]{40}$ ]] || return 0
  gh api "repos/${REPO}/compare/${PR_BASE_SHA}...${PR_HEAD_SHA}?per_page=1" --jq '.merge_base_commit.sha' 2>/dev/null \
    | grep -E '^[0-9a-f]{40}$' || true
}

# check-base: PR_BASE_REF, and REPO, PR_BASE_SHA, PR_HEAD_SHA, GH_TOKEN for
# the merge base. A checkpoint covers the PR diff against the base branch it
# was written for. A retargeted PR has a different diff, so the checkpoint
# (and one written before base_ref was recorded) is dropped. So is one for
# another merge base: a rewritten base branch, or main merged into the PR,
# changes the PR diff in ways the head-to-head compare of scope-base cannot
# see, so CodeRabbit reviews the whole PR once.
check_base() {
  local base="${PR_BASE_REF:-}" recorded mb recorded_mb
  mkdir -p "${_RUN_DIR}"
  if [[ "${base}" =~ ^[A-Za-z0-9._/-]{1,255}$ ]]; then
    printf '%s\n' "${base}" > "${_RUN_DIR}/coderabbit-base-ref"
  else
    rm -f "${_RUN_DIR}/coderabbit-base-ref"
    base=""
  fi
  mb="$(merge_base)"
  if [[ -n "${mb}" ]]; then
    printf '%s\n' "${mb}" > "${_RUN_DIR}/coderabbit-merge-base"
  else
    rm -f "${_RUN_DIR}/coderabbit-merge-base"
  fi
  [[ -s "${_RUN_DIR}/coderabbit-prior.json" ]] || return 0
  recorded="$(jq -r '.base_ref // empty' "${_RUN_DIR}/coderabbit-prior.json" 2>/dev/null || true)"
  if [[ -z "${base}" || "${recorded}" != "${base}" ]]; then
    rm -f "${_RUN_DIR}/coderabbit-prior.json"
    echo "CodeRabbit memory: written for base '${recorded:-unknown}', the PR targets '${base:-unknown}'; full CodeRabbit review"
    return 0
  fi
  recorded_mb="$(jq -r '.base_sha // empty' "${_RUN_DIR}/coderabbit-prior.json" 2>/dev/null || true)"
  if [[ -z "${mb}" || "${recorded_mb}" != "${mb}" ]]; then
    rm -f "${_RUN_DIR}/coderabbit-prior.json"
    echo "CodeRabbit memory: merge base '${mb:-unknown}', reviewed against '${recorded_mb:-unknown}'; full CodeRabbit review"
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

# scope: PR_HEAD_SHA, and .run/coderabbit-changes.json from scope-base.
# Records on the envelope how this run's CodeRabbit review was scoped. It
# never adds or removes a finding: CodeRabbit's earlier findings are in the
# review ledger, and the review answers them there.
scope() {
  local envelope="${_RUN_DIR}/coderabbit.json" prior mode tmp
  [[ -s "${_RUN_DIR}/coderabbit-prior.json" && -s "${envelope}" ]] || return 0
  if ! jq -e '.status == "ok" and (.findings | type == "array")' "${envelope}" >/dev/null 2>&1; then
    echo "CodeRabbit memory: CodeRabbit did not complete; its status is reported as it is"
    return 0
  fi
  prior="$(prior_sha)"
  if [[ "${prior}" == "${PR_HEAD_SHA:-}" ]]; then
    mode=same-head
  elif jq -e --arg prior "${prior}" '.review.scope_base == $prior' "${envelope}" >/dev/null 2>&1; then
    mode=incremental
  else
    mode=full
  fi
  tmp="$(mktemp)"
  if jq --arg prior "${prior}" --arg mode "${mode}" \
      '.review = ((.review // {}) + {memory: {prior_head_sha: $prior, mode: $mode, new_findings: (.findings | length)}})' \
      "${envelope}" > "${tmp}"; then
    mv "${tmp}" "${envelope}"
    echo "CodeRabbit memory: $(jq -c '.review.memory' "${envelope}")"
  else
    rm -f "${tmp}"
  fi
}

# marker <result.json> [unfiltered-result.json]: the marker line for the CodeRabbit findings this
# review posts. When CodeRabbit did not complete, the checkpoint this review
# started from (check-base kept it, so it is for this base and merge base),
# carried to this head: CodeRabbit's findings up to that head are still in
# the ledger, and the next run reviews every commit after it. Nothing when
# there is no such checkpoint (the next run then reviews in full). Findings
# the relay merged into a reviewer's finding belong to the reviewer ledger,
# not here.
marker() {
  local result="$1" unfiltered="${2:-$1}" payload encoded base="" mb=""
  [[ -f "${unfiltered}" ]] || unfiltered="${result}"
  base="$(head -n1 "${_RUN_DIR}/coderabbit-base-ref" 2>/dev/null || true)"
  mb="$(head -n1 "${_RUN_DIR}/coderabbit-merge-base" 2>/dev/null || true)"
  if [[ -s "${_RUN_DIR}/coderabbit-prior.json" ]] \
     && jq -e --slurpfile unfiltered "${unfiltered}" '
          (.head_sha | type == "string" and test("^[0-9a-f]{40}$"))
          and any(.producers.adapters[]?; .id == "coderabbit" and .status != "ok")
          and all(.findings[]?, $unfiltered[0].findings[]?; .category != "coderabbit")' \
          "${result}" >/dev/null 2>&1; then
    payload="$(jq -c --slurpfile result "${result}" '
      {version: 1, head_sha, findings: []}
      + (if .base_ref then {base_ref} else {} end)
      + (if .base_sha then {base_sha} else {} end)
      + {carried_to: $result[0].head_sha}' "${_RUN_DIR}/coderabbit-prior.json" 2>/dev/null)" || return 0
    payload="$(jq -c "${memory_filter}" <<<"${payload}" 2>/dev/null)" || return 0
    encoded="$(printf '%s' "${payload}" | base64 | tr -d '\n')"
    printf '%s%s -->\n' "${_MARKER_PREFIX}" "${encoded}"
    return 0
  fi
  payload="$(jq -c --slurpfile unfiltered "${unfiltered}" --arg base "${base}" --arg mb "${mb}" '
    # Only when every CodeRabbit finding this review posts is in the ledger:
    # one still in the adapter category (the relay dropped it or failed) is
    # not, so the next CodeRabbit run reviews the whole branch again. Nor
    # after a partial review (files CodeRabbit did not review, or findings
    # cut to the most severe): post-review.sh marks it incomplete-review.
    if (.head_sha | type == "string" and test("^[0-9a-f]{40}$"))
       and any(.producers.adapters[]?; .id == "coderabbit" and .status == "ok" and .reason != "incomplete-review")
       and all(.findings[]?, $unfiltered[0].findings[]?; .category != "coderabbit")
    then {version: 1, head_sha, findings: []} + (if $base == "" then {} else {base_ref: $base} end)
      + (if $mb == "" then {} else {base_sha: $mb} end)
    else empty end' "${result}" 2>/dev/null)" || return 0
  [[ -n "${payload}" ]] || return 0
  payload="$(jq -c "${memory_filter}" <<<"${payload}" 2>/dev/null)" || return 0
  encoded="$(printf '%s' "${payload}" | base64 | tr -d '\n')"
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

  # marker: the head CodeRabbit reviewed through, only when it completed, and
  # never any finding text (the findings are in the review ledger).
  jq -n --arg sha "${prior}" '{head_sha: $sha, action: "comment",
    producers: {adapters: [{id: "coderabbit", status: "ok"}]},
    findings: [
      {severity: "medium", dimension: "coderabbit", category: "edge-case", file: "a.ts", line: 10, description: "Guard the empty list.", remediation: "if (!x) return;"},
      {severity: "low", dimension: "coderabbit", category: "naming-convention", file: "b.ts", line: "4", description: "Rename the helper."},
      {severity: "high", dimension: "correctness, coderabbit", category: "logic-error", file: "c.ts", line: 3, description: "Merged into a reviewer finding."},
      {severity: "high", dimension: "correctness", category: "logic-error", file: "d.ts", line: 3, description: "Reviewer finding."}]}' > "${t}/result.json"
  out="$(marker "${t}/result.json")"
  if [[ "${out}" =~ ^'<!-- coderabbit-memory-v1:'[A-Za-z0-9+/=]+' -->'$ ]] \
     && printf '%s' "${out}" | sed -E 's/^<!-- coderabbit-memory-v1:(.*) -->$/\1/' | base64 --decode \
        | jq -e --arg sha "${prior}" '.head_sha == $sha and .findings == []' >/dev/null; then
    ok "marker records the checkpoint and no findings"
  else
    no "marker records the checkpoint and no findings"
  fi
  jq '.findings += [{severity: "low", dimension: "coderabbit", category: "coderabbit", file: "e.ts", description: "The relay left this out."}]' \
    "${t}/result.json" > "${t}/result-unrelayed.json"
  [[ -z "$(marker "${t}/result-unrelayed.json")" ]] && ok "no marker when a CodeRabbit finding is outside the ledger" \
    || no "no marker when a CodeRabbit finding is outside the ledger"
  jq '.producers.adapters[0].status = "error"' "${t}/result.json" > "${t}/result-err.json"
  [[ -z "$(marker "${t}/result-err.json")" ]] && ok "no marker when CodeRabbit did not complete on a first review" \
    || no "no marker when CodeRabbit did not complete on a first review"
  jq '.producers.adapters[0].reason = "incomplete-review"' "${t}/result.json" > "${t}/result-partial.json"
  [[ -z "$(marker "${t}/result-partial.json")" ]] && ok "no marker after a partial CodeRabbit review" \
    || no "no marker after a partial CodeRabbit review"

  # A CodeRabbit finding the severity filter hid is outside the ledger too.
  jq '.findings += [{severity: "info", dimension: "coderabbit", category: "coderabbit", file: "e.ts", description: "Hidden by the threshold."}]' \
    "${t}/result.json" > "${t}/unfiltered-unrelayed.json"
  [[ -z "$(marker "${t}/result.json" "${t}/unfiltered-unrelayed.json")" ]] \
    && ok "no marker when a CodeRabbit finding below the threshold is outside the ledger" \
    || no "no marker when a CodeRabbit finding below the threshold is outside the ledger"

  # The base branch: marker records it; check-base keeps a checkpoint for the
  # same base, and drops one for another base or none recorded.
  PR_BASE_REF=main check_base
  [[ "$(marker "${t}/result.json" | sed -E 's/^<!-- coderabbit-memory-v1:(.*) -->$/\1/' | base64 --decode | jq -r .base_ref)" == main ]] \
    && ok "marker records the PR base branch" || no "marker records the PR base branch"
  for recorded in main release-2.0 none; do
    if [[ "${recorded}" == none ]]; then
      jq -n --arg sha "${prior}" '{version: 1, head_sha: $sha, findings: []}' > "${_RUN_DIR}/coderabbit-prior.json"
    else
      jq -n --arg sha "${prior}" --arg b "${recorded}" --arg mb "$(printf 'a%.0s' {1..40})" \
        '{version: 1, head_sha: $sha, base_ref: $b, base_sha: $mb, findings: []}' > "${_RUN_DIR}/coderabbit-prior.json"
    fi
    merge_base() { printf 'a%.0s' {1..40}; echo; }
    PR_BASE_REF=main check_base >/dev/null
    unset -f merge_base
    if [[ "${recorded}" == main ]]; then
      [[ "$(prior_sha)" == "${prior}" ]] && ok "check-base keeps a checkpoint for the same base" || no "check-base keeps a checkpoint for the same base"
    else
      [[ -z "$(prior_sha)" ]] && ok "check-base drops a checkpoint for base ${recorded}" || no "check-base drops a checkpoint for base ${recorded}"
    fi
  done
  # The same head: reused only for the same merge base.
  local mb_a mb_b
  mb_a="$(printf 'a%.0s' {1..40})"; mb_b="$(printf 'b%.0s' {1..40})"
  merge_base() { printf '%s\n' "${TEST_MB:-}"; }
  TEST_MB="${mb_a}" PR_BASE_REF=main check_base >/dev/null
  [[ "$(marker "${t}/result.json" | sed -E 's/^<!-- coderabbit-memory-v1:(.*) -->$/\1/' | base64 --decode | jq -r .base_sha)" == "${mb_a}" ]] \
    && ok "marker records the merge base" || no "marker records the merge base"
  for case in same moved unknown new-head new-head-moved; do
    jq -n --arg sha "${prior}" --arg mb "${mb_a}" '{version: 1, head_sha: $sha, base_ref: "main", base_sha: $mb, findings: []}' > "${_RUN_DIR}/coderabbit-prior.json"
    case "${case}" in
      same) TEST_MB="${mb_a}" PR_HEAD_SHA="${prior}" PR_BASE_REF=main check_base >/dev/null ;;
      moved) TEST_MB="${mb_b}" PR_HEAD_SHA="${prior}" PR_BASE_REF=main check_base >/dev/null ;;
      unknown) TEST_MB="" PR_HEAD_SHA="${prior}" PR_BASE_REF=main check_base >/dev/null ;;
      new-head) TEST_MB="${mb_a}" PR_HEAD_SHA="$(printf 'c%.0s' {1..40})" PR_BASE_REF=main check_base >/dev/null ;;
      new-head-moved) TEST_MB="${mb_b}" PR_HEAD_SHA="$(printf 'c%.0s' {1..40})" PR_BASE_REF=main check_base >/dev/null ;;
    esac
    if [[ "${case}" == same || "${case}" == new-head ]]; then
      [[ "$(prior_sha)" == "${prior}" ]] && ok "check-base keeps the checkpoint (${case})" || no "check-base keeps the checkpoint (${case})"
    else
      [[ -z "$(prior_sha)" ]] && ok "check-base drops the checkpoint when the merge base is ${case}" \
        || no "check-base drops the checkpoint when the merge base is ${case}"
    fi
  done
  unset -f merge_base
  rm -f "${_RUN_DIR}/coderabbit-prior.json" "${_RUN_DIR}/coderabbit-base-ref" "${_RUN_DIR}/coderabbit-merge-base"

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

  # scope never adds or removes a finding; it records how the run was scoped.
  PRIOR_REVIEW_FILE="${t}/prior.md" PRIOR_REVIEW_PROVENANCE=bot-verified PRIOR_REVIEW_SHA="${prior}" capture >/dev/null
  printf '%s' '{"id":"coderabbit","dimension":"coderabbit","kind":"cli-adapter","output":"findings","status":"ok","review":{"outcome":"reused-prior-review"},"findings":[]}' > "${_RUN_DIR}/coderabbit.json"
  PR_HEAD_SHA="${prior}" scope >/dev/null
  jq -e '(.findings == []) and .review.memory.mode == "same-head"' \
    "${_RUN_DIR}/coderabbit.json" >/dev/null && ok "same head adds nothing" || no "same head adds nothing"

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

  # scope, scoped review: this run's findings exactly as CodeRabbit reported them.
  printf '%s' '{"id":"coderabbit","dimension":"coderabbit","kind":"cli-adapter","output":"findings","status":"ok","review":{"scope_base":"'"${prior}"'"},"findings":[
    {"severity":"low","category":"coderabbit","file":"a.ts","line":"41","description":"On the change at 40.","actionable":true},
    {"severity":"medium","category":"coderabbit","file":"b.ts","line":"4","description":"On the change at 4.","actionable":true}]}' > "${_RUN_DIR}/coderabbit.json"
  PR_HEAD_SHA="${head}" scope >/dev/null
  jq -e '([.findings[] | [.file, .line, .description]] == [
            ["a.ts", "41", "On the change at 40."],
            ["b.ts", "4", "On the change at 4."]])
         and .review.memory.mode == "incremental"
         and .review.memory.new_findings == 2' \
    "${_RUN_DIR}/coderabbit.json" >/dev/null && ok "scoped review: every finding as reported, none added" \
    || { no "scoped review: every finding as reported, none added"; jq . "${_RUN_DIR}/coderabbit.json" >&2; }

  # A full review (not scoped to the prior head) is used as it is.
  env='{"id":"coderabbit","dimension":"coderabbit","kind":"cli-adapter","output":"findings","status":"ok","review":{},"findings":[{"severity":"medium","category":"coderabbit","file":"z.ts","line":"1","description":"From a full review.","actionable":true}]}'
  printf '%s' "${env}" > "${_RUN_DIR}/coderabbit.json"
  PR_HEAD_SHA="${head}" scope >/dev/null
  jq -e '(.findings | length == 1) and .review.memory.mode == "full"' "${_RUN_DIR}/coderabbit.json" >/dev/null \
    && ok "a full review is used as it is" || no "a full review is used as it is"
  printf '%s' '{"id":"coderabbit","status":"error","reason":"review-failed","findings":[]}' > "${_RUN_DIR}/coderabbit.json"
  PR_HEAD_SHA="${prior}" scope >/dev/null
  jq -e '.status == "error" and (.findings | length == 0)' "${_RUN_DIR}/coderabbit.json" >/dev/null \
    && ok "a failed CodeRabbit run stays failed" || no "a failed CodeRabbit run stays failed"
  unset -f gh

  # A review where CodeRabbit failed carries the checkpoint it started from
  # to its own head, so the next run reviews every commit since the last head
  # CodeRabbit finished, not the whole PR.
  local old cur mbx
  old="$(printf 'd%.0s' {1..40})"; cur="$(printf 'c%.0s' {1..40})"; mbx="$(printf 'e%.0s' {1..40})"
  jq -n --arg sha "${old}" --arg mb "${mbx}" '{version: 1, head_sha: $sha, base_ref: "main", base_sha: $mb, findings: []}' \
    > "${_RUN_DIR}/coderabbit-prior.json"
  jq --arg cur "${cur}" '.head_sha = $cur | .producers.adapters[0].status = "error"' "${t}/result.json" > "${t}/result-failed.json"
  out="$(marker "${t}/result-failed.json")"
  if printf '%s' "${out}" | sed -E 's/^<!-- coderabbit-memory-v1:(.*) -->$/\1/' | base64 --decode \
       | jq -e --arg old "${old}" --arg cur "${cur}" --arg mb "${mbx}" \
           '.head_sha == $old and .carried_to == $cur and .base_ref == "main" and .base_sha == $mb and .findings == []' >/dev/null; then
    ok "a failed CodeRabbit run carries the checkpoint it started from"
  else
    no "a failed CodeRabbit run carries the checkpoint it started from"
  fi
  # The next run reads it back: the prior review evaluated ${cur}, and
  # CodeRabbit last reviewed through ${old}.
  printf '%s\n%s\n' "${v2}" "${out}" > "${t}/carried.md"
  rm -f "${_RUN_DIR}/coderabbit-prior.json"
  PRIOR_REVIEW_FILE="${t}/carried.md" PRIOR_REVIEW_PROVENANCE=bot-verified PRIOR_REVIEW_SHA="${cur}" capture >/dev/null
  [[ "$(prior_sha)" == "${old}" ]] && ok "capture reads a carried checkpoint" || no "capture reads a carried checkpoint"
  PRIOR_REVIEW_FILE="${t}/carried.md" PRIOR_REVIEW_PROVENANCE=bot-verified PRIOR_REVIEW_SHA="${head}" capture >/dev/null
  [[ -z "$(prior_sha)" ]] && ok "capture ignores a carried checkpoint for another head" \
    || no "capture ignores a carried checkpoint for another head"
  # Carried again through a second failure, still from the same head.
  jq -n --arg sha "${old}" --arg cur "${cur}" --arg mb "${mbx}" \
    '{version: 1, head_sha: $sha, carried_to: $cur, base_ref: "main", base_sha: $mb, findings: []}' > "${_RUN_DIR}/coderabbit-prior.json"
  jq --arg h "${head}" '.head_sha = $h' "${t}/result-failed.json" > "${t}/result-failed2.json"
  [[ "$(marker "${t}/result-failed2.json" | sed -E 's/^<!-- coderabbit-memory-v1:(.*) -->$/\1/' | base64 --decode \
        | jq -r '"\(.head_sha) \(.carried_to)"')" == "${old} ${head}" ]] \
    && ok "a second failure carries the same checkpoint on" || no "a second failure carries the same checkpoint on"
  # Not carried when a CodeRabbit finding is outside the ledger, and a run
  # that completed writes its own head as before.
  jq '.findings += [{severity: "low", dimension: "coderabbit", category: "coderabbit", file: "e.ts", description: "Left out."}]' \
    "${t}/result-failed.json" > "${t}/result-failed-unrelayed.json"
  [[ -z "$(marker "${t}/result-failed-unrelayed.json")" ]] \
    && ok "no carried checkpoint when a CodeRabbit finding is outside the ledger" \
    || no "no carried checkpoint when a CodeRabbit finding is outside the ledger"
  jq --arg cur "${cur}" '.head_sha = $cur' "${t}/result.json" > "${t}/result-ok.json"
  [[ "$(marker "${t}/result-ok.json" | sed -E 's/^<!-- coderabbit-memory-v1:(.*) -->$/\1/' | base64 --decode \
        | jq -r '"\(.head_sha) \(.carried_to)"')" == "${cur} null" ]] \
    && ok "a completed run records its own head" || no "a completed run records its own head"
  rm -f "${_RUN_DIR}/coderabbit-prior.json"
  [[ -z "$(marker "${t}/result-failed.json")" ]] \
    && ok "no marker when CodeRabbit failed and nothing was captured" \
    || no "no marker when CodeRabbit failed and nothing was captured"

  [[ "${fail}" -eq 0 ]] || return 1
  echo "PASS CodeRabbit re-review checkpoint"
}

case "${1:-}" in
  capture) capture ;;
  scope-base) scope_base ;;
  scope) scope ;;
  marker) marker "${2:?result file}" "${3:-}" ;;
  check-base) check_base ;;
  --self-test) run_self_test ;;
  *) echo "usage: $0 capture|scope-base|scope|marker <result.json>|--self-test" >&2; exit 2 ;;
esac
