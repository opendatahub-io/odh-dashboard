#!/usr/bin/env bash
# shellcheck disable=SC2015,SC2016 # jq programs are single-quoted on purpose; self-test asserts use a && b || c
# Moves earlier review findings to the head a push created.
#
# A re-review answers every open finding in the ledger the stock pre-script
# validated (PRIOR_REVIEW_FILE): still open, resolved by the change, or
# reclassified. Upstream keeps each finding's place with its inline review
# thread, which GitHub moves with the code. Reviews here are summary-only, so
# this script does that job from the compare API before the review starts.
#
# It never closes a finding. Only the reviewer does, with a rationale and
# evidence (post-review.sh holds it to the stock rules): a change near a
# finding, even a comment or whitespace, is no proof the problem is gone.
#
#   - Untouched code: the line shifts by the lines added and removed above it,
#     and a renamed file's findings follow the new name.
#   - A line within a few lines of an added or removed line, or a file the push
#     deleted: the finding stays open and loses its line, as upstream's finding
#     does when its thread goes outdated. The reviewer reads the new code and
#     answers it. Context lines in a hunk are not changes.
#   - No patch from GitHub (binary or too large): the finding loses its line,
#     because where it is now cannot be known.
#
# After a rebase or a force push, or when GitHub cannot say what changed, every
# open finding loses its line, for the same reason.
#
# Usage:
#   ledger-changed-code.sh place   # PRIOR_REVIEW_FILE, PRIOR_REVIEW_SHA, REPO, PR_HEAD_SHA, GH_TOKEN
#   ledger-changed-code.sh --self-test
set -euo pipefail

# A finding this close to a changed line is on changed code.
_MARGIN=3

place_filter='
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
  # A rename source wins over a file now at the old path: a push that renames
  # a.ts to z.ts and adds a new a.ts moves the finding with its code, to z.ts.
  | def file_of($name):
      first(($files[] | select(.previous_filename == $name)),
            ($files[] | select(.filename == $name and ((.previous_filename // "") == "")))) // null;
  ([.dispositions[]? | select(.status | closed_status) | .id]) as $closed
  # Open findings move to the new head: new name, shifted line, or no line.
  # Dispositions are never written here.
  | .findings |= map(
      . as $f
      | (if (.file | type) == "string" then file_of(.file) else null end) as $c
      | if $c == null or (.id | valid_id | not) or IN(.id; $closed[]) then $f
        elif $c.status == "removed" then $f | del(.line)
        else ($f + {file: $c.filename}) as $g
          | if ($c.patch | type) != "string" then
              (if ($c.changes // 1) == 0 then $g else ($g | del(.line)) end)
            else ($c | changes) as $ev
              | if ($f.line | valid_line) and ($f.line | near_change($ev)) then $g | del(.line)
                elif ($f.line | valid_line) then $g + {line: ($f.line | moved($ev))}
                else $g end
            end
        end)'

# After a rebase, a force push or a failed compare, open findings lose their
# lines: they cannot be placed on the new head.
unplace_filter='
  ([.dispositions[]? | select(.status | IN("resolved_by_change", "dismissed_by_human")) | .id]) as $closed
  | .findings |= map(if (.id | IN($closed[])) then . else del(.line) end)'

place() {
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
  # --slurpfile, not --argjson: a large compare patch is over the 128 KB
  # limit Linux puts on one argument.
  if jq --slurpfile changesf <(printf '%s' "${changes}") --argjson margin "${_MARGIN}" \
      "\$changesf[0] as \$changes | ${place_filter}" "${ledger}" > "${tmp}"; then
    before="$(jq '[.findings[] | select(.line != null)] | length' "${ledger}")"
    after="$(jq '[.findings[] | select(.line != null)] | length' "${tmp}")"
    mv "${tmp}" "${ledger}"
    echo "Prior findings: moved to ${PR_HEAD_SHA}; $((before - after)) on code this push changed keep no line, and the reviewer answers each"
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
  # context lines each side (removed at old line 100, added before 101: 104
  # is 3 lines from a change, 105 is 4); h.ts removed; k.ts renamed to z.ts
  # and a new k.ts added, listed first.
  GH_STUB='{"status":"ahead","files":[
    {"filename":"k.ts","status":"added","patch":"@@ -0,0 +1,1 @@\n+new"},
    {"filename":"z.ts","previous_filename":"k.ts","status":"renamed","patch":"","changes":0},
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
      {id: "f_g104", severity: "medium", category: "logic-error", file: "g.ts", line: 104},
      {id: "f_g105", severity: "medium", category: "logic-error", file: "g.ts", line: 105},
      {id: "f_g107", severity: "medium", category: "logic-error", file: "g.ts", line: 107},
      {id: "f_h9", severity: "medium", category: "logic-error", file: "h.ts", line: 9},
      {id: "f_k3", severity: "medium", category: "logic-error", file: "k.ts", line: 3}],
    dispositions: [{id: "f_old", status: "dismissed_by_human"}, {id: "f_d7", status: "reclassified"}]}' > "${t}/ledger.json"
  cp "${t}/ledger.json" "${t}/orig.json"
  PRIOR_REVIEW_FILE="${t}/ledger.json" PRIOR_REVIEW_SHA="${prior}" REPO=o/r PR_HEAD_SHA="${head}" place >/dev/null
  loc() { jq -c --arg id "$1" '.findings[] | select(.id == $id) | [.file, .line]' "${t}/ledger.json"; }
  jq -e --slurpfile o "${t}/orig.json" '.dispositions == $o[0].dispositions and (.findings | length == 14)' "${t}/ledger.json" >/dev/null \
    && [[ "$(loc f_a39)" == '["a.ts",null]' && "$(loc f_b5)" == '["b.ts",null]' \
          && "$(loc f_g103)" == '["g.ts",null]' && "$(loc f_g104)" == '["g.ts",null]' && "$(loc f_h9)" == '["h.ts",null]' ]] \
    && ok "a change near a finding, or a removed file, closes nothing: the finding stays open with no line" \
    || { no "a change near a finding, or a removed file, closes nothing: the finding stays open with no line"; jq -c '[.dispositions, [.findings[] | [.id, .line]]]' "${t}/ledger.json" >&2; }
  [[ "$(loc f_a10)" == '["a.ts",12]' && "$(loc f_g105)" == '["g.ts",105]' && "$(loc f_g107)" == '["g.ts",107]' && "$(loc f_c1)" == '["c2.ts",1]' \
     && "$(loc f_e2)" == '["e.ts",null]' && "$(loc f_d7)" == '["d.ts",7]' && "$(loc f_bnl)" == '["b.ts",null]' \
     && "$(loc f_old)" == '["a.ts",40]' && "$(loc f_k3)" == '["z.ts",3]' ]] \
    && ok "open findings move to the new head: shifted lines, renamed files (also with a new file at the old path), no line without a patch; context lines are not changes; 3 lines from a change is near, 4 is not" \
    || { no "open findings move to the new head: shifted lines, renamed files (also with a new file at the old path), no line without a patch; context lines are not changes; 3 lines from a change is near, 4 is not"; jq -c '[.findings[] | [.id, .file, .line]]' "${t}/ledger.json" >&2; }

  # A compare patch larger than one command-line argument may be (128 KB
  # on Linux) is still read: the finding moves instead of losing its line.
  jq -n '{status: "ahead", files: [{filename: "a.ts", status: "modified",
      patch: ("@@ -3,0 +4,2 @@\n+x\n+y\n@@ -5000,1 +5002,1 @@\n" + ([range(40000)] | map(" ctx") | join("\n")))}]}' > "${t}/big.json"
  gh() { cat "${t}/big.json"; }
  jq -n '{version: 2, action: "comment", findings: [{id: "f_big", severity: "medium", category: "logic-error", file: "a.ts", line: 10}]}' > "${t}/ledger.json"
  PRIOR_REVIEW_FILE="${t}/ledger.json" PRIOR_REVIEW_SHA="${prior}" REPO=o/r PR_HEAD_SHA="${head}" place >/dev/null
  [[ "$(loc f_big)" == '["a.ts",12]' ]] && ok "a compare patch over the argument limit is still read" \
    || { no "a compare patch over the argument limit is still read"; jq -c '.findings' "${t}/ledger.json" >&2; }
  gh() { printf '%s' "${GH_STUB}"; }

  # A rebase or a failed compare closes nothing, and open findings lose
  # their lines. The same head or no prior head leaves the ledger untouched.
  unplaced() {
    jq -e --slurpfile o "${t}/orig.json" '.dispositions == $o[0].dispositions
      and ([.findings[] | select(.line != null) | .id] == ["f_old"])
      and ([.findings[].id] == [$o[0].findings[].id])' "${t}/ledger.json" >/dev/null
  }
  cp "${t}/orig.json" "${t}/ledger.json"
  GH_STUB='{"status":"diverged","files":[]}'
  PRIOR_REVIEW_FILE="${t}/ledger.json" PRIOR_REVIEW_SHA="${prior}" REPO=o/r PR_HEAD_SHA="${head}" place >/dev/null
  unplaced && ok "a rebase closes nothing and open findings lose their lines" || no "a rebase closes nothing and open findings lose their lines"
  cp "${t}/orig.json" "${t}/ledger.json"
  PRIOR_REVIEW_FILE="${t}/ledger.json" PRIOR_REVIEW_SHA="${head}" REPO=o/r PR_HEAD_SHA="${head}" place >/dev/null
  cmp -s "${t}/ledger.json" "${t}/orig.json" && ok "the same head leaves the ledger as it is" || no "the same head leaves the ledger as it is"
  PRIOR_REVIEW_FILE="${t}/ledger.json" PRIOR_REVIEW_SHA="" REPO=o/r PR_HEAD_SHA="${head}" place >/dev/null
  cmp -s "${t}/ledger.json" "${t}/orig.json" && ok "no prior head leaves the ledger as it is" || no "no prior head leaves the ledger as it is"
  gh() { return 1; }
  PRIOR_REVIEW_FILE="${t}/ledger.json" PRIOR_REVIEW_SHA="${prior}" REPO=o/r PR_HEAD_SHA="${head}" place >/dev/null
  unplaced && ok "a GitHub failure closes nothing and open findings lose their lines" || no "a GitHub failure closes nothing and open findings lose their lines"
  unset -f gh

  [[ "${fail}" -eq 0 ]] || return 1
  echo "PASS ledger changed-code place"
}

case "${1:-}" in
  place) place ;;
  --self-test) run_self_test ;;
  *) echo "usage: $0 place|--self-test" >&2; exit 2 ;;
esac
