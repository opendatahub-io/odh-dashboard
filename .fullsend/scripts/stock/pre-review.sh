#!/usr/bin/env bash
# GENERATED from pre-review.src.sh — DO NOT EDIT. Run: make script-build
# pre-review.sh — Validate review inputs before the agent runs.
#
# Runs on the host via the harness pre_script mechanism.
#
# Required environment variables (set by the harness forge section):
#   PR_URL         — HTML URL of the PR/MR
#   FULLSEND_FORGE — "github" or "gitlab"
#
# Optional environment variables:
#   REVIEW_TOKEN        — token for PR state checks and comments
#   REVIEW_SKIP_AUTHORS — comma-separated author list to skip
#   PRIOR_REVIEW_FILE   — prior sticky review body; rewritten to validated JSON
#   PRIOR_REVIEW_PROVENANCE — authenticated provenance for the prior review
#   PRIOR_REVIEW_SHA    — head SHA the prior review evaluated
#
# A closed/merged PR, a REVIEW_SKIP_AUTHORS author, or a push re-review of a
# cleanly approved PR with an unchanged file set writes skipped=true via the
# pre-script output protocol, so fullsend run stops before the sandbox.
set -euo pipefail

: "${PR_URL:?PR_URL must be set}"
: "${FULLSEND_FORGE:?FULLSEND_FORGE must be set}"

# shellcheck disable=SC2034 # SCRIPT_DIR used by source in .src.sh; unused in bundled .sh
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/prescript-output.lib.sh
# BEGIN bundled: lib/prescript-output.lib.sh
# prescript-output.lib.sh — Write pre-script output protocol lines.
#
# The pre-script output protocol (fullsend docs/normative/prescript-output/v1,
# fullsend-ai/fullsend#4718) is the contract between `fullsend run` and a
# harness pre-script: the CLI exports FULLSEND_PRESCRIPT_OUTPUT naming a
# file, and the script appends key=value lines to it — `skipped=true` (plus
# an optional `reason`) stops the run before sandbox creation. Under a CLI
# that predates the protocol the variable is unset and writes are skipped,
# so the run proceeds — the protocol's version-skew contract.
#
# Source from a pre-script .src.sh:
#   source "${SCRIPT_DIR}/lib/prescript-output.lib.sh"

# shellcheck shell=bash

[[ -n "${PRESCRIPT_OUTPUT_SH_LOADED:-}" ]] && return 0
PRESCRIPT_OUTPUT_SH_LOADED=1

# prescript_output KEY VALUE — append a protocol line, if the CLI
# supports the protocol. Values must be single-line (protocol grammar).
prescript_output() {
  if [[ -n "${FULLSEND_PRESCRIPT_OUTPUT:-}" ]]; then
    printf '%s=%s\n' "$1" "$2" >> "${FULLSEND_PRESCRIPT_OUTPUT}"
  fi
}
# END bundled: lib/prescript-output.lib.sh
# shellcheck source=lib/review-ops.lib.sh
# BEGIN bundled: lib/review-ops.lib.sh
# shellcheck shell=bash
# review-ops.lib.sh — Forge-dispatch wrapper for review operations.
#
# Sources the correct forge-specific ops based on FULLSEND_FORGE.
# Bundled inline by bundle-sh.sh at build time.

[[ -n "${REVIEW_OPS_SH_LOADED:-}" ]] && return 0
REVIEW_OPS_SH_LOADED=1

_gha_sanitize() { printf '%s' "$1" | tr -d '\n\r' | sed 's/\x1b\[[0-9;]*[a-zA-Z]//g; s/%/%25/g; s/::/%3A%3A/g'; }

case "${FULLSEND_FORGE:-}" in
  github)
# BEGIN bundled: lib/github-review-ops.lib.sh
# shellcheck shell=bash
# github-review-ops.lib.sh — GitHub forge operations for review scripts.
#
# Bundled into pre-review.sh and post-review.sh via review-ops.lib.sh.
# All functions use the gh CLI and the GitHub REST API.
#
# Expected globals (set by forge_parse_pr_url):
#   REPO         — owner/repo (e.g., "org/repo")
#   PR_NUMBER    — PR number
#
# Expected env vars:
#   PR_URL       — HTML URL of the pull request
#   REVIEW_TOKEN — GitHub token with pull-requests read/write scope

[[ -n "${GITHUB_REVIEW_OPS_SH_LOADED:-}" ]] && return 0
GITHUB_REVIEW_OPS_SH_LOADED=1

# shellcheck source=github-host.lib.sh
# BEGIN bundled: lib/github-host.lib.sh
# shellcheck shell=bash
# github-host.lib.sh — Shared GitHub host handling for GitHub ops.
#
# Derives the GitHub origin the run executes against from GITHUB_SERVER_URL,
# a GitHub Actions default variable (https://github.com on github.com, the
# instance URL on GitHub Enterprise Server). Defaults to https://github.com
# when unset. Issue/PR URL validation, URL parsing and generated links use
# this origin instead of a hard-coded github.com.
#
# Sourced by the github-*-ops.lib.sh files and inlined by the bundler.

[[ -n "${GITHUB_HOST_SH_LOADED:-}" ]] && return 0
GITHUB_HOST_SH_LOADED=1

# Prints the GitHub origin (https://host[:port]) without a trailing slash.
# Fails closed when GITHUB_SERVER_URL is not an HTTPS origin.
_github_server_url() {
  local origin="${GITHUB_SERVER_URL:-https://github.com}"
  origin="${origin%/}"
  if [[ ! "${origin}" =~ ^https://[a-zA-Z0-9.-]+(:[0-9]+)?$ ]]; then
    echo "ERROR: GITHUB_SERVER_URL is not an HTTPS origin (https://host[:port]): $(printf '%s' "${origin}" | tr -d '\n\r')" >&2
    return 1
  fi
  printf '%s\n' "${origin}"
}

# Prints the remainder of a URL after "<origin>/" when the URL is on the
# GitHub origin; fails (printing nothing) when it is on another host.
_github_url_path() {
  local url="$1" base
  base="$(_github_server_url)/" || return 1
  [[ "${url}" == "${base}"* ]] || return 1
  printf '%s\n' "${url#"${base}"}"
}
# END bundled: lib/github-host.lib.sh

# --- URL handling ---

forge_validate_pr_url() {
  local path
  if ! path=$(_github_url_path "${PR_URL}") \
    || [[ ! "${path}" =~ ^[a-zA-Z0-9._-]+/[a-zA-Z0-9._-]+/pull/[0-9]+$ ]]; then
    echo "ERROR: PR_URL does not match expected GitHub pattern: $(_gha_sanitize "${PR_URL}")" >&2
    return 1
  fi
}

forge_parse_pr_url() {
  REPO=$(_github_url_path "${PR_URL}" | sed 's|/pull/.*||')
  PR_NUMBER=$(basename "${PR_URL}")
}

# --- PR queries ---

forge_get_pr_state() {
  GH_TOKEN="${REVIEW_TOKEN}" gh pr view "${PR_NUMBER}" \
    --repo "${REPO}" --json state --jq '.state' 2>/dev/null || true
}

forge_get_pr_author() {
  GH_TOKEN="${REVIEW_TOKEN}" gh pr view "${PR_NUMBER}" \
    --repo "${REPO}" --json author --jq '.author.login' 2>/dev/null || true
}

# Fails when the labels cannot be read.
forge_get_pr_labels() {
  GH_TOKEN="${REVIEW_TOKEN}" gh pr view "${PR_NUMBER}" \
    --repo "${REPO}" --json labels --jq '.labels[].name' 2>/dev/null
}

forge_get_pr_info() {
  GH_TOKEN="${REVIEW_TOKEN}" gh pr view "${PR_NUMBER}" \
    --repo "${REPO}" --json state,isDraft 2>/dev/null || {
    jq -n '{state: "UNKNOWN", isDraft: false}'
    return
  }
}

forge_get_pr_files() {
  # Use the paginated /pulls/{n}/files REST endpoint rather than the
  # `gh pr view --json files` summary field: issue #2093 found empty
  # results correlated with recent merge-commit updates and hypothesized
  # asynchronous diff computation, but GitHub does not document that as
  # an API contract. The files endpoint reflects the computed diff more
  # directly.
  local files
  if ! files=$(GH_TOKEN="${REVIEW_TOKEN}" gh api \
    "repos/${REPO}/pulls/${PR_NUMBER}/files" --paginate --jq '.[].filename' 2>/dev/null); then
    return 1
  fi
  [[ -n "${files}" ]] && printf '%s\n' "${files}"
}

# Succeed only when this run was dispatched by a push to the PR head: a
# pull_request or pull_request_target "synchronize" event, the trigger
# fullsend's unchanged-diff dedup also gates on. A /fs-review comment, a
# label, opened or ready events, and an unreadable payload all fail.
forge_is_push_trigger() {
  case "${GITHUB_EVENT_NAME:-}" in
    pull_request|pull_request_target) ;;
    *) return 1 ;;
  esac
  [[ -n "${GITHUB_EVENT_PATH:-}" && -r "${GITHUB_EVENT_PATH}" ]] || return 1
  [[ "$(jq -r '.action // empty' "${GITHUB_EVENT_PATH}" 2>/dev/null)" == "synchronize" ]]
}

forge_get_pr_head_sha() {
  GH_TOKEN="${REVIEW_TOKEN}" gh pr view "${PR_NUMBER}" \
    --repo "${REPO}" --json headRefOid --jq '.headRefOid' 2>/dev/null
}

# Print the PR head SHA the dispatching event carried (the commit this run was
# dispatched for), which can differ from the live head after a newer push.
forge_get_event_head_sha() {
  [[ -n "${GITHUB_EVENT_PATH:-}" && -r "${GITHUB_EVENT_PATH}" ]] || return 1
  jq -er '.pull_request.head.sha // empty' "${GITHUB_EVENT_PATH}" 2>/dev/null
}

# Print the id of the review bot's latest formal review when it is still an
# APPROVED review posted on commit $1. Fails when the latest bot review is
# anything else (dismissed, a comment, or posted on another commit) or the
# reviews cannot be read. The bot logins match the trusted reviewers of
# forge_get_human_dismissals.
forge_get_active_approval_id() {
  local sha="$1" org app_set response
  org="${REPO%%/*}"
  app_set="${FULLSEND_APP_SET:-}"
  response="$(GH_TOKEN="${REVIEW_TOKEN}" gh api --paginate --slurp \
    "repos/${REPO}/pulls/${PR_NUMBER}/reviews" 2>/dev/null)" || return 1
  jq -er --arg sha "${sha}" --arg org "${org}" --arg app_set "${app_set}" '
    [ $org + "-review[bot]", "fullsend-ai-review[bot]",
      (if $app_set == "" then empty else $app_set + "-review[bot]" end) ] as $bots
    | [ (add // [])[] | (.user.login // "") as $login
        | select($bots | index($login) != null)
        | select(.state != "PENDING") ]
    | sort_by(.submitted_at) | last
    | select(.state == "APPROVED" and .commit_id == $sha) | .id
  ' <<< "${response}" 2>/dev/null
}

# Dismiss review $1 so a skipped re-review does not leave the bot's approval
# standing on content nobody reviewed. The normal review path dismisses stale
# approvals when it posts a new review; a skip posts nothing.
forge_dismiss_review() {
  GH_TOKEN="${REVIEW_TOKEN}" gh api -X PUT \
    "repos/${REPO}/pulls/${PR_NUMBER}/reviews/$1/dismissals" \
    -f message="Dismissed: a push re-review was skipped, so this approval no longer covers the PR head. Comment /fs-review to review the new head." \
    > /dev/null 2>&1
}

# Print the paths (a rename's old path included) that commit $1 changes
# relative to its merge base with the PR's base branch, as one sorted,
# deduplicated JSON array so a path containing a newline stays one element
# and two sets compare equal only when they hold exactly the same paths. Fails
# when the comparison cannot be read or may be truncated: the compare
# endpoint lists at most 300 files, so a partial set is never returned.
forge_get_changed_paths_at() {
  local sha="$1" base response
  base="$(GH_TOKEN="${REVIEW_TOKEN}" gh pr view "${PR_NUMBER}" \
    --repo "${REPO}" --json baseRefOid --jq '.baseRefOid' 2>/dev/null)" || return 1
  [[ "${base}" =~ ^[0-9a-f]{40,64}$ ]] || return 1
  response="$(GH_TOKEN="${REVIEW_TOKEN}" gh api \
    "repos/${REPO}/compare/${base}...${sha}" 2>/dev/null)" || return 1
  jq -e '(.files | type == "array") and (.files | length) < 300' \
    <<< "${response}" > /dev/null 2>&1 || return 1
  jq -c '[.files[] | .filename, (.previous_filename // empty)] | unique' <<< "${response}"
}

# --- PR mutations ---

forge_post_review() {
  local result_file="$1"
  fullsend post-review \
    --forge github \
    --repo "${REPO}" \
    --pr "${PR_NUMBER}" \
    --token "${REVIEW_TOKEN}" \
    --result "${result_file}"
}

forge_close_pr() {
  local comment="$1"
  GH_TOKEN="${REVIEW_TOKEN}" gh pr close "${PR_NUMBER}" \
    --repo "${REPO}" \
    --comment "${comment}" || true
}

# --- Comments ---

forge_post_comment() {
  local body="$1"
  printf '%s' "${body}" | GH_TOKEN="${REVIEW_TOKEN}" gh issue comment "${PR_NUMBER}" \
    --repo "${REPO}" --body-file -
}

forge_get_recent_redispatch_comments() {
  local marker="$1"
  local window_seconds="$2"
  GH_TOKEN="${REVIEW_TOKEN}" gh api \
    "repos/${REPO}/issues/${PR_NUMBER}/comments" \
    --paginate 2>/dev/null \
    | jq -s --arg marker "${marker}" --argjson window "${window_seconds}" \
    'add // [] | [.[] | select(.body | contains($marker))
          | select(.created_at > (now - $window | strftime("%Y-%m-%dT%H:%M:%SZ")))]
     | length'
}

# Return a JSON object mapping finding ids to the review-comment URL of the
# review agent's original inline comment. This is best-effort context for
# carried blockers; the ledger itself remains metadata-only. Only comments
# authored by the current viewer are considered, so a human cannot forge a
# finding link by mentioning an id in a reply.
forge_get_finding_comment_links() {
  local owner name query cursor has_next page response page_nodes nodes_json links
  local -a gh_args

  owner="${REPO%%/*}"
  name="${REPO##*/}"
  cursor=""
  has_next="true"
  page=0
  nodes_json="[]"

  query='query($owner: String!, $name: String!, $number: Int!, $cursor: String) {
    repository(owner: $owner, name: $name) {
      pullRequest(number: $number) {
        reviewThreads(first: 100, after: $cursor) {
          pageInfo { hasNextPage endCursor }
          nodes {
            comments(first: 100) {
              pageInfo { hasNextPage }
              nodes { body viewerDidAuthor url }
            }
          }
        }
      }
    }
  }'

  while [[ "${has_next}" == "true" ]]; do
    page=$((page + 1))
    if [[ "${page}" -gt 20 ]]; then
      echo "::warning::Review thread pagination hit page cap — finding links may be incomplete" >&2
      break
    fi

    gh_args=(api graphql
      -f owner="${owner}"
      -f name="${name}"
      -F number="${PR_NUMBER}"
      -f query="${query}")
    if [[ -n "${cursor}" ]]; then
      gh_args+=(-f cursor="${cursor}")
    fi

    if ! response=$(GH_TOKEN="${REVIEW_TOKEN}" gh "${gh_args[@]}" 2>/dev/null); then
      echo "::warning::Failed to fetch review threads — blocking finding links unavailable" >&2
      echo '{}'
      return 0
    fi
    if echo "${response}" | jq -e '.errors | type == "array" and length > 0' >/dev/null 2>&1; then
      echo "::warning::Review thread query returned errors — blocking finding links unavailable" >&2
      echo '{}'
      return 0
    fi

    page_nodes=$(echo "${response}" | jq -c '.data.repository.pullRequest.reviewThreads.nodes // []' 2>/dev/null) || {
      echo "::warning::Failed to parse review threads — blocking finding links unavailable" >&2
      echo '{}'
      return 0
    }
    nodes_json=$(jq -c --argjson page "${page_nodes}" '. + $page' <<< "${nodes_json}" 2>/dev/null) || {
      echo "::warning::Failed to merge review thread pages — blocking finding links unavailable" >&2
      echo '{}'
      return 0
    }

    has_next=$(echo "${response}" | jq -r '.data.repository.pullRequest.reviewThreads.pageInfo.hasNextPage // false' 2>/dev/null) || has_next="false"
    cursor=$(echo "${response}" | jq -r '.data.repository.pullRequest.reviewThreads.pageInfo.endCursor // empty' 2>/dev/null) || cursor=""
    if [[ "${has_next}" == "true" && -z "${cursor}" ]]; then
      echo "::warning::Review thread page missing cursor — blocking finding links may be incomplete" >&2
      break
    fi
  done

  links=$(jq -c --arg base "${PR_URL}" '
    [ .[]
      | (.comments.nodes // [])[]
      | select(.viewerDidAuthor == true)
      | . as $comment
      | (($comment.body // "") | scan("finding:(f_[A-Za-z0-9]+)") | .[0]) as $id
      | select(($id | type) == "string")
      | select(($comment.url // "") | startswith($base + "#discussion_r"))
      | select(($comment.url // "") | test("#discussion_r[0-9]+$"))
      | {id: $id, url: $comment.url}
    ]
    | reduce .[] as $match ({}; .[$match.id] //= $match.url)
  ' <<< "${nodes_json}" 2>/dev/null) || links='{}'
  jq -e 'type == "object"' <<< "${links}" >/dev/null 2>&1 || links='{}'
  printf '%s\n' "${links}"
}

# --- Review threads ---

# Select GitHub review-thread node IDs that are safe to auto-resolve.
# Reads a JSON array of reviewThreads.nodes from stdin; prints one ID per line.
#
# A thread is eligible when all of the following hold:
#   - still unresolved
#   - the thread is outdated (the diff position no longer exists)
#   - every fetched comment is outdated and authored by the viewer
#     (human / other-bot comments are left alone, even if outdated)
#   - there is at least one comment
#   - comment pagination is complete — an incomplete page might hide a
#     human comment, so skip rather than guess
# viewerCanResolve is not consulted: it is an unreliable proxy for bot
# tokens, so the resolve mutation's response decides instead.
_select_outdated_review_thread_ids() {
  jq -r '
    .[]
    | select(.id != null)
    | select(.isResolved == false)
    | select(.isOutdated == true)
    | select((.comments.pageInfo.hasNextPage // false) == false)
    | select((.comments.nodes // [] | length) > 0)
    | select(.comments.nodes // [] | all(.outdated == true))
    | select(.comments.nodes // [] | all(.viewerDidAuthor == true))
    | .id
  '
}

# Resolve still-open review threads whose only comments are outdated
# inline comments authored by this token (the review agent). Best-effort:
# fetch or mutation failures log a warning and return success so they
# cannot block posting the new review.
forge_resolve_outdated_review_threads() {
  local owner name query
  local cursor has_next page response page_nodes nodes_json ids
  local id url reason resolved failed
  local -a gh_args

  owner="${REPO%%/*}"
  name="${REPO##*/}"
  cursor=""
  has_next="true"
  page=0
  nodes_json="[]"
  resolved=0
  failed=0

  query='query($owner: String!, $name: String!, $number: Int!, $cursor: String) {
    repository(owner: $owner, name: $name) {
      pullRequest(number: $number) {
        reviewThreads(first: 100, after: $cursor) {
          pageInfo { hasNextPage endCursor }
          nodes {
            id
            isResolved
            isOutdated
            comments(first: 100) {
              pageInfo { hasNextPage }
              nodes {
                url
                outdated
                viewerDidAuthor
              }
            }
          }
        }
      }
    }
  }'

  while [[ "${has_next}" == "true" ]]; do
    page=$((page + 1))
    if [[ "${page}" -gt 20 ]]; then
      echo "::warning::Review thread pagination hit page cap — remaining threads skipped"
      break
    fi

    gh_args=(api graphql
      -f owner="${owner}"
      -f name="${name}"
      -F number="${PR_NUMBER}"
      -f query="${query}")
    if [[ -n "${cursor}" ]]; then
      gh_args+=(-f cursor="${cursor}")
    fi

    if ! response=$(GH_TOKEN="${REVIEW_TOKEN}" gh "${gh_args[@]}" 2>/dev/null); then
      echo "::warning::Failed to fetch review threads — skipping outdated-thread resolution"
      return 0
    fi

    if echo "${response}" | jq -e '.errors | type == "array" and length > 0' >/dev/null 2>&1; then
      echo "::warning::Review thread query returned errors — skipping outdated-thread resolution"
      return 0
    fi

    page_nodes=$(echo "${response}" | jq -c '.data.repository.pullRequest.reviewThreads.nodes // []' 2>/dev/null) || {
      echo "::warning::Failed to parse review threads — skipping outdated-thread resolution"
      return 0
    }
    nodes_json=$(jq -c --argjson page "${page_nodes}" '. + $page' <<< "${nodes_json}" 2>/dev/null) || {
      echo "::warning::Failed to merge review thread pages — skipping outdated-thread resolution"
      return 0
    }

    has_next=$(echo "${response}" | jq -r '.data.repository.pullRequest.reviewThreads.pageInfo.hasNextPage // false' 2>/dev/null) || has_next="false"
    cursor=$(echo "${response}" | jq -r '.data.repository.pullRequest.reviewThreads.pageInfo.endCursor // empty' 2>/dev/null) || cursor=""
    if [[ "${has_next}" == "true" && -z "${cursor}" ]]; then
      echo "::warning::Review thread page missing cursor — stopping pagination"
      break
    fi
  done

  ids=$(echo "${nodes_json}" | _select_outdated_review_thread_ids 2>/dev/null) || ids=""
  if [[ -z "${ids}" ]]; then
    return 0
  fi

  while IFS= read -r id; do
    [[ -z "${id}" ]] && continue
    if reason="$(forge_resolve_finding_thread "${id}")"; then
      resolved=$((resolved + 1))
    else
      failed=$((failed + 1))
      url=$(jq -r --arg id "${id}" 'first(.[] | select(.id == $id) | .comments.nodes[0].url // empty) // ""' \
        <<< "${nodes_json}" 2>/dev/null) || url=""
      echo "::warning::Failed to resolve review thread $(_gha_sanitize "${url:-${id}}")${reason:+: $(_gha_sanitize "${reason}")}"
      # Keep the failure so the caller can list it in the PR notice.
      OUTDATED_THREAD_FAILURES="$(jq -c --arg url "${url}" --arg reason "${reason}" \
        '. + [{url: $url, reason: $reason}]' <<< "${OUTDATED_THREAD_FAILURES:-[]}" 2>/dev/null)" \
        || OUTDATED_THREAD_FAILURES='[]'
    fi
  done <<< "${ids}"

  if [[ "${resolved}" -gt 0 ]]; then
    echo "Resolved ${resolved} outdated review-agent thread(s)"
  fi
  if [[ "${failed}" -gt 0 ]]; then
    echo "::warning::Failed to resolve ${failed} outdated review thread(s)"
  fi
  return 0
}

# --- Finding threads ---
#
# Normalized thread shape shared with gitlab-review-ops.lib.sh and read by
# forge_reconcile_finding_threads in review-ops.lib.sh:
#   {id, url, resolved, can_resolve, comments_complete, created_at,
#    comments: [{body, review_bot, own}]}
# can_resolve is GitLab-only (whether the discussion is resolvable at all).
# GitHub threads omit it: viewerCanResolve is an unreliable proxy for bot
# tokens, so the resolve mutation's response decides instead.
# review_bot: written by a trusted review-bot login (a Bot account), the same
# logins post-review trusts for stamps. own: written by this token's own Bot
# account, so a person's PAT never makes their replies count as the bot's.
# created_at: when the thread's first comment was posted (ISO 8601, UTC), so
# the review run that started each thread can be told apart.

_FINDING_THREAD_FIELDS='id isResolved
  comments(first: 100) {
    pageInfo { hasNextPage }
    nodes { url body createdAt viewerDidAuthor author { __typename login } }
  }'

# Run a jq program with norm (raw GraphQL thread -> normalized thread) in
# scope. $1 is the program; any further arguments go to jq.
_github_finding_thread_jq() {
  local program="$1"
  shift
  jq -c --arg org "${REPO%%/*}" --arg app_set "${FULLSEND_APP_SET:-}" "$@" '
    ([ ($org + "-review"), ($org + "-review[bot]"),
       "fullsend-ai-review", "fullsend-ai-review[bot]",
       (if $app_set == "" then empty else ($app_set + "-review"), ($app_set + "-review[bot]") end)
     ] | map(ascii_downcase)) as $trusted
    | def norm:
        if type != "object" or (.id | type) != "string" then null else
        {
          id,
          url: ((.comments.nodes // [])[0].url // ""),
          created_at: ((.comments.nodes // [])[0].createdAt // ""),
          resolved: (.isResolved == true),
          comments_complete: ((.comments.pageInfo.hasNextPage // false) == false),
          comments: [ (.comments.nodes // [])[] | select(type == "object")
                      | (.author.__typename // "") as $type
                      | {
                          body: (.body // ""),
                          review_bot: ($type == "Bot" and (((.author.login // "") | ascii_downcase) as $a | ($trusted | index($a)) != null)),
                          own: (.viewerDidAuthor == true and $type == "Bot")
                        } ]
        } end;
    '"${program}"
}

# Print {complete, head_sha, threads} for every review thread on the PR.
# Fails when a page cannot be read; a page cap or missing cursor reports
# complete: false instead.
forge_fetch_finding_threads() {
  local owner name query cursor has_next page response nodes_json head complete
  local -a gh_args

  owner="${REPO%%/*}"
  name="${REPO##*/}"
  cursor=""
  has_next="true"
  page=0
  nodes_json="[]"
  head=""
  complete=true

  query='query($owner: String!, $name: String!, $number: Int!, $cursor: String) {
    repository(owner: $owner, name: $name) {
      pullRequest(number: $number) {
        headRefOid
        reviewThreads(first: 100, after: $cursor) {
          pageInfo { hasNextPage endCursor }
          nodes { '"${_FINDING_THREAD_FIELDS}"' }
        }
      }
    }
  }'

  while [[ "${has_next}" == "true" ]]; do
    page=$((page + 1))
    if [[ "${page}" -gt 20 ]]; then
      complete=false
      break
    fi
    gh_args=(api graphql -f owner="${owner}" -f name="${name}" -F number="${PR_NUMBER}" -f query="${query}")
    if [[ -n "${cursor}" ]]; then
      gh_args+=(-f cursor="${cursor}")
    fi
    response=$(GH_TOKEN="${REVIEW_TOKEN}" gh "${gh_args[@]}" 2>/dev/null) || return 1
    jq -e '(.errors | type == "array" and length > 0) | not' <<< "${response}" >/dev/null 2>&1 || return 1
    jq -e '.data.repository.pullRequest.reviewThreads.nodes | type == "array"' <<< "${response}" >/dev/null 2>&1 || return 1
    nodes_json=$(jq -c --argjson acc "${nodes_json}" '$acc + .data.repository.pullRequest.reviewThreads.nodes' <<< "${response}") || return 1
    head=$(jq -r '.data.repository.pullRequest.headRefOid // empty' <<< "${response}")
    has_next=$(jq -r '.data.repository.pullRequest.reviewThreads.pageInfo.hasNextPage // false' <<< "${response}")
    cursor=$(jq -r '.data.repository.pullRequest.reviewThreads.pageInfo.endCursor // empty' <<< "${response}")
    if [[ "${has_next}" == "true" && -z "${cursor}" ]]; then
      complete=false
      break
    fi
  done

  _github_finding_thread_jq \
    '{complete: $complete, head_sha: $head, threads: [ .[] | norm | select(. != null) ]}' \
    --arg head "${head}" --argjson complete "${complete}" <<< "${nodes_json}"
}

# Print {head_sha, thread} for one thread, re-read just before acting on it.
# thread is null when the thread no longer exists. Fails when it cannot be read.
forge_fetch_finding_thread() {
  local thread_id="$1" query response
  query='query($threadId: ID!) {
    node(id: $threadId) {
      ... on PullRequestReviewThread {
        pullRequest { headRefOid }
        '"${_FINDING_THREAD_FIELDS}"'
      }
    }
  }'
  response=$(GH_TOKEN="${REVIEW_TOKEN}" gh api graphql -f threadId="${thread_id}" -f query="${query}" 2>/dev/null) || return 1
  jq -e '(.errors | type == "array" and length > 0) | not' <<< "${response}" >/dev/null 2>&1 || return 1
  _github_finding_thread_jq \
    '.data.node as $n | {head_sha: ($n.pullRequest.headRefOid // ""), thread: ($n | norm)}' \
    <<< "${response}"
}

forge_reply_finding_thread() {
  local thread_id="$1" body="$2" response
  response=$(GH_TOKEN="${REVIEW_TOKEN}" gh api graphql \
    -f threadId="${thread_id}" \
    -f body="${body}" \
    -f query='mutation($threadId: ID!, $body: String!) {
      addPullRequestReviewThreadReply(input: {pullRequestReviewThreadId: $threadId, body: $body}) {
        comment { id }
      }
    }' 2>/dev/null) || return 1
  jq -e '(.errors | type == "array" and length > 0) | not' <<< "${response}" >/dev/null 2>&1
}

# Print a one-line, credential-free reason for a failed gh api graphql call.
# gh exits non-zero on GraphQL errors and still prints the response, so its
# errors ("TYPE: message", such as FORBIDDEN) come first; otherwise what gh
# printed on stderr (an HTTP status or transport error). Prints nothing when
# neither has any detail. $1 the response (stdout), $2 stderr.
_github_graphql_failure_reason() {
  local reason
  reason="$(jq -r '[.errors[]? | select(type == "object" and (.message // "") != "")
      | (if (.type | type) == "string" and .type != "" then .type + ": " else "" end)
        + (.message | tostring)] | join("; ")' <<< "$1" 2>/dev/null)" || reason=""
  [[ -n "${reason}" ]] || reason="$2"
  # Control characters become spaces rather than being deleted: deleting one
  # could join the halves of a token the redaction below would then miss.
  reason="$(printf '%s' "${reason}" | LC_ALL=C tr '\000-\037\177' ' ' \
    | sed -E -e 's/[[:space:]]+/ /g' -e 's/^ //' -e 's/ $//' -e 's/^gh: //' \
      -e 's/-----BEGIN [A-Za-z ]*PRIVATE KEY( BLOCK)?-----.*/[REDACTED PRIVATE KEY]/I' \
      -e 's/gh[pousr]_[A-Za-z0-9_]{20,}/[REDACTED]/g' \
      -e 's/github_pat_[A-Za-z0-9_]+/[REDACTED]/g' \
      -e 's/glpat-[A-Za-z0-9_-]{20,}/[REDACTED]/g' \
      -e 's/(x-access-token|oauth2):[^@[:space:]]+/\1:[REDACTED]/g' \
      -e 's|(://[^/:@[:space:]]+):[^@[:space:]/]+@|\1:[REDACTED]@|g' \
      -e 's/(^|[^A-Za-z0-9_])(Bearer|Basic)[[:space:]]+[^[:space:]]+/\1\2 [REDACTED]/gI' \
      -e 's/(^|[^A-Za-z0-9_])(token)[[:space:]]+[A-Za-z0-9._-]{20,}/\1\2 [REDACTED]/gI')"
  if [[ -n "${REVIEW_TOKEN:-}" ]]; then
    reason="${reason//"${REVIEW_TOKEN}"/[REDACTED]}"
  fi
  if [[ -n "${GH_TOKEN:-}" ]]; then
    reason="${reason//"${GH_TOKEN}"/[REDACTED]}"
  fi
  if [[ "${#reason}" -gt 300 ]]; then
    reason="${reason:0:300}..."
  fi
  printf '%s' "${reason}"
}

# Resolve a review thread. The mutation response decides the outcome: on
# failure, prints the reason (see _github_graphql_failure_reason) and fails.
forge_resolve_finding_thread() {
  local thread_id="$1" response="" err_file err=""
  err_file="$(mktemp)" || return 1
  if response=$(GH_TOKEN="${REVIEW_TOKEN}" gh api graphql \
      -f threadId="${thread_id}" \
      -f query='mutation($threadId: ID!) {
        resolveReviewThread(input: {threadId: $threadId}) {
          thread { isResolved }
        }
      }' 2>"${err_file}") \
      && jq -e '(.errors | type == "array" and length > 0) | not' <<< "${response}" >/dev/null 2>&1; then
    rm -f "${err_file}"
    return 0
  fi
  err="$(cat "${err_file}")"
  rm -f "${err_file}"
  _github_graphql_failure_reason "${response}" "${err}"
  return 1
}

# --- Human dismissals ---

# --- Labels ---

forge_add_label() {
  local label="$1"
  GH_TOKEN="${REVIEW_TOKEN}" gh api "repos/${REPO}/issues/${PR_NUMBER}/labels" \
    -f "labels[]=${label}" --silent || \
    echo "::warning::Failed to add label '$(_gha_sanitize "${label}")'"
}

forge_remove_label() {
  local label="$1"
  local encoded
  encoded=$(printf '%s' "${label}" | jq -sRr @uri)
  GH_TOKEN="${REVIEW_TOKEN}" gh api "repos/${REPO}/issues/${PR_NUMBER}/labels/${encoded}" \
    -X DELETE --silent 2>/dev/null || true
}

# Succeeds when the label is gone afterwards; 404 means it was already absent.
forge_remove_label_checked() {
  local label="$1"
  local encoded err
  encoded=$(printf '%s' "${label}" | jq -sRr @uri)
  err=$(GH_TOKEN="${REVIEW_TOKEN}" gh api "repos/${REPO}/issues/${PR_NUMBER}/labels/${encoded}" \
    -X DELETE --silent 2>&1) && return 0
  [[ "${err}" == *"HTTP 404"* ]]
}

forge_remove_label_edit() {
  local label="$1"
  GH_TOKEN="${REVIEW_TOKEN}" gh pr edit "${PR_NUMBER}" --repo "${REPO}" \
    --remove-label "${label}" 2>/dev/null || true
}

forge_create_label() {
  local name="$1"
  local description="$2"
  local color="$3"
  GH_TOKEN="${REVIEW_TOKEN}" gh label create "${name}" --repo "${REPO}" \
    --description "${description}" --color "${color}" \
    --force 2>/dev/null || true
}

forge_add_label_edit() {
  local label="$1"
  GH_TOKEN="${REVIEW_TOKEN}" gh pr edit "${PR_NUMBER}" --repo "${REPO}" \
    --add-label "${label}" || true
}

forge_list_repo_labels() {
  GH_TOKEN="${REVIEW_TOKEN}" gh api "repos/${REPO}/labels" --paginate --jq '.[].name' 2>/dev/null || true
}
# END bundled: lib/github-review-ops.lib.sh
    ;;
  gitlab)
# BEGIN bundled: lib/gitlab-review-ops.lib.sh
# shellcheck shell=bash
# gitlab-review-ops.lib.sh — GitLab forge operations for review scripts.
#
# Bundled into pre-review.sh and post-review.sh via review-ops.lib.sh.
# All functions use curl against the GitLab REST API.
#
# Expected globals (set by forge_parse_pr_url):
#   REPO           — plain project path (e.g., "group/project")
#   REPO_ENCODED   — URL-encoded project path (e.g., "group%2Fproject")
#   PR_NUMBER      — merge request IID
#   GITLAB_HOST    — API host (e.g., "gitlab.com")
#
# Expected env vars:
#   PR_URL         — HTML URL of the merge request
#   REVIEW_TOKEN   — GitLab personal/project access token
#
# Token scopes: REVIEW_TOKEN requires minimum scopes:
#   - api (read/write merge requests, labels, notes)
#   Prefer project access tokens scoped to the target project over
#   personal access tokens with broader access.

[[ -n "${GITLAB_REVIEW_OPS_SH_LOADED:-}" ]] && return 0
GITLAB_REVIEW_OPS_SH_LOADED=1

# shellcheck source=gitlab-host-validation.lib.sh
# BEGIN bundled: lib/gitlab-host-validation.lib.sh
# shellcheck shell=bash
# gitlab-host-validation.lib.sh — Shared host validation for GitLab ops.
#
# Validates a hostname against CI_SERVER_HOST, a GitLab CI predefined
# variable set automatically by the runner.
#
# Fails closed: rejects when CI_SERVER_HOST is not set.
#
# Also derives the trusted origin (scheme, host, and optional port) from
# CI_SERVER_URL so self-managed instances on non-default HTTPS ports work.
#
# Sourced by all gitlab-*-ops.lib.sh files and inlined by the bundler.

[[ -n "${GITLAB_HOST_VALIDATION_SH_LOADED:-}" ]] && return 0
GITLAB_HOST_VALIDATION_SH_LOADED=1

if ! declare -F _gha_sanitize >/dev/null 2>&1; then
  _gha_sanitize() {
    printf '%s' "$1" | tr -d '\n\r' | sed 's/\x1b\[[0-9;]*[a-zA-Z]//g; s/%/%25/g; s/::/%3A%3A/g'
  }
fi

_validate_gitlab_host() {
  local host="$1"
  if [[ -z "${CI_SERVER_HOST:-}" ]]; then
    echo "ERROR: CI_SERVER_HOST is not set (set by GitLab CI runner)" >&2
    return 1
  fi
  if [[ ! "${CI_SERVER_HOST}" =~ ^[a-zA-Z0-9._-]+$ ]]; then
    echo "ERROR: CI_SERVER_HOST contains invalid characters" >&2
    return 1
  fi
  if [[ "${host,,}" != "${CI_SERVER_HOST,,}" ]]; then
    echo "ERROR: GitLab host '$(_gha_sanitize "${host}")' does not match CI_SERVER_HOST" >&2
    return 1
  fi
}

# Prints the trusted GitLab origin (https://host[:port]) for API requests
# and generated links. Derived from CI_SERVER_URL, a GitLab CI predefined
# variable that carries any non-default port; falls back to
# https://${CI_SERVER_HOST} when CI_SERVER_URL is unset. Fails closed when
# the origin is not HTTPS or its host does not match CI_SERVER_HOST.
_gitlab_trusted_origin() {
  _validate_gitlab_host "${CI_SERVER_HOST:-}" || return 1
  local origin="${CI_SERVER_URL:-https://${CI_SERVER_HOST}}"
  if [[ ! "${origin}" =~ ^https://([a-zA-Z0-9._-]+)(:[0-9]+)?$ ]]; then
    echo "ERROR: CI_SERVER_URL is not an HTTPS origin (https://host[:port]): $(_gha_sanitize "${origin}")" >&2
    return 1
  fi
  local host="${BASH_REMATCH[1]}"
  _validate_gitlab_host "${host}" || return 1
  printf '%s\n' "${origin}"
}

# Validates an origin (https://host[:port]) parsed from an untrusted URL
# against the trusted CI server origin. Scheme, host, and port must all
# match: a URL without a port only matches a trusted origin without one.
_validate_gitlab_origin() {
  local origin="$1" trusted
  trusted=$(_gitlab_trusted_origin) || return 1
  if [[ "${origin,,}" != "${trusted,,}" ]]; then
    echo "ERROR: GitLab origin '$(_gha_sanitize "${origin}")' does not match CI server origin '$(_gha_sanitize "${trusted}")'" >&2
    return 1
  fi
}
# END bundled: lib/gitlab-host-validation.lib.sh

_gitlab_api() {
  local method="$1"
  shift
  local endpoint="$1"
  shift
  if [[ -z "${GITLAB_HOST:-}" ]]; then
    echo "ERROR: GITLAB_HOST is not set — call forge_parse_pr_url first" >&2
    return 1
  fi
  _validate_gitlab_host "${GITLAB_HOST}" || return 1
  curl --fail --silent --show-error \
    --connect-timeout 10 --max-time 30 \
    --header "PRIVATE-TOKEN: ${REVIEW_TOKEN}" \
    --request "${method}" \
    "https://${GITLAB_HOST}/api/v4${endpoint}" \
    "$@"
}

# --- URL handling ---

forge_validate_pr_url() {
  if [[ ! "${PR_URL}" =~ ^https://[a-zA-Z0-9._-]+(/[a-zA-Z0-9._-]+)+/-/merge_requests/[0-9]+$ ]]; then
    echo "ERROR: PR_URL does not match expected GitLab MR pattern: $(_gha_sanitize "${PR_URL}")" >&2
    return 1
  fi
  local host
  host=$(echo "${PR_URL}" | sed -E 's|^https://([^/:]+)/.*|\1|')
  _validate_gitlab_host "${host}" || return 1
}

forge_parse_pr_url() {
  # Extract host, project path, and MR IID from URL.
  # e.g., https://gitlab.com/group/subgroup/project/-/merge_requests/42
  GITLAB_HOST=$(echo "${PR_URL}" | sed -E 's|^https://([^/:]+)/.*|\1|')
  REPO=$(echo "${PR_URL}" | sed -E 's|^https://[^/]+/(.+)/-/merge_requests/[0-9]+$|\1|')
  REPO_ENCODED=$(printf '%s' "${REPO}" | jq -sRr @uri)
  PR_NUMBER=$(basename "${PR_URL}")
}

# --- PR queries ---

forge_get_pr_state() {
  local mr_data
  mr_data=$(_gitlab_api GET "/projects/${REPO_ENCODED}/merge_requests/${PR_NUMBER}" 2>/dev/null) || { echo ""; return; }
  local state
  state=$(echo "${mr_data}" | jq -r '.state // empty')
  # Normalize to GitHub-style states for script compatibility
  case "${state}" in
    opened) echo "OPEN" ;;
    closed) echo "CLOSED" ;;
    merged) echo "MERGED" ;;
    locked) echo "CLOSED" ;;
    *) echo "UNKNOWN" ;;
  esac
}

forge_get_pr_author() {
  local mr_data
  mr_data=$(_gitlab_api GET "/projects/${REPO_ENCODED}/merge_requests/${PR_NUMBER}" 2>/dev/null) || { echo ""; return; }
  echo "${mr_data}" | jq -r '.author.username // empty'
}

# Fails when the labels cannot be read.
forge_get_pr_labels() {
  local mr_data
  mr_data=$(_gitlab_api GET "/projects/${REPO_ENCODED}/merge_requests/${PR_NUMBER}" 2>/dev/null) || return 1
  jq -r '.labels[]? // empty' <<< "${mr_data}"
}

forge_get_pr_info() {
  local mr_data
  mr_data=$(_gitlab_api GET "/projects/${REPO_ENCODED}/merge_requests/${PR_NUMBER}" 2>/dev/null) || {
    jq -n '{state: "UNKNOWN", isDraft: false}'
    return
  }
  local state is_draft
  state=$(echo "${mr_data}" | jq -r '.state // empty')
  is_draft=$(echo "${mr_data}" | jq -r '.draft // false')
  if [[ -z "${state}" ]]; then
    jq -n '{state: "UNKNOWN", isDraft: false}'
    return
  fi
  # Normalize to GitHub-compatible JSON shape
  case "${state}" in
    opened) state="OPEN" ;;
    closed) state="CLOSED" ;;
    merged) state="MERGED" ;;
    locked) state="CLOSED" ;;
  esac
  jq -n --arg state "${state}" --argjson isDraft "${is_draft}" \
    '{state: $state, isDraft: $isDraft}'
}

forge_get_pr_files() {
  local response
  response=$(_gitlab_api GET "/projects/${REPO_ENCODED}/merge_requests/${PR_NUMBER}/changes" 2>/dev/null) || return
  if echo "${response}" | jq -e '.overflow == true' > /dev/null 2>&1; then
    echo "::warning::MR has too many changes — file list may be truncated (overflow)" >&2
    return 1
  fi
  echo "${response}" | jq -r '.changes[]?.new_path // empty' | sort -u
}

# GitLab dispatch reviews an MR when it opens and on /fs-review notes, not
# on pushes, so no run is push-triggered and the clean-approval re-review
# skip in pre-review.sh never applies.
forge_is_push_trigger() {
  return 1
}

# --- PR mutations ---

forge_post_review() {
  local result_file="$1"
  fullsend post-review \
    --forge gitlab \
    --repo "${REPO}" \
    --pr "${PR_NUMBER}" \
    --token "${REVIEW_TOKEN}" \
    --result "${result_file}"
}

forge_close_pr() {
  local comment="$1"
  # Post the close comment as a note first
  _gitlab_api POST "/projects/${REPO_ENCODED}/merge_requests/${PR_NUMBER}/notes" \
    --data-urlencode "body=${comment}" > /dev/null 2>/dev/null || true
  # Then close the MR
  _gitlab_api PUT "/projects/${REPO_ENCODED}/merge_requests/${PR_NUMBER}" \
    --data-urlencode "state_event=close" > /dev/null 2>/dev/null || true
}

# --- Comments (notes in GitLab) ---

forge_post_comment() {
  local body="$1"
  _gitlab_api POST "/projects/${REPO_ENCODED}/merge_requests/${PR_NUMBER}/notes" \
    --data-urlencode "body=${body}" > /dev/null
}

forge_get_recent_redispatch_comments() {
  local marker="$1"
  local window_seconds="$2"
  local notes
  notes=$(_gitlab_api GET "/projects/${REPO_ENCODED}/merge_requests/${PR_NUMBER}/notes?per_page=100&sort=desc" 2>/dev/null) || notes="[]"
  echo "${notes}" | jq --arg marker "${marker}" --argjson window "${window_seconds}" \
    '[.[] | select(.body | contains($marker))
          | select(.created_at | fromdateiso8601 > (now - $window))]
     | length'
}

# GitLab notes do not expose the same GitHub review-comment URL shape. Keep
# the caller forge-neutral and let it fall back to the finding context.
forge_get_finding_comment_links() {
  echo '{}'
}

# GitHub-only: GitLab discussions have no isOutdated equivalent in this
# issue's scope. No-op so post-review can call this unconditionally.
forge_resolve_outdated_review_threads() {
  return 0
}

# --- Finding threads ---
#
# Merge-request discussions in the normalized thread shape that
# forge_reconcile_finding_threads (review-ops.lib.sh) reads; see
# github-review-ops.lib.sh for the field list. The review bot is the
# authenticated review-token user, as for human dismissals. System notes are
# not comments. GitLab returns every note of a discussion, so a thread's
# comments are always complete.

_GITLAB_FINDING_THREAD_NORM='
  def norm:
    if type != "object" or (.id | type) != "string" then null else
    ([ (.notes // [])[] | select(type == "object" and (.system // false) == false) ]) as $notes
    | {
        id,
        url: (if ($notes[0].id | type) == "number" then $pr_url + "#note_" + ($notes[0].id | tostring) else $pr_url end),
        created_at: ($notes[0].created_at // ""),
        resolved: ($notes[0].resolved == true),
        can_resolve: ($notes[0].resolvable == true),
        comments_complete: true,
        comments: [ $notes[]
                    | ((.author.username // "") | ascii_downcase) as $a
                    | {body: (.body // ""), review_bot: ($a == $actor), own: ($a == $actor)} ]
      } end;
'

_gitlab_review_actor() {
  _gitlab_api GET "/user" 2>/dev/null | jq -r '.username // empty' 2>/dev/null
}

_gitlab_mr_head_sha() {
  _gitlab_api GET "/projects/${REPO_ENCODED}/merge_requests/${PR_NUMBER}" 2>/dev/null \
    | jq -r '.sha // empty' 2>/dev/null
}

forge_fetch_finding_threads() {
  local actor head page batch count all complete
  actor="$(_gitlab_review_actor)" || return 1
  [[ -n "${actor}" ]] || return 1
  head="$(_gitlab_mr_head_sha)" || return 1
  all='[]'
  complete=false
  page=1
  while [[ "${page}" -le 20 ]]; do
    batch=$(_gitlab_api GET "/projects/${REPO_ENCODED}/merge_requests/${PR_NUMBER}/discussions?per_page=100&page=${page}" 2>/dev/null) || return 1
    jq -e 'type == "array"' <<< "${batch}" >/dev/null 2>&1 || return 1
    all=$(jq -c --argjson acc "${all}" '$acc + .' <<< "${batch}") || return 1
    count=$(jq 'length' <<< "${batch}")
    if [[ "${count}" -lt 100 ]]; then
      complete=true
      break
    fi
    page=$((page + 1))
  done
  jq -c --arg pr_url "${PR_URL}" --arg actor "${actor,,}" --arg head "${head}" --argjson complete "${complete}" \
    "${_GITLAB_FINDING_THREAD_NORM}"'{complete: $complete, head_sha: $head, threads: [ .[] | norm | select(. != null) ]}' \
    <<< "${all}"
}

forge_fetch_finding_thread() {
  local thread_id="$1" actor head response
  actor="$(_gitlab_review_actor)" || return 1
  [[ -n "${actor}" ]] || return 1
  head="$(_gitlab_mr_head_sha)" || return 1
  if ! response=$(_gitlab_api GET "/projects/${REPO_ENCODED}/merge_requests/${PR_NUMBER}/discussions/${thread_id}" 2>&1); then
    # A discussion deleted since the first read is gone, not unreadable.
    if [[ "${response}" == *"error: 404"* ]]; then
      jq -nc --arg head "${head}" '{head_sha: $head, thread: null}'
      return 0
    fi
    return 1
  fi
  jq -c --arg pr_url "${PR_URL}" --arg actor "${actor,,}" --arg head "${head}" \
    "${_GITLAB_FINDING_THREAD_NORM}"'{head_sha: $head, thread: norm}' <<< "${response}"
}

forge_reply_finding_thread() {
  local thread_id="$1" body="$2" line safe=""
  # GitLab runs a quick action (/close, /label, ...) from any note line that
  # starts with "/", with the posting token's permissions. The body carries
  # model text derived from untrusted PR content and keeps its newlines, so a
  # leading backslash on such a line stops it parsing as a command while the
  # text still renders as written.
  while IFS= read -r line || [[ -n "${line}" ]]; do
    if [[ "${line}" =~ ^[[:space:]]*/ ]]; then
      line="\\${line}"
    fi
    safe+="${line}"$'\n'
  done <<< "${body}"
  body="${safe%$'\n'}"
  _gitlab_api POST "/projects/${REPO_ENCODED}/merge_requests/${PR_NUMBER}/discussions/${thread_id}/notes" \
    --data-urlencode "body=${body}" > /dev/null 2>&1
}

forge_resolve_finding_thread() {
  local thread_id="$1"
  _gitlab_api PUT "/projects/${REPO_ENCODED}/merge_requests/${PR_NUMBER}/discussions/${thread_id}" \
    --data-urlencode "resolved=true" > /dev/null 2>&1
}

# --- Labels ---

forge_add_label() {
  local label="$1"
  if ! _gitlab_api PUT "/projects/${REPO_ENCODED}/merge_requests/${PR_NUMBER}" \
    --data-urlencode "add_labels=${label}" > /dev/null; then
    echo "::warning::Failed to add label '$(_gha_sanitize "${label}")'"
  fi
}

forge_remove_label() {
  local label="$1"
  _gitlab_api PUT "/projects/${REPO_ENCODED}/merge_requests/${PR_NUMBER}" \
    --data-urlencode "remove_labels=${label}" > /dev/null 2>/dev/null || true
}

forge_remove_label_checked() {
  _gitlab_api PUT "/projects/${REPO_ENCODED}/merge_requests/${PR_NUMBER}" \
    --data-urlencode "remove_labels=$1" > /dev/null 2>&1
}

forge_remove_label_edit() {
  # GitLab uses the same API for label management — no separate "edit" path
  forge_remove_label "$1"
}

forge_create_label() {
  local name="$1"
  local description="$2"
  local color="$3"
  _gitlab_api POST "/projects/${REPO_ENCODED}/labels" \
    --data-urlencode "name=${name}" \
    --data-urlencode "description=${description}" \
    --data-urlencode "color=#${color}" > /dev/null 2>/dev/null || true
}

forge_add_label_edit() {
  # GitLab uses the same API for label management — no separate "edit" path
  forge_add_label "$1"
}

forge_list_repo_labels() {
  local page=1 max_pages=50
  while [[ "${page}" -le "${max_pages}" ]]; do
    local batch
    batch=$(_gitlab_api GET "/projects/${REPO_ENCODED}/labels?per_page=100&page=${page}" 2>/dev/null) || break
    local count
    count=$(echo "${batch}" | jq 'length') || break
    [[ "${count}" -eq 0 ]] && break
    echo "${batch}" | jq -r '.[].name'
    page=$((page + 1))
  done
}
# END bundled: lib/gitlab-review-ops.lib.sh
    ;;
  *)
    echo "ERROR: invalid FULLSEND_FORGE: '${FULLSEND_FORGE:-}' — pass --forge <github|gitlab> or set FULLSEND_FORGE" >&2
    exit 1
    ;;
esac

# Fetch resolved review threads once per stage and return rich, verified
# records for both pre-review ledger updates and post-review result checks.
# Comment bodies never leave the host: only authors and exact finding-ID
# stamps are retained in the returned records.
forge_get_human_dismissals() {
  local pr_author response trusted_reviewers
  local -a fetch_args

  pr_author="$(forge_get_pr_author)"
  if [[ -z "${pr_author}" ]]; then
    echo "::warning::Could not determine the PR author — human dismissals cannot be verified" >&2
    echo '[]'
    return 0
  fi

  case "${FULLSEND_FORGE}" in
    github)
      local org app_set
      org="${REPO%%/*}"
      app_set="${FULLSEND_APP_SET:-}"
      trusted_reviewers="$(jq -nc \
        --arg org "${org}" \
        --arg app_set "${app_set}" '
          [
            ($org + "-review"), ($org + "-review[bot]"),
            "fullsend-ai-review", "fullsend-ai-review[bot]",
            (if $app_set == "" then empty else ($app_set + "-review"), ($app_set + "-review[bot]") end)
          ] | unique
        ')"
      ;;
    gitlab)
      local review_actor
      review_actor="$(_gitlab_api GET "/user" 2>/dev/null | jq -r '.username // empty' 2>/dev/null)" || review_actor=""
      if [[ -z "${review_actor}" ]]; then
        echo "::warning::Could not determine the GitLab review bot — human dismissals cannot be verified" >&2
        echo '[]'
        return 0
      fi
      trusted_reviewers="$(jq -nc --arg actor "${review_actor}" '[$actor]')"
      ;;
  esac

  fetch_args=(fetch-review-threads --forge "${FULLSEND_FORGE}" --repo "${REPO}" --pr "${PR_NUMBER}")
  if [[ "${FULLSEND_FORGE}" == "gitlab" && -n "${CI_SERVER_URL:-}" ]]; then
    fetch_args+=(--base-url "${CI_SERVER_URL}")
  fi
  if ! response="$(GH_TOKEN="${REVIEW_TOKEN:-${GH_TOKEN:-}}" \
    GITLAB_TOKEN="${REVIEW_TOKEN:-${GITLAB_TOKEN:-}}" \
    fullsend "${fetch_args[@]}" 2>/dev/null)"; then
    echo "::warning::Failed to fetch review threads — human dismissals cannot be verified" >&2
    echo '[]'
    return 0
  fi

  if ! jq -e 'type == "object" and (.threads | type == "array") and (.truncated == false)' \
    <<< "${response}" >/dev/null 2>&1; then
    echo "::warning::Review thread fetch was invalid or truncated — human dismissals cannot be verified" >&2
    echo '[]'
    return 0
  fi

  jq -c --arg author "${pr_author}" --arg forge "${FULLSEND_FORGE}" --argjson trusted "${trusted_reviewers}" '
    [ .threads[]
      | select(type == "object")
      | select(.is_resolved == true)
      | select(.resolved_by_type == "User")
      | select(.resolved_by_role_verified == true)
      | select(.resolved_by_role | IN("write", "maintain", "admin"))
      | select((.resolved_by | ascii_downcase) != ($author | ascii_downcase))
      | select(.comments_truncated == false)
      | . as $thread
      | [ $thread.comments[]?
          | {
              author: (.author // ""),
              author_type: (.author_type // ""),
              finding_ids: [(.body // "" | scan("<!--[[:space:]]+finding:(f_[A-Za-z0-9]+)[[:space:]]+-->") | .[0])] | unique
            }
        ] as $comments
      | [ $comments[]
          | select(
              if $forge == "github" then
                (.author_type == "Bot") and
                (.author as $login | ($trusted | map(ascii_downcase) | index($login | ascii_downcase)) != null)
              else
                (.author as $login | ($trusted | map(ascii_downcase) | index($login | ascii_downcase)) != null)
              end
            )
        ] as $trusted_comments
      | select(($trusted_comments | length) > 0)
      | {
          path: $thread.path,
          line: $thread.line,
          resolved_by: $thread.resolved_by,
          resolved_by_type: $thread.resolved_by_type,
          resolved_by_role: $thread.resolved_by_role,
          resolved_by_role_verified: $thread.resolved_by_role_verified,
          comment_authors: ($comments | map({author, author_type})),
          finding_ids: ([$trusted_comments[].finding_ids[]] | unique)
        }
    ]
  ' <<< "${response}" 2>/dev/null || echo '[]'
}

# Classify one finding id against normalized threads (see the forge libs).
# Input: {complete, head_sha, threads}. Args: $id, $head (the commit this
# review evaluated), $marker (the reply idempotency marker for the current
# thread), $stale_marker (the same for an older duplicate). Output:
# {status, thread_id, url, replied, stale: [{status, thread_id, url, replied}]}
# plus threads: [{thread_id, url}] when status is "ambiguous". Only "ready"
# may be acted on, for the current thread and for each stale entry alike.
#
# The finding's threads are the ones whose first comment is a review-bot
# comment carrying exactly this id's stamp and no other. A stamp in a human
# reply never makes a thread the finding's thread.
#
# Each review run posts an open finding again, so one id can own several
# threads, one per run. The current thread is the one the latest run started:
# the single owned thread (resolved or not) whose first comment is strictly
# newer than every other owned thread's. Every other unresolved owned thread
# is an older copy and is listed in stale. When there is more than one open
# thread and no single newest one (a missing or unreadable time, or a tie),
# nothing is current or stale: the status is "ambiguous" and every open
# thread is listed so a person can decide.
_FINDING_THREAD_CLASSIFY='
  def stamps: [ scan("<!--[[:space:]]+finding:(f_[A-Za-z0-9]+)[[:space:]]+-->") | .[0] ] | unique;
  # [seconds, fraction] of the first comment time (ISO 8601, UTC), or null.
  def started_at:
    (.created_at // "") as $s
    | if ($s | type) == "string" and ($s | test("^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]+)?Z$"))
      then [ ($s | sub("\\.[0-9]+Z$"; "Z") | fromdateiso8601),
             ($s | (capture("\\.(?<f>[0-9]+)Z$").f // "0") | ("0." + .) | tonumber) ]
      else null end;
  def thread_status($live):
    if (.comments_complete | not) then "incomplete"
    elif $head == "" or ($live | ascii_downcase) != ($head | ascii_downcase) then "changed-head"
    elif any(.comments[]; (.review_bot or .own) | not) then "other-comment"
    elif .can_resolve == false then "not-resolvable"
    else "ready"
    end;
  def verdict($status; $t; $m):
    {
      status: $status,
      thread_id: ($t.id // null),
      url: ($t.url // ""),
      replied: ($t != null and any($t.comments[]?; .own and (.body | contains($m))))
    };
  (.head_sha // "") as $live
  | [ (.threads // [])[] | select(any(.comments[]?; .body | stamps | index($id) != null)) ] as $cand
  | [ $cand[] | select((.comments[0].review_bot // false) and ((.comments[0].body // "") | stamps) == [$id]) ] as $owned
  | [ $owned[] | select(.resolved | not) ] as $open
  | ([ $owned[] | started_at ]) as $times
  | (if ($times | length) > 0 and all($times[]; . != null)
        and ([ $times[] | select(. == ($times | max)) ] | length) == 1
     then first($owned[] | select(started_at == ($times | max)))
     else null end) as $latest
  | if (.complete | not) then verdict("incomplete"; (if ($owned | length) == 1 then $owned[0] else null end); $marker) + {stale: []}
    elif ($cand | length) == 0 then verdict("missing"; null; $marker) + {stale: []}
    elif ($owned | length) == 0 then verdict("human-owned"; $cand[0]; $marker) + {stale: []}
    elif ($open | length) == 0 then verdict("already-resolved"; $owned[0]; $marker) + {stale: []}
    elif ($open | length) > 1 and $latest == null then
      verdict("ambiguous"; $open[0]; $marker)
      + {stale: [], threads: [ $open[] | {thread_id: .id, url: (.url // "")} ]}
    else (if $latest != null then $latest else $open[0] end) as $t
      | verdict((if $t.resolved then "already-resolved" else ($t | thread_status($live)) end); $t; $marker)
      + {stale: [ $open[] | select(.id != $t.id) | . as $s | verdict(($s | thread_status($live)); $s; $stale_marker) ]}
    end
'

# Settle one finding thread: re-read it, post the explanation once, resolve.
#
# $1 id, $2 thread id, $3 head, $4 the reply marker this thread is checked
# for, $5 the explanation body (led by that marker).
#
# The thread is re-read just before acting and left open when the PR head
# moved, anyone but the review bot commented in it (a person, or another bot
# such as the fix agent), it cannot be read completely, or the forge marks it
# not resolvable. The reply and resolve mutations are attempted and their
# responses decide the outcome. The explanation is posted first, and only
# when the thread has none with this marker yet, so a rerun at the same head
# never posts it twice; when it cannot be posted the thread stays open. A
# thread a concurrent run already resolved counts as done.
#
# Prints the outcome: resolved, already-resolved, fetch-failed, reply-failed,
# resolve-failed, or the re-read status that kept it open. resolve-failed is
# followed by a tab and the forge's sanitized reason when it gave one.
_finding_thread_settle() {
  local id="$1" thread_id="$2" head="$3" marker="$4" body="$5" fresh verdict status url reason

  if ! fresh="$(forge_fetch_finding_thread "${thread_id}")" \
      || ! jq -e 'type == "object" and has("thread")' <<< "${fresh}" >/dev/null 2>&1; then
    echo "::warning::Could not re-read a finding review thread — left open" >&2
    echo "fetch-failed"
    return 0
  fi
  verdict="$(jq -c --arg id "${id}" --arg head "${head}" --arg marker "${marker}" --arg stale_marker "${marker}" \
    '{complete: true, head_sha: .head_sha, threads: ([.thread] | map(select(. != null)))} | '"${_FINDING_THREAD_CLASSIFY}" \
    <<< "${fresh}")"
  status="$(jq -r '.status' <<< "${verdict}")"
  if [[ "${status}" != "ready" ]]; then
    echo "${status}"
    return 0
  fi
  url="$(jq -r '.thread.url // ""' <<< "${fresh}")"

  if [[ "$(jq -r '.replied' <<< "${verdict}")" != "true" ]]; then
    if ! forge_reply_finding_thread "${thread_id}" "${body}"; then
      if fresh="$(forge_fetch_finding_thread "${thread_id}")" \
          && jq -e '.thread.resolved == true' <<< "${fresh}" >/dev/null 2>&1; then
        echo "already-resolved"
      else
        echo "::warning::Could not post the explanation in a finding review thread — left open" >&2
        echo "reply-failed"
      fi
      return 0
    fi
  fi

  if reason="$(forge_resolve_finding_thread "${thread_id}")"; then
    echo "resolved"
  elif fresh="$(forge_fetch_finding_thread "${thread_id}")" \
      && jq -e '.thread.resolved == true' <<< "${fresh}" >/dev/null 2>&1; then
    echo "resolved"
  else
    echo "::warning::Could not resolve finding review thread $(_gha_sanitize "${url:-${PR_URL}}")${reason:+: $(_gha_sanitize "${reason}")} — left open" >&2
    printf 'resolve-failed\t%s\n' "${reason//$'\t'/ }"
  fi
}

# Resolve the review threads of prior findings this review settled, and the
# older duplicate threads of prior findings it carries.
#
# $1 — JSON array of {id, rationale, evidence}: prior ids whose effective
#      ledger status is resolved_by_change (rationale and evidence given, and
#      the id not reported again).
# $2 — the head SHA the review evaluated.
# $3 — JSON array of prior ids this review keeps open (effective status open
#      or reclassified). Optional; defaults to none.
#
# A settled id's current thread (see _FINDING_THREAD_CLASSIFY) gets the
# explanation of the fix and is resolved. For settled and open ids alike,
# each older duplicate the current thread supersedes gets an explanation
# that links the current thread, then is resolved; an open id's current
# thread stays open. Every thread goes through _finding_thread_settle.
# When an open id's newest thread is already resolved, its older open copies
# are left alone (status open-current-resolved) so the finding keeps an open
# thread. The same holds when the newest thread was open in the listing but
# is resolved or gone when re-read just before each older copy is resolved
# (status open-current-resolved; the copies not yet handled are left open),
# or cannot be re-read (status
# open-current-unreadable: the newest thread is not confirmed open).
# When the threads' history does not single out a current thread, nothing is
# resolved and each open thread is listed (status ambiguous for a settled
# id, ambiguous-open for an open one). An open id whose threads cannot be
# read completely, or not at all, is listed too (open-incomplete and
# open-fetch-failed): duplicate copies could not be ruled out. An open id
# with one readable thread is not listed: nothing about it needs a person.
#
# Prints a JSON array of {id, status, url}, plus reason when a resolve failed
# and the forge said why. A duplicate's status is superseded once resolved, or
# stale-<outcome> when it stays open. Forge errors are reported per thread and
# never fail the caller.
forge_reconcile_finding_threads() {
  local settled="$1" head="$2" still_open="${3:-[]}"
  local entries listing item id rationale evidence marker stale_marker verdict status url thread_id body

  entries='[]'
  # $2 is a status, optionally followed by a tab and the failure reason.
  _finding_thread_entry() {
    local entry_status="${2%%$'\t'*}" entry_reason=""
    if [[ "$2" == *$'\t'* ]]; then
      entry_reason="${2#*$'\t'}"
    fi
    entries=$(jq -c --arg id "$1" --arg status "${entry_status}" --arg url "${3:-}" --arg reason "${entry_reason}" \
      --arg pr_url "${PR_URL}" '
      . + [{id: $id, status: $status, url: (if $url == "" then $pr_url else $url end)}
           + (if $reason == "" then {} else {reason: $reason} end)]' <<< "${entries}")
  }
  # List every open thread of an id whose current thread is unclear.
  _finding_thread_ambiguous() {
    local thread_url
    while IFS= read -r thread_url; do
      _finding_thread_entry "$1" "$2" "${thread_url}"
    done < <(jq -r '.threads[]?.url' <<< "$3")
  }
  # Resolve the older duplicates of an id's current thread. $1 id, $2 the
  # classifier verdict, $3 kind (settled or open).
  _finding_thread_supersede() {
    local sid="$1" sverdict="$2" kind="$3" stale current_url stale_id stale_url stale_body outcome
    local current_id current_fresh keep_status=""
    current_url="$(jq -r '.url' <<< "${sverdict}")"
    # An open finding's current thread must still be open right before each
    # of its older copies is resolved: the listing is a snapshot, and another
    # run or a person can resolve or delete the current thread while earlier
    # copies are being handled. Resolving a copy after that would leave the
    # finding with no open thread. So the current thread is re-read before
    # every older copy, not once for all of them. When it cannot be confirmed
    # open, that copy and the ones after it are left alone and listed.
    current_id="$(jq -r '.thread_id // empty' <<< "${sverdict}")"
    while IFS= read -r stale; do
      [[ -z "${stale}" ]] && continue
      stale_id="$(jq -r '.thread_id // empty' <<< "${stale}")"
      stale_url="$(jq -r '.url' <<< "${stale}")"
      if [[ "${kind}" == "open" && -n "${current_id}" && -z "${keep_status}" ]]; then
        if ! current_fresh="$(forge_fetch_finding_thread "${current_id}")" \
            || ! jq -e 'type == "object" and has("thread")' <<< "${current_fresh}" >/dev/null 2>&1; then
          echo "::warning::Could not re-read a finding review thread — older copies left open" >&2
          keep_status="open-current-unreadable"
        elif ! jq -e '.thread != null and .thread.resolved != true' <<< "${current_fresh}" >/dev/null 2>&1; then
          keep_status="open-current-resolved"
        fi
      fi
      if [[ -n "${keep_status}" ]]; then
        _finding_thread_entry "${sid}" "${keep_status}" "${stale_url}"
        continue
      fi
      outcome="$(jq -r '.status' <<< "${stale}")"
      if [[ "${outcome}" == "ready" && -n "${stale_id}" ]]; then
        stale_body="$(jq -rn --arg marker "${stale_marker}" --arg current "${current_url}" \
          --arg sha "${head:0:12}" --arg kind "${kind}" '
          $marker + "\n"
          + "**Resolved by the review agent:** this is an older copy of a finding that a newer review thread also carries"
          + (if $current == "" then "." else ": " + $current end) + "\n\n"
          + (if $kind == "settled"
             then "A later review found this finding fixed at commit " + $sha + "; the newer thread explains why.\n\n"
             else "The finding is still open. Follow up in the newer thread.\n\n" end)
          + "_Resolving this duplicate. Unresolve it if you disagree._"')"
        outcome="$(_finding_thread_settle "${sid}" "${stale_id}" "${head}" "${stale_marker}" "${stale_body}")"
      fi
      if [[ "${outcome}" == "resolved" ]]; then
        _finding_thread_entry "${sid}" "superseded" "${stale_url}"
      else
        _finding_thread_entry "${sid}" "stale-${outcome}" "${stale_url}"
      fi
    done < <(jq -c '.stale[]?' <<< "${sverdict}")
  }

  if ! listing="$(forge_fetch_finding_threads)" \
      || ! jq -e 'type == "object" and (.threads | type) == "array"' <<< "${listing}" >/dev/null 2>&1; then
    echo "::warning::Could not read review threads — finding threads left open" >&2
    listing=""
  fi

  while IFS= read -r item; do
    [[ -z "${item}" ]] && continue
    id="$(jq -r '.id' <<< "${item}")"
    rationale="$(jq -r '.rationale' <<< "${item}")"
    evidence="$(jq -r '.evidence' <<< "${item}")"
    if [[ -z "${listing}" ]]; then
      _finding_thread_entry "${id}" "fetch-failed"
      continue
    fi
    marker="<!-- fullsend:review-resolve finding=${id} head=${head} -->"
    stale_marker="<!-- fullsend:review-stale finding=${id} head=${head} -->"

    verdict="$(jq -c --arg id "${id}" --arg head "${head}" --arg marker "${marker}" --arg stale_marker "${stale_marker}" \
      "${_FINDING_THREAD_CLASSIFY}" <<< "${listing}")"
    status="$(jq -r '.status' <<< "${verdict}")"
    url="$(jq -r '.url' <<< "${verdict}")"
    thread_id="$(jq -r '.thread_id // empty' <<< "${verdict}")"
    if [[ "${status}" == "ambiguous" ]]; then
      _finding_thread_ambiguous "${id}" "ambiguous" "${verdict}"
      continue
    fi
    _finding_thread_supersede "${id}" "${verdict}" "settled"
    if [[ "${status}" != "ready" ]]; then
      _finding_thread_entry "${id}" "${status}" "${url}"
      continue
    fi

    body="$(jq -rn --arg marker "${marker}" --arg id "${id}" --arg sha "${head:0:12}" \
      --arg rationale "${rationale}" --arg evidence "${evidence}" '
      # Untrusted model text: no HTML comments (a stamp or marker could be
      # forged), no finding ids, bounded length.
      # Text-removing steps run first and the "<!--" escape last, so
      # removing an id cannot join its neighbours into a new "<!--".
      def clean:
        gsub("\r\n?"; "\n")
        | gsub("\\b" + $id + "\\b"; "") | gsub("\\bf_[0-9a-f]{16}\\b"; "")
        | gsub("<!--"; "&lt;!--")
        | .[0:1500];
      $marker + "\n"
      + "**Resolved by the review agent:** a later review found this finding fixed at commit " + $sha + ".\n\n"
      + "**Why:** " + ($rationale | clean) + "\n\n"
      + "**Evidence:** " + ($evidence | clean) + "\n\n"
      + "_Resolving this thread. Unresolve it if you disagree._"')"
    _finding_thread_entry "${id}" "$(_finding_thread_settle "${id}" "${thread_id}" "${head}" "${marker}" "${body}")" "${url}"
  done < <(jq -c '.[]?' <<< "${settled}")

  local open_url open_status
  while IFS= read -r id; do
    [[ -z "${id}" ]] && continue
    if [[ -z "${listing}" ]]; then
      _finding_thread_entry "${id}" "open-fetch-failed"
      continue
    fi
    marker="<!-- fullsend:review-resolve finding=${id} head=${head} -->"
    stale_marker="<!-- fullsend:review-stale finding=${id} head=${head} -->"
    verdict="$(jq -c --arg id "${id}" --arg head "${head}" --arg marker "${marker}" --arg stale_marker "${stale_marker}" \
      "${_FINDING_THREAD_CLASSIFY}" <<< "${listing}")"
    open_status="$(jq -r '.status' <<< "${verdict}")"
    if [[ "${open_status}" == "ambiguous" ]]; then
      _finding_thread_ambiguous "${id}" "ambiguous-open" "${verdict}"
      continue
    fi
    # The listing is incomplete, so older copies of this open finding cannot
    # be ruled out: nothing is resolved, and the finding is listed.
    if jq -e '.complete | not' <<< "${listing}" >/dev/null 2>&1; then
      _finding_thread_entry "${id}" "open-incomplete" "$(jq -r '.url' <<< "${verdict}")"
      continue
    fi
    # The newest thread is already resolved while older copies are still
    # open: resolving them would close the finding's last open thread, so
    # leave them all open and list them.
    if [[ "${open_status}" == "already-resolved" ]] \
        && jq -e '(.stale | length) > 0' <<< "${verdict}" >/dev/null 2>&1; then
      while IFS= read -r open_url; do
        _finding_thread_entry "${id}" "open-current-resolved" "${open_url}"
      done < <(jq -r '.stale[]?.url' <<< "${verdict}")
      continue
    fi
    _finding_thread_supersede "${id}" "${verdict}" "open"
  done < <(jq -r '.[]? | select(type == "string")' <<< "${still_open}")

  printf '%s\n' "${entries}"
}
# END bundled: lib/review-ops.lib.sh

forge_validate_pr_url
echo "::notice::🔗 Review target: $(_gha_sanitize "${PR_URL}")"
forge_parse_pr_url

echo "Input validation passed:"
echo "  PR_NUMBER=${PR_NUMBER}"
echo "  REPO=${REPO}"
echo "  PR_URL=${PR_URL}"

# Assign opaque ids to prior findings that predate the ledger, before the
# sandbox reads this file. Same mint as post-review: f_ plus 16 hex chars
# from /dev/urandom. Existing valid ids are left alone.
mint_missing_prior_ids() {
  local prior_file="$1"
  local missing mint_ids tmp
  missing="$(jq '[.findings[] | select(.id == null)] | length' "${prior_file}")"
  if [[ ! "${missing}" =~ ^[1-9][0-9]*$ ]]; then
    return 0
  fi
  mint_ids="$(
    od -An -N"$((missing * 8))" -tx1 /dev/urandom | tr -d ' \n' | fold -w16 | head -n "${missing}" | sed 's/^/f_/' \
      | jq -R . | jq -sc .
  )"
  tmp="$(mktemp "${prior_file}.mint.XXXXXX")"
  if jq -ce --argjson mints "${mint_ids}" '
    def valid_id: type == "string" and test("^f_[A-Za-z0-9]+$");
    .findings = (
      reduce .findings[] as $f ({out:[], i:0};
        if ($f.id | valid_id) then .out += [$f]
        elif ($mints[.i] | valid_id | not) then error("ran out of finding ids")
        else .out += [$f + {id: $mints[.i]}] | .i += 1
        end
      ) | .out
    )
  ' "${prior_file}" > "${tmp}"; then
    mv "${tmp}" "${prior_file}"
    return 0
  fi
  rm -f "${tmp}"
  return 1
}

# ---------------------------------------------------------------------------
# Replace the human-readable sticky review with a mechanically validated,
# structured projection before host_files copies it into the sandbox. The
# projection is appended by post-review.sh from schema-validated findings.
# Anything missing, malformed, unauthenticated, or projection-invalid fails closed to
# an empty file, which makes the agent perform a full first-review dispatch.
# ---------------------------------------------------------------------------
validate_prior_review_projection() {
  local prior_file="$1"
  local marker marker_version encoded decoded tmp_file
  local -a markers

  tmp_file="$(mktemp "${prior_file}.validated.XXXXXX")"
  # The poster preserves old markers in sticky history. Only the current
  # section can describe the reviewed SHA; history is never a fallback.
  # Comments edited on the forge can come back with CRLF line endings.
  mapfile -t markers < <(awk '/<!-- sticky:history-start -->/{exit} {sub(/\r$/, ""); print}' \
    "${prior_file}" \
    | grep -E '^<!-- fullsend:review-findings-v[12]:[A-Za-z0-9+/=]+ -->$' || true)
  if [[ ${#markers[@]} -ne 1 ]]; then
    : > "${prior_file}"
    rm -f "${tmp_file}"
    echo "::warning::Prior review projection rejected — using full first-review dispatch"
    return
  fi
  marker="${markers[0]}"
  marker_version="${marker#<!-- fullsend:review-findings-v}"
  marker_version="${marker_version%%:*}"
  encoded="${marker#<!-- fullsend:review-findings-v"${marker_version}":}"
  encoded="${encoded% -->}"
  decoded="$(printf '%s' "${encoded}" | base64 --decode 2>/dev/null || true)"

  if printf '%s' "${decoded}" | jq -ce --argjson marker_version "${marker_version}" '
    def allowed_category:
      IN(
        "logic-error", "nil-deref", "off-by-one", "edge-case", "api-contract", "missing-test", "test-inadequate", "pattern-violation", "test-weakened", "test-removed", "mock-loosened", "assertion-weakened", "coverage-reduced", "test-poisoning", "split-payload", "stale-reference",
        "auth-bypass", "rbac-violation", "data-exposure", "privilege-escalation", "injection-vuln", "sandbox-escape", "xss", "ssrf", "insecure-deserialization", "prompt-injection", "unicode-steganography", "bidi-override", "homoglyph-attack", "instruction-smuggling", "fail-open", "permission-expansion", "permission-reduction", "role-escalation", "workflow-permission", "secret-exposure",
        "scope-exceeded", "tier-mismatch", "unauthorized-change", "scope-creep", "missing-authorization", "misleading-label", "design-direction", "complexity-ratio", "misplaced-abstraction", "architectural-conflict", "design-smell", "over-engineering", "under-engineering", "scope-bundling",
        "naming-convention", "error-handling-idiom", "api-shape", "code-organization", "doc-style", "pattern-inconsistency",
        "stale-doc", "missing-doc", "incorrect-doc", "incomplete-doc",
        "breaking-api", "breaking-schema", "breaking-config", "breaking-cli", "missing-deprecation", "missing-version-bump", "backward-incompatible",
        "uxd-evaluate-code-heuristics"
      );
    def safe_path:
      type == "string" and length > 0 and . != "N/A" and
      test("^[ -~]+$") and
      (test("(^/|/$|//|(^|/)\\.\\.?(/|$)|[\\\\\\r\\n<>])") | not);
    # A persona name. Never checked against the persona manifest, so a
    # persona disabled between rounds keeps its prior ledger.
    def safe_dimension:
      type == "string" and test("^[a-z0-9][a-z0-9-]{0,63}$");
    .version as $projection_version
    | if (
      type == "object" and
      ((keys - ["version", "action", "findings", "dispositions"]) | length == 0) and
      (.version | IN(1, 2)) and
      .version == $marker_version and
      ((.action == null) or (.action | IN("approve", "request-changes", "comment", "reject"))) and
      (.findings | type == "array") and
      all(.findings[];
        type == "object" and
        ((keys - ["severity", "category", "file", "line", "id", "actionable", "dimension"]) | length == 0) and
        (.severity | IN("info", "low", "medium", "high", "critical")) and
        (.category | type == "string" and allowed_category) and
        ((.file == null and $projection_version == 2) or (.file | safe_path)) and
        (.line == null or (.line | type == "number" and . > 0 and floor == .)) and
        (.id == null or (.id | type == "string" and test("^f_[A-Za-z0-9]+$"))) and
        (.actionable == null or (.actionable | type == "boolean")) and
        (.dimension == null or ($projection_version == 2 and (.dimension | safe_dimension)))
      ) and
      ([.findings[].id | select(. != null)] | length == (unique | length)) and
      (.dispositions == null or (
        (.dispositions | type == "array") and
        all(.dispositions[];
          type == "object" and
          ((keys - ["id", "status"]) | length == 0) and
          (.id | type == "string" and test("^f_[A-Za-z0-9]+$")) and
          (.status | IN("open", "resolved_by_change", "reclassified", "dismissed_by_human"))
        ) and
        ([.dispositions[].id] | length == (unique | length))
      ))
    ) then {
      version: $projection_version,
      findings: [.findings[] | {
        severity: .severity,
        category: .category,
        file: .file,
        line: .line
      } + (if .id == null then {} else {id: .id} end)
        + (if .actionable == null then {} else {actionable: .actionable} end)
        + (if .dimension == null then {} else {dimension: .dimension} end)]
    } + (if .action == null then {} else {action: .action} end)
    + (if .dispositions == null then {} else {
      dispositions: [.dispositions[] | {id, status}]
    } end) else error("invalid prior review projection") end
  ' > "${tmp_file}"; then
    # Legacy findings (v1 / v2 without id) get an opaque id before the
    # sandbox so this review can write a disposition for them.
    if mint_missing_prior_ids "${tmp_file}"; then
      mv "${tmp_file}" "${prior_file}"
      echo "Prior review projection validated"
    else
      : > "${prior_file}"
      rm -f "${tmp_file}"
      echo "::warning::Prior review projection rejected — using full first-review dispatch"
    fi
  else
    : > "${prior_file}"
    rm -f "${tmp_file}"
    echo "::warning::Prior review projection rejected — using full first-review dispatch"
  fi
}

# Fetch resolved review threads for the final pre-sandbox authorization step
# as rich, verified records eligible for human dismissal. Raw comment text is
# used only on the host to extract finding-id stamps and is never persisted
# or copied into the sandbox.
# Close eligible prior findings before the model sees the ledger. Only exact
# stamped ids are authoritative. High and critical findings remain open.
apply_human_dismissals() {
  local prior_file="$1"
  local dismissals tmp_file

  [[ -s "${prior_file}" ]] || return 0
  dismissals="$(forge_get_human_dismissals)" || dismissals='[]'
  if ! jq -e 'type == "array"' <<< "${dismissals}" >/dev/null 2>&1; then
    dismissals='[]'
  fi

  tmp_file="$(mktemp "${prior_file}.dismissals.XXXXXX")"
  if ! jq --argjson dismissals "${dismissals}" '
    def valid_id: type == "string" and test("^f_[A-Za-z0-9]+$");
    def closed_status: IN("resolved_by_change", "dismissed_by_human");
    ([ $dismissals[]?.finding_ids[]? ] | unique) as $dismissed_ids
    | ([.dispositions[]? | select(.status | closed_status) | .id]) as $closed
    | ([.findings[] | select((.id | valid_id) and (.id as $id | $closed | index($id) == null))]) as $open
    | ([ $open[]
         | . as $finding
         | select((.severity | IN("high", "critical")) | not)
         | select($dismissed_ids | index($finding.id) != null)
         | {id: .id, status: "dismissed_by_human"}
       ]) as $new
    | if ($new | length) == 0 then .
      else .dispositions = ([.dispositions[]? | select(.id as $id | any($new[]; .id == $id) | not)] + $new)
      end
  ' "${prior_file}" > "${tmp_file}"; then
    rm -f "${tmp_file}"
    echo "::warning::Human-dismissal matching failed — keeping prior dispositions unchanged"
    return 0
  fi

  mv "${tmp_file}" "${prior_file}"
}

if [[ -n "${PRIOR_REVIEW_FILE:-}" && -f "${PRIOR_REVIEW_FILE}" ]]; then
  case "${PRIOR_REVIEW_PROVENANCE:-none}" in
    app-verified|bot-verified) validate_prior_review_projection "${PRIOR_REVIEW_FILE}" ;;
    *) : > "${PRIOR_REVIEW_FILE}" ;;
  esac
fi

# ---------------------------------------------------------------------------
# Check PR state — skip review on merged or closed PRs
# ---------------------------------------------------------------------------
if [[ -z "${REVIEW_TOKEN:-}" ]]; then
  echo "No token available — skipping PR state check"
  exit 0
fi

PR_STATE="$(forge_get_pr_state)"

if [[ -n "${PR_STATE}" && "${PR_STATE}" != "OPEN" ]]; then
  echo "::notice::PR #${PR_NUMBER} is ${PR_STATE} — skipping review"

  STATE_LOWER="$(echo "${PR_STATE}" | tr '[:upper:]' '[:lower:]')"
  COMMENT_BODY="Review skipped — this PR is already **${STATE_LOWER}**.

The \`/fs-review\` command only reviews open PRs/MRs.

<sub>Posted by <a href=\"https://github.com/fullsend-ai/fullsend\">fullsend</a> pre-review check</sub>"

  forge_post_comment "${COMMENT_BODY}" 2>/dev/null || true

  prescript_output "skipped" "true"
  prescript_output "reason" "PR #${PR_NUMBER} is already ${STATE_LOWER}"
  exit 0
fi

# ADR 0002 block 12: clear a stale ready-for-merge at review start, before the
# skip-author exit. post-review re-adds it only when this run approves.
READY_FOR_MERGE_CLEARED="true"
if ! PR_LABELS="$(forge_get_pr_labels)"; then
  echo "::warning::Could not read PR labels — removing ready-for-merge unchecked"
  PR_LABELS="ready-for-merge"
fi
if grep -qxF "ready-for-merge" <<< "${PR_LABELS}"; then
  if forge_remove_label_checked "ready-for-merge"; then
    echo "::notice::Removed ready-for-merge from PR #${PR_NUMBER} at review start"
  else
    echo "::warning::Failed to remove ready-for-merge from PR #${PR_NUMBER}"
    READY_FOR_MERGE_CLEARED="false"
  fi
fi

# ---------------------------------------------------------------------------
# Check author skip list — exit early if PR author is in REVIEW_SKIP_AUTHORS
# ---------------------------------------------------------------------------
if [[ -n "${REVIEW_SKIP_AUTHORS:-}" ]]; then
  PR_AUTHOR="$(forge_get_pr_author)"

  if [[ -n "${PR_AUTHOR}" ]]; then
    IFS=',' read -ra _SKIP_LIST <<< "${REVIEW_SKIP_AUTHORS}"
    for _entry in "${_SKIP_LIST[@]}"; do
      read -r _entry <<< "${_entry}"  # trim whitespace
      if [[ "${_entry,,}" == "${PR_AUTHOR,,}" ]]; then
        _SAFE_AUTHOR="$(_gha_sanitize "${PR_AUTHOR}")"
        echo "::notice::PR #${PR_NUMBER} authored by ${_SAFE_AUTHOR} — skipping review (REVIEW_SKIP_AUTHORS)"

        COMMENT_BODY="Review skipped — PR author **${PR_AUTHOR}** is in the \`REVIEW_SKIP_AUTHORS\` list.

<sub>Posted by <a href=\"https://github.com/fullsend-ai/fullsend\">fullsend</a> pre-review check</sub>"

        forge_post_comment "${COMMENT_BODY}" 2>/dev/null || true

        prescript_output "skipped" "true"
        prescript_output "reason" "PR author ${_SAFE_AUTHOR} is in REVIEW_SKIP_AUTHORS"
        exit 0
      fi
    done
  fi
fi

# ---------------------------------------------------------------------------
# Skip a push re-review of a cleanly approved PR whose file set is unchanged.
# Bot rebases (digest/dependency bumps) dispatch a full review on every push.
# Skip only when ALL hold:
#   - a push to the PR head triggered this run (never /fs-review or labels);
#   - a verified prior review on this PR exists (never the first review) and
#     its validated projection approved with no findings;
#   - ready-for-merge was cleared or never present (the normal review path's
#     post-review backstop does not run on a skip);
#   - the dispatching event's head SHA is still the live PR head (a newer
#     push is evaluated by its own run, never skipped on this one's behalf);
#   - the bot's latest formal review is still APPROVED on the prior review's
#     full head SHA (a dismissed approval or a wrong or truncated SHA is not
#     a clean baseline), and that approval is dismissed on skip so it does
#     not stay active on content nobody reviewed;
#   - the changed file paths at the prior review's head SHA equal those at
#     the current head (an added or removed path still gets a review).
# Any lookup or dismissal failure proceeds with the review.
# ---------------------------------------------------------------------------
PRIOR_APPROVAL_ID=""
prior_clean_approval_same_files() {
  local head_sha event_sha prior_paths head_paths
  forge_is_push_trigger || return 1
  [[ "${READY_FOR_MERGE_CLEARED}" == "true" ]] || return 1
  # Non-empty only after validate_prior_review_projection accepted a
  # verified prior review; it is emptied otherwise.
  [[ -n "${PRIOR_REVIEW_FILE:-}" && -s "${PRIOR_REVIEW_FILE}" ]] || return 1
  jq -e '.action == "approve" and (.findings | length) == 0' \
    "${PRIOR_REVIEW_FILE}" > /dev/null 2>&1 || return 1
  [[ "${PRIOR_REVIEW_SHA:-}" =~ ^([0-9a-f]{40}|[0-9a-f]{64})$ ]] || return 1
  head_sha="$(forge_get_pr_head_sha)" || return 1
  [[ "${head_sha}" =~ ^[0-9a-f]{40,64}$ ]] || return 1
  event_sha="$(forge_get_event_head_sha)" || return 1
  [[ "${event_sha}" == "${head_sha}" ]] || return 1
  PRIOR_APPROVAL_ID="$(forge_get_active_approval_id "${PRIOR_REVIEW_SHA}")" || return 1
  [[ "${PRIOR_APPROVAL_ID}" =~ ^[0-9]+$ ]] || return 1
  prior_paths="$(forge_get_changed_paths_at "${PRIOR_REVIEW_SHA}")" || return 1
  head_paths="$(forge_get_changed_paths_at "${head_sha}")" || return 1
  [[ "${prior_paths}" != "[]" && "${prior_paths}" == "${head_paths}" ]]
}

if prior_clean_approval_same_files && forge_dismiss_review "${PRIOR_APPROVAL_ID}"; then
  echo "::notice::PR #${PR_NUMBER} push re-review skipped — prior review of ${PRIOR_REVIEW_SHA} approved with no findings and the changed file set is unchanged; dismissed that approval"
  prescript_output "skipped" "true"
  prescript_output "reason" "prior review approved with no findings and the changed file set is unchanged"
  exit 0
fi

# ---------------------------------------------------------------------------
# Deepen shallow clone for git history analysis (risk assessment Tier 2).
# When REVIEW_GIT_FETCH_DEPTH is unset, default to "0" (full unshallow) if
# risk assessment is enabled — the Tier 2 sub-agent needs full git history.
# Explicit values always take precedence.
# ---------------------------------------------------------------------------
if [[ -z "${REVIEW_GIT_FETCH_DEPTH+set}" && "${REVIEW_RISK_ASSESSMENT_ENABLED:-false}" == "true" ]]; then
  REVIEW_GIT_FETCH_DEPTH="0"
fi
if [[ "${REVIEW_GIT_FETCH_DEPTH:-}" == "0" ]]; then
  _TARGET_DIR="${REPO_DIR:-${GITHUB_WORKSPACE:-.}/target-repo}"
  if [[ ! -d "${_TARGET_DIR}" ]]; then
    echo "::warning::Clone-deepening skipped — target directory '${_TARGET_DIR}' not found"
  elif git -C "${_TARGET_DIR}" rev-parse --is-shallow-repository 2>/dev/null | grep -q true; then
    echo "Deepening shallow clone for git history analysis..."
    if [[ "${FULLSEND_FORGE}" == "github" && -n "${GH_TOKEN:-}" && -n "${REPO_FULL_NAME:-}" ]]; then
      # Fetch from the run's own GitHub host and scope the token to it.
      if server=$(_github_server_url); then
        git -C "${_TARGET_DIR}" \
          -c "http.${server}/.extraheader=Authorization: basic $(printf 'x-access-token:%s' "${GH_TOKEN}" | base64 -w0)" \
          fetch --unshallow "${server}/${REPO_FULL_NAME}.git" 2>/dev/null \
          && echo "Clone deepened successfully" \
          || echo "::warning::Failed to deepen clone — Tier 2 risk signals may be degraded"
      else
        echo "::warning::Cannot deepen clone — GITHUB_SERVER_URL is not a valid HTTPS origin"
      fi
    else
      echo "::warning::Cannot deepen clone — missing credentials or unsupported forge"
    fi
  fi
fi

# Fetch and apply current human-dismissal evidence only after all early exits
# and immediately before the validated ledger is copied into the sandbox.
if [[ -n "${PRIOR_REVIEW_FILE:-}" && -f "${PRIOR_REVIEW_FILE}" ]]; then
  case "${PRIOR_REVIEW_PROVENANCE:-none}" in
    app-verified|bot-verified) apply_human_dismissals "${PRIOR_REVIEW_FILE}" ;;
  esac
fi

echo "PR #${PR_NUMBER} is open — proceeding with review agent"
