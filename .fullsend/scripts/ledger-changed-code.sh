#!/usr/bin/env bash
# shellcheck disable=SC2015,SC2016 # jq programs are single-quoted on purpose; self-test asserts use a && b || c
# Closes earlier review findings whose code a push changed.
#
# A re-review answers every open finding in the ledger the stock pre-script
# validated (PRIOR_REVIEW_FILE): still open, resolved by the change, or
# reclassified. When the push rewrote the code a finding pointed at, the
# reviewer has to decide whether the old finding survives in new code it has
# not seen before. It could not always tell, and then failed the whole review
# (reason ambiguous-findings) rather than drop the finding.
#
# This script answers those findings before the review starts: an open finding
# whose lines the push changed, or whose file it removed or renamed, is
# recorded as resolved_by_change. The changed code is reviewed again in this
# run, so a problem that is still there is raised again from the code as it is
# now. Findings on code the push did not touch stay open, and the reviewer
# answers them as before. A finding without a line stays open: its file may
# have changed only elsewhere.
#
# Only for a push that adds commits to the head the previous review covered.
# After a rebase or a force push, or when GitHub cannot say what changed, the
# ledger is left as it is.
#
# Usage:
#   ledger-changed-code.sh close   # PRIOR_REVIEW_FILE, PRIOR_REVIEW_SHA, REPO, PR_HEAD_SHA, GH_TOKEN
#   ledger-changed-code.sh --self-test
set -euo pipefail

# A finding this close to a changed line counts as on changed code.
_MARGIN=3

close_filter='
  def valid_id: type == "string" and test("^f_[A-Za-z0-9]+$");
  def closed_status: IN("resolved_by_change", "dismissed_by_human");
  def hunks: [(.patch // "") | scan("@@ -([0-9]+)(?:,([0-9]+))? \\+([0-9]+)(?:,([0-9]+))? @@")
              | {os: (.[0] | tonumber), ol: ((.[1] // "1") | tonumber)}];
  def near($start; $len): . >= ($start - $margin) and . <= ($start + ([$len, 1] | max) + $margin);
  ($changes.files) as $files
  | def file_of($name): first($files[] | select(.filename == $name)) // null;
    def gone($name): any($files[]; .previous_filename == $name or (.filename == $name and .status == "removed"));
    def on_changed_code:
      . as $f
      | if (.file | type) != "string" then false
        elif gone($f.file) then true
        elif (.line | type) != "number" then false
        else (file_of($f.file)) as $c
          | if $c == null then false
            elif $c.patch == null then true
            else any(($c | hunks)[]; . as $k | $f.line | near($k.os; $k.ol)) end
        end;
  ([.dispositions[]? | select(.status | closed_status) | .id]) as $closed
  | ([.findings[] | select((.id | valid_id) and (IN(.id; $closed[]) | not) and on_changed_code)
      | {id, status: "resolved_by_change"}]) as $new
  | if ($new | length) == 0 then .
    else .dispositions = ([.dispositions[]? | select(.id as $id | any($new[]; .id == $id) | not)] + $new)
    end'

close() {
  local ledger="${PRIOR_REVIEW_FILE:-}" prior="${PRIOR_REVIEW_SHA:-}" cmp changes tmp before after
  [[ -n "${ledger}" && -s "${ledger}" ]] || return 0
  jq -e '(.findings | type) == "array" and (.findings | length) > 0' "${ledger}" >/dev/null 2>&1 || return 0
  [[ "${prior}" =~ ^[0-9a-f]{40}$ && "${PR_HEAD_SHA:-}" =~ ^[0-9a-f]{40}$ && "${prior}" != "${PR_HEAD_SHA}" ]] || return 0
  [[ "${REPO:-}" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ ]] || return 0
  if ! cmp="$(gh api "repos/${REPO}/compare/${prior}...${PR_HEAD_SHA}?per_page=100" 2>/dev/null)" \
     || ! changes="$(jq -ce 'select(.status == "ahead" and ((.files // []) | length) < 300)
                             | {files: [.files[] | {filename, previous_filename, status, patch}]}' <<<"${cmp}")"; then
    echo "Prior findings: not a push that adds commits to ${prior}; the reviewer answers every open finding"
    return 0
  fi
  tmp="$(mktemp "${ledger}.changed.XXXXXX")"
  if jq --argjson changes "${changes}" --argjson margin "${_MARGIN}" "${close_filter}" "${ledger}" > "${tmp}"; then
    before="$(jq '[.dispositions[]? | select(.status == "resolved_by_change")] | length' "${ledger}")"
    after="$(jq '[.dispositions[]? | select(.status == "resolved_by_change")] | length' "${tmp}")"
    mv "${tmp}" "${ledger}"
    echo "Prior findings: $((after - before)) on code this push changed, recorded as resolved_by_change"
  else
    rm -f "${tmp}"
    echo "::warning::Prior findings on changed code could not be matched; the reviewer answers every open finding"
  fi
}

run_self_test() {
  local t fail=0 head prior
  t="$(mktemp -d)"
  trap 'rm -rf "${t:-}"' RETURN
  ok() { echo "PASS $1"; }
  no() { echo "FAIL $1" >&2; fail=1; }
  head="$(printf 'a%.0s' {1..40})"
  prior="$(printf 'b%.0s' {1..40})"
  gh() { printf '%s' "${GH_STUB}"; }
  # a.ts changed at 3-4 and 40; b.ts changed at line 4; c.ts renamed; d.ts
  # untouched; e.ts changed with no patch (binary or too large).
  GH_STUB='{"status":"ahead","files":[
    {"filename":"a.ts","status":"modified","patch":"@@ -3,0 +3,2 @@\n+x\n+y\n@@ -38,1 +40,1 @@\n-a\n+b"},
    {"filename":"b.ts","status":"modified","patch":"@@ -4,1 +4,1 @@\n-a\n+b"},
    {"filename":"c2.ts","previous_filename":"c.ts","status":"renamed","patch":""},
    {"filename":"e.ts","status":"modified"}]}'
  jq -n '{version: 2, action: "comment", findings: [
      {id: "f_a10", severity: "medium", category: "logic-error", file: "a.ts", line: 10},
      {id: "f_a39", severity: "high", category: "logic-error", file: "a.ts", line: 39},
      {id: "f_b5", severity: "low", category: "edge-case", file: "b.ts", line: 5},
      {id: "f_bnl", severity: "low", category: "stale-doc", file: "b.ts"},
      {id: "f_c1", severity: "low", category: "edge-case", file: "c.ts", line: 1},
      {id: "f_d7", severity: "medium", category: "logic-error", file: "d.ts", line: 7},
      {id: "f_e2", severity: "low", category: "edge-case", file: "e.ts", line: 2},
      {id: "f_old", severity: "low", category: "edge-case", file: "a.ts", line: 40}],
    dispositions: [{id: "f_old", status: "dismissed_by_human"}, {id: "f_d7", status: "reclassified"}]}' > "${t}/ledger.json"
  cp "${t}/ledger.json" "${t}/orig.json"
  PRIOR_REVIEW_FILE="${t}/ledger.json" PRIOR_REVIEW_SHA="${prior}" REPO=o/r PR_HEAD_SHA="${head}" close >/dev/null
  jq -e '[.dispositions[] | [.id, .status]] == [
           ["f_old", "dismissed_by_human"], ["f_d7", "reclassified"],
           ["f_a39", "resolved_by_change"], ["f_b5", "resolved_by_change"],
           ["f_c1", "resolved_by_change"], ["f_e2", "resolved_by_change"]]
         and (.findings | length == 8)' "${t}/ledger.json" >/dev/null \
    && ok "findings on changed, renamed or unpatched code are resolved by the change; the rest stay as they were" \
    || { no "findings on changed, renamed or unpatched code are resolved by the change; the rest stay as they were"; jq -c .dispositions "${t}/ledger.json" >&2; }

  # A rebase, the same head, or no prior head: the ledger is untouched.
  cp "${t}/orig.json" "${t}/ledger.json"
  GH_STUB='{"status":"diverged","files":[]}'
  PRIOR_REVIEW_FILE="${t}/ledger.json" PRIOR_REVIEW_SHA="${prior}" REPO=o/r PR_HEAD_SHA="${head}" close >/dev/null
  cmp -s "${t}/ledger.json" "${t}/orig.json" && ok "a rebase leaves the ledger as it is" || no "a rebase leaves the ledger as it is"
  PRIOR_REVIEW_FILE="${t}/ledger.json" PRIOR_REVIEW_SHA="${head}" REPO=o/r PR_HEAD_SHA="${head}" close >/dev/null
  cmp -s "${t}/ledger.json" "${t}/orig.json" && ok "the same head leaves the ledger as it is" || no "the same head leaves the ledger as it is"
  PRIOR_REVIEW_FILE="${t}/ledger.json" PRIOR_REVIEW_SHA="" REPO=o/r PR_HEAD_SHA="${head}" close >/dev/null
  cmp -s "${t}/ledger.json" "${t}/orig.json" && ok "no prior head leaves the ledger as it is" || no "no prior head leaves the ledger as it is"
  gh() { return 1; }
  PRIOR_REVIEW_FILE="${t}/ledger.json" PRIOR_REVIEW_SHA="${prior}" REPO=o/r PR_HEAD_SHA="${head}" close >/dev/null
  cmp -s "${t}/ledger.json" "${t}/orig.json" && ok "a GitHub failure leaves the ledger as it is" || no "a GitHub failure leaves the ledger as it is"
  unset -f gh

  [[ "${fail}" -eq 0 ]] || return 1
  echo "PASS ledger changed-code close"
}

case "${1:-}" in
  close) close ;;
  --self-test) run_self_test ;;
  *) echo "usage: $0 close|--self-test" >&2; exit 2 ;;
esac
