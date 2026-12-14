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
# within a few lines of a line the push added or removed, or in a file it
# deleted, is recorded as resolved_by_change. The changed code is reviewed
# again in this run, so a problem that is still there is raised again from the
# code as it is now. Context lines in a hunk are not changes.
#
# Every finding that stays open is moved to the new head: its line is shifted
# by the lines added and removed above it, and a renamed file's findings
# follow the new name. When GitHub has no patch for a changed file (binary or
# too large), the finding stays open and loses its line, because where it is
# now cannot be known. A finding without a line stays open: the next push can
# never close it by matching a line it no longer has.
#
# Only a push that adds commits to the head the previous review covered can
# close anything. After a rebase or a force push, or when GitHub cannot say
# what changed, nothing is closed and the open findings lose their lines, for
# the same reason.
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
  def valid_line: type == "number" and . > 0 and floor == .;
  # The lines a patch removed ({o: old line, d: -1}) and added ({o: the old
  # line it was added before, d: 1}), walking the hunks. Context lines only
  # advance the old-side counter.
  def changes:
    reduce ((.patch // "") | split("\n")[]) as $l ({o: 0, ev: []};
      if ($l | test("^@@ -[0-9]+")) then
        ($l | capture("^@@ -(?<os>[0-9]+)(?:,(?<ol>[0-9]+))?")) as $h
        # A hunk that removes nothing adds after its start line.
        | .o = (($h.os | tonumber) + (if $h.ol == "0" then 1 else 0 end))
      elif ($l | startswith("-")) then .ev += [{o, d: -1}] | .o += 1
      elif ($l | startswith("+")) then .ev += [{o, d: 1}]
      elif ($l | startswith("\\")) then .
      else .o += 1 end) | .ev;
  def near_change($ev): . as $line | any($ev[]; ($line - .o) | (if . < 0 then -. else . end) <= $margin);
  # Old line -> new line: added lines at or above it push it down, removed
  # lines above it pull it up.
  def moved($ev): . as $line | $line + ([ $ev[] | select((.d == 1 and .o <= $line) or (.d == -1 and .o < $line)) | .d ] | add // 0);
  ($changes.files // []) as $files
  | def file_of($name): first($files[] | select(.filename == $name or .previous_filename == $name)) // null;
  ([.dispositions[]? | select(.status | closed_status) | .id]) as $closed
  # resolved: removed file, or a line near a change. Otherwise the finding
  # moves to the new head: new name, shifted line, or no line.
  | (.findings | map(
      . as $f
      | (if (.file | type) == "string" then file_of(.file) else null end) as $c
      | if $c == null or (.id | valid_id | not) or IN(.id; $closed[]) then {f: $f, resolved: false}
        elif $c.status == "removed" then {f: $f, resolved: true}
        else ($f + {file: $c.filename}) as $g
          | if ($c.patch | type) != "string" then
              {f: (if ($c.changes // 1) == 0 then $g else ($g | del(.line)) end), resolved: false}
            else ($c | changes) as $ev
              | if ($f.line | valid_line) and ($f.line | near_change($ev)) then {f: $f, resolved: true}
                elif ($f.line | valid_line) then {f: ($g + {line: ($f.line | moved($ev))}), resolved: false}
                else {f: $g, resolved: false} end
            end
        end)) as $rows
  | ([ $rows[] | select(.resolved) | {id: .f.id, status: "resolved_by_change"} ]) as $new
  | .findings = [ $rows[].f ]
  | if ($new | length) == 0 then .
    else .dispositions = ([.dispositions[]? | select(.id as $id | any($new[]; .id == $id) | not)] + $new)
    end'

# After a rebase, a force push or a failed compare, open findings lose their
# lines: they cannot be placed on the new head, and a later push must not
# close them by matching a stale line.
unplace_filter='
  ([.dispositions[]? | select(.status | IN("resolved_by_change", "dismissed_by_human")) | .id]) as $closed
  | .findings |= map(if (.id | IN($closed[])) then . else del(.line) end)'

close() {
  local ledger="${PRIOR_REVIEW_FILE:-}" prior="${PRIOR_REVIEW_SHA:-}" cmp changes tmp before after
  [[ -n "${ledger}" && -s "${ledger}" ]] || return 0
  jq -e '(.findings | type) == "array" and (.findings | length) > 0' "${ledger}" >/dev/null 2>&1 || return 0
  [[ "${prior}" =~ ^[0-9a-f]{40}$ && "${PR_HEAD_SHA:-}" =~ ^[0-9a-f]{40}$ && "${prior}" != "${PR_HEAD_SHA}" ]] || return 0
  [[ "${REPO:-}" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ ]] || return 0
  if ! cmp="$(gh api "repos/${REPO}/compare/${prior}...${PR_HEAD_SHA}?per_page=100" 2>/dev/null)" \
     || ! changes="$(jq -ce 'select(.status == "ahead" and ((.files // []) | length) < 300)
                             | {files: [.files[] | {filename, previous_filename, status, patch, changes}]}' <<<"${cmp}")"; then
    tmp="$(mktemp "${ledger}.unplaced.XXXXXX")"
    if jq "${unplace_filter}" "${ledger}" > "${tmp}"; then mv "${tmp}" "${ledger}"; else rm -f "${tmp}"; fi
    echo "Prior findings: not a push that adds commits to ${prior}; open findings keep no line, and the reviewer answers each"
    return 0
  fi
  tmp="$(mktemp "${ledger}.changed.XXXXXX")"
  if jq --argjson changes "${changes}" --argjson margin "${_MARGIN}" "${close_filter}" "${ledger}" > "${tmp}"; then
    before="$(jq '[.dispositions[]? | select(.status == "resolved_by_change")] | length' "${ledger}")"
    after="$(jq '[.dispositions[]? | select(.status == "resolved_by_change")] | length' "${tmp}")"
    mv "${tmp}" "${ledger}"
    echo "Prior findings: $((after - before)) on code this push changed, recorded as resolved_by_change; the rest moved to ${PR_HEAD_SHA}"
  else
    rm -f "${tmp}"
    tmp="$(mktemp "${ledger}.unplaced.XXXXXX")"
    if jq "${unplace_filter}" "${ledger}" > "${tmp}"; then mv "${tmp}" "${ledger}"; else rm -f "${tmp}"; fi
    echo "::warning::Prior findings on changed code could not be matched; open findings keep no line, and the reviewer answers each"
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
  # a.ts: two lines added after line 3, line 38 replaced; b.ts: line 4
  # replaced; c.ts renamed to c2.ts unchanged; d.ts untouched; e.ts changed
  # with no patch (binary or too large); g.ts: line 100 replaced inside three
  # context lines each side; h.ts removed.
  GH_STUB='{"status":"ahead","files":[
    {"filename":"a.ts","status":"modified","patch":"@@ -3,0 +4,2 @@\n+x\n+y\n@@ -38,1 +40,1 @@\n-a\n+b"},
    {"filename":"b.ts","status":"modified","patch":"@@ -4,1 +4,1 @@\n-a\n+b"},
    {"filename":"c2.ts","previous_filename":"c.ts","status":"renamed","patch":"","changes":0},
    {"filename":"e.ts","status":"modified","changes":12},
    {"filename":"g.ts","status":"modified","patch":"@@ -97,7 +97,7 @@\n c\n c\n c\n-x\n+y\n c\n c\n c"},
    {"filename":"h.ts","status":"removed","patch":"@@ -1,2 +0,0 @@\n-a\n-b"}]}'
  jq -n '{version: 2, action: "comment", findings: [
      {id: "f_a10", severity: "medium", category: "logic-error", file: "a.ts", line: 10},
      {id: "f_a39", severity: "high", category: "logic-error", file: "a.ts", line: 39},
      {id: "f_b5", severity: "low", category: "edge-case", file: "b.ts", line: 5},
      {id: "f_bnl", severity: "low", category: "stale-doc", file: "b.ts"},
      {id: "f_c1", severity: "low", category: "edge-case", file: "c.ts", line: 1},
      {id: "f_d7", severity: "medium", category: "logic-error", file: "d.ts", line: 7},
      {id: "f_e2", severity: "low", category: "edge-case", file: "e.ts", line: 2},
      {id: "f_old", severity: "low", category: "edge-case", file: "a.ts", line: 40},
      {id: "f_g103", severity: "medium", category: "logic-error", file: "g.ts", line: 103},
      {id: "f_g107", severity: "medium", category: "logic-error", file: "g.ts", line: 107},
      {id: "f_h9", severity: "medium", category: "logic-error", file: "h.ts", line: 9}],
    dispositions: [{id: "f_old", status: "dismissed_by_human"}, {id: "f_d7", status: "reclassified"}]}' > "${t}/ledger.json"
  cp "${t}/ledger.json" "${t}/orig.json"
  PRIOR_REVIEW_FILE="${t}/ledger.json" PRIOR_REVIEW_SHA="${prior}" REPO=o/r PR_HEAD_SHA="${head}" close >/dev/null
  jq -e '[.dispositions[] | [.id, .status]] == [
           ["f_old", "dismissed_by_human"], ["f_d7", "reclassified"],
           ["f_a39", "resolved_by_change"], ["f_b5", "resolved_by_change"],
           ["f_g103", "resolved_by_change"], ["f_h9", "resolved_by_change"]]
         and (.findings | length == 11)' "${t}/ledger.json" >/dev/null \
    && ok "findings near added or removed lines, or in a removed file, are resolved by the change" \
    || { no "findings near added or removed lines, or in a removed file, are resolved by the change"; jq -c .dispositions "${t}/ledger.json" >&2; }
  loc() { jq -c --arg id "$1" '.findings[] | select(.id == $id) | [.file, .line]' "${t}/ledger.json"; }
  [[ "$(loc f_a10)" == '["a.ts",12]' && "$(loc f_g107)" == '["g.ts",107]' && "$(loc f_c1)" == '["c2.ts",1]' \
     && "$(loc f_e2)" == '["e.ts",null]' && "$(loc f_d7)" == '["d.ts",7]' && "$(loc f_bnl)" == '["b.ts",null]' \
     && "$(loc f_old)" == '["a.ts",40]' ]] \
    && ok "open findings move to the new head: shifted lines, renamed files, no line without a patch; context lines are not changes" \
    || { no "open findings move to the new head: shifted lines, renamed files, no line without a patch; context lines are not changes"; jq -c '[.findings[] | [.id, .file, .line]]' "${t}/ledger.json" >&2; }

  # A rebase or a failed compare closes nothing, and open findings lose
  # their lines. The same head or no prior head leaves the ledger untouched.
  unplaced() {
    jq -e --slurpfile o "${t}/orig.json" '.dispositions == $o[0].dispositions
      and ([.findings[] | select(.line != null) | .id] == ["f_old"])
      and ([.findings[].id] == [$o[0].findings[].id])' "${t}/ledger.json" >/dev/null
  }
  cp "${t}/orig.json" "${t}/ledger.json"
  GH_STUB='{"status":"diverged","files":[]}'
  PRIOR_REVIEW_FILE="${t}/ledger.json" PRIOR_REVIEW_SHA="${prior}" REPO=o/r PR_HEAD_SHA="${head}" close >/dev/null
  unplaced && ok "a rebase closes nothing and open findings lose their lines" || no "a rebase closes nothing and open findings lose their lines"
  cp "${t}/orig.json" "${t}/ledger.json"
  PRIOR_REVIEW_FILE="${t}/ledger.json" PRIOR_REVIEW_SHA="${head}" REPO=o/r PR_HEAD_SHA="${head}" close >/dev/null
  cmp -s "${t}/ledger.json" "${t}/orig.json" && ok "the same head leaves the ledger as it is" || no "the same head leaves the ledger as it is"
  PRIOR_REVIEW_FILE="${t}/ledger.json" PRIOR_REVIEW_SHA="" REPO=o/r PR_HEAD_SHA="${head}" close >/dev/null
  cmp -s "${t}/ledger.json" "${t}/orig.json" && ok "no prior head leaves the ledger as it is" || no "no prior head leaves the ledger as it is"
  gh() { return 1; }
  PRIOR_REVIEW_FILE="${t}/ledger.json" PRIOR_REVIEW_SHA="${prior}" REPO=o/r PR_HEAD_SHA="${head}" close >/dev/null
  unplaced && ok "a GitHub failure closes nothing and open findings lose their lines" || no "a GitHub failure closes nothing and open findings lose their lines"
  unset -f gh

  [[ "${fail}" -eq 0 ]] || return 1
  echo "PASS ledger changed-code close"
}

case "${1:-}" in
  close) close ;;
  --self-test) run_self_test ;;
  *) echo "usage: $0 close|--self-test" >&2; exit 2 ;;
esac
