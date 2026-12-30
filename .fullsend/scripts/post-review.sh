#!/usr/bin/env bash
# Host post-script for the review agent: renders the sticky review comment and
# computes the review verdict on the runner, after the sandbox is destroyed.
#
# The sandbox runs the stock Fullsend pr-review skill, so agent-result.json
# follows the stock review-result schema. Its `action` and `body` are not
# used. What this script reads:
#   - agent-result.json: findings, head_sha, pr_number, repo, label_actions,
#     and `action: failure` with its `reason`.
#   - <iteration output>/odh/*.json: side files the dashboard personas write
#     (personas/README.md): the challenger audit, the rating and change
#     summary, the product-ask section and the readiness checks.
#   - <runDir>/personas.json: the runner's list of staged personas, and
#     <iteration>/transcripts/: one file per dispatched sub-agent.
#   - ${FULLSEND_CONFIG_DIR}/.run/collected.json: host adapter envelopes from
#     pre-review.sh (Jira status, CodeRabbit status and findings), and
#     .run/jira.json for trusted issue links.
#   - dimensions.json (producer labels, kinds, categories) and
#     rating-policy.json (verdict floors, caps and refuse lists).
#
# Flow: normalize_stock_result folds those inputs into one object
# (schemas/sticky-input.schema.json), the severity filter drops findings below
# the threshold, transform_review_result sets the action and renders the body,
# and `fullsend post-review` posts it.
#
# What the host decides:
#   1. The action, from findings, checks, risk, confidence and product ask
#      (blocking severities -> request-changes; human-judgment severities,
#      refused risk or confidence, a could-not-verify check, an errored host
#      adapter or a protected path -> comment; otherwise approve).
#   2. The sticky comment: change summary, status, signals, checks, findings
#      (with the Justified section), product ask, TODO and the collapsed
#      review details (producers table, challenger audit, evidence, labels).
#      File references link to the PR's Files changed view.
#   3. Inline review comments are suppressed: line numbers are removed from
#      the copy handed to the CLI.
#   4. The prior-findings marker (review-findings-v2) for the next run's
#      pre-script, in the stock field layout. Host adapter findings are left
#      out of it: their category is not one the stock pre-script accepts.
#   5. Outcome and contextual labels, the protected-path approve gate and the
#      stale-head re-dispatch.
#
# FULLSEND_CONFIG_DIR is made absolute because post_script runs with
# CWD=runDir. The host-adapter credentials that env.runner hands every host
# script are unset before any child starts; this script never reads them.
#
# Harness may fetch this script with sibling files in scripts/.
#
# Usage:
#   post-review.sh              # CI / harness post_script
#   post-review.sh --self-test  # local checks, no GitHub
#
# CWD is runDir.
#
# Required environment variables:
#   REVIEW_TOKEN                      — token with pull-requests:write on the target repo
#   PR_NUMBER                         — GitHub PR number
#   REPO_FULL_NAME                    — owner/repo (e.g. my-org/my-repo)
#   REVIEW_FINDING_SEVERITY_THRESHOLD — minimum severity for findings
#                                       (info|low|medium|high|critical);
#                                       default supplied by harness/review.yaml
#   REVIEW_PROTECTED_PATHS            — comma-separated protected path prefixes,
#                                       or empty string to opt out; required
#                                       (non-empty-or-explicitly-empty) for
#                                       approve actions; default supplied by
#                                       harness/review.yaml
#
# Optional environment variables:
#   FULLSEND_PERSONAS_FILE            — persona manifest path; default is
#                                       personas.json in runDir
#
# Exit codes:
#   0 — review posted
#   1 — error (review not posted, fallback comment posted, or the result's
#       action was "failure": the notice is published but the review did
#       not complete)
set -euo pipefail

# env.runner in harness/review.yaml gives every host-side script the
# host-adapter credentials. Only pre-review.sh uses them, so drop them before
# this script starts any child. Keep the list in step with env.runner.
unset CODERABBIT_API_KEY JIRA_URL JIRA_USERNAME JIRA_API_TOKEN

REVIEW_STICKY_MARKER='<!-- fullsend:review-agent -->'

# Resolve the config directory to an absolute path. The harness sets
# FULLSEND_DIR=.fullsend (relative) and runs post_script with CWD=runDir, so a
# bare relative value cannot find dimensions.json or .run/collected.json.
# Captured once at load time, before anything changes directory: BASH_SOURCE[0]
# is relative when the script is invoked by a relative path.
POST_REVIEW_SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

resolve_fullsend_config_dir() {
  local script_dir candidate
  script_dir="$(cd "${POST_REVIEW_SCRIPT_DIR}/.." && pwd)"
  candidate="${FULLSEND_DIR:-${script_dir}}"
  if [[ "${candidate}" != /* ]]; then
    if [[ -d "${candidate}" ]]; then
      candidate="$(cd "${candidate}" && pwd)"
    elif [[ -n "${GITHUB_WORKSPACE:-}" && -d "${GITHUB_WORKSPACE}/${candidate}" ]]; then
      candidate="$(cd "${GITHUB_WORKSPACE}/${candidate}" && pwd)"
    else
      candidate="${script_dir}"
    fi
  fi
  printf '%s' "${candidate}"
}

FULLSEND_CONFIG_DIR="$(resolve_fullsend_config_dir)"
export FULLSEND_CONFIG_DIR

# Build the sticky input (schemas/sticky-input.schema.json) that
# transform_review_result consumes, from what a run leaves on the host:
#   $1  agent-result.json in the stock review-result shape. Findings, head_sha,
#       pr_number, repo, reason and label_actions are used. The agent's action
#       and body are not: the host computes both. `action: failure` is kept so
#       the failure path still applies.
#   $2  the personas' side-file directory (<iteration output>/odh, see
#       personas/README.md): challenger.json, rating.json (which also holds
#       the change summary) and one <registry id>.json per check and section
#       row.
#   $3  the runner's persona manifest (personas.json), when there is one.
#   $4  the iteration's transcripts directory, when there is one. A file named
#       review-sub<N>-<persona>-<timestamp>… shows that persona was dispatched.
#   ${FULLSEND_CONFIG_DIR}/dimensions.json and .run/collected.json: the
#       producer registry and the host adapter envelopes (Jira, CodeRabbit).
#
# Side files are model output and are not validated by the runner. A missing
# or malformed one is treated as that persona not reporting: a check becomes
# could-not-verify, a missing rating becomes medium risk and low confidence,
# and neither can stop the review from being posted. CodeRabbit findings are merged as they
# are; they do not go through the challenger. The TODO list is built here from
# the normalized findings, checks, rating and product ask.
normalize_stock_result() {
  python3 - "$@" <<'PY'
import json, os, re, sys

SEVERITIES = ("critical", "high", "medium", "low", "info")
CHECK_STATUSES = ("pass", "fail", "warning", "not-applicable", "could-not-verify")
PA_STATUSES = ("none", "aligned", "mismatch-justified", "mismatch-unjustified")
ADAPTER_STATUSES = ("ok", "none", "skipped", "error")
ACTIONS = ("approve", "request-changes", "comment", "reject", "failure")
FAILURE_REASONS = ("tool-failure", "missing-context", "ambiguous-findings", "token-limit", "time-budget")
RISK_LEVELS = ("low", "medium", "high", "critical")
CONFIDENCE_LEVELS = ("low", "medium", "high")
CHALLENGER_ACTIONS = ("kept", "downgraded", "merged", "removed", "justified")
HOST_REF_RE = re.compile(r"[a-z0-9][a-z0-9-]{0,63}-[0-9]{1,4}")
# A host adapter finding's ref as the relay writes it: "[coderabbit-1] ".
HOST_REF_TAG_RE = re.compile(r"\[(" + HOST_REF_RE.pattern + r")\]\s*")
# Persona that hands host adapter findings to the stock review as findings,
# each under a reviewer category and with its ref at the start of the
# description. The challenger adjudicates them with the reviewers' findings.
# Here each one is turned back into the adapter's own finding, by its ref.
RELAY_PERSONA = "host-findings"
# Categories the stock orchestrator raises itself and never hands the challenger.
UNCHALLENGED_CATEGORIES = frozenset({
    "sub-agent-failure", "protected-path", "provenance-warning", "scope-authorization-implicit",
})
CHALLENGER_FAILURE_PREFIX = "The challenger sub-agent did not return findings:"
CHANGE_SUMMARY_MAX = 500
NO_CHANGE_SUMMARY = "No change summary was recorded for this run."
FINDING_ID_RE = re.compile(r"f_[A-Za-z0-9]+")
DIMENSION_RE = re.compile(r"[a-z0-9][a-z0-9-]{0,63}")


def load_json(path):
    """Parsed JSON, or None when the file is absent or unreadable."""
    if not path or not os.path.isfile(path):
        return None
    try:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError, RecursionError):
        return None


def text(value):
    return value.strip() if isinstance(value, str) and value.strip() else ""


def diagnostic_check_id(value):
    """An untrusted check id for a host diagnostic, as one literal code span.

    The id is model-authored. A bare URL would autolink and bracketed text
    would become a link, so it renders as inline code; backticks are
    neutralized so the value cannot break out of the span, and whitespace is
    flattened to keep it on one line."""
    flat = " ".join(str(value or "").split()).replace("`", "'")
    return f"`{flat}`"


def positive_int(value):
    if isinstance(value, bool):
        return None
    if isinstance(value, int) and value > 0:
        return value
    if isinstance(value, str) and re.fullmatch(r"[0-9]{1,9}", value.strip() or "x") and int(value) > 0:
        return int(value)
    return None


def clean_finding(raw, strict):
    """A finding reduced to the fields the sticky input allows.

    strict (side files, adapter envelopes): a finding without a valid
    severity, category or description is dropped. Otherwise (the agent
    result, already validated by the runner) a bad field is replaced so the
    finding still counts toward the verdict."""
    if not isinstance(raw, dict):
        return None
    severity = raw.get("severity").lower() if isinstance(raw.get("severity"), str) else ""
    category = text(raw.get("category"))
    description = text(raw.get("description"))
    if severity not in SEVERITIES:
        if strict:
            return None
        severity = "medium"
    if not category or not description:
        if strict:
            return None
        category = category or "uncategorized"
        description = description or "No description was recorded for this finding."
    out = {
        "severity": severity,
        "category": category,
        "file": text(raw.get("file")) or "N/A",
        "description": description,
    }
    line = positive_int(raw.get("line"))
    if line:
        out["line"] = line
    if text(raw.get("remediation")):
        out["remediation"] = raw["remediation"].strip()
    if isinstance(raw.get("actionable"), bool):
        out["actionable"] = raw["actionable"]
    if text(raw.get("dimension")):
        out["dimension"] = raw["dimension"].strip()
    if isinstance(raw.get("id"), str) and FINDING_ID_RE.fullmatch(raw["id"]):
        out["id"] = raw["id"]
    return out


# What the agent may answer for an open prior finding. Only the host records a
# human dismissal (the stock pre-script), so the agent cannot give one.
AGENT_DISPOSITION_STATUSES = ("open", "resolved_by_change", "reclassified")


def clean_dispositions(raw):
    """The agent's answers to prior finding ids, the last answer per id.

    The findings ledger (append_prior_findings_projection) reads them, so a
    finding the reviewer resolved stays closed on the next review. As in the
    stock post-script, an answer that closes or reclassifies a finding needs
    a non-empty rationale and evidence; without them the finding stays open.
    Only id and status are kept: the ledger and the next review need no more."""
    if not isinstance(raw, list):
        return []
    by_id = {}
    for entry in raw[:500]:
        if not isinstance(entry, dict):
            continue
        fid, status = entry.get("id"), entry.get("status")
        if not (isinstance(fid, str) and FINDING_ID_RE.fullmatch(fid) and status in AGENT_DISPOSITION_STATUSES):
            continue
        if status != "open" and not (text(entry.get("rationale")) and text(entry.get("evidence"))):
            status = "open"
        by_id.pop(fid, None)
        by_id[fid] = {"id": fid, "status": status}
    return list(by_id.values())


def finding_dimensions(finding):
    """Persona ids on a finding; a merged finding lists several, comma-separated."""
    ids = []
    for part in (finding.get("dimension") or "").split(","):
        part = part.strip()
        if DIMENSION_RE.fullmatch(part) and part != "orchestrator" and part not in ids:
            ids.append(part)
    return ids


def relay_refs(finding, by_ref):
    """Refs of the host adapter findings a stock finding names, in order."""
    refs = []
    for ref in HOST_REF_TAG_RE.findall(finding.get("description") or ""):
        if ref in by_ref and ref not in refs:
            refs.append(ref)
    return refs


def resolve_relay(finding, by_ref, allowed, lowered):
    """A stock finding with the relay persona's share turned back into the
    host adapter findings it stands for.

    A finding only the relay returned becomes the adapter's own finding per
    ref it names: the adapter's text, file, line and severity, under the
    adapter's name. It takes the relay's category when that is a reviewer
    category, and a lower severity only for a ref in `lowered` (the
    challenger downgraded it). One that names no known ref is dropped; the
    caller shows the adapter findings nothing stands for as reported.

    A finding the orchestrator or the challenger merged with a reviewer's
    keeps the reviewer's text and adds the adapter to its producers."""
    dims = finding_dimensions(finding)
    refs = relay_refs(finding, by_ref)
    if RELAY_PERSONA not in dims and not refs:
        return [finding]
    rest = [d for d in dims if d != RELAY_PERSONA]
    if rest:
        kept = dict(finding)
        for ref in refs:
            if by_ref[ref]["dimension"] not in rest:
                rest.append(by_ref[ref]["dimension"])
        kept["dimension"] = ", ".join(rest)
        bare = HOST_REF_TAG_RE.sub(lambda m: "" if m.group(1) in by_ref else m.group(0), finding["description"]).strip()
        kept["description"] = bare or finding["description"]
        return [kept]
    out = []
    for ref in refs:
        host = dict(by_ref[ref])
        # An open prior id the review copied onto the relayed finding stays
        # with it, so the ledger answers that finding instead of minting a
        # new one. Only one finding can carry an id.
        if len(refs) == 1 and FINDING_ID_RE.fullmatch(finding.get("id") or ""):
            host["id"] = finding["id"]
            # The review's classification of an earlier finding: carry locks
            # it to the earlier one unless the review reclassified it.
            host["severity"] = finding["severity"]
        if finding["category"] in allowed:
            host["category"] = finding["category"]
        if ref in lowered and SEVERITIES.index(finding["severity"]) > SEVERITIES.index(host["severity"]):
            host["severity"] = finding["severity"]
        out.append(host)
    return out


def is_challenger_failure(finding):
    return (finding.get("category") == "sub-agent-failure"
            and finding["description"].startswith(CHALLENGER_FAILURE_PREFIX))


def load_registry(config_dir):
    loaded = load_json(os.path.join(config_dir, "dimensions.json")) if config_dir else None
    rows = loaded.get("dimensions") if isinstance(loaded, dict) else None
    return [r for r in rows if isinstance(r, dict) and text(r.get("id"))] if isinstance(rows, list) else []


def output_kind(row):
    output = row.get("output") if isinstance(row.get("output"), str) else "findings"
    return output.split(":", 1)[0].strip().lower() or "findings"


def row_label(row):
    return text(row.get("label")) or row["id"]


def load_manifest(path):
    """Staged personas by name, or None when there is no valid manifest."""
    loaded = load_json(path)
    if not isinstance(loaded, dict) or loaded.get("version") != 1:
        return None
    personas = loaded.get("personas")
    if not isinstance(personas, list) or not personas:
        return None
    staged = {}
    for persona in personas:
        if not isinstance(persona, dict) or not text(persona.get("name")):
            return None
        staged[persona["name"].strip()] = persona
    return staged


def clean_rated(raw, levels):
    if not isinstance(raw, dict):
        return None
    level = raw.get("level").strip().lower() if isinstance(raw.get("level"), str) else ""
    why = text(raw.get("why"))
    if level not in levels or not why:
        return None
    return {"level": level, "why": why}


def clean_checks(raw, row):
    """The checks a persona reported, preserving the ids it returned.

    A persona that declares sub-checks writes {"checks": [check, ...]}; a
    single-check producer may keep writing {"check": {...}}. The returned ids
    are validated against the registry downstream (reconcile_readiness_checks)
    which drops an undeclared id and floors a declared id the producer did not
    return, so the model never chooses which row is rendered or how it is
    labelled."""
    items = raw.get("checks") if isinstance(raw, dict) else None
    single = raw.get("check") if isinstance(raw, dict) else None
    if isinstance(items, list) and items:
        source = items
    elif isinstance(single, dict):
        source = [single]
    else:
        return []
    out = []
    for item in source:
        if not isinstance(item, dict):
            continue
        status = item.get("status") if isinstance(item.get("status"), str) else ""
        summary = text(item.get("summary"))
        if status not in CHECK_STATUSES or not summary:
            continue
        check = {"id": text(item.get("id")) or row["id"], "status": status, "summary": summary}
        details = item.get("details")
        if isinstance(details, str):
            details = [details]
        if isinstance(details, list):
            kept = [d.strip() for d in details if text(d)]
            if kept:
                check["details"] = kept
        out.append(check)
    return out


def clean_pa_record(raw, with_key):
    if not isinstance(raw, dict) or raw.get("status") not in PA_STATUSES:
        return None
    out = {"status": raw["status"]}
    if with_key:
        if not isinstance(raw.get("key"), str) or not raw["key"].strip():
            return None
        out["key"] = raw["key"].strip()
        if isinstance(raw.get("url"), str):
            out["url"] = raw["url"]
    for field in ("aligned", "mismatched"):
        if isinstance(raw.get(field), list):
            out[field] = [item for item in raw[field] if isinstance(item, str)]
    for field in ("justified_in_description", "needs_human"):
        if isinstance(raw.get(field), bool):
            out[field] = raw[field]
    return out


def clean_product_ask(raw):
    section = raw.get("product_ask") if isinstance(raw, dict) else None
    out = clean_pa_record(section, with_key=False)
    if out is None:
        return None
    if isinstance(section.get("issues"), list):
        issues = [clean_pa_record(issue, with_key=True) for issue in section["issues"]]
        issues = [issue for issue in issues if issue]
        if issues:
            out["issues"] = issues
    return out


def clean_label_actions(raw):
    if not isinstance(raw, dict) or not text(raw.get("reason")) or not isinstance(raw.get("actions"), list):
        return None
    actions = [
        {"action": item["action"], "label": item["label"]}
        for item in raw["actions"]
        if isinstance(item, dict) and item.get("action") in ("add", "remove") and text(item.get("label"))
    ][:20]
    return {"reason": raw["reason"].strip(), "actions": actions} if actions else None


def trim_summary(value):
    """Change summary within the 500 characters the personas contract allows."""
    summary = " ".join(value.split())
    if len(summary) <= CHANGE_SUMMARY_MAX:
        return summary
    return summary[:CHANGE_SUMMARY_MAX - 1].rstrip() + "…"


def base_fields(result):
    out = {"schema_version": "3"}
    pr_number = positive_int(result.get("pr_number")) or positive_int(os.environ.get("PR_NUMBER"))
    if pr_number:
        out["pr_number"] = pr_number
    repo = text(result.get("repo")) or text(os.environ.get("REPO_FULL_NAME"))
    if repo:
        out["repo"] = repo
    if text(result.get("head_sha")):
        out["head_sha"] = result["head_sha"].strip()
    return out


def failure(result, reason):
    out = base_fields(result)
    out["action"] = "failure"
    out["reason"] = reason if reason in FAILURE_REASONS else "tool-failure"
    return out


TRANSCRIPT_RE = re.compile(r"review-sub[0-9]+-([a-z0-9][a-z0-9-]{0,63})-[0-9]{4}-[0-9]{2}-[0-9]{2}T")


def transcript_personas(path):
    """Personas with a sub-agent transcript, or None when that cannot be told."""
    try:
        names = os.listdir(path) if path and os.path.isdir(path) else []
    except OSError:
        names = []
    found = {m.group(1) for m in (TRANSCRIPT_RE.match(name) for name in names) if m}
    return found or None


def unreturned_personas(path):
    """Personas whose sub-agent ended without a result, from the runner's records.

    The stock agent drops an info-tier sub-agent-failure finding below the
    severity threshold, so the result alone cannot show that a reviewer
    failed. Two host-side records can: the usage ledger marks an errored
    sub-agent, and a transcript that does not end in assistant text never
    produced an answer. A record that cannot be read says nothing."""
    failed = set()
    try:
        names = os.listdir(path) if path and os.path.isdir(path) else []
    except OSError:
        names = []
    for name in names:
        full = os.path.join(path, name)
        if name == "review-subagents-usage.jsonl":
            for record in read_jsonl(full):
                persona = record.get("persona")
                if record.get("isError") is True and isinstance(persona, str) and DIMENSION_RE.fullmatch(persona):
                    failed.add(persona)
            continue
        match = TRANSCRIPT_RE.match(name)
        if not match:
            continue
        last = None
        for record in read_jsonl(full):
            if record.get("type") == "message" and isinstance(record.get("message"), dict):
                last = record["message"]
        if last is None:
            continue
        content = last.get("content")
        blocks = [{"type": "text", "text": content}] if isinstance(content, str) else (content or [])
        answered = last.get("role") == "assistant" and any(
            isinstance(b, dict) and b.get("type") == "text" and str(b.get("text") or "").strip() for b in blocks)
        if not answered:
            failed.add(match.group(1))
    return failed


def read_jsonl(path):
    records = []
    try:
        with open(path, encoding="utf-8", errors="replace") as handle:
            for line in handle:
                try:
                    record = json.loads(line)
                except ValueError:
                    continue
                if isinstance(record, dict):
                    records.append(record)
    except OSError:
        pass
    return records


def product_ask_status(section):
    """Overall product-ask status and needs_human, rolled up from issues[] like the renderer does."""
    status = section.get("status")
    needs_human = section.get("needs_human")
    issues = section.get("issues")
    if isinstance(issues, list) and issues:
        rank = {"mismatch-unjustified": 3, "mismatch-justified": 2, "aligned": 1, "none": 0}
        best = max((rank.get((i.get("status") if isinstance(i, dict) else None) or "none", 0) for i in issues), default=0)
        status = {v: k for k, v in rank.items()}[best]
        if any(isinstance(i, dict) and i.get("needs_human") for i in issues):
            needs_human = True
    return status, needs_human


def load_policy(config_dir):
    """The lists of rating-policy.json the TODO recipe needs, with the host defaults."""
    policy = {
        "blocking_finding_severities": ["critical", "high"],
        "exclude_blocking_categories": ["protected-path"],
        "human_judgment_finding_severities": ["medium"],
        "risk_refuse_approve": ["high", "critical"],
        "confidence_refuse_approve": ["low"],
    }
    loaded = load_json(os.path.join(config_dir, "rating-policy.json")) if config_dir else None
    for key in policy:
        if isinstance(loaded, dict) and isinstance(loaded.get(key), list):
            policy[key] = loaded[key]
    return {key: frozenset(str(v).lower() for v in values) for key, values in policy.items()}


def todo_text(value):
    flat = " ".join(str(value).split())
    return flat if len(flat) <= 300 else flat[:299].rstrip() + "…"


def build_todo(out, config_dir):
    """Human actions the reader cannot read off the sections above.

    Gating and non-gating findings are summarized as counts by the renderer;
    failed checks and actionable nits are already visible in their own
    sections, so the host does not restate them here. Readiness
    could-not-verify rows are built from the reconciled checks by
    apply_readiness_todos in the transform (backfill, dedup, run-accounting
    floors), not here."""
    policy = load_policy(config_dir)
    todo = []

    def add(category, value):
        item = {"category": category, "text": todo_text(value)}
        if item["text"] and item not in todo:
            todo.append(item)

    if out["risk"]["level"] in policy["risk_refuse_approve"]:
        add("judgement", f"A human must decide whether to approve: risk is {out['risk']['level']}. {out['risk']['why']}")
    if out["confidence"]["level"] in policy["confidence_refuse_approve"]:
        add("judgement", f"A human must decide whether to approve: confidence is {out['confidence']['level']}. {out['confidence']['why']}")
    section = out.get("product_ask") or {}
    ask_status, ask_needs_human = product_ask_status(section)
    if ask_status == "mismatch-unjustified":
        # The renderer stamps needs_human from policy for this status.
        loaded = load_json(os.path.join(config_dir, "rating-policy.json")) if config_dir else None
        rules = ((loaded or {}).get("product_ask") or {}).get("mismatch_unjustified") if isinstance(loaded, dict) else None
        ask_needs_human = bool(rules.get("needs_human", True)) if isinstance(rules, dict) else True
    if ask_needs_human:
        add("judgement", "Decide whether the PR can go ahead although it does not match the linked issue (see Product ask).")
    return todo


def prior_open_findings():
    """Open findings of the prior ledger (PRIOR_REVIEW_FILE), by id."""
    path = os.environ.get("PRIOR_REVIEW_FILE") or ""
    ledger = load_json(path) if path and os.path.isfile(path) else None
    if not isinstance(ledger, dict) or not isinstance(ledger.get("findings"), list):
        return {}
    last = {d["id"]: d.get("status") for d in ledger.get("dispositions") or []
            if isinstance(d, dict) and isinstance(d.get("id"), str)}
    return {f["id"]: f for f in ledger["findings"]
            if isinstance(f, dict) and FINDING_ID_RE.fullmatch(f.get("id") or "")
            and last.get(f["id"]) not in ("resolved_by_change", "dismissed_by_human")}


def rematch_prior_ids(findings, reserved=()):
    """A finding reported again without its id (a full CodeRabbit review
    after a rebase) takes the id of the open prior finding at the same file,
    line and category, one to one, the match upstream uses without review
    threads. Done here, before the severity filter, so the shown and the
    hidden findings agree for carry, the verdict and the ledger. Only with a
    line, and never when the new report is more severe: carry would lock it
    to the earlier severity, and a different defect could stop blocking."""
    prior = prior_open_findings()
    # Reserved: ids this review justified or answered resolved_by_change. A
    # justification applies only to its own finding, and a place match is no
    # restatement that could undo a resolution.
    used = {f.get("id") for f in findings if FINDING_ID_RE.fullmatch(f.get("id") or "")} | set(reserved)
    for f in findings:
        if FINDING_ID_RE.fullmatch(f.get("id") or "") or not isinstance(f.get("line"), int):
            continue
        for pid, row in prior.items():
            if (pid not in used and row.get("line") == f["line"] and row.get("category") == f.get("category")
                    and (row.get("file") or "N/A") == (f.get("file") or "N/A")
                    and row.get("severity") in SEVERITIES
                    and SEVERITIES.index(f["severity"]) >= SEVERITIES.index(row["severity"])):
                f["id"] = pid
                used.add(pid)
                break


def normalize(result_path, side_dir, manifest_path, transcripts_dir):
    result = load_json(result_path)
    if not isinstance(result, dict):
        return failure({}, "tool-failure")
    if result.get("action") == "failure":
        return failure(result, result.get("reason"))

    config_dir = os.environ.get("FULLSEND_CONFIG_DIR") or ""
    registry = load_registry(config_dir)
    reviewer_rows = [r for r in registry if r.get("kind") != "cli-adapter"]
    adapter_rows = [r for r in registry if r.get("kind") == "cli-adapter"]
    staged = load_manifest(manifest_path)
    transcripts = transcript_personas(transcripts_dir)
    notes = []
    # Facts about the run that are not gaps in it, shown as plain sentences.
    info_notes = []

    def side_file(name):
        """(parsed object or None, whether a file was there at all)."""
        path = os.path.join(side_dir, name + ".json") if side_dir else ""
        present = bool(path) and os.path.exists(path)
        loaded = load_json(path)
        return (loaded if isinstance(loaded, dict) else None), present

    out = base_fields(result)
    if result.get("action") in ACTIONS:
        out["action"] = result["action"]

    agent_findings = [f for f in (clean_finding(raw, strict=False)
                                  for raw in (result.get("findings") if isinstance(result.get("findings"), list) else []))
                      if f]
    relay_failed = any(f["category"] == "sub-agent-failure" and RELAY_PERSONA in finding_dimensions(f) for f in agent_findings)
    challenger_failed = any(is_challenger_failure(f) for f in agent_findings)

    # Host adapters: status for every registry row, findings from the ones
    # that report findings.
    collected = load_json(os.path.join(config_dir, ".run", "collected.json")) if config_dir else None
    envelopes = {}
    for envelope in collected if isinstance(collected, list) else []:
        if isinstance(envelope, dict):
            key = text(envelope.get("id")) or text(envelope.get("dimension"))
            if key and key not in envelopes:
                envelopes[key] = envelope
    raised = {}
    adapters = []
    by_ref = {}
    for row in adapter_rows:
        entry = {"id": row["id"]}
        envelope = envelopes.get(row["id"])
        status = envelope.get("status") if isinstance(envelope, dict) else None
        if isinstance(status, str) and status.strip().lower() in ADAPTER_STATUSES:
            entry["status"] = status.strip().lower()
            if isinstance(envelope.get("reason"), str):
                entry["reason"] = envelope["reason"]
        else:
            # No envelope (the pre-script ran no adapters, or not this one):
            # the adapter did not run. That is not an adapter error.
            entry.update(status="skipped", reason="not-run")
        adapters.append(entry)
        if entry.get("status") != "ok" or output_kind(row) != "findings":
            continue
        categories = [c for c in (row.get("categories") or []) if text(c)]
        mine = []
        for position, raw in enumerate(envelope.get("findings") if isinstance(envelope.get("findings"), list) else [], 1):
            finding = clean_finding(raw, strict=True)
            if not finding:
                continue
            if categories and finding["category"] not in categories:
                finding["category"] = categories[0]
            finding["dimension"] = row["id"]
            finding.pop("id", None)
            # The ref pre-review.sh gave this finding in host-findings.json.
            by_ref[f"{row['id']}-{position}"] = finding
            mine.append(finding)
        raised[row["id"]] = [dict(f) for f in mine]
        review = envelope.get("review") if isinstance(envelope.get("review"), dict) else {}
        usable, kept_count = review.get("usable_findings"), review.get("kept_findings")
        if isinstance(usable, int) and isinstance(kept_count, int) and usable > kept_count:
            info_notes.append(f"{row_label(row)} reported {usable} findings; the {kept_count} most severe were reviewed.")
            entry["reason"] = "incomplete-review"
        unreviewed = review.get("unreviewed_files")
        if isinstance(unreviewed, int) and not isinstance(unreviewed, bool) and unreviewed > 0:
            # coderabbit-memory.sh records no checkpoint for a partial review,
            # so the next run reviews these files again.
            entry["reason"] = "incomplete-review"
            info_notes.append(f"{row_label(row)} did not review {unreviewed} file{'s' if unreviewed != 1 else ''}; "
                              "the next review covers them again.")

    # Challenger audit.
    audit, audit_present = side_file("challenger")
    as_raised = None
    adjudicated = None
    if audit and isinstance(audit.get("as_raised"), list) and isinstance(audit.get("adjudicated"), list):
        as_raised = [f for f in (clean_finding(raw, strict=True) for raw in audit["as_raised"]) if f]
        adjudicated = []
        for raw in audit["adjudicated"]:
            finding = clean_finding(raw, strict=True)
            action = raw.get("challenger_action") if isinstance(raw, dict) else None
            if finding and action in CHALLENGER_ACTIONS:
                # A merged entry with merged_into was absorbed into another
                # finding; the one without it is the survivor.
                if action == "merged" and not isinstance(raw.get("merged_into"), dict):
                    action = "merged-survivor"
                adjudicated.append((finding, action, text(raw.get("challenger_reason"))))

    # The challenger writes its audit before it returns. When it then fails
    # (it has a 900-second limit, and its answer for a large finding set is
    # long), the orchestrator keeps the findings as raised and adds a failure
    # finding, so every removed, justified, merged and downgraded decision
    # would be lost although it is on disk. If the audit decides every finding
    # it lists, apply it here.
    audit_applied = False
    if challenger_failed and adjudicated is not None and len(audit["as_raised"]) == len(audit["adjudicated"]):
        identity = lambda f: (f["category"], f["file"], f.get("line"), f["description"])
        place = lambda f: (f["category"], f["file"], f.get("line"))
        pairs = []
        for raw_in, raw_out in zip(audit["as_raised"], audit["adjudicated"]):
            before = clean_finding(raw_in, strict=True)
            after = clean_finding(raw_out, strict=True)
            action = raw_out.get("challenger_action") if isinstance(raw_out, dict) else None
            if before and after and action in CHALLENGER_ACTIONS:
                target = raw_out.get("merged_into") if action == "merged" else None
                pairs.append((before, after, action, target if isinstance(target, dict) else None))
        # A finding counts as absorbed by a merge only when its merged_into
        # names a finding the audit keeps and that finding is in the result.
        # Anything else (an empty target, one that points nowhere or at a
        # removed finding, or a survivor the agent left out of the result
        # because it was below the posting threshold) leaves the finding
        # standing.
        in_result = {identity(f) for f in agent_findings}
        survivors = {place(after) for before, after, action, target in pairs
                     if action not in ("removed", "justified") and target is None
                     and identity(before) in in_result}
        decisions = {}
        by_place = {}
        for before, after, action, target in pairs:
            absorbed = bool(target) and (
                text(target.get("category")), text(target.get("file")) or "N/A",
                positive_int(target.get("line")) or None) in survivors
            decision = (action, after["severity"], absorbed)
            decisions.setdefault(identity(before), decision)
            by_place.setdefault(place(before), []).append(decision)

        def decision_for(finding):
            """The audit's decision on a result finding. The orchestrator can
            reword a finding after the challenger saw it, so a finding whose
            text is not in the audit takes the decision of the only audit
            entry with its category, file and line. Undecided findings stand."""
            if identity(finding) in decisions:
                return decisions[identity(finding)]
            same_place = by_place.get(place(finding)) or []
            return same_place[0] if len(same_place) == 1 else None

        matched = [f for f in agent_findings if decision_for(f)]
        if decisions and len(decisions) == len(audit["as_raised"]) and matched:
            decided = []
            for finding in agent_findings:
                if is_challenger_failure(finding):
                    continue
                action, severity, absorbed = decision_for(finding) or ("kept", finding["severity"], False)
                if action in ("removed", "justified") or absorbed:
                    continue
                lower = SEVERITIES.index(severity) > SEVERITIES.index(finding["severity"])
                higher = SEVERITIES.index(severity) < SEVERITIES.index(finding["severity"])
                # A merge keeps the higher severity of its inputs, so the
                # survivor takes the audit's severity when the absorbed
                # finding was the more severe one.
                if (action == "downgraded" and lower) or (action == "merged" and higher):
                    finding = dict(finding, severity=severity)
                decided.append(finding)
            agent_findings = decided
            challenger_failed = False
            audit_applied = True
            notes.append("The challenger did not return in time, so its decisions were taken from the audit it had already written.")

    # Host adapter findings come back from the review through the relay
    # persona. Turn each one back into the adapter's finding, and work out
    # which adapter findings the review never accounted for: those are shown
    # as the adapter reported them, so a finding the relay drops or garbles
    # is not lost.
    lowered = set()
    settled = set()
    threshold = (os.environ.get("REVIEW_FINDING_SEVERITY_THRESHOLD") or "low").strip().lower()
    for finding, action, _ in adjudicated or []:
        refs = relay_refs(finding, by_ref)
        if action == "downgraded":
            lowered.update(refs)
        if action in ("removed", "justified", "merged"):
            settled.update(refs)
        elif (action in ("kept", "downgraded", "merged-survivor") and threshold in SEVERITIES
              and FINDING_ID_RE.fullmatch(finding.get("id") or "")
              and SEVERITIES.index(finding["severity"]) > SEVERITIES.index(threshold)):
            # An earlier finding the challenger left below the threshold. It
            # is taken back from the audit at that severity further down, so
            # it must not also be shown as the adapter reported it.
            settled.update(refs)
    for finding in agent_findings:
        settled.update(relay_refs(finding, by_ref))
    allowed = {c for row in reviewer_rows if output_kind(row) == "findings"
               for c in (row.get("categories") or []) if text(c)}
    resolve = lambda finding: resolve_relay(finding, by_ref, allowed, lowered)
    agent_findings = [r for f in agent_findings for r in resolve(f)]
    if as_raised is not None:
        as_raised = [r for f in as_raised for r in resolve(f)]
        adjudicated = [(r, action, reason) for f, action, reason in adjudicated for r in resolve(f)]
    # The orchestrator's own merge can fold a relayed finding into a
    # reviewer's and lose the ref. A reviewer finding at the same file and
    # line stands for it.
    adapter_ids = {row["id"] for row in adapter_rows}
    located = {(f["file"], f["line"]) for f in agent_findings
               if f.get("line") and f["category"] != "sub-agent-failure"
               and any(d not in adapter_ids for d in finding_dimensions(f))}
    host_findings = [finding for ref, finding in by_ref.items()
                     if ref not in settled and (finding["file"], finding.get("line")) not in located]
    if host_findings and relay_failed:
        notes.append("The relay that hands host adapter findings to the review did not return, so they are shown as reported.")

    # Readiness checks, product ask and rating, each from its persona's side file.
    reported = set()
    checks = []
    check_ids = {}
    summary = ""
    rating_row = False
    for row in reviewer_rows:
        kind = output_kind(row)
        if kind == "findings":
            continue
        loaded, present = side_file(row["id"])
        label = row_label(row)
        problem = (f"{label} wrote a result the host could not read." if present
                   else f"{label} did not report a result for this run.")
        if kind == "check":
            returned = clean_checks(loaded, row)
            # A producer may only report the checks it declares. Reject a
            # foreign id here, before the rows are flattened, so it can never
            # sit in place of the owner's row when reconcile deduplicates by
            # id. The declared set comes from the registry, never the model.
            declared = {c["id"] for c in (row.get("checks") or [])
                        if isinstance(c, dict) and text(c.get("id"))}
            declared = declared or {row["id"]}
            owned = []
            for check in returned:
                if check["id"] in declared:
                    owned.append(check)
                else:
                    notes.append(
                        f"{label} returned check id {diagnostic_check_id(check['id'])}, which "
                        "is not one of its declared checks; the row was dropped.")
            returned = owned
            if returned:
                reported.add(row["id"])
                check_ids[row["id"]] = [check["id"] for check in returned]
                checks.extend(returned)
            else:
                # The old orchestrator wrote one could-not-verify row per
                # declared check when a producer returned nothing. The host
                # normalizer owns that now, so an absent or malformed report
                # still owes every declared sub-check its own row.
                declared_ids = [c["id"] for c in (row.get("checks") or [])
                                if isinstance(c, dict) and text(c.get("id"))]
                for check_id in declared_ids or [row["id"]]:
                    checks.append({"id": check_id, "status": "could-not-verify", "summary": problem})
        elif kind == "section":
            section = clean_product_ask(loaded)
            if section:
                reported.add(row["id"])
                out["product_ask"] = section
            else:
                notes.append(problem)
        elif kind == "signal":
            rating_row = True
            risk = clean_rated((loaded or {}).get("risk"), RISK_LEVELS)
            confidence = clean_rated((loaded or {}).get("confidence"), CONFIDENCE_LEVELS)
            summary = text((loaded or {}).get("change_summary"))
            if risk or confidence:
                reported.add(row["id"])
            if not (risk and confidence):
                notes.append(problem if not (risk or confidence)
                             else f"{label} reported only part of its result.")
            out["risk"] = risk or {
                "level": "medium", "why": f"{label} did not report a risk level; medium is assumed."}
            # Low is the level the policy refuses to approve.
            out["confidence"] = confidence or {
                "level": "low", "why": f"{label} did not report a confidence level; low is assumed."}
    if not rating_row:
        out["risk"] = {"level": "medium", "why": "No rating reviewer is registered; medium is assumed."}
        out["confidence"] = {"level": "low", "why": "No rating reviewer is registered; low is assumed."}
    out["change_summary"] = trim_summary(summary) if summary else NO_CHANGE_SUMMARY
    out["checks"] = checks

    # A persona that reports only through a side file returns no findings. If
    # the orchestrator recorded that as a failure although the side file is
    # there and valid, the persona ran: drop the failure finding.
    agent_findings = [
        f for f in agent_findings
        if not (f["category"] == "sub-agent-failure" and f["severity"] == "info"
                and finding_dimensions(f) and all(d in reported for d in finding_dimensions(f)))
    ]
    # A findings reviewer that ended without a result, whose failure finding
    # the agent dropped below the severity threshold: put the finding back.
    unreturned = unreturned_personas(transcripts_dir)
    already_failed = {d for f in agent_findings if f["category"] == "sub-agent-failure" for d in finding_dimensions(f)}
    heard_from = {d for f in agent_findings + (as_raised or []) if f["category"] != "sub-agent-failure"
                  for d in finding_dimensions(f)}
    for row in reviewer_rows:
        rid = row["id"]
        if output_kind(row) == "findings" and rid in unreturned and rid not in already_failed and rid not in heard_from:
            agent_findings.append({
                "severity": "info", "category": "sub-agent-failure", "file": "N/A",
                "description": f"The {rid} sub-agent did not return findings: its run ended without a result.",
                "actionable": False, "dimension": rid,
            })
            notes.append(f"The {row_label(row)} reviewer did not return a result, so its part of the review is missing.")
    failed_dimensions = set()
    for finding in agent_findings:
        if finding["category"] == "sub-agent-failure":
            failed_dimensions.update(finding_dimensions(finding))

    # As-raised findings per persona: the challenger's record where it has one,
    # plus surviving findings it never saw (the stock orchestrator withholds
    # low and info findings from a large challenger input).
    reviewer_raised = {}
    seen = set()
    for finding in as_raised or []:
        for dim in finding_dimensions(finding):
            reviewer_raised.setdefault(dim, []).append(finding)
            seen.add((dim, finding["category"], finding["file"], finding.get("line")))
    for finding in agent_findings:
        if finding["category"] == "sub-agent-failure":
            continue
        for dim in finding_dimensions(finding):
            if (dim, finding["category"], finding["file"], finding.get("line")) not in seen:
                reviewer_raised.setdefault(dim, []).append(finding)

    challengeable = [f for f in agent_findings if f["category"] not in UNCHALLENGED_CATEGORIES]
    if challenger_failed:
        challenger = {"status": "failed"}
    elif adjudicated is not None:
        count = lambda *actions: sum(1 for _, action, _ in adjudicated if action in actions)
        removed = []
        for finding, action, reason in adjudicated:
            if action in ("removed", "justified"):
                entry = dict(finding)
                fid = entry.pop("id", None)
                # A justified earlier finding keeps its id, so it is not
                # carried back for this review (carry_open_prior_findings).
                if action == "justified" and isinstance(fid, str) and FINDING_ID_RE.fullmatch(fid):
                    entry["id"] = fid
                entry["challenger_action"] = action
                if reason:
                    entry["removal_reason"] = reason
                removed.append(entry)
        challenger = {
            "status": "ran",
            "input": len(as_raised),
            "kept": count("kept", "merged-survivor"),
            "removed": len(removed),
            "merged": count("merged"),
            "downgraded": count("downgraded"),
            "removed_findings": removed,
        }
    elif audit_present:
        # A file was written, so the challenger ran; its counts are unusable.
        challenger = {"status": "ran"}
        notes.append("The challenger's audit could not be read, so what it removed or justified is not shown.")
    elif not challengeable:
        # "no finding…" claims an empty set, which the renderer checks against
        # the findings shown; say what was left out when the set was not empty.
        if agent_findings:
            reason = "the only reviewer findings are ones the orchestrator raises itself, which are not challenged"
        elif host_findings:
            reason = "no reviewer findings to adjudicate (the host adapter findings were not relayed to the challenger)"
        else:
            reason = "no findings to adjudicate"
        challenger = {"status": "skipped", "reason": reason}
    else:
        challenger = {"status": "skipped", "reason": (
            "no challenger audit was recorded (low time budget, or the audit was not written)")}
        notes.append("No challenger audit was recorded, so the findings are shown as the reviewers raised them.")

    # Producers table: who ran, who did not, and why.
    dispatched = []
    skipped = []
    known = [row["id"] for row in reviewer_rows]
    extra = [name for name, persona in (staged or {}).items()
             if persona.get("role") == "dimension" and name not in known and name != RELAY_PERSONA]
    extra += [dim for dim in reviewer_raised if dim not in known and dim not in extra
              and dim not in raised]
    for row in reviewer_rows + [{"id": name} for name in extra]:
        rid = row["id"]
        kind = output_kind(row)
        if rid in failed_dimensions:
            skipped.append({"id": rid, "reason": "did not return a result (sub-agent failure)"})
        elif kind != "findings":
            if rid in reported:
                dispatched.append(rid)
            elif transcripts is not None and rid in transcripts:
                skipped.append({"id": rid, "reason": "ran but did not report"})
            else:
                skipped.append({"id": rid, "reason": "did not report"})
        elif rid in reviewer_raised or (transcripts is not None and rid in transcripts):
            dispatched.append(rid)
            raised[rid] = reviewer_raised.get(rid, [])
        elif staged is not None and rid not in staged:
            skipped.append({"id": rid, "reason": "not staged for this run"})
        elif transcripts is not None:
            # Transcripts name every dispatched persona, so this one was not.
            skipped.append({"id": rid, "reason": "not selected"})
        elif staged is not None and staged[rid].get("always") is True:
            dispatched.append(rid)
            raised[rid] = []
        else:
            skipped.append({"id": rid, "reason": "no findings or not selected"})

    out["findings"] = agent_findings + host_findings
    out["producers"] = {
        "dispatched": dispatched,
        "adapters": adapters,
        "skipped": skipped,
        "raised": raised,
        "check_ids": check_ids,
        "challenger": challenger,
    }
    dispositions = clean_dispositions(result.get("dispositions"))
    if dispositions:
        out["dispositions"] = dispositions
    # Findings the challenger kept that the agent then left out of its result
    # because they are below the posting threshold. Without this the
    # challenger's "kept" count reads higher than the findings shown.
    if adjudicated is not None and threshold in SEVERITIES:
        shown = {(f["category"], f["file"], f.get("line")) for f in agent_findings + host_findings}
        hidden = sum(1 for finding, action, _ in adjudicated
                     if action in ("kept", "downgraded", "merged-survivor")
                     and SEVERITIES.index(finding["severity"]) > SEVERITIES.index(threshold)
                     and (finding["category"], finding["file"], finding.get("line")) not in shown)
        if hidden:
            info_notes.append(
                f"{hidden} finding{'s' if hidden != 1 else ''} the challenger kept "
                f"{'are' if hidden != 1 else 'is'} below the `{threshold}` posting threshold and not shown.")
        # An earlier finding (prior id) the challenger kept or downgraded below
        # the threshold, that the agent then left out: put it back at its
        # adjudicated severity. The severity filter hides it again, and the
        # ledger records it as restated at that severity, instead of carrying
        # it at the old one (carry_open_prior_findings).
        result_ids = {f.get("id") for f in out["findings"] if f.get("id")}
        for finding, action, _ in adjudicated:
            fid = finding.get("id")
            if (fid and fid not in result_ids and action in ("kept", "downgraded", "merged-survivor")
                    and SEVERITIES.index(finding["severity"]) > SEVERITIES.index(threshold)):
                out["findings"].append(dict(finding))
                result_ids.add(fid)
    rematch_prior_ids(out["findings"], reserved=(
        [f.get("id") for f, action, _ in (adjudicated or []) if action == "justified" and f.get("id")]
        + [d["id"] for d in out.get("dispositions") or [] if d.get("status") == "resolved_by_change"]))
    if notes:
        out["inspected"] = {"could_not_verify": notes}
    if info_notes:
        out.setdefault("inspected", {})["summary"] = " ".join(info_notes)
    todo = build_todo(out, config_dir)
    if todo:
        out["todo"] = todo
    labels = clean_label_actions(result.get("label_actions"))
    if labels:
        out["label_actions"] = labels
    return out


try:
    args = sys.argv[1:] + ["", "", "", ""]
    normalized = normalize(args[0], args[1], args[2], args[3])
except Exception as exc:  # A normalizer fault must still post a notice.
    sys.stderr.write(f"::warning::Review result could not be normalized ({type(exc).__name__}); posting a failure notice\n")
    normalized = {"schema_version": "3", "action": "failure", "reason": "tool-failure"}
json.dump(normalized, sys.stdout, indent=2)
sys.stdout.write("\n")
PY
}

# $1 = path to a sticky input (normalize_stock_result output). Writes it back
# with the host-computed action and the rendered comment body.
transform_review_result() {
  python3 - "$1" <<'PY'
import hashlib, json, os, re, sys
from datetime import datetime, timezone
from urllib.parse import quote, urlsplit

JIRA_KEY_RE = re.compile(r"[A-Z][A-Z0-9]+-\d+")

# Host policy: .fullsend/rating-policy.json (floors/caps/refuse lists only).
# Judgment criteria live in the rating skill — not here.
DEFAULT_POLICY = {
    "blocking_finding_severities": ["critical", "high"],
    "exclude_blocking_categories": ["protected-path"],
    # Below the blocking bar, these severities still defer to a human
    # instead of approving. Empty the list to let them ride with approve.
    "human_judgment_finding_severities": ["medium"],
    "risk_refuse_approve": ["high", "critical"],
    "confidence_refuse_approve": ["low"],
    "product_ask": {
        "mismatch_unjustified": {
            "confidence_floor": "low",
            "needs_human": True,
        },
    },
    "confidence_cap": {"incomplete_review": "medium"},
}

def _lower_set(values):
    return frozenset(str(v).lower() for v in (values or []))

def load_rating_policy():
    """Merge rating-policy.json over DEFAULT_POLICY (same json.load pattern as the ledger)."""
    merged = json.loads(json.dumps(DEFAULT_POLICY))  # deep copy via JSON
    base = os.environ.get("FULLSEND_CONFIG_DIR") or ""
    path = os.path.join(base, "rating-policy.json") if base else ""
    if path and os.path.isfile(path):
        try:
            with open(path, encoding="utf-8") as fh:
                loaded = json.load(fh)
        except (OSError, ValueError):
            loaded = None
        if isinstance(loaded, dict):
            for key, value in loaded.items():
                if key not in merged:
                    continue
                if isinstance(value, dict) and isinstance(merged[key], dict):
                    nested = dict(merged[key])
                    for nested_key, nested_val in value.items():
                        if isinstance(nested_val, dict) and isinstance(nested.get(nested_key), dict):
                            nested[nested_key] = {**nested[nested_key], **nested_val}
                        else:
                            nested[nested_key] = nested_val
                    merged[key] = nested
                elif isinstance(merged[key], list):
                    # List-valued keys: accept list overrides only. A string
                    # would be iterated character-by-character by _lower_set.
                    if isinstance(value, list):
                        merged[key] = value
                else:
                    merged[key] = value
    merged["_blocking_severities"] = _lower_set(merged.get("blocking_finding_severities"))
    merged["_exclude_categories"] = _lower_set(merged.get("exclude_blocking_categories"))
    merged["_human_judgment_severities"] = _lower_set(
        merged.get("human_judgment_finding_severities"))
    merged["_risk_refuse"] = _lower_set(merged.get("risk_refuse_approve"))
    merged["_confidence_refuse"] = _lower_set(merged.get("confidence_refuse_approve"))
    return merged

POLICY = load_rating_policy()

# Order of the ## Findings severity headings and the ## TODO breakdown.
SEVERITY_ORDER = ("critical", "high", "medium", "low", "info")

def load_dimension_registry():
    """Map dimension id → {label, output, result_fields, checks} from dimensions.json."""
    registry = {}
    base = os.environ.get("FULLSEND_CONFIG_DIR") or ""
    path = os.path.join(base, "dimensions.json") if base else ""
    if not path or not os.path.isfile(path):
        return registry
    try:
        with open(path, encoding="utf-8") as fh:
            loaded = json.load(fh)
    except (OSError, ValueError):
        return registry
    if not isinstance(loaded, dict):
        return registry
    for row in loaded.get("dimensions") or []:
        if not isinstance(row, dict):
            continue
        dim_id = row.get("id")
        if not isinstance(dim_id, str) or not dim_id:
            continue
        entry = {}
        label = row.get("label")
        if isinstance(label, str) and label.strip():
            entry["label"] = label.strip()
        output = row.get("output")
        if isinstance(output, str) and output.strip():
            entry["output"] = output.strip()
        fields = row.get("result_fields")
        if isinstance(fields, list):
            entry["result_fields"] = [f for f in fields if isinstance(f, str) and f]
        declared = row.get("checks")
        if isinstance(declared, list):
            pairs = []
            for item in declared:
                if not isinstance(item, dict):
                    continue
                check_id = item.get("id")
                if not isinstance(check_id, str) or not check_id.strip():
                    continue
                check_label = item.get("label")
                if not isinstance(check_label, str) or not check_label.strip():
                    check_label = check_id.strip()
                pairs.append((check_id.strip(), check_label.strip()))
            if pairs:
                entry["checks"] = pairs
        registry[dim_id] = entry
    return registry

DIMENSION_REGISTRY = load_dimension_registry()

# Registry-declared sub-check ids → {label, owner}. A check:* row without a
# checks[] declaration is a single check whose id is the row id, so the two
# namespaces coexist without touching existing producers.
CHECK_REGISTRY = {}
for _dim_id, _entry in DIMENSION_REGISTRY.items():
    for _check_id, _check_label in _entry.get("checks") or []:
        CHECK_REGISTRY.setdefault(_check_id, {"label": _check_label, "owner": _dim_id})

def dimension_label(dim_id):
    """Human-facing name for a registry id or declared sub-check id."""
    if not isinstance(dim_id, str) or not dim_id:
        return dim_id or ""
    entry = DIMENSION_REGISTRY.get(dim_id) or {}
    if entry.get("label"):
        return entry["label"]
    return (CHECK_REGISTRY.get(dim_id) or {}).get("label") or dim_id

def declared_checks(dim_id):
    """(id, label) pairs a check producer declares; [] means the implicit self-check."""
    if not isinstance(dim_id, str):
        return []
    return list((DIMENSION_REGISTRY.get(dim_id) or {}).get("checks") or [])

def emitted_check_ids(producers, dim_id):
    """Sub-check ids the producers ledger records as returned for one producer."""
    raw = (producers or {}).get("check_ids")
    if not isinstance(raw, dict):
        return []
    ids = raw.get(dim_id)
    if not isinstance(ids, list):
        return []
    return [i for i in ids if isinstance(i, str) and i]

def legacy_single_check_mode():
    """Legacy one-row compatibility, opted into by the host process only.

    Whether a producer-id row stands in for a producer's declared sub-checks is
    decided by the host environment, never by model-authored result fields: a
    current result can omit or empty `check_ids` and must still be held to the
    registry declaration. Nothing in the normal pipeline sets this."""
    raw = os.environ.get("FULLSEND_LEGACY_SINGLE_CHECK")
    return str(raw or "").strip().lower() in ("1", "true", "yes")

def declared_check_ids(dim_id):
    """Sub-check ids a check producer must return.

    Registry declaration first; otherwise the producer id itself is the single
    legacy check. The model-authored ledger never supplies ids: a producer that
    returns several checks declares them in dimensions.json, so labels stay
    host-owned and an undeclared id can never become a rendered row."""
    ids = [check_id for check_id, _ in declared_checks(dim_id)]
    if ids:
        return ids
    return [dim_id] if isinstance(dim_id, str) and dim_id else []

def check_owner(check_id):
    """Registry producer that declares this sub-check id, if any."""
    if not isinstance(check_id, str) or not check_id:
        return None
    entry = CHECK_REGISTRY.get(check_id)
    if entry:
        return entry.get("owner")
    if dimension_type(check_id) == "check":
        return check_id
    return None

def output_kind(output):
    """Collapse registry/envelope output to a lowercase Type token."""
    if not isinstance(output, str) or not output.strip():
        return "—"
    raw = output.strip().lower()
    if raw in ("findings", "context"):
        return raw
    if ":" in raw:
        prefix = raw.split(":", 1)[0]
        if prefix in ("check", "signal", "section"):
            return prefix
    return "—"

def dimension_type(dim_id):
    """Type column from registry output (collapse check:/signal:/section:)."""
    entry = DIMENSION_REGISTRY.get(dim_id) if isinstance(dim_id, str) else None
    return output_kind((entry or {}).get("output"))

def rated_level(result, field, default):
    rated = result.get(field)
    if isinstance(rated, dict):
        return (rated.get("level") or default).lower()
    return default

def is_blocking(finding):
    cat = (finding.get("category") or "").lower()
    if cat in POLICY["_exclude_categories"]:
        return False
    severity = (finding.get("severity") or "info").lower()
    return severity in POLICY["_blocking_severities"]

def is_human_judgment_finding(finding):
    """A below-bar finding that still defers to a human."""
    cat = (finding.get("category") or "").lower()
    if cat in POLICY["_exclude_categories"]:
        return False
    return (finding.get("severity") or "").lower() in POLICY["_human_judgment_severities"]

def is_actionable_nit(finding):
    severity = (finding.get("severity") or "info").lower()
    return severity in ("low", "info") and bool(finding.get("actionable"))

def blocking_count(result):
    return sum(1 for finding in (result.get("findings") or []) if is_blocking(finding))

def human_judgment_findings(result):
    """Non-excluded findings at a human-judgment severity."""
    return [f for f in (result.get("findings") or []) if is_human_judgment_finding(f)]

def human_judgment_needed(result):
    """True when below-bar findings must yield comment instead of approve."""
    return bool(human_judgment_findings(result))

def checks(result):
    return [c for c in (result.get("checks") or []) if isinstance(c, dict)]

def checks_with_status(result, status):
    return [c for c in checks(result) if c.get("status") == status]

def failed_checks(result):
    return checks_with_status(result, "fail")

def needs_human(result):
    pa = result.get("product_ask") if isinstance(result.get("product_ask"), dict) else {}
    if os.environ.get("REVIEW_FORCE_PROTECTED_PATH"):
        return True
    if checks_with_status(result, "could-not-verify"):
        return True
    if errored_adapters(result):
        return True
    if "needs_human" in pa:
        if pa.get("needs_human"):
            return True
    elif pa.get("status") == "mismatch-unjustified":
        # Default true when the field is absent; honor explicit false.
        return True
    return any((f.get("category") or "").lower() == "protected-path" for f in (result.get("findings") or []))

def approve_refuse_reason(result):
    """Why approve is refused on the clean-findings path: risk, confidence, or None."""
    if rated_level(result, "risk", "low") in POLICY["_risk_refuse"]:
        return "risk"
    if rated_level(result, "confidence", "high") in POLICY["_confidence_refuse"]:
        return "confidence"
    return None

def producers_block(result):
    """Self-contained producers object on the review result (schema v3)."""
    raw = result.get("producers") if isinstance(result, dict) else None
    return raw if isinstance(raw, dict) else None

def errored_adapters(result):
    """Adapters that reported status=error, as "<Label> (<reason>)" notes."""
    producers = producers_block(result)
    notes = []
    for item in (producers or {}).get("adapters") or []:
        if isinstance(item, dict) and str(item.get("status") or "").strip().lower() == "error":
            name = result_label(item.get("id") or "adapter")
            notes.append(f"{name} ({adapter_reason(item) or 'adapter error'})")
    return notes

def partial_adapters(result):
    """Adapters that ran but did not review everything (reason
    incomplete-review), as "<Label> (<reason>)" notes."""
    notes = []
    for item in (producers_block(result) or {}).get("adapters") or []:
        if (isinstance(item, dict) and str(item.get("status") or "").strip().lower() == "ok"
                and item.get("reason") == "incomplete-review"):
            notes.append(f"{result_label(item.get('id') or 'adapter')} ({adapter_reason(item)})")
    return notes

def add_limit(inspected, note):
    notes = list(inspected.get("could_not_verify") or [])
    if note not in notes:
        notes.append(note)
    inspected["could_not_verify"] = notes

def ran_producer_ids(producers):
    """Ids that count as having run: dispatched LLM rows + adapter ids.

    A skipped adapter did not run, so its ledger must not certify checks; only
    an adapter that actually ran (ok/none/error) counts."""
    ran = []
    for item in (producers or {}).get("dispatched") or []:
        if isinstance(item, str) and item and item not in ran:
            ran.append(item)
    for item in (producers or {}).get("adapters") or []:
        if isinstance(item, dict):
            aid = item.get("id")
            if isinstance(item.get("status"), str) and item["status"].strip().lower() == "skipped":
                continue
            if isinstance(aid, str) and aid and aid not in ran:
                ran.append(aid)
        elif isinstance(item, str) and item and item not in ran:
            ran.append(item)
    return ran

def check_producer_ids(producers):
    """Check-output producer ids that ran, in dispatch then adapter order."""
    order = []
    for item in (producers or {}).get("dispatched") or []:
        if isinstance(item, str) and item and dimension_type(item) == "check" and item not in order:
            order.append(item)
    for entry in (producers or {}).get("adapters") or []:
        name = entry.get("id") if isinstance(entry, dict) else entry
        if isinstance(name, str) and name and dimension_type(name) == "check" and name not in order:
            order.append(name)
    return order

def producer_checks(name, review_checks):
    """Rows owned by one check producer: its declared sub-ids or its legacy self-id."""
    mine = []
    for check in review_checks:
        check_id = check.get("id") if isinstance(check, dict) else None
        if check_id == name or check_owner(check_id) == name:
            mine.append(check)
    return mine

def reconcile_readiness_checks(result, producers, ran_ids, inspected):
    """Flatten, backfill, order, and gate readiness rows for 1..N-check producers.

    Ledger accounting stays per producer: dispatch, retry and gating keys are
    producer ids. Only the rendered/gated rows multiply. A row is floored to
    could-not-verify when its producer did not run or when a producer never
    returned a declared check. A row whose id no producer declares is dropped
    and recorded, so an unknown id never becomes an extra rendered row."""
    rows = checks(result)
    producers_order = check_producer_ids(producers)
    registry_loaded = bool(DIMENSION_REGISTRY)
    legacy = legacy_single_check_mode()

    def declares_subchecks(name):
        """True when a producer declares its own sub-check ids, not one implicit check."""
        declared = declared_check_ids(name)
        return bool(declared) and declared != [name]

    # A producer that declares sub-checks must return those sub-checks; its
    # producer id is never one of them, so a producer-id row is always an
    # incomplete current result. The rejection set comes from the registry
    # declaration, never from the dispatch ledger: a producer that was skipped
    # or never dispatched can still ship an aggregate row, and it must not reach
    # the Checks table either. Only a host-opted legacy replay still accepts that
    # row, and the choice comes from the environment, never from a missing,
    # empty or inconsistent model-authored ledger.
    reject_self_id = set()
    if not legacy:
        for name in DIMENSION_REGISTRY:
            if dimension_type(name) == "check" and declares_subchecks(name):
                reject_self_id.add(name)

    kept = []
    positions = {}
    rejected_aggregate = {}
    for row in rows:
        check_id = row.get("id")
        if not isinstance(check_id, str) or not check_id:
            continue
        if check_id in positions:
            first = kept[positions[check_id]]
            if first.get("status") == row.get("status"):
                add_limit(
                    inspected,
                    f"Dropped a duplicate readiness check row for {diagnostic_check_id(check_id)}.",
                )
                continue
            # Two rows for one check disagree. Neither order can be trusted,
            # so the check is floored to could-not-verify. A lone failing row
            # is not a duplicate and still gates as fail.
            first["status"] = "could-not-verify"
            first["summary"] = (
                f"Conflicting duplicate readiness check rows for {diagnostic_check_id(check_id)}; "
                "the check could not be verified."
            )
            # Neither row's proof can be trusted once the statuses disagree, so
            # a retained details block would publish one run's conclusion under
            # the conflict notice. Keep details only for an agreeing duplicate.
            first.pop("details", None)
            add_limit(
                inspected,
                f"Conflicting duplicate statuses for {diagnostic_check_id(check_id)} were "
                "floored to could-not-verify.",
            )
            continue
        if check_id in reject_self_id:
            add_limit(
                inspected,
                f"Dropped a readiness row {diagnostic_check_id(check_id)} that used a producer "
                "id instead of one of its declared sub-check ids.",
            )
            rejected_aggregate.setdefault(check_id, row)
            continue
        if registry_loaded and check_owner(check_id) is None:
            add_limit(
                inspected,
                f"Dropped a readiness row with undeclared check id {diagnostic_check_id(check_id)}.",
            )
            continue
        positions[check_id] = len(kept)
        kept.append(row)

    # A rejected aggregate row is often the only record a producer that never
    # ran leaves behind. Keep those producers in the row ordering and backfill
    # their declared checks as could-not-verify, so the verdict still needs a
    # human instead of silently losing the producer's one row.
    row_order = list(producers_order)
    for name in rejected_aggregate:
        if name not in row_order:
            row_order.append(name)
    # A producer whose rows survived gets its own sort slot even when it never
    # dispatched (a skipped multi-check producer still ships the rows the
    # normalizer wrote). Without this they share the tail index and two skipped
    # producers' rows interleave. Registry order keeps it deterministic.
    retained_owners = {check_owner(row.get("id")) for row in kept}
    for name in DIMENSION_REGISTRY:
        if name in retained_owners and name not in row_order:
            row_order.append(name)
    for name in row_order:
        declared = declared_check_ids(name)
        if not declared:
            continue
        mine_ids = {row.get("id") for row in producer_checks(name, kept)}
        if legacy and mine_ids == {name} and declared != [name]:
            # Host-opted legacy replay: a result produced before this producer
            # declared sub-checks still gates as its single producer-id row.
            continue
        aggregate = rejected_aggregate.get(name)
        aggregate_summary = None
        if aggregate is not None:
            reason = aggregate.get("summary")
            reason = reason.strip() if isinstance(reason, str) and reason.strip() else "no summary"
            aggregate_summary = (
                f"{dimension_label(name)} reported one aggregate row instead of this check: {reason}"
            )
        for check_id in declared:
            if check_id in mine_ids:
                continue
            summary = aggregate_summary or (
                f"The producer did not return this check (expected '{check_id}')."
            )
            kept.append({"id": check_id, "status": "could-not-verify", "summary": summary})
            add_limit(inspected, f"{dimension_label(check_id)}: {summary}")

    for name in producers_order:
        declared = set(declared_check_ids(name))
        for check_id in emitted_check_ids(producers, name):
            if check_id not in declared:
                add_limit(
                    inspected,
                    f"result.producers.check_ids records {diagnostic_check_id(check_id)} for "
                    f"{diagnostic_check_id(name)}, which is not one of its declared checks.",
                )

    # Sub-checks count as run only through the ledger of a producer that ran:
    # the ids that producer recorded in check_ids, limited to the ids its
    # registry row declares. A legacy single-check producer (id == producer
    # id) is covered by ran_ids itself.
    ran_check_ids = set()
    for name in producers_order:
        if name not in ran_ids:
            continue
        declared = set(declared_check_ids(name))
        for check_id in emitted_check_ids(producers, name):
            if check_id in declared:
                ran_check_ids.add(check_id)

    for row in kept:
        check_id = row.get("id")
        # A declared sub-check counts as run only through the ledger of its
        # owner that ran. The direct dispatch shortcut is for a producer that
        # answers with its own id (the implicit single check), so a sub-check
        # id smuggled into dispatched/adapters cannot impersonate its owner.
        declared_subcheck = registry_loaded and check_id in CHECK_REGISTRY
        if check_id in ran_check_ids or (check_id in ran_ids and not declared_subcheck):
            continue
        prior = str(row.get("status") or "missing")
        owner = check_owner(check_id)
        if owner is None:
            row["status"] = "could-not-verify"
            row.pop("details", None)
            row["summary"] = (
                f"Check id {diagnostic_check_id(check_id)} is not declared by any check producer in "
                f"dimensions.json, so the reported status ({prior}) is not a completed check."
            )
            add_limit(
                inspected,
                f"Undeclared readiness check id {diagnostic_check_id(check_id)} was floored to could-not-verify.",
            )
            continue
        if row.get("status") == "could-not-verify":
            continue
        row["status"] = "could-not-verify"
        # The row did not run, so its details are not evidence for anything; a
        # retained detail would present proof under a check that never executed.
        row.pop("details", None)
        if owner in ran_ids:
            # The owner ran but its ledger omits this declared check: report the
            # missing record, not a producer that the Producers table shows ran.
            row["summary"] = (
                f"'{owner}' ran, but result.producers.check_ids does not record "
                f"'{check_id}' ({prior}) among its returned checks."
            )
        else:
            row["summary"] = (
                f"result.producers does not record '{owner}' as running, "
                f"so '{check_id}' ({prior}) is not a completed check."
            )

    def sort_key(item):
        index, row = item
        owner = check_owner(row.get("id"))
        producer_index = row_order.index(owner) if owner in row_order else len(row_order)
        declared = declared_check_ids(owner)
        try:
            declared_index = declared.index(row.get("id"))
        except ValueError:
            declared_index = len(declared)
        return (producer_index, declared_index, index)

    kept = [row for _, row in sorted(enumerate(kept), key=sort_key)]

    # Image-evidence limits stay on the retained rows' `details` and are
    # rendered once, in the Checks table. Copying them into
    # inspected.could_not_verify duplicated every line between the check row
    # and the "Could not verify" list, so it is deliberately not done here.

    if kept or "checks" in result:
        result["checks"] = kept

def reconcile_producers(result):
    """Validate result.producers and demote checks that did not run.

    Sticky Ran/Result/audit read result.producers only. There is no side
    ledger or inspected.producers corroboration path."""
    inspected = dict(result.get("inspected") or {})
    # Drop legacy inspected.producers if an older agent still emitted it.
    inspected.pop("producers", None)
    producers = producers_block(result)
    if producers is None:
        add_limit(inspected, "No producers object on the review result, so Ran/Result/audit cannot be rendered from a self-contained record.")
        result["inspected"] = inspected
        return result

    problem = challenger_problem(challenger_record(producers), result.get("findings") or [])
    if problem:
        add_limit(inspected, problem)

    ch = challenger_record(producers)
    removed_n = ch.get("removed")
    audit = ch.get("removed_findings") if isinstance(ch.get("removed_findings"), list) else None
    if isinstance(removed_n, (int, float)) and not isinstance(removed_n, bool) and audit is not None:
        if int(removed_n) != len(audit):
            add_limit(
                inspected,
                f"Challenger removed count ({int(removed_n)}) does not match "
                f"removed_findings length ({len(audit)}).",
            )

    ran_ids = set(ran_producer_ids(producers))
    reconcile_readiness_checks(result, producers, ran_ids, inspected)
    if inspected:
        result["inspected"] = inspected
    elif "inspected" in result:
        result["inspected"] = inspected
    return result

def protected_prefixes():
    """None means unconfigured (do not police); [] means enforcement is off."""
    raw = os.environ.get("REVIEW_PROTECTED_PATHS")
    if raw is None:
        return None
    return [entry.strip() for entry in raw.split(",") if entry.strip()]

def changed_paths():
    raw = os.environ.get("REVIEW_CHANGED_FILES") or ""
    path = os.environ.get("REVIEW_CHANGED_FILES_FILE") or ""
    if path and os.path.isfile(path):
        try:
            with open(path, encoding="utf-8") as fh:
                raw = fh.read()
        except OSError:
            pass
    return [line.strip() for line in raw.splitlines() if line.strip()]

def normalize_protected_findings(result):
    """Protected-path findings are a human gate, not author work.

    Two corrections: a finding naming a path that is not in
    REVIEW_PROTECTED_PATHS is unsupported by the policy the host enforces, and
    is dropped. A supported one stays, but routes to human judgment rather
    than request-changes — the remediation is a human decision, so there is
    nothing for the author (or the fix agent) to do."""
    findings = result.get("findings") or []
    protected = [f for f in findings if (f.get("category") or "").lower() == "protected-path"]
    if not protected:
        return result

    prefixes = protected_prefixes()
    files = changed_paths()
    if prefixes is None or not files:
        return result  # cannot adjudicate — leave the agent's finding as written

    matches = [f for f in files if any(f == p or f.startswith(p) for p in prefixes)]
    inspected = dict(result.get("inspected") or {})
    if not matches:
        result["findings"] = [f for f in findings if (f.get("category") or "").lower() != "protected-path"]
        if not result["findings"]:
            del result["findings"]
        add_limit(inspected, f"Dropped {len(protected)} protected-path finding(s): no changed file matches REVIEW_PROTECTED_PATHS.")
        result["inspected"] = inspected
        return result

    append_todo(result, protected_path_todo(", ".join(sorted(matches))))
    return result

def unverified_producers(result):
    """Everything this run could not establish, by whatever shape reported it.

    A readiness check that could not be verified is a producer that did not
    establish its result. An errored adapter is also incomplete."""
    names = []
    for check in checks_with_status(result, "could-not-verify"):
        names.append(result_label(check.get("id") or "readiness check"))
    names.extend(errored_adapters(result))
    names.extend(partial_adapters(result))
    producers = producers_block(result)
    if producers is not None and challenger_problem(challenger_record(producers), result.get("findings") or []):
        names.append("challenger (its skip state contradicts the reported findings)")
    return names

def cap_confidence(result):
    """Host completeness re-cap: may lower confidence only (never raises risk)."""
    missing = unverified_producers(result)
    if not missing:
        return result
    confidence = result.get("confidence") if isinstance(result.get("confidence"), dict) else {}
    if (confidence.get("level") or "high").lower() != "high":
        return result
    floor = ((POLICY.get("confidence_cap") or {}).get("incomplete_review") or "medium").lower()
    why = (confidence.get("why") or "").strip()
    listed = ", ".join(sorted(set(missing)))
    limit = f"This run could not establish: {listed}. Patch-review completeness is therefore partial."
    result["confidence"] = {"level": floor, "why": (why + " " + limit).strip()}
    return result

PROTECTED_PATH_TODO_PREFIX = "A human must approve this protected-path change:"

def protected_path_todo(listed):
    return f"{PROTECTED_PATH_TODO_PREFIX} {listed}"

# Sticky ## TODO category ids. Only judgement is rendered; the renderer drops
# the rest by category because their content is already visible above.
TODO_CATEGORY_IDS = frozenset({"findings", "checks", "judgement", "nits"})

def infer_todo_category(text, result):
    """Best-effort category for legacy plain-string todo bullets.

    The renderer keeps only judgement, so a string that restates a finding or
    a check is classified here and then dropped with the rest of its bucket.
    Text that matches neither is kept as Judgement so a human action is not
    lost."""
    if "protected-path" in text.lower():
        return "judgement"
    for check in failed_checks(result):
        summary = (check.get("summary") or "").strip()
        if summary and (text == summary or summary in text):
            return "checks"
    # Blocking matches win over nits so finding order cannot misfile a
    # blocker-related string under Nits.
    nit_match = False
    for finding in (result.get("findings") or []):
        desc = (finding.get("description") or "").strip()
        if is_blocking(finding) or is_human_judgment_finding(finding):
            rem = (finding.get("remediation") or "").strip()
            if (rem and rem in text) or (desc and desc in text):
                return "findings"
        if is_actionable_nit(finding) and desc and (desc in text or text in desc):
            nit_match = True
    if nit_match:
        return "nits"
    # Anything that restates neither a finding nor a check is a human action.
    # It must stay Judgement: classifying it as Findings would silently drop
    # the instruction from the rendered TODO.
    return "judgement"

def normalize_todo_item(item, result):
    if isinstance(item, str):
        text = item.strip()
    elif isinstance(item, dict):
        text = (item.get("text") or "").strip()
    else:
        return None
    if not text:
        return None
    if isinstance(item, dict):
        category = (item.get("category") or "").lower()
        if category in TODO_CATEGORY_IDS:
            return {"category": category, "text": text}
    return {"category": infer_todo_category(text, result), "text": text}

def todo_items(result):
    items = []
    for raw in (result.get("todo") or []):
        item = normalize_todo_item(raw, result)
        if item:
            items.append(item)
    return items

def append_todo(result, item, category="judgement"):
    if isinstance(item, str):
        candidate = {"category": category, "text": item.strip()}
    elif isinstance(item, dict):
        candidate = item
    else:
        return
    normalized = normalize_todo_item(candidate, result)
    if not normalized:
        return
    todos = todo_items(result)
    for t in todos:
        if t["text"] != normalized["text"]:
            continue
        # Host-owned Judgement (protected-path) wins over an agent Findings
        # classification of the same text — do not leave it under Findings.
        if normalized["category"] == "judgement" and t["category"] != "judgement":
            t["category"] = "judgement"
        break
    else:
        todos.append(normalized)
    result["todo"] = todos

def apply_readiness_todos(result):
    """Judgement TODOs for reconciled could-not-verify readiness checks.

    Backfilled (declared but unreturned), deduplicated and run-accounting
    demoted rows only exist after reconciliation, so these TODOs must be built
    here rather than in normalize: otherwise a comment verdict driven by
    could-not-verify rows would ship without a TODO telling the author which
    checks need manual verification (and a conflicting duplicate would keep a
    stale failure under Checks). Failed checks are already visible in the
    Checks table, so they are not restated here."""
    unverified = [c for c in (result.get("checks") or [])
                  if isinstance(c, dict) and c.get("status") == "could-not-verify"]
    labels = [dimension_label(c.get("id") or "") or c.get("id") or "check"
              for c in unverified]
    for check, label in zip(unverified, labels):
        # Two checks may share a label (the validator only requires it to be
        # non-empty), and the judgement dedupe keeps the first bullet per text.
        # Name the id on a colliding label so no check loses its manual task.
        name = f"{label} ({check.get('id') or label})" if labels.count(label) > 1 else label
        # Do not embed the check summary: the Checks table already shows it,
        # and render_todo_section would strip a restated summary from the
        # Judgement bullet, leaving only "Verify … by hand".
        append_todo(result, {
            "category": "judgement",
            "text": f"Verify {name} by hand.",
        })
    return result

def apply_host_todos(result):
    """Host-owned todos that the agent cannot know (protected-path gate)."""
    forced = (os.environ.get("REVIEW_FORCE_PROTECTED_PATH") or "").strip()
    if forced:
        append_todo(result, protected_path_todo(forced))
    return result

CARRY_FAILED_NOTE = "Open findings from earlier reviews (they could not be added to this review)"


def carry_failed(result):
    """True when earlier open findings could not be added to this review."""
    return CARRY_FAILED_NOTE in ((result.get("inspected") or {}).get("could_not_verify") or [])


def compute_action(result):
    existing = result.get("action")
    if existing == "failure":
        return "failure", "agent-failure"
    # Host gate, whatever the policy: without the open earlier findings
    # (fail_closed_without_carry) the verdict cannot approve.
    carry_blocked = carry_failed(result)
    findings = result.get("findings") or []
    if any((f.get("category") or "") == "approach-rejected" for f in findings):
        return "reject", "approach-rejected"
    if blocking_count(result):
        return "request-changes", "blocking-findings"
    if failed_checks(result):
        return "request-changes", "check-fail"
    if human_judgment_needed(result):
        return "comment", "human-judgment-findings"
    refuse = approve_refuse_reason(result)
    if refuse == "risk":
        return "comment", "risk-blocks-approve"
    if refuse == "confidence":
        return "comment", "low-confidence"
    if needs_human(result):
        return "comment", "needs-human"
    if carry_blocked:
        return "comment", "carry-failed"
    return "approve", "no-blocking-findings"

def decision_blockers(result):
    """Every applicable blocker, in compute_action order, not just the first.

    compute_action returns the first match; the result keeps the full list so a
    later analysis can tell a risk refusal from a confidence refusal even when a
    finding also blocked the head. The verdict itself is unchanged."""
    if result.get("action") == "failure":
        return ["agent-failure"]
    blockers = []
    if any((f.get("category") or "") == "approach-rejected" for f in (result.get("findings") or [])):
        blockers.append("approach-rejected")
    if blocking_count(result):
        blockers.append("blocking-findings")
    if failed_checks(result):
        blockers.append("check-fail")
    if human_judgment_needed(result):
        blockers.append("human-judgment-findings")
    if rated_level(result, "risk", "low") in POLICY["_risk_refuse"]:
        blockers.append("risk-blocks-approve")
    if rated_level(result, "confidence", "high") in POLICY["_confidence_refuse"]:
        blockers.append("low-confidence")
    if needs_human(result):
        blockers.append("needs-human")
    if carry_failed(result):
        blockers.append("carry-failed")
    return blockers or ["no-blocking-findings"]

def compute_product_ask_overall(result):
    """Overwrite top-level product_ask.status from per-issue statuses when issues[] is present."""
    pa = result.get("product_ask")
    if not isinstance(pa, dict):
        return result
    issues = pa.get("issues")
    if not isinstance(issues, list) or not issues:
        return result
    rank = {"mismatch-unjustified": 3, "mismatch-justified": 2, "aligned": 1, "none": 0}
    best = 0
    any_human = False
    any_justified = False
    for issue in issues:
        s = issue.get("status") or "none"
        best = max(best, rank.get(s, 0))
        if issue.get("needs_human"):
            any_human = True
        if issue.get("justified_in_description"):
            any_justified = True
    reverse = {v: k for k, v in rank.items()}
    pa["status"] = reverse.get(best, "none")
    if any_human:
        pa["needs_human"] = True
    if any_justified:
        pa["justified_in_description"] = True
    return result


def apply_product_ask(result):
    """Floor confidence for unjustified Jira-vs-description mismatch. Never bump risk."""
    pa = result.get("product_ask")
    if not isinstance(pa, dict) or (pa.get("status") or "none") != "mismatch-unjustified":
        return result
    conf_rank = {"high": 0, "medium": 1, "low": 2}
    rules = (POLICY.get("product_ask") or {}).get("mismatch_unjustified") or {}
    # Stamp policy so needs_human() can honor an explicit false.
    pa["needs_human"] = bool(rules.get("needs_human", True))
    pa["justified_in_description"] = False
    floor = (rules.get("confidence_floor") or "low").lower()
    rated = result.get("confidence") if isinstance(result.get("confidence"), dict) else {}
    cur = (rated.get("level") or "high").lower()
    why = "The unresolved Jira mismatch requires human judgment before approval."
    reasons = [rated.get("why", "").strip(), why]
    if conf_rank.get(floor, 0) > conf_rank.get(cur, 0):
        cur = floor
    result["confidence"] = {"level": cur, "why": " ".join(r for r in reasons if r)}
    return result


def augment_inspected(result):
    """Record readiness limits for audit."""
    inspected = dict(result.get("inspected") or {})
    could_not_verify = list(inspected.get("could_not_verify") or [])
    for check in checks_with_status(result, "could-not-verify"):
        note = (
            f"{result_label(check.get('id') or 'readiness check')}: "
            f"{check.get('summary') or 'could not be verified'}"
        )
        if note not in could_not_verify:
            could_not_verify.append(note)
    for note in errored_adapters(result) + partial_adapters(result):
        if note not in could_not_verify:
            could_not_verify.append(note)
    if could_not_verify:
        inspected["could_not_verify"] = could_not_verify
    if inspected:
        result["inspected"] = inspected
    return result

def group_findings(findings):
    grouped = {s: [] for s in SEVERITY_ORDER}
    for f in findings:
        grouped.setdefault(f.get("severity") or "info", []).append(f)
    return [(s, grouped[s]) for s in SEVERITY_ORDER if grouped.get(s)]

def suppress_mentions(text):
    """Keep agent prose from turning @words into GitHub mentions/links."""
    return re.sub(r"@(?=[A-Za-z0-9-])", "@\u200b", text or "")

def escape_link_syntax(text):
    """Escape backslashes and brackets so Markdown renders them literally."""
    return text.replace("\\", "\\\\").replace("[", "\\[").replace("]", "\\]")

def repo_relative_path(path):
    """Diff-anchor path: repo-relative, no leading slash or ./ prefix.

    .lstrip("./") would eat the dot in .github/x.yml, so strip explicitly.
    """
    p = (path or "").strip()
    while p.startswith("./"):
        p = p[2:]
    return p.lstrip("/")

def render_location(result, finding, server_url):
    path = (finding.get("file") or "").strip()
    line = finding.get("line")
    label = f"{path}:{line}" if line else path
    # Finding file labels are untrusted; escape HTML (and backticks when the
    # label is shown in a code span) so they cannot break sticky <details>.
    safe_display = code_span_text(label)
    repo = (result.get("repo") or os.environ.get("GITHUB_REPOSITORY") or "").strip("/")
    sha = (result.get("head_sha") or "").strip()
    pr_number = str(result.get("pr_number") or os.environ.get("PR_NUMBER") or "").strip()
    if not path or path.lower() == "n/a" or not repo:
        return f"`{safe_display}`"
    link_label = escape_link_syntax(safe_display)
    # Only an ASCII line number can form a GitHub line anchor.
    line_suffix = str(line).strip() if line else ""
    if not re.fullmatch(r"[0-9]+", line_suffix):
        line_suffix = ""
    if pr_number:
        # PR-scoped diff anchor — the destination inline review comments use.
        # A commit-pinned /blob/ URL is not the PR diff: when the head commit
        # is not on a branch in this repo (fork PR head, force-push), GitHub
        # warns "This commit does not belong to any branch..." and the reader
        # leaves the review flow. `diff-` is the SHA256 of the repo-relative
        # path; R is the post-image (right) side. Files that are not part of
        # the PR diff have no anchor, so GitHub lands at the top of the diff.
        anchor = "diff-" + hashlib.sha256(
            repo_relative_path(path).encode("utf-8")
        ).hexdigest()
        target = f"{server_url.rstrip('/')}/{repo}/pull/{pr_number}/changes#{anchor}"
        if line_suffix:
            target += f"R{line_suffix}"
    elif sha:
        # No PR context: keep the commit-pinned file view.
        target = (
            f"{server_url.rstrip('/')}/{repo}/blob/{sha}/"
            f"{quote(repo_relative_path(path), safe='/')}"
        )
        if line_suffix:
            target += f"#L{line_suffix}"
    else:
        return f"`{safe_display}`"
    return f"[{link_label}]({target})"

def clean(text):
    # Normalize every line ending to LF first: GitHub treats a bare CR as a
    # line ending, so a value that reaches a renderer before flattening could
    # otherwise start a new Markdown block.
    return suppress_mentions(
        str(text or "").replace("\r\n", "\n").replace("\r", "\n").strip()
    )

def render_remediation(text):
    """A one-line remediation stays inline; a patch snippet gets a fenced block.

    CodeRabbit's suggestions[] are code, so flattening them to one bullet makes
    them unreadable. List continuation needs four-space indentation, and the
    fence is padded past any backticks inside the snippet.
    """
    body = clean(text)
    if not body:
        return []
    if "\n" not in body:
        # producer_inline() turns <br> into a newline, so this is not
        # necessarily one line: indent it like any other continuation.
        return _bullet_with_body(
            "  - Remediation:", producer_inline(body).split("\n"), "    ")
    fence = _fence_for(body)
    out = ["  - Remediation:", "", f"    {fence}"]
    out += [f"    {line}" if line.strip() else "" for line in body.split("\n")]
    out += [f"    {fence}", ""]
    return out

def table_cell(text):
    """One markdown table cell. Pipes and newlines would break the row; a raw
    `<` would let a cell close the surrounding `<details>` block."""
    return clean(text).replace("|", "\\|").replace("\n", " ").replace("<", "&lt;")

def inline_text(text):
    """Untrusted single-line field for Markdown outside tables.

    Used for labels, the change summary and TODO text; finding bodies go
    through producer_markdown_lines() so their HTML whitelist and newlines
    survive. clean() normalizes line endings and strips @mentions. HTML is
    neutralized so a field cannot close the host <details> block; newlines
    are flattened so a value cannot inject headings or extra list items.
    """
    return clean(text).replace("\n", " ").replace("<", "&lt;")

def markdown_prose(text):
    """Agent/Jira-echoed prose that may keep newlines and Markdown styling.

    Strips HTML comments (concealment) before clean()/mention suppression so
    values like `@<!-- conceal -->org/team` cannot reassemble into a live
    mention. Escapes raw `<` (no HTML expected) and keeps newlines so
    multi-line Markdown remains readable. Unlike inline_text(), does not
    flatten newlines.
    """
    stripped = re.sub(r"<!--.*?-->", "", str(text or ""), flags=re.S)
    return clean(stripped).replace("<", "&lt;")

def prose_bullet_lines(items):
    """Render prose array items as Markdown bullets with indented continuations."""
    lines = []
    for item in items:
        body = markdown_prose(item)
        if not body:
            continue
        first, *rest = body.split("\n")
        lines.append(f"- {first}")
        lines.extend(f"  {cont}" if cont.strip() else "" for cont in rest)
    return lines

# --- Producer Markdown/HTML rendering for finding bodies -------------------
# Finding text comes from producers (CodeRabbit) and is untrusted: a PR diff
# can steer it. It may carry a small, known subset of HTML - CodeRabbit wraps
# its step-by-step narratives in <details><summary> blocks. Convert that
# subset to host-authored Markdown/HTML so the sticky reads correctly, escape
# everything else, and keep newlines so block Markdown (lists, fences) still
# works. The host - never the field - decides which tags exist, so a field
# cannot close a host block or add a comment-level section, though a producer
# line can still render as a heading inside its own list item.

_HTML_TAG_RE = re.compile(r"<(/)?([A-Za-z][A-Za-z0-9]*)((?:\s[^<>]*)?)/?>", re.S)
_HTML_COMMENT_RE = re.compile(r"<!--.*?-->", re.S)
_CODE_SPAN_RE = re.compile(r"(`+)(.+?)\1", re.S)
_PLAIN_TAG_RE = re.compile(r"<[^<>]*>")
_DETAILS_TOKEN_RE = re.compile(r"<details(?:\s[^<>]*)?>", re.I)
_PRE_TOKEN_RE = re.compile(r"<pre(?:\s[^<>]*)?>", re.I)
_DETAILS_CLOSE_RE = re.compile(r"</details\s*>", re.I)
_PRE_CLOSE_RE = re.compile(r"</pre\s*>", re.I)
_SUMMARY_RE = re.compile(r"\s*<summary(?:\s[^<>]*)?>(.*?)</summary\s*>", re.I | re.S)
# Paired inline tags only: an unpaired <code>/<b> must not leave a stray
# backtick or ** in the output, so unmatched tags are escaped below.
_INLINE_PAIR_RE = re.compile(
    r"<(b|strong|i|em|code)(?:\s[^<>]*)?>(.*?)</\1\s*>", re.I | re.S)

def _escape_angle(text):
    return text.replace("<", "&lt;")

_MAX_INLINE_DEPTH = 4

def _paired_inline(text, depth=0):
    """Convert matched <b>/<strong>/<i>/<em>/<code> pairs to Markdown.

    Nested pairs (CodeRabbit writes <b><code>x</code></b>) convert inner-first
    up to a small depth; deeper nesting is escaped instead of recursed so a
    hostile field cannot exhaust the stack."""
    def repl(match):
        name, inner = match.group(1).lower(), match.group(2)
        if name == "code":
            # A code span cannot hold backticks; replace them, and keep the
            # one sequence line-oriented consumers count on escaped.
            return "`" + _protect_code_span(inner.replace("`", "'")) + "`"
        if depth >= _MAX_INLINE_DEPTH:
            return _escape_angle(match.group(0))
        marker = "**" if name in ("b", "strong") else "_"
        return marker + _escape_angle(_paired_inline(inner, depth + 1)) + marker
    return _INLINE_PAIR_RE.sub(repl, text)

def _inline_segment(text):
    """Escape one run of text: <br> becomes a newline, every other tag shows as
    text. Emphasis and code are converted only as matched pairs
    (_paired_inline), so a lone tag cannot leave stray Markdown markers."""
    out, pos = [], 0
    for match in _HTML_TAG_RE.finditer(text):
        out.append(_escape_angle(text[pos:match.start()]))
        is_br = not match.group(1) and match.group(2).lower() == "br"
        out.append("\n" if is_br else _escape_angle(match.group(0)))
        pos = match.end()
    out.append(_escape_angle(text[pos:]))
    return "".join(out)

def _protect_code_span(span):
    """A code span renders literally, so keep it verbatim - except for the
    closing tag: line-oriented consumers look for a </details> to decide the
    review block is present, and a quoted one would satisfy that check. The
    opening <details> is safe to keep (blocks are located outside code spans)."""
    return re.sub(r"(?i)<(?=/details)", "&lt;", span)

def producer_inline(text):
    """Untrusted prose for one Markdown block.

    Code spans stay verbatim (no HTML parsing happens inside them), a small
    HTML whitelist becomes Markdown, and every other tag is escaped so it shows
    as text. <br> becomes a newline."""
    out, pos = [], 0
    for match in _CODE_SPAN_RE.finditer(text):
        out.append(_inline_segment(_paired_inline(text[pos:match.start()])))
        out.append(_protect_code_span(match.group(0)))
        pos = match.end()
    out.append(_inline_segment(_paired_inline(text[pos:])))
    return "".join(out)

def _fence_for(body):
    """A fence longer than any backtick run in body."""
    longest = max((len(m) for m in re.findall(r"`+", body)), default=0)
    return "`" * max(3, longest + 1)

def _fenced_block(content):
    """A <pre> body as a fenced code block; the fence clears its backticks."""
    body = content.strip("\n")
    fence = _fence_for(body)
    return ["", fence] + body.split("\n") + [fence, ""]

def _trim_blank_lines(lines):
    """Drop leading and trailing blank lines in place; inner ones are kept."""
    while lines and not lines[0].strip():
        lines.pop(0)
    while lines and not lines[-1].strip():
        lines.pop()
    return lines

def _strip_html_comments(text):
    """Remove HTML comments (concealment, marker forgery) outside code spans."""
    out, pos = [], 0
    for match in _CODE_SPAN_RE.finditer(text):
        out.append(_HTML_COMMENT_RE.sub("", text[pos:match.start()]))
        out.append(match.group(0))
        pos = match.end()
    out.append(_HTML_COMMENT_RE.sub("", text[pos:]))
    return "".join(out)

def _plain_summary(text):
    """Summary text for a host <summary>: one line, tags removed, < escaped."""
    stripped = _PLAIN_TAG_RE.sub("", _HTML_COMMENT_RE.sub("", str(text or "")))
    return " ".join(stripped.replace("<", "&lt;").split()) or "Details"

def _code_span_ranges(text):
    return [(m.start(), m.end()) for m in _CODE_SPAN_RE.finditer(text)]

def _outside_code(regex, text, pos, spans):
    """First match of regex from pos that does not start inside a code span."""
    for match in regex.finditer(text, pos):
        if not any(start <= match.start() < end for start, end in spans):
            return match
    return None

def _split_producer_blocks(text):
    """Split text into ("text"|"details"|"pre", payload) on block-level HTML.

    A <details>/<pre> written inside a backtick span is prose the producer is
    quoting, not a block, so code spans are skipped when locating openers and
    closers."""
    spans = _code_span_ranges(text)
    out, pos = [], 0
    while True:
        details = _outside_code(_DETAILS_TOKEN_RE, text, pos, spans)
        pre = _outside_code(_PRE_TOKEN_RE, text, pos, spans)
        if details is None and pre is None:
            break
        if pre is None or (details is not None and details.start() < pre.start()):
            match, close_re, kind = details, _DETAILS_CLOSE_RE, "details"
        else:
            match, close_re, kind = pre, _PRE_CLOSE_RE, "pre"
        if match.start() > pos:
            out.append(("text", text[pos:match.start()]))
        close = _outside_code(close_re, text, match.end(), spans)
        end = close.start() if close else len(text)
        # An unclosed block runs to the end of the field; the host still emits
        # its own closing tag, so the block cannot swallow later sections.
        out.append((kind, text[match.end():end]))
        pos = close.end() if close else len(text)
    if pos < len(text):
        out.append(("text", text[pos:]))
    return out

def producer_markdown_lines(text):
    """Untrusted finding prose as safe Markdown lines, newlines preserved.

    Unknown or hostile HTML stays escaped text; <details> becomes a host-written
    collapsible (attributes dropped, never nested) and <pre> a fenced block.
    HTML comments are stripped so they cannot conceal text or forge host
    markers."""
    body = _strip_html_comments(str(text or ""))
    body = suppress_mentions(body.replace("\r\n", "\n").replace("\r", "\n")).strip()
    if not body:
        return []
    lines = []
    for kind, value in _split_producer_blocks(body):
        segment = _trim_blank_lines(_producer_segment(kind, value))
        if not segment:
            continue
        if lines:
            lines.append("")
        lines += segment
    return lines

def _producer_segment(kind, value):
    """One producer block as Markdown lines. Fenced bodies keep their blanks."""
    if kind == "pre":
        return _fenced_block(value)
    if kind == "details":
        summary = _SUMMARY_RE.match(value)
        inner = value[summary.end():] if summary else value
        label = _plain_summary(summary.group(1)) if summary else "Details"
        body = producer_inline(inner.strip("\n")).split("\n")
        return detail_block(label, _trim_blank_lines(_collapse_blank_lines(body)))
    return _collapse_blank_lines(producer_inline(value).split("\n"))

def _collapse_blank_lines(lines):
    """One blank line between blocks; producers often emit runs of them."""
    out = []
    for line in lines:
        if not line.strip() and out and not out[-1].strip():
            continue
        out.append(line)
    return out

def _list_continuation(lines, indent="  "):
    """Indent a block as list-item continuations; blank lines stay empty."""
    return [f"{indent}{line}" if line.strip() else "" for line in lines]

def _bullet_with_body(prefix, prose_lines, indent):
    """One list item: prose on the first line, the rest as continuations.

    A body that opens a host block (<details> or a fence) starts on its own
    line so the block is never opened mid-paragraph."""
    if not prose_lines:
        return [prefix]
    head = prose_lines[0]
    if head.lstrip().startswith(("<details>", "```")):
        return [prefix, ""] + _list_continuation(prose_lines, indent)
    return [f"{prefix} {head}"] + _list_continuation(prose_lines[1:], indent)

def diagnostic_check_id(value):
    """An untrusted check id for a host diagnostic, as one literal code span.

    Ids come from the registry or the model. A bare URL would autolink and
    bracketed text would become a link, so the value renders as inline code;
    backticks are neutralized so it cannot break out of the span, and
    whitespace is flattened to keep it on one line."""
    flat = " ".join(str(value or "").split()).replace("`", "'")
    return f"`{flat}`"


def label_text(text):
    """Registry label or id as literal Markdown.

    Ids are result data; flattening and escaping link syntax keeps a forged
    id from adding blocks or becoming a bot-authored link."""
    return escape_link_syntax(inline_text(text))

def result_label(dim_id):
    """Display label for a result-authored registry id."""
    return label_text(dimension_label(dim_id))

def code_span_text(text):
    """Untrusted text for a single Markdown inline-code span (`...`).

    Applies inline_text, then replaces backticks so a value cannot break
    out of the span (or close a surrounding <details> via that breakout).
    """
    return inline_text(text).replace("`", "'")

def check_details_cell(check):
    """Checks-table Details cell: summary, then details[] with a blank line between each.

    GitHub markdown tables need `<br>` for line breaks. User text is escaped
    the same way as `table_cell`; the `<br>` separators are intentional HTML."""
    summary = clean(check.get("summary") or "")
    raw = check.get("details")
    detail_lines = []
    if isinstance(raw, list):
        for item in raw:
            if isinstance(item, str):
                line = clean(item)
                if line:
                    detail_lines.append(line)
    elif isinstance(raw, str):
        line = clean(raw)
        if line:
            detail_lines.append(line)
    if not summary and not detail_lines:
        return "—"
    parts = []
    if summary:
        parts.append(table_cell(summary))
    if detail_lines:
        if parts:
            parts.append("")  # summary<br><br>details ≈ a couple of newlines
        for i, line in enumerate(detail_lines):
            if i:
                parts.append("")  # extra blank line between details
            parts.append(table_cell(line))
    return "<br>".join(parts)

def render_header(result, action):
    sha = result.get("head_sha") or ""
    short = sha[:7] if sha else "unknown"
    started = os.environ.get("REVIEW_STARTED") or os.environ.get("FULLSEND_RUN_STARTED") or ""
    completed = datetime.now(timezone.utc).strftime("%H:%M UTC")
    run_url = os.environ.get("GITHUB_SERVER_URL", "https://github.com")
    repo = os.environ.get("GITHUB_REPOSITORY") or result.get("repo") or ""
    run_id = os.environ.get("GITHUB_RUN_ID", "")
    # No `<!-- fullsend:review-agent -->` line here: `fullsend post-review`
    # adds that marker itself and, from v0.48, HTML-escapes any other
    # `<!-- fullsend:` comment in the body, so a copy here shows as text.
    lines = [
        f"<!-- **Head SHA:** {sha} -->",
        "",
        f"Finished Review · `{action}` · Commit: `{short}`",
    ]
    meta = []
    if started:
        meta.append(f"Started {started}")
    meta.append(f"Completed {completed}")
    if repo and run_id:
        meta.append(f"[View workflow run]({run_url.rstrip('/')}/{repo}/actions/runs/{run_id})")
    lines.append(" · ".join(meta))
    return lines

def author_wait_detail(result):
    count = blocking_count(result)
    failed = failed_checks(result)
    bits = []
    if count:
        noun = "finding" if count == 1 else "findings"
        bits.append(f"{count} gating {noun}")
    if failed:
        n = len(failed)
        noun = "readiness check" if n == 1 else "readiness checks"
        bits.append(f"{n} failed {noun}")
    listed = " and ".join(bits) if bits else "gating issues"
    return f"{listed} before the agent bar can clear. Human still finalizes."

STATUS_MARK = {"pass": "✅", "warning": "🟡", "fail": "❌", "not-applicable": "➖", "could-not-verify": "❔"}
# Display text for a check status. The result keeps the machine value; only the
# sticky shortens it.
STATUS_LABEL = {"not-applicable": "N/A"}

def status_text(status):
    return STATUS_LABEL.get(status, status)

ACTION_MARK = {"approve": "✅", "comment": "💬", "request-changes": "🔴", "reject": "⛔", "failure": "❌"}

def mark(table, key, default=""):
    if not isinstance(key, str):
        return default
    return table.get(key.lower(), default)

def detail_block(summary, body_lines, open_by_default=False):
    """A collapsed section. Blank lines around the body are required for
    GitHub to render markdown inside <details>."""
    attr = " open" if open_by_default else ""
    return [f"<details{attr}>", f"<summary>{summary}</summary>", ""] + body_lines + ["", "</details>"]

def challenger_record(producers):
    raw = (producers or {}).get("challenger")
    return raw if isinstance(raw, dict) else {}

def claims_empty_skip(reason):
    """True when a skipped challenger claims the empty-finding-set sanction."""
    return not reason or "no finding" in reason.lower()

# Raised by the orchestrator after the step 6d skip decision (step 6e, and the
# step 7 provenance warning), so they cannot disprove an empty-set skip.
ORCHESTRATOR_ONLY_CATEGORIES = frozenset({"protected-path", "provenance-warning"})

def challengeable(findings):
    """Findings step 6d could have handed the challenger."""
    kept = []
    for finding in findings:
        if not isinstance(finding, dict):
            continue
        # Carried from an earlier review: this run's challenger never saw it.
        if finding.get("carried") is True:
            continue
        if str(finding.get("category") or "").lower() in ORCHESTRATOR_ONLY_CATEGORIES:
            continue
        if producer_ids(finding) == ["orchestrator"]:
            continue
        kept.append(finding)
    return kept

def challenger_problem(ch, findings):
    """Confidence/limit note when the challenger record contradicts itself.

    Wording is PR-facing: no schema or field-name jargon."""
    status = str(ch.get("status") or "").strip().lower()
    reason = clean(ch.get("reason") or "")
    if status == "pending":
        return 'Challenger status is still pending, so whether it ran is unknown.'
    findings = challengeable(findings)
    if status == "skipped" and claims_empty_skip(reason) and findings:
        count = len(findings)
        return (f"Challenger was marked skipped with no findings to adjudicate, but {count} "
                f"finding(s) were reported. The real reason it skipped was not recorded.")
    return None

def challenger_prose(result):
    producers = producers_block(result)
    findings = result.get("findings") or []
    if producers is None:
        return "Challenger state is unverified — producer run details are missing from the review result."
    ch = challenger_record(producers)
    status = str(ch.get("status") or "").strip().lower()
    if not status:
        return "Challenger state was not recorded."
    problem = challenger_problem(ch, findings)
    if problem:
        return problem
    reason = clean(ch.get("reason") or "")
    if status == "failed":
        fallback = "using the pre-challenger finding set"
        if not reason:
            return f"Challenger failed; {fallback}."
        # Agents sometimes embed the fallback in reason; avoid duplicating it.
        if fallback in reason.lower():
            return f"Challenger failed ({reason})."
        return f"Challenger failed ({reason}); {fallback}."
    if status == "skipped":
        if claims_empty_skip(reason):
            return "Skipped — no findings to adjudicate."
        return f"Skipped — {reason}."
    if status == "ran":
        def num(key):
            value = ch.get(key)
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                return None
            return int(value)
        input_n, kept = num("input"), num("kept")
        if input_n is None or kept is None:
            return "Challenger ran, but adjudication counts were not recorded."
        removed, merged, downgraded = num("removed") or 0, num("merged") or 0, num("downgraded") or 0
        justified_n = len(justified_findings(result))
        removed_noise = max(0, removed - justified_n)
        noun = "finding" if input_n == 1 else "findings"
        parts = [f"{label} {n}" for label, n in (
            ("removed", removed_noise), ("justified", justified_n),
            ("merged", merged), ("downgraded", downgraded)) if n]
        if not parts:
            return f"Adjudicated {input_n} {noun}; all kept."
        return f"Adjudicated {input_n} {noun}; kept {kept} ({', '.join(parts)})."
    return clean(status)

def justification_allowed(finding):
    """Host policy categories cannot be cleared via Justifications."""
    category = (finding.get("category") or "").lower()
    # protected-path needs human; approach-rejected maps to reject.
    return category not in ("protected-path", "approach-rejected")

# Fields allowed on result.findings[] (schema $defs.finding). Audit-only
# keys on removed_finding (removal_reason, challenger_action) must not land here.
_FINDING_KEYS = (
    "id", "severity", "category", "dimension", "file", "line",
    "description", "remediation", "why", "actionable",
)

def as_finding(item):
    """Project a removed_finding (or finding) onto schema-valid finding fields."""
    return {k: item[k] for k in _FINDING_KEYS if k in item}

def restore_policy_findings(result):
    """Put mistagged justified policy findings back into findings[].

    needs_human / compute_action only inspect result.findings. A challenger
    that incorrectly marks protected-path or approach-rejected as justified
    would otherwise drop them from disposition. Restore before
    normalize_protected_findings so host gates still fire.

    Restored items are projected onto standard finding fields; audit metadata
    stays only in producers.challenger.removed_findings.
    """
    producers = producers_block(result)
    if producers is None:
        return result
    removed = challenger_record(producers).get("removed_findings")
    if not isinstance(removed, list):
        return result
    protected = [
        as_finding(f) for f in removed
        if isinstance(f, dict)
        and f.get("challenger_action") == "justified"
        and not justification_allowed(f)
    ]
    if protected:
        result["findings"] = list(result.get("findings") or []) + protected
    return result

def justified_findings(result):
    """Extract justified findings allowed to render under ### Justified."""
    producers = producers_block(result)
    if producers is None:
        return []
    ch = challenger_record(producers)
    removed = ch.get("removed_findings")
    if not isinstance(removed, list):
        return []
    return [
        f for f in removed
        if isinstance(f, dict)
        and f.get("challenger_action") == "justified"
        and justification_allowed(f)
    ]

def render_justified_section(result):
    """Render ### Justified under ## Findings.

    Heading-delimited on purpose. `fullsend post-review` runs agent-authored
    bodies through upstream's NeutralizeMarkers, which HTML-escapes every
    `<!-- fullsend:` opener, so an HTML comment wrapper would surface as
    visible text in the sticky. Readers find these items by the
    `### Justified (N)` heading.
    """
    items = justified_findings(result)
    if not items:
        return []
    run_url = os.environ.get("GITHUB_SERVER_URL", "https://github.com")
    lines = [
        "",
        f"### Justified ({len(items)})",
        "",
        "_These findings were raised by review producers but the PR's "
        "Justifications were accepted as sufficient for this run. They do "
        "not block disposition. A human reviewer may still disagree._",
    ]
    for finding in items:
        loc = render_location(result, finding, run_url)
        origin = ""
        if finding.get("dimension"):
            origin_ids = producer_ids(finding)
            origin_shown = ", ".join(
                code_span_text(dimension_label(i)) for i in origin_ids
            ) or code_span_text(finding.get("dimension"))
            origin = f"`{origin_shown}` · "
        sev = (finding.get("severity") or "info").capitalize()
        lines.append("")
        lines += _bullet_with_body(
            f"- {origin}**{inline_text(finding.get('category'))}** ({loc}) · _{sev}_:",
            producer_markdown_lines(finding.get("description")), "  ")
        reason = inline_text(finding.get("removal_reason") or "")
        if reason:
            lines.append(f"  - Justification: {reason}")
    return lines

def render_removed_audit(result):
    """Collapsed audit list of challenger-removed findings (ignore for disposition).

    Allowed justified items are rendered under Findings ### Justified instead;
    they are excluded here to avoid duplication. Policy-rejected justified
    items (protected-path / approach-rejected) stay in this audit.
    """
    producers = producers_block(result)
    if producers is None:
        return []
    ch = challenger_record(producers)
    removed = ch.get("removed_findings")
    if not isinstance(removed, list) or not removed:
        return []
    non_justified = [
        f for f in removed
        if isinstance(f, dict)
        and not (f.get("challenger_action") == "justified" and justification_allowed(f))
    ]
    if not non_justified:
        return []
    run_url = os.environ.get("GITHUB_SERVER_URL", "https://github.com")
    lines = [
        "",
        "<details>",
        "<summary>Removed findings (audit only)</summary>",
        "",
        "**Audit only — ignore for disposition.** These findings were removed "
        "or merged by the challenger. Agents and humans must not treat them as "
        "actionable review findings; use `findings[]` / ## Findings instead.",
        "",
    ]
    for finding in non_justified:
        loc = render_location(result, finding, run_url)
        origin = ""
        if finding.get("dimension"):
            origin_ids = producer_ids(finding)
            origin_shown = ", ".join(
                code_span_text(dimension_label(i)) for i in origin_ids
            ) or code_span_text(finding.get("dimension"))
            origin = f"`{origin_shown}` · "
        lines.append("")
        lines += _bullet_with_body(
            f"- {origin}**{inline_text(finding.get('category'))}** ({loc}):",
            producer_markdown_lines(finding.get("description")), "  ")
        if finding.get("why"):
            lines += _bullet_with_body(
                "  - Why:", producer_markdown_lines(finding.get("why")), "    ")
        reason = inline_text(finding.get("removal_reason") or "")
        if reason:
            lines.append(f"  - Removal reason: {reason}")
    lines += ["", "</details>"]
    return lines

def producer_ids(finding):
    """Registry ids stamped on a finding, including a same-category merge.

    Step 6b keeps both producer ids, comma-separated, when two findings merge.
    Distinct categories stay separate, so this split does not combine them."""
    dimension = finding.get("dimension")
    if not isinstance(dimension, str):
        return []
    ids = []
    for part in dimension.split(","):
        part = part.strip()
        if part and part not in ids:
            ids.append(part)
    return ids

def raised_findings_for(name, result):
    """As-raised findings for one producer id from result.producers.raised."""
    producers = producers_block(result) or {}
    raised = producers.get("raised")
    if not isinstance(raised, dict):
        return []
    mine = raised.get(name)
    return [f for f in mine if isinstance(f, dict)] if isinstance(mine, list) else []

def findings_result(name, result):
    """Producers Result for findings rows — as-raised counts, not survivors."""
    mine = raised_findings_for(name, result)
    if mine:
        cats = []
        for finding in mine:
            cat = finding.get("category") or "finding"
            if cat not in cats:
                cats.append(cat)
        noun = "finding" if len(mine) == 1 else "findings"
        return f"{len(mine)} {noun}: {', '.join(cats)}"
    return "No findings."

def check_result(name, review_checks):
    """Producers Result for a check row: the whole-producer outcome.

    One row keeps the historical 'status — summary'. Several rows collapse to
    per-status counts; the Checks table carries the per-aspect detail."""
    mine = [c for c in producer_checks(name, review_checks) if isinstance(c, dict)]
    if not mine:
        return "No check result."
    if len(mine) == 1:
        status = clean(mine[0].get("status") or "")
        summary = clean(mine[0].get("summary") or "")
        if status and summary:
            return f"{status_text(status)} — {summary}"
        return status_text(status) or summary or "No check result."
    counts = {}
    for check in mine:
        status = clean(check.get("status") or "missing")
        counts[status] = counts.get(status, 0) + 1
    order = ["fail", "could-not-verify", "warning", "pass", "not-applicable"]
    parts = [f"{counts.pop(status)} {status_text(status)}" for status in order if status in counts]
    parts.extend(f"{counts[status]} {status_text(status)}" for status in sorted(counts))
    return f"{len(mine)} checks: " + ", ".join(parts)

def signal_result(dim_id, result):
    entry = DIMENSION_REGISTRY.get(dim_id) or {}
    fields = entry.get("result_fields") or ["risk", "confidence"]
    parts = []
    for field in fields:
        rated = result.get(field) if isinstance(result, dict) else None
        if isinstance(rated, dict) and rated.get("level"):
            parts.append(f"{field} {clean(str(rated.get('level')).lower())}")
    return " · ".join(parts) if parts else "No signal levels."

def section_result(dim_id, result):
    entry = DIMENSION_REGISTRY.get(dim_id) or {}
    fields = list(entry.get("result_fields") or [])
    if not fields:
        output = entry.get("output") or ""
        if isinstance(output, str) and output.startswith("section:") and output.split(":", 1)[1]:
            fields = [output.split(":", 1)[1]]
    parts = []
    for field in fields:
        section = result.get(field) if isinstance(result, dict) else None
        if isinstance(section, dict) and section.get("status") is not None:
            parts.append(f"{field} {clean(str(section.get('status')))}")
    return " · ".join(parts) if parts else "No section result."

def producer_result(name, result, review_checks, kind=None):
    """Kind-aware Result cell for a dispatched (or ok-adapter) producer."""
    kind = kind or dimension_type(name)
    if kind == "findings":
        return findings_result(name, result)
    if kind == "check":
        return check_result(name, review_checks)
    if kind == "signal":
        return signal_result(name, result)
    if kind == "section":
        return section_result(name, result)
    if kind == "context":
        return "Context available."
    return "—"

# Adapter `reason` values are fixed tokens (`no-issue-key`, `http-404`,
# `URLError`). Issue titles and other free-form text are not.
_ADAPTER_REASON = re.compile(r"^[A-Za-z][A-Za-z0-9_-]{0,63}$")

def adapter_reason(envelope):
    """Humanize a fixed adapter reason token for the Producers Result cell.

    Only `reason` is eligible. Snapshot fields such as `summary` stay off the
    public comment. A value that is not a token is dropped so the caller can
    use its status default."""
    raw = envelope.get("reason")
    if not isinstance(raw, str):
        return ""
    token = raw.strip()
    if _ADAPTER_REASON.fullmatch(token) is None:
        return ""
    return clean(token.replace("-", " "))

def adapter_producer_row(entry, result, review_checks):
    """Render a cli-adapter from result.producers.adapters status.

    ok → ran (✅). none/skipped → unavailable (⚪), not a clean zero-finding run.
    error → ❌. Missing or unrecognized status → ❔.
    Returns (label, type, ran_icon, result)."""
    if isinstance(entry, str):
        name, envelope = entry, None
    elif isinstance(entry, dict):
        name, envelope = entry.get("id"), entry
    else:
        return None
    if not isinstance(name, str) or not name:
        return None
    shown = result_label(name)
    typ = dimension_type(name)
    if not isinstance(envelope, dict) or "status" not in envelope:
        return (shown, typ, "❔", "adapter status missing")
    status = str(envelope.get("status") or "").strip().lower()
    reason = adapter_reason(envelope)
    if status == "ok":
        res = producer_result(name, result, review_checks, kind=typ)
        return (shown, typ, "✅", res)
    if status in ("none", "skipped"):
        default = "No usable adapter context." if status == "none" else "Adapter skipped."
        return (shown, typ, "⚪", reason or default)
    if status == "error":
        return (shown, typ, "❌", reason or "Adapter error.")
    return (shown, typ, "❔", reason or f"Unrecognized adapter status: {status or 'missing'}")

def producer_rows(result):
    """What ran, by kind, with a Result cell — from result.producers only.

    LLM rows in `dispatched` are ✅. Adapter rows use transferred status on
    result.producers.adapters. Findings Result uses producers.raised.
    Each row is (label, type, ran_icon, result). Sorted by type, then label."""
    producers = producers_block(result)
    review_checks = checks(result)

    rows = []
    if producers is None:
        return rows, False
    for name in producers.get("dispatched") or []:
        if isinstance(name, str):
            typ = dimension_type(name)
            rows.append((
                result_label(name),
                typ,
                "✅",
                producer_result(name, result, review_checks, kind=typ),
            ))
    for entry in producers.get("adapters") or []:
        row = adapter_producer_row(entry, result, review_checks)
        if row:
            rows.append(row)
    for row in producers.get("skipped") or []:
        if isinstance(row, dict) and isinstance(row.get("id"), str):
            reason = clean(row.get("reason") or "not selected")
            rows.append((
                result_label(row["id"]),
                dimension_type(row["id"]),
                "➖",
                reason,
            ))
    rows.sort(key=lambda r: ((r[1] or "").casefold(), (r[0] or "").casefold()))
    return rows, True

def status_headline(result, action):
    """Visible status line: icon + bold label + remainder."""
    errs = errored_adapters(result)
    incomplete = inline_text(", ".join(errs)) if errs else ""
    incomplete_note = (
        f" Review incomplete — {incomplete}. Retry or escalate." if errs else ""
    )
    if action == "request-changes":
        return (f"{mark(ACTION_MARK, action)} **Waiting on author** — "
                f"{author_wait_detail(result)}{incomplete_note}")
    if action == "comment" and errs:
        return f"{mark(ACTION_MARK, action)} **Review incomplete** — {incomplete}. Retry or escalate."
    if action == "comment" and human_judgment_needed(result):
        count = len(human_judgment_findings(result))
        noun = "finding" if count == 1 else "findings"
        return (f"{mark(ACTION_MARK, action)} **Needs human judgment** — "
                f"{count} non-gating {noun}. Human still finalizes.")
    if action == "comment" and needs_human(result):
        return f"{mark(ACTION_MARK, action)} **Needs human judgment.**"
    if action == "comment":
        refuse = approve_refuse_reason(result)
        if refuse == "risk":
            return (f"{mark(ACTION_MARK, action)} **Cannot approve** — blast-radius risk. "
                    f"Human still finalizes.")
        if refuse == "confidence":
            return (f"{mark(ACTION_MARK, action)} **Cannot approve** — low confidence. "
                    f"Human still finalizes.")
        return f"{mark(ACTION_MARK, action)} **Advisory** — no gating findings. Human still finalizes."
    if action == "approve":
        return f"{mark(ACTION_MARK, action)} **Agent bar cleared for this head.** Human still finalizes."
    if action == "reject":
        return f"{mark(ACTION_MARK, action)} **Approach rejected.**{incomplete_note}"
    return f"{mark(ACTION_MARK, action)} This review did not complete. Do not treat this head as reviewed."

def render_signal_table(result):
    """Signal | Level | Assessment — always risk + confidence under Status."""
    risk = result.get("risk") if isinstance(result.get("risk"), dict) else {}
    confidence = result.get("confidence") if isinstance(result.get("confidence"), dict) else {}
    risk_level = rated_level(result, "risk", "low")
    conf_level = rated_level(result, "confidence", "high")
    lines = [
        "",
        "### Signals",
        "",
        "| Signal | Level | Assessment |",
        "| --- | --- | --- |",
        f"| Risk | `{table_cell(risk_level)}` | {table_cell(risk.get('why') or '—')} |",
        f"| Confidence | `{table_cell(conf_level)}` | {table_cell(confidence.get('why') or '—')} |",
    ]
    return lines

def render_checks_table(result):
    rows = checks(result)
    if not rows:
        return []
    lines = ["", "### Checks", "", "| Check | Status | Details |", "| --- | --- | --- |"]
    for check in rows:
        status = check.get("status") or ""
        lines.append(
            f"| {table_cell(result_label(check.get('id')))} | {mark(STATUS_MARK, status)} {table_cell(status_text(status))} "
            f"| {check_details_cell(check)} |")
    return lines

def todo_finding_buckets(result):
    """Gating and non-gating findings, for the TODO summary lines.

    Computed from result.findings — the same list the ### {Severity} (N)
    headings render — so the counts cannot drift from the sections above.
    A protected-path finding stays in the bucket its severity names; its
    category only changes the verdict, never the count. Justified findings
    are not in findings[], so both counts exclude them."""
    gating, non_gating = [], []
    for finding in result.get("findings") or []:
        if not isinstance(finding, dict):
            continue
        severity = finding.get("severity") or "info"
        if severity not in SEVERITY_ORDER:
            # group_findings renders only these exact keys, so neither does
            # the summary: an unknown severity would otherwise skew a count.
            continue
        (gating if severity in POLICY["_blocking_severities"] else non_gating).append(finding)
    return gating, non_gating

def todo_bucket_line(label, findings):
    """One count line: bucket size, severity breakdown, suggested fixes."""
    counts = {}
    for finding in findings:
        severity = finding.get("severity") or "info"
        counts[severity] = counts.get(severity, 0) + 1
    breakdown = ", ".join(
        f"{counts[severity]} {severity}"
        for severity in SEVERITY_ORDER if counts.get(severity)
    )
    suggested = sum(1 for finding in findings if str(finding.get("remediation") or "").strip())
    return f"- **{len(findings)} {label}** ({breakdown}) — {suggested} with a suggested fix"

def _todo_compare(text):
    return " ".join(clean(text).split()).casefold()

def _protected_path_paths(text):
    """Paths listed after the protected-path prefix, split on the join comma."""
    if not text.startswith(PROTECTED_PATH_TODO_PREFIX):
        return set()
    listed = text[len(PROTECTED_PATH_TODO_PREFIX):]
    return {part.strip() for part in listed.split(",") if part.strip()}

def _strip_repeated(text, repeated):
    """Remove restated finding/check text but keep the human instruction.

    A Judgement bullet often wraps a repeated explanation ("... risk is high.
    <why>"). Dropping the whole bullet would hide the human decision, so remove
    only the repeated span. A bullet that is nothing but repetition becomes
    empty and is dropped by the caller."""
    residual = text
    for value in sorted(repeated, key=len, reverse=True):
        if not value:
            continue
        residual = re.sub(re.escape(value), " ", residual, flags=re.IGNORECASE)
    residual = " ".join(residual.split()).strip(" ,;:\u2014-")
    if not any(ch.isalnum() for ch in residual):
        return ""
    return residual

VERIFY_BY_HAND_RE = re.compile(r"^verify .+ by hand\.$", re.IGNORECASE)

def todo_judgement_texts(result):
    """Judgement bullets the reader cannot get from the sections above.

    A bullet that repeats a finding description/remediation or a check summary
    keeps only its remaining human instruction; pure repetition is dropped.
    Protected-path approvals are host-owned and never deduped away, so they are
    collected before prose trimming. Notices are merged by path so an earlier
    partial notice cannot hide a later, more complete one."""
    repeated = set()
    for finding in result.get("findings") or []:
        if not isinstance(finding, dict):
            continue
        for key in ("description", "remediation"):
            value = _todo_compare(finding.get(key))
            if value:
                repeated.add(value)
    for check in checks(result):
        value = _todo_compare(check.get("summary"))
        if value:
            repeated.add(value)

    texts = []
    seen = set()
    protected_paths = set()
    has_protected = False
    for item in todo_items(result):
        if item["category"] != "judgement":
            continue
        text = item["text"]
        if text.startswith(PROTECTED_PATH_TODO_PREFIX):
            has_protected = True
            protected_paths.update(_protected_path_paths(text))
            continue
        if VERIFY_BY_HAND_RE.match(text.strip()):
            # Host-generated verification instructions name the check a human
            # must look at. Trimming them against a check summary would shorten
            # the label ("Verify Test: by hand."), so keep them whole.
            residual = text.strip()
        else:
            residual = _strip_repeated(text, repeated)
        key = _todo_compare(residual)
        if not key or key in seen:
            continue
        seen.add(key)
        texts.append(residual)
    if has_protected:
        listed = ", ".join(sorted(protected_paths))
        texts.insert(0, protected_path_todo(listed) if listed else PROTECTED_PATH_TODO_PREFIX)
    return texts

def render_todo_section(result):
    """Summarize the findings as gating/non-gating counts, not per finding.

    One line per non-empty bucket; zero-count severities are omitted. Only
    Judgement bullets survive: findings, checks and nits are read off the
    sections above, and dropping them is category-based, not text-based."""
    gating, non_gating = todo_finding_buckets(result)
    judgement = todo_judgement_texts(result)
    if not gating and not non_gating and not judgement:
        return []
    lines = ["", "## TODO"]
    if gating or non_gating:
        lines += ["", "Address all **gating** findings. Addressing **non-gating** findings is optional.", ""]
        if gating:
            lines.append(todo_bucket_line("gating", gating))
        if non_gating:
            lines.append(todo_bucket_line("non-gating", non_gating))
    if judgement:
        lines += ["", "Judgement"] + [f"- {inline_text(text)}" for text in judgement]
    return lines

def _pa_status_line(label, record, suffix=""):
    status = record.get("status") or "none"
    human = " · needs human review" if record.get("needs_human") else ""
    return f"**{label}:** `{clean(status)}`{human}{suffix}"


def load_trusted_jira_context():
    """URLs, failed fetches, and omitted keys from the host Jira snapshot."""
    empty = {"urls": {}, "failed": [], "omitted": []}
    config_dir = os.environ.get("FULLSEND_CONFIG_DIR") or ""
    if not config_dir:
        return empty
    path = os.path.join(config_dir, ".run", "jira.json")
    try:
        with open(path, encoding="utf-8") as fh:
            data = json.load(fh)
    except (OSError, ValueError, TypeError):
        return empty
    if not isinstance(data, dict):
        return empty

    issues = data.get("issues")
    if not isinstance(issues, list):
        issues = []

    entries = []
    if data.get("key"):
        entries.append(data)
    entries.extend(issue for issue in issues if isinstance(issue, dict))
    urls = {
        str(issue.get("key")): str(issue.get("url") or "")
        for issue in entries
        if issue.get("key")
    }

    failed = []
    seen_failed = set()
    for issue in issues:
        if not isinstance(issue, dict) or issue.get("status") != "error":
            continue
        key = str(issue.get("key") or "").strip()
        if not key or key in seen_failed:
            continue
        seen_failed.add(key)
        failed.append({
            "key": key,
            "reason": str(issue.get("reason") or "error"),
        })

    omitted = []
    seen_omitted = set()
    raw_omitted = data.get("omitted_keys")
    if isinstance(raw_omitted, list):
        for item in raw_omitted:
            key = str(item or "").strip()
            if not key or key in seen_omitted:
                continue
            seen_omitted.add(key)
            omitted.append(key)

    return {"urls": urls, "failed": failed, "omitted": omitted}


TRUSTED_JIRA = load_trusted_jira_context()
TRUSTED_JIRA_ISSUES = TRUSTED_JIRA["urls"]


def trusted_jira_issue_url(key):
    url = TRUSTED_JIRA_ISSUES.get(key, "")
    if not url:
        return ""
    parsed = urlsplit(url)
    expected_path = f"/browse/{quote(key, safe='')}"
    if (
        parsed.scheme != "https"
        or not parsed.hostname
        or parsed.username is not None
        or parsed.password is not None
        or parsed.path != expected_path
        or parsed.query
        or parsed.fragment
    ):
        return ""
    return url


def _pa_key_label(key):
    """Safe label for a trusted Jira key. Invalid shapes are omitted, never echoed."""
    key = str(key or "").strip()
    if not key or not JIRA_KEY_RE.fullmatch(key):
        return ""
    url = trusted_jira_issue_url(key)
    return f"[{key}]({url})" if url else f"`{code_span_text(key)}`"


class PaIssueKeyResolver:
    """Map untrusted issues[] entries onto keys from the host Jira snapshot.

    Match a well-formed key, then its URL. Fall back to a lone unclaimed
    snapshot key only when the snapshot holds a single distinct key, key-only
    failure entries included, and the reported key is unusable, so masked or
    truncated metadata still renders. A well-formed key that contradicts an
    existing snapshot is never swapped for a different issue, a key absent
    from an existing snapshot is never published even when it is well formed,
    and a key outside ``JIRA_KEY_RE`` is never returned.
    """

    def __init__(self):
        # Every well-formed key in the snapshot, including key-only entries
        # whose fetch failed, so snapshot absence stays distinguishable from
        # the absence of URL-bearing keys.
        self.snapshot_keys = {
            key for key in TRUSTED_JIRA_ISSUES if JIRA_KEY_RE.fullmatch(key)
        }
        # URL-bearing snapshot keys, the only candidates for URL recovery.
        self.url_keys = [
            key for key in TRUSTED_JIRA_ISSUES
            if JIRA_KEY_RE.fullmatch(key) and trusted_jira_issue_url(key)
        ]
        self.claimed = set()

    def _claim(self, key):
        if key in self.snapshot_keys and key not in self.claimed:
            self.claimed.add(key)
            return key
        return ""

    def resolve(self, issue):
        if not isinstance(issue, dict):
            return ""
        raw = str(issue.get("key") or "").strip()
        well_formed = bool(JIRA_KEY_RE.fullmatch(raw))
        if well_formed and self._claim(raw):
            return raw
        if well_formed and self.snapshot_keys:
            # A well-formed key outside an existing snapshot contradicts it;
            # never borrow a different issue via URL recovery.
            return ""
        url = str(issue.get("url") or "").strip()
        if url:
            for candidate in self.url_keys:
                if candidate in self.claimed:
                    continue
                if trusted_jira_issue_url(candidate) == url:
                    return self._claim(candidate)
        if not well_formed and len(self.snapshot_keys) == 1:
            # Only a snapshot holding exactly one distinct key, key-only
            # failures included, may resolve an unusable key to itself.
            return self._claim(next(iter(self.snapshot_keys)))
        # With no snapshot, a well-formed key is still safe to display.
        return raw if well_formed and not self.snapshot_keys else ""


def render_product_ask_evaluation_limits():
    """Surface snapshot fetch failures and omitted keys in the published review."""
    failed = TRUSTED_JIRA["failed"]
    omitted = TRUSTED_JIRA["omitted"]
    if not failed and not omitted:
        return []
    lines = [
        "",
        "**Evaluation limits:** Product-ask covered only the issues that could be fetched. The following linked issues were not evaluated:",
        "",
    ]
    for item in failed:
        label = _pa_key_label(item["key"])
        if label:
            lines.append(
                f"- {label} — could not fetch (`{code_span_text(item['reason'])}`)"
            )
    for key in omitted:
        label = _pa_key_label(key)
        if label:
            lines.append(f"- {label} — omitted (10-key cap)")
    lines.append("")
    return lines


def _render_pa_block(issue, suffix=""):
    lines = [_pa_status_line("Status", issue, suffix), ""]
    if issue.get("aligned"):
        lines += ["Aligned:"] + prose_bullet_lines(issue["aligned"]) + [""]
    if issue.get("mismatched"):
        lines += ["Mismatched:"] + prose_bullet_lines(issue["mismatched"]) + [""]
    return lines


def render_product_ask_section(pa):
    if not pa or (pa.get("status") or "none") == "none":
        return []
    issues = pa.get("issues") if isinstance(pa.get("issues"), list) else []
    ok_issues = [i for i in issues if (i.get("status") or "none") != "none"]
    resolver = PaIssueKeyResolver()
    lines = ["", "## Product ask", ""]
    if len(ok_issues) > 1:
        lines += [_pa_status_line("Overall", pa), ""]
        for issue in ok_issues:
            link = _pa_key_label(resolver.resolve(issue))
            lines += [f"### {link or 'Linked Jira issue'}", ""]
            lines += _render_pa_block(issue)
    elif len(ok_issues) == 1:
        link = _pa_key_label(resolver.resolve(ok_issues[0]))
        lines += _render_pa_block(ok_issues[0], suffix=f" · {link}" if link else "")
    else:
        lines += _render_pa_block(pa)
    lines += render_product_ask_evaluation_limits()
    return lines

def render_body(result, previous_md, action):
    run_url = os.environ.get("GITHUB_SERVER_URL", "https://github.com")
    lines = render_header(result, action)

    if action == "failure":
        reason = clean(result.get("reason") or "unknown")
        lines += ["", f"This review did not complete (`{reason}`). Do not treat this head as reviewed."]
        return "\n".join(lines).rstrip() + "\n"

    lines += ["", "## Change summary", "", inline_text(result.get("change_summary"))]
    lines += ["", "## Status", "", status_headline(result, action)]
    lines += render_signal_table(result)
    lines += render_checks_table(result)

    findings = result.get("findings") or []
    justified = justified_findings(result)
    if findings or justified:
        lines += ["", "## Findings"]
        for severity, items in group_findings(findings):
            lines += ["", f"### {severity.capitalize()} ({len(items)})"]
            for finding in items:
                loc = render_location(result, finding, run_url)
                origin = ""
                if finding.get("dimension"):
                    origin_ids = producer_ids(finding)
                    origin_shown = ", ".join(
                        code_span_text(dimension_label(i)) for i in origin_ids
                    ) or code_span_text(finding.get("dimension"))
                    origin = f"`{origin_shown}` · "
                tail = " · actionable follow-up" if is_actionable_nit(finding) else ""
                lines.append("")
                lines += _bullet_with_body(
                    f"- {origin}**{inline_text(finding.get('category'))}** ({loc}){tail}:",
                    producer_markdown_lines(finding.get("description")), "  ")
                if finding.get("why"):
                    lines += _bullet_with_body(
                        "  - Why:", producer_markdown_lines(finding.get("why")), "    ")
                if finding.get("remediation"):
                    lines += render_remediation(finding.get("remediation"))
        lines += render_justified_section(result)
    elif action == "approve":
        lines += ["", "Looks good to me."]

    pa = result.get("product_ask") if isinstance(result.get("product_ask"), dict) else None
    lines += render_product_ask_section(pa)
    lines += render_todo_section(result)

    inspected = result.get("inspected") if isinstance(result.get("inspected"), dict) else {}
    labels = result.get("label_actions") if isinstance(result.get("label_actions"), dict) else {}
    details_body = []

    rows, from_producers = producer_rows(result)
    if rows:
        details_body += ["### Producers", "",
                         "| Producer | Type | Ran | Result |",
                         "| --- | --- | --- | --- |"]
        for name, typ, ran, res in rows:
            details_body.append(
                f"| {table_cell(name)} | {table_cell(typ)} | {ran} | {table_cell(res)} |")
        details_body.append("")
    elif not from_producers:
        details_body += [
            "### Producers", "",
            "_No producers object on the review result — Ran/Result cannot be corroborated._",
            "",
        ]

    details_body += ["### Challenger", "", challenger_prose(result)]
    details_body += render_removed_audit(result)
    details_body.append("")

    if inspected.get("summary") or inspected.get("could_not_verify"):
        details_body += ["### Evidence inspected", ""]
        if inspected.get("summary"):
            details_body += [inline_text(inspected["summary"]), ""]
        if inspected.get("could_not_verify"):
            details_body += ["**Could not verify:**", ""]
            details_body += [f"- {inline_text(i)}" for i in inspected["could_not_verify"]] + [""]

    sig = clean(os.environ.get("REVIEW_SIGNALS"))
    if sig:
        details_body += ["### Signals", "", sig, ""]

    if labels and labels.get("actions"):
        details_body += ["### Labels", ""]
        reason = clean(labels.get("reason"))
        for item in labels["actions"]:
            details_body.append(f"- `{clean(item.get('label'))}` — {clean(item.get('action'))}: {reason}")
        details_body.append("")

    decision = result.get("decision") if isinstance(result.get("decision"), dict) else None
    if decision:
        reason = clean(decision.get("reason") or "approve")
        blockers = decision.get("blockers") or []
        if blockers == ["no-blocking-findings"]:
            listed = "none"
        else:
            listed = ", ".join(f"`{clean(b)}`" for b in blockers) or "none"
        details_body += ["### Disposition", "", f"Reason `{reason}`; blockers: {listed}.", ""]

    if details_body:
        ran = sum(1 for _, _, icon, _ in rows if icon == "✅")
        unavailable = sum(1 for _, _, icon, _ in rows if icon == "⚪")
        errored = sum(1 for _, _, icon, _ in rows if icon == "❌")
        skipped = sum(1 for _, _, icon, _ in rows if icon == "➖")
        parts = []
        if ran:
            parts.append(f"{ran} producer(s) ran")
        if unavailable:
            parts.append(f"{unavailable} unavailable")
        if errored:
            parts.append(f"{errored} errored")
        if skipped:
            parts.append(f"{skipped} skipped")
        blurb = ", ".join(parts) if parts else "audit trail"
        lines += [""] + detail_block(f"🔍 <strong>Review details</strong> — {blurb}", details_body)

    _ = previous_md
    return "\n".join(lines).rstrip() + "\n"

with open(sys.argv[1], encoding="utf-8") as fh:
    result = json.load(fh)
previous_md = os.environ.get("REVIEW_PREVIOUS_MARKDOWN", "")
result = restore_policy_findings(result)
result = normalize_protected_findings(result)
result = reconcile_producers(result)
result = apply_readiness_todos(result)
result = apply_host_todos(result)
result = augment_inspected(result)
result = compute_product_ask_overall(result)
result = apply_product_ask(result)
result = cap_confidence(result)
action, reason = compute_action(result)
result["decision"] = {"reason": reason, "blockers": decision_blockers(result)}
body = render_body(result, previous_md, action)
out = dict(result)
out["action"] = action
if body:
    out["body"] = body
json.dump(out, sys.stdout, indent=2)
sys.stdout.write("\n")
PY
}

# Usage: find_personas_file <agent-result.json>
# Prints the runner's persona manifest path, or nothing. The runner writes it
# to runDir, which is this script's CWD and two or three levels above the
# result file.
find_personas_file() {
  local result_dir candidate
  result_dir="$(dirname "$1")"
  for candidate in "${FULLSEND_PERSONAS_FILE:-}" personas.json \
    "${result_dir}/../../personas.json" "${result_dir}/../personas.json"; do
    if [[ -n "${candidate}" && -f "${candidate}" ]]; then
      printf '%s' "${candidate}"
      return 0
    fi
  done
}

# Fullsend v0.39.0 has no switch for summary-only review findings. Its CLI
# creates inline or file-level review comments only for findings that include
# a positive line number. Preserve findings for verdicts and approved-review
# follow-up issues, but remove line numbers from the copy passed to the CLI.
prepare_summary_only_result() {
  jq 'if (.findings | type) == "array" then .findings |= map(del(.line)) else . end' "$1" > "$2"
}

# Open prior findings this review neither restated nor resolved, added to the
# result's findings with their prior id and `carried: true`. Runs before
# transform_review_result, so the verdict, counts, Status, TODO and outcome
# label count them like any finding: a carried high finding blocks approval
# through the same policy as a new one. A finding is restated when its id is
# on any finding of the unfiltered result: one the challenger downgraded below
# the posting threshold keeps its new severity in the ledger and is not
# carried at the old one. The agent's dispositions close a finding it resolved;
# the host's (human dismissals) are on the prior ledger.
#
# Usage: carry_open_prior_findings <result.json> <unfiltered-result.json>
#
# fail_closed_without_carry <result.json>: the result when that step failed.
# Confidence drops to low, and the reason is listed with what this run could
# not verify; compute_action never approves with that note
# (CARRY_FAILED_NOTE), whatever the policy.
fail_closed_without_carry() {
  jq '(if .action == "failure" then . else
        .confidence = {level: "low", why: (((.confidence.why // "") + " Open findings from earlier reviews could not be added to this review.") | ltrimstr(" "))}
      end)
      | .inspected.could_not_verify = ((.inspected.could_not_verify // []) + ["Open findings from earlier reviews (they could not be added to this review)"])' "$1"
}
carry_open_prior_findings() {
  local result_file="$1" unfiltered_file="$2" prior='{"findings":[]}'
  local threshold="${REVIEW_FINDING_SEVERITY_THRESHOLD:-low}"
  # A ledger that is there but cannot be read is no first review: fail, so
  # the caller cannot approve (fail_closed_without_carry).
  if [[ -n "${PRIOR_REVIEW_FILE:-}" && -s "${PRIOR_REVIEW_FILE}" ]]; then
    prior="$(jq -ce 'select(type == "object" and (.findings | type) == "array")' "${PRIOR_REVIEW_FILE}" 2>/dev/null)" \
      || return 1
  fi
  [[ -f "${unfiltered_file}" ]] || unfiltered_file="${result_file}"
  jq --slurpfile unfiltered "${unfiltered_file}" --slurpfile priorf <(printf '%s' "${prior}") --arg threshold "${threshold}" '
    def valid_id: type == "string" and test("^f_[A-Za-z0-9]+$");
    def closed_status: IN("resolved_by_change", "dismissed_by_human");
    def rank: {"info": 0, "low": 1, "medium": 2, "high": 3, "critical": 4}[.] // 1;
    $priorf[0] as $prior
    | if .action == "failure" or ((.findings // []) | type) != "array" then . else
      ([ ($prior.dispositions // [])[] | select(type == "object" and (.id | valid_id)) ]) as $pdisp
      | ([ ($prior.findings // [])[] | select(type == "object" and (.id | valid_id)) ]) as $pf
      | ([ $pf[] | .id as $id | ($pdisp | map(select(.id == $id)) | last) as $d
           | select($d == null or ($d.status | closed_status | not)) | .id ] | unique) as $open_ids
      | ([ ((.findings // []), ($unfiltered[0].findings // []))[] | .id? | select(valid_id) ]) as $carrying_ids
      # An earlier finding the challenger accepted a Justifications claim for
      # is not carried this review, and is still reported, so a resolved
      # answer for it is no answer. The ledger keeps it open; the next review
      # weighs the claim again. Policy categories are restored into the
      # findings by transform_review_result.
      | ([ ($unfiltered[0].producers.challenger.removed_findings // [])[]?
           | select(type == "object" and .challenger_action == "justified") | .id | select(valid_id) ]) as $justified_ids
      | ($carrying_ids + $justified_ids) as $reported_ids
      # The stock rules: resolved while still reported, or reclassified with
      # no finding carrying the id, is no answer.
      | ([ (.dispositions // [])[] | select(type == "object" and .status == "resolved_by_change"
             and (IN(.id; $reported_ids[]) | not)) | .id ]) as $resolved_ids
      | ([ (.dispositions // [])[] | select(type == "object" and .status == "reclassified"
             and IN(.id; $carrying_ids[])) | .id ]) as $reclassified_ids
      # An open prior id keeps its prior severity and category; only a
      # supported reclassification changes them.
      | (reduce ($pf[] | select(IN(.id; $open_ids[]))) as $p ({}; .[$p.id] = {severity: $p.severity, category: $p.category})) as $prior_class
      # (normalize already gave a finding reported again without its id the
      # open prior id at its place: rematch_prior_ids.)
      | .findings = [ (.findings // [])[]
          | if (.id | valid_id) and ($prior_class[.id] != null) and (IN(.id; $reclassified_ids[]) | not)
            then . + $prior_class[.id] else . end ]
      # A restored severity below the posting threshold hides the finding
      # again, as for a carried one; the ledger keeps it open (restated).
      | .findings |= map(select(((.id | valid_id) and ($prior_class[.id] != null)
            and (IN(.id; $reclassified_ids[]) | not) and ((.severity | rank) < ($threshold | rank))) | not))
      # Restated below the threshold counts only with a supported
      # reclassification; otherwise the finding is carried at its prior severity.
      | ([ (.findings[] | .id? | select(valid_id)),
           (($unfiltered[0].findings // [])[] | .id? | select(valid_id and IN(.; $reclassified_ids[]))) ]) as $present_ids
      | .findings |= map(select((.id | valid_id and IN(.; $justified_ids[])) | not))
      | (reduce ($pf[] | select(IN(.id; $open_ids[]) and (IN(.id; $present_ids[], $resolved_ids[], $justified_ids[]) | not)))
           as $f ([]; if any(.[]; .id == $f.id) then . else . + [$f] end)) as $carried
      # Below the posting threshold a carried finding stays in the ledger
      # (append_prior_findings_projection) and is not shown.
      | .findings = (.findings + [ $carried[]
          | select((.severity | rank) >= ($threshold | rank))
          | (if (.file | type) == "string" and .file != "" then .file else "N/A" end) as $file
          | {severity, category, file: $file,
             description: ("Still open from an earlier review: " + .severity + " " + .category + " in "
               + (if $file == "N/A" then "the PR" else $file end)
               + (if (.line | type) == "number" then ":" + (.line | tostring) else "" end)
               + ". This review neither restated nor resolved it."),
             id, carried: true}
            + (if (.line | type == "number" and . > 0 and floor == .) then {line} else {} end)
            + (if (.actionable | type) == "boolean" then {actionable} else {} end)
            + (if (.dimension | type == "string" and test("^[a-z0-9][a-z0-9-]{0,63}$")) then {dimension} else {} end) ])
    end
  ' "${result_file}"
}

# Write the machine-readable projection into the body: the findings only when
# every schema-validated finding can be represented safely, otherwise a
# withheld sentinel. A lossy projection could turn a failed sub-agent
# into an apparently clean dimension on the next re-review. Low-severity
# challenger failures are non-dimensional and retain the pre-challenger findings.
# A dimension failure the severity filter removed (info-tier failures) must
# still suppress the projection.
#
# From fullsend-ai/agents scripts/post-review.src.sh
# @ ce2eedd097dcccf17e29f4a7cd337ec4d95d7194. Local changes:
#   - The allowed categories are the reviewer rows' `categories` in the
#     registry, limited to scripts/stock/review-categories.json when that file
#     exists, so the stock pre-script accepts every projected finding.
#   - A host adapter finding (CodeRabbit) is in the ledger like a reviewer's
#     when the relay gave it a reviewer category, with `dimension` the
#     adapter's id. CodeRabbit re-reviews only the commits since the last
#     review (fetch-coderabbit-context.sh), so it does not report an earlier
#     finding again: the ledger carries it, and the next review answers its
#     id like any other. One still in the adapter's own category (the relay
#     failed) is left out, because the stock pre-script rejects a marker
#     holding a category it does not know.
#   - Each finding carries `id`, `actionable` and `dimension` when the result
#     has them, and the marker carries the posted `action`, in the layout the
#     stock scripts write, plus the stock ledger: open prior findings this
#     review did not repeat are carried, and dispositions are written so a
#     closed finding stays closed.
#   - A findings row that result.producers records as dispatched but not
#     returned counts as a failed dimension, because the agent may already
#     have dropped its info-tier failure finding.
#   - Findings the orchestrator raised itself (`dimension: orchestrator`) are
#     not a dimension's prior findings.
#   - Exactly one marker is always written, as the first line of the body: the
#     projection, or a withheld sentinel that cannot validate. pre-review.sh
#     accepts a comment only when it holds exactly one marker, so text inside
#     the body can never stand in for a marker the host did not write. First,
#     not last: the poster truncates an oversized body from the end, and the
#     Jira integration appends link definitions to the comment.
#
# Usage: append_prior_findings_projection <result.json> <unfiltered-result.json>
append_prior_findings_projection() {
  local result_file="$1" unfiltered_file="$2"
  local registry="${FULLSEND_CONFIG_DIR:-}/dimensions.json"
  local stock_categories="${FULLSEND_CONFIG_DIR:-}/scripts/stock/review-categories.json"
  local projection="" projected="" marker encoded cr_marker
  local prior='{"findings":[]}' mints
  [[ -f "${stock_categories}" ]] || stock_categories=/dev/null
  # The prior ledger pre-review.sh validated (ids already minted there).
  if [[ -n "${PRIOR_REVIEW_FILE:-}" && -s "${PRIOR_REVIEW_FILE}" ]]; then
    prior="$(jq -ce 'select(type == "object" and (.findings | type) == "array")' "${PRIOR_REVIEW_FILE}" 2>/dev/null)" \
      || prior='{"findings":[]}'
  fi
  # Opaque ids for findings this review raised for the first time.
  # One per finding this review could raise, so none is ever left without one.
  local mint_count=256
  if [[ -f "${unfiltered_file}" ]]; then
    mint_count=$(( $(jq '[(.findings // [])[]?, (.producers.challenger.removed_findings // [])[]?] | length' "${unfiltered_file}" 2>/dev/null || echo 0) + 256 ))
  fi
  mints="$(od -An -N"$(( mint_count * 8 ))" -tx1 /dev/urandom | tr -d ' \n' | fold -w16 | head -n "${mint_count}" | sed 's/^/f_/' | jq -R . | jq -sc .)"
  if [[ -f "${registry}" && -f "${unfiltered_file}" ]]; then
    projected="$(jq -c --slurpfile unfiltered "${unfiltered_file}" --slurpfile registry "${registry}" \
      --slurpfile stock "${stock_categories}" --slurpfile priorf <(printf '%s' "${prior}") --argjson mints "${mints}" \
      --arg threshold "${REVIEW_FINDING_SEVERITY_THRESHOLD:-low}" '
      def host_category:
        IN($registry[0].dimensions[] | select(.kind == "cli-adapter") | .categories[]?);
      def allowed_category:
        IN($registry[0].dimensions[] | select(.kind != "cli-adapter") | .categories[]?)
        and (($stock | length) == 0 or (($stock[0] | type) == "array" and IN($stock[0][])));
      def safe_path:
        type == "string" and length > 0 and . != "N/A" and
        test("^[ -~]+$") and
        (test("(^/|/$|//|(^|/)\\.\\.?(/|$)|[\\\\\\r\\n<>])") | not);
      def non_dimensional_category:
        type == "string" and IN(
          "protected-path", "provenance-warning", "scope-authorization-implicit"
        );
      def non_dimensional_finding:
        (.category | non_dimensional_category) or
        (.dimension == "orchestrator" and .category != "sub-agent-failure") or
        (.category == "sub-agent-failure" and .severity == "low");
      def projectable:
        (.category | type == "string" and allowed_category) and (.file == "N/A" or (.file | safe_path));
      ($priorf[0]) as $prior
      | (.findings // []) as $findings
      | ($findings | map(select((non_dimensional_finding or (.category | host_category)) | not))) as $dimension_findings
      | [$registry[0].dimensions[]
          | select(.kind != "cli-adapter" and ((.output // "findings") == "findings"))
          | .id] as $findings_rows
      | (($unfiltered[0].producers // {}) | if type == "object" then . else {} end) as $run
      # The agent may already have dropped an info-tier failure finding, so
      # also read result.producers: a findings row dispatched but not
      # returned failed.
      | (($run.raised // {}) | if type == "object" then keys else [] end) as $raised_ids
      | (($run.returned | type) == "array" and (($run.dispatched // []) | any(.[];
          . as $id | ($id | IN($findings_rows[])) and ($id | IN($run.returned[], $raised_ids[]) | not)))) as $unreturned
      | ((($unfiltered[0].findings // [])
          | any(.[]; .category == "sub-agent-failure" and (non_dimensional_finding | not)))
          or $unreturned) as $dimension_failed
      | if (.action | IN("approve", "request-changes", "comment", "reject"))
          and ($dimension_findings | all(.[]; projectable))
          # Findings hidden by the posting threshold too: dropping one would
          # let the CodeRabbit checkpoint move past the code it is on.
          and (($unfiltered[0].findings // [])
               | map(select((non_dimensional_finding or (.category | host_category)) | not))
               | all(.[]; projectable))
          and ($dimension_failed | not) then
          # The ledger, as the stock post-script keeps it: every current
          # finding, every prior finding still open that this review did not
          # repeat, and the closed ones with their dispositions, so the next
          # review answers the same list instead of starting over.
          def valid_id: type == "string" and test("^f_[A-Za-z0-9]+$");
          def closed_status: IN("resolved_by_change", "dismissed_by_human");
          # A host adapter is no reviewer: the next review routes a prior
          # finding to the staged persona its dimension names, and answers one
          # whose dimension is not staged `open` without re-reviewing it. So
          # an adapter finding is recorded under the reviewer that owns its
          # category, or with no dimension (routed by category).
          def adapter_dimension: IN($registry[0].dimensions[] | select(.kind == "cli-adapter") | .id);
          def reviewer_for($c):
            first($registry[0].dimensions[]
                  | select(.kind != "cli-adapter" and ((.output // "findings") == "findings") and IN($c; .categories[]?))
                  | .id) // null;
          def project:
            {severity, category, file: (if .file == "N/A" then null else .file end)}
            + (if (.id | valid_id) then {id} else {} end)
            + (if (.line | type == "number" and . > 0 and floor == .) then {line} else {} end)
            + (if (.actionable | type) == "boolean" then {actionable} else {} end)
            + (if (.dimension | type == "string" and test("^[a-z0-9][a-z0-9-]{0,63}$")) | not then {}
               elif (.dimension | adapter_dimension) then
                 (reviewer_for(.category) as $r | if $r == null then {} else {dimension: $r} end)
               else {dimension} end);
          ([ ($prior.dispositions // [])[] | select(type == "object" and (.id | valid_id)) ]) as $pdisp
          | ([ ($prior.findings // [])[] | select(.id | valid_id) ]) as $pf
          | ([ $pf[] | .id as $id | ($pdisp | map(select(.id == $id)) | last) as $d
               | select($d != null and ($d.status | closed_status)) | {id, status: $d.status} ]) as $prior_closed
          | ([ $prior_closed[].id ]) as $prior_closed_ids
          | ([ $pf[].id | select(IN($prior_closed_ids[]) | not) ]) as $prior_open_ids
          # The agent answers open prior ids. Only the host may record a human
          # dismissal, so the agent cannot close a finding that way.
          # As in the stock post-script, an answer the findings contradict
          # leaves the finding open: resolved while this review still reports
          # its id, or reclassified with no finding carrying its id.
          # Reported: what this review found (the unfiltered findings), and
          # earlier findings a Justifications claim took out of this review only.
          | ([ ($unfiltered[0].findings // [])[] | .id | select(valid_id) ]) as $carrying_ids
          | ([ ($unfiltered[0].producers.challenger.removed_findings // [])[]?
               | select(type == "object" and .challenger_action == "justified") | .id | select(valid_id) ]) as $justified_ids
          | ($carrying_ids + $justified_ids) as $reported_ids
          | (reduce ((.dispositions // [])[]
                | select(type == "object" and (.id | valid_id) and IN(.id; $prior_open_ids[])
                         and (.status | IN("open", "resolved_by_change", "reclassified"))))
               as $d ({}; .[$d.id] = {id: $d.id, status:
                   (if $d.status == "resolved_by_change" and IN($d.id; $reported_ids[]) then "open"
                    elif $d.status == "reclassified" and (IN($d.id; $carrying_ids[]) | not) then "open"
                    else $d.status end)}) | [.[]]) as $answered
          | ([ $answered[] | select(.status | closed_status) | .id ]) as $newly_closed_ids
          # As in the stock post-script, an open prior id keeps its prior
          # severity and category; only a supported reclassification changes
          # them.
          | ([ $answered[] | select(.status == "reclassified") | .id ]) as $reclassified_ids
          | (reduce ($pf[] | select(IN(.id; $prior_open_ids[]))) as $p ({}; .[$p.id] = {severity: $p.severity, category: $p.category})) as $prior_class
          | def anchor:
              if (.id | valid_id) and ($prior_class[.id] != null) and (IN(.id; $reclassified_ids[]) | not)
              then . + $prior_class[.id] else . end;
            .
          # Current findings keep a copied open prior id; any other id is minted.
          | (reduce $dimension_findings[] as $f ({out: [], seen: [], i: 0};
                (($f.id | valid_id) and IN($f.id; $prior_open_ids[]) and (IN($f.id; .seen[]) | not)
                 and (IN($f.id; $newly_closed_ids[]) | not)) as $keep
                | (if $keep then $f.id else $mints[.i] end) as $nid
                | .out += [$f + {id: $nid} | project | anchor] | .seen += [$nid]
                | if $keep then . else .i += 1 end)) as $acc
          | $acc.out as $current
          | ([ $current[].id ]) as $current_ids
          # Restated below the posting threshold (the challenger downgraded
          # it): still open, at the severity this review gave it.
          | (reduce ($unfiltered[0].findings // [])[] as $f ([];
                if ($f.id | valid_id) and IN($f.id; $prior_open_ids[]) and (IN($f.id; $current_ids[]) | not)
                   and (IN($f.id; $newly_closed_ids[]) | not) and (any(.[]; .id == $f.id) | not)
                   and ($f | (non_dimensional_finding or (.category | host_category)) | not)
                   and ($f | projectable)
                then . + [$f | project | anchor] else . end)) as $restated_hidden
          # Raised for the first time below the posting threshold: not shown,
          # but in the ledger with a new id, like an earlier one. Otherwise
          # a CodeRabbit finding hidden this way would be lost once the
          # checkpoint moves past the code it is on.
          | def rank: {"info": 0, "low": 1, "medium": 2, "high": 3, "critical": 4}[.] // 1;
            .
          | (reduce ($unfiltered[0].findings // [])[] as $f ({out: [], i: $acc.i};
                if (($f.id | valid_id) and IN($f.id; $prior_open_ids[], $prior_closed_ids[])) | not
                   and (($f.severity | rank) < ($threshold | rank))
                   and ($f | (non_dimensional_finding or (.category | host_category)) | not)
                   and ($f | projectable)
                then .out += [$f + {id: $mints[.i]} | project] | .i += 1 else . end)) as $new_hidden_acc
          # Justified for this review only, raised for the first time: open in
          # the ledger with a new id, so a later review (or the same head
          # after the claim is withdrawn) still answers it.
          | (reduce ([ ($unfiltered[0].producers.challenger.removed_findings // [])[]?
                       | select(type == "object" and .challenger_action == "justified" and ((.id | valid_id) | not)) ])[] as $f
               ($new_hidden_acc;
                if ($f | (non_dimensional_finding or (.category | host_category)) | not) and ($f | projectable)
                then .out += [$f + {id: $mints[.i]} | project] | .i += 1 else . end)) as $new_hidden_acc
          | ($restated_hidden + $new_hidden_acc.out) as $restated_hidden
          | ([ $restated_hidden[].id ]) as $restated_ids
          # Normally empty: carry_open_prior_findings already added these to
          # the findings. Kept so the ledger holds them if that step failed.
          | ([ $pf[] | select(IN(.id; $prior_open_ids[]) and (IN(.id; $current_ids[], $restated_ids[]) | not)
                               and (IN(.id; $newly_closed_ids[]) | not)) | project ]) as $carried_open
          | ([ $pf[] | select(IN(.id; $prior_closed_ids[]) or IN(.id; $newly_closed_ids[])) | project ]
             | if length > 100 then .[(length - 100):] else . end) as $closed_rows
          | ([ $closed_rows[].id ]) as $closed_ids
          | {
              version: 2,
              action,
              findings: ($current + $restated_hidden + $carried_open + $closed_rows)
            }
            + ([ ($answered[] | select(.status | closed_status | not)),
                 ($answered[] | select((.status | closed_status) and IN(.id; $closed_ids[]))),
                 ($prior_closed[] | select(IN(.id; $closed_ids[]))) ]
               | if length > 0 then {dispositions: .} else {} end)
        else empty
        end
    ' "${result_file}")" || {
      echo "::warning::Prior-findings projection could not be computed; the next re-review runs as a first review" >&2
      projected=""
    }
    projection="${projected}"
  fi
  # Nothing to project: still write a marker, one whose payload the stock
  # pre-script rejects, so the next run is a full first review and text in the
  # body can never stand in for a marker the host did not write.
  [[ -n "${projection}" ]] || projection='{"version":2,"withheld":true}'
  encoded="$(printf '%s' "${projection}" | base64 | tr -d '\n')"
  marker="<!-- fullsend:review-findings-v2:${encoded} -->"
  # The head CodeRabbit reviewed through, for the next run (coderabbit-memory.sh).
  # Only beside a real ledger: CodeRabbit's earlier findings live there, so a
  # withheld ledger means the next run must review CodeRabbit's code in full.
  cr_marker=""
  if [[ "${projection}" != '{"version":2,"withheld":true}' ]]; then
    cr_marker="$(bash "${POST_REVIEW_SCRIPT_DIR}/coderabbit-memory.sh" marker "${result_file}" "${unfiltered_file}" 2>/dev/null || true)"
  fi
  jq --arg marker "${marker}" --arg cr_marker "${cr_marker}" '
    # pre-review.sh rejects a comment with a second marker or a history
    # delimiter, so a copy of either in the body would cost the next run its
    # prior findings.
    def strip_reserved:
      gsub("(?m)^<!-- fullsend:review-findings-v[12]:[A-Za-z0-9+/=]+ -->\\r?$"; "")
      | gsub("(?m)^<!-- coderabbit-memory-v1:[A-Za-z0-9+/=]+ -->\\r?$"; "")
      | gsub("<!-- sticky:history-(start|end) -->"; "")
      | gsub("(?m)^<summary>Previous run( \\([0-9]+\\))?</summary>\\r?$"; "");
    # Removing a substring can join its neighbours into a new reserved string,
    # so repeat until nothing changes. Each changing pass shortens the body.
    def strip_reserved_fixpoint:
      . as $in | strip_reserved | if . == $in then . else strip_reserved_fixpoint end;
    .body = (
      if (.body | type) == "string" then .body else "" end
      | strip_reserved_fixpoint
    )
    | .body = ($marker + "\n" + (if $cr_marker == "" then "" else $cr_marker + "\n" end) + .body)
  ' "${result_file}"
}

# Usage: pr_file_list_incomplete <fetched-count> <expected-count>
# True when the fetched list cannot be shown to hold every changed file. The
# pull-request files endpoint stops at 3000 entries even when paginated, so a
# larger PR would otherwise pass the protected-path gate on a cut-off list.
pr_file_list_incomplete() {
  [[ "${1:-}" =~ ^[0-9]+$ && "${2:-}" =~ ^[0-9]+$ ]] || return 0
  (( $1 < $2 ))
}

run_self_test() {
  # Current-mode fixtures must not inherit a legacy replay opt-in; the legacy
  # fixtures set it inside legacy_transform.
  unset FULLSEND_LEGACY_SINGLE_CHECK
  local fail=0 tmp
  tmp=$(mktemp -d)
  cleanup_self_test() { rm -rf "${tmp}"; }
  trap cleanup_self_test EXIT

  # The visible ## TODO block, without the collapsed review details.
  todo_of() {
    awk '/^## TODO$/{p=1;next} /^## |^<details>/{p=0} p' <<<"$1"
  }

  # Every adapter credential the registry names reaches this script through
  # env.runner, so the unset line at the top must list it. Only the top-level
  # env.runner mapping counts: a mention elsewhere in the harness does not.
  # The workflow hands them over in one secret (FULLSEND_GITHUB_RUNNER_SECRETS).
  local cred_name unset_line runner_env shim missing_creds=""
  shim="${POST_REVIEW_SCRIPT_DIR}/../../.github/workflows/fullsend.yaml"
  unset_line="$(grep -m1 -E '^unset CODERABBIT_API_KEY' "${POST_REVIEW_SCRIPT_DIR}/post-review.sh")"
  runner_env="$(awk '
    /^[^[:space:]#]/ { in_env = ($0 ~ /^env:[[:space:]]*$/); in_runner = 0; next }
    in_env && /^  [^[:space:]#]/ { in_runner = ($0 ~ /^  runner:[[:space:]]*$/); next }
    in_runner && /^    [A-Z]/ { print }
  ' "${POST_REVIEW_SCRIPT_DIR}/../harness/review.yaml")"
  while IFS= read -r cred_name; do
    [[ -n "${cred_name}" ]] || continue
    if [[ " ${unset_line#unset } " != *" ${cred_name} "* ]] \
      || ! grep -qxF "    ${cred_name}: \"\${${cred_name}}\"" <<<"${runner_env}" \
      || { [[ -f "${shim}" ]] && ! grep -qF 'FULLSEND_GITHUB_RUNNER_SECRETS: ${{ secrets.FULLSEND_GITHUB_RUNNER_SECRETS }}' "${shim}"; }; then
      missing_creds+=" ${cred_name}"
    fi
  done < <(jq -r '[.dimensions[] | select(.kind == "cli-adapter") | .host.credentials // {}
    | .url_env, .username_env, .token_env | select(type == "string" and . != "")] | unique[]' \
    "${POST_REVIEW_SCRIPT_DIR}/../dimensions.json")
  if [[ -z "${unset_line}" || -n "${missing_creds}" ]]; then
    echo "FAIL adapter credentials: not unset here, not in env.runner, or the workflow does not pass the runner secrets:${missing_creds:- (no unset line)}" >&2
    fail=1
  else
    echo "PASS adapter credentials are unset before any child"
  fi

  # Relative FULLSEND_DIR must still resolve when CWD is not the workspace
  # (post_script runs in runDir). Without this, labels/Type/Result collapse.
  local resolved_from_rundir
  resolved_from_rundir="$(
    cd "${tmp}"
    FULLSEND_DIR=".fullsend"
    unset GITHUB_WORKSPACE
    resolve_fullsend_config_dir
  )"
  if [[ "${resolved_from_rundir}" != /* ]] || [[ ! -f "${resolved_from_rundir}/dimensions.json" ]]; then
    echo "FAIL config-dir: relative FULLSEND_DIR from runDir did not resolve to dimensions.json (${resolved_from_rundir})" >&2
    fail=1
  else
    echo "PASS relative FULLSEND_DIR resolves from runDir to ${resolved_from_rundir}"
  fi

  local resolved_via_workspace
  resolved_via_workspace="$(
    cd "${tmp}"
    FULLSEND_DIR=".fullsend"
    # POST_REVIEW_SCRIPT_DIR is the directory of this script (.fullsend/scripts).
    GITHUB_WORKSPACE="$(cd "${POST_REVIEW_SCRIPT_DIR}/../.." && pwd)"
    resolve_fullsend_config_dir
  )"
  if [[ ! -f "${resolved_via_workspace}/dimensions.json" ]]; then
    echo "FAIL config-dir: GITHUB_WORKSPACE-relative FULLSEND_DIR missed dimensions.json (${resolved_via_workspace})" >&2
    fail=1
  else
    echo "PASS GITHUB_WORKSPACE-relative FULLSEND_DIR resolves to ${resolved_via_workspace}"
  fi

  # Legacy replay: the host opts into the pre-multi-check single-row contract
  # through the environment, never through model-authored result fields. Only
  # fixtures that intentionally exercise that old shape use it.
  legacy_transform() {
    ( export FULLSEND_LEGACY_SINGLE_CHECK=1; transform_review_result "$1" )
  }

  render_fixture() {
    local name="$1" want_action="$2" json="$3" mode="${4:-current}" body
    printf '%s' "${json}" > "${tmp}/${name}.json"
    if [[ "${mode}" == "legacy" ]]; then
      legacy_transform "${tmp}/${name}.json" > "${tmp}/${name}-out.json"
    else
      transform_review_result "${tmp}/${name}.json" > "${tmp}/${name}-out.json"
    fi
    if [[ "$(jq -r .action "${tmp}/${name}-out.json")" != "${want_action}" ]]; then
      echo "FAIL ${name}: expected action=${want_action}" >&2
      fail=1
      return
    fi
    body=$(jq -r .body "${tmp}/${name}-out.json")
    if ! grep -q '## Change summary' <<<"${body}" ||
       ! grep -q '## Status' <<<"${body}" ||
       ! grep -q '### Signals' <<<"${body}" ||
       ! grep -q '<summary>🔍 <strong>Review details</strong>' <<<"${body}" ||
       grep -q '### Verification' <<<"${body}" ||
       grep -q '### Jira acceptance criteria' <<<"${body}" ||
       grep -q '## Decision needed' <<<"${body}" ||
       grep -q '### Readiness checks' <<<"${body}" ||
       grep -q '## Next steps' <<<"${body}"; then
      echo "FAIL ${name}: required rendered sections missing or retired sections present" >&2
      fail=1
      return
    fi
    echo "PASS ${name} (${want_action})"
  }

  local common
  common='"schema_version":"3","pr_number":1,"repo":"o/r","head_sha":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","change_summary":"Changes a small frontend helper without changing authorization.","risk":{"level":"low","why":"The change is isolated to one internal helper."},"confidence":{"level":"high","why":"The complete diff and matching unit evidence were inspected."},"producers":{"dispatched":[],"adapters":[],"skipped":[],"returned":[],"raised":{},"challenger":{"status":"skipped","reason":"no findings to adjudicate"}}'

  render_fixture approve approve "{${common},\"findings\":[],\"product_ask\":{\"status\":\"none\"},\"inspected\":{\"summary\":\"Read the PR body and full diff.\"}}"

  render_fixture request-changes request-changes "{${common},\"findings\":[{\"severity\":\"high\",\"category\":\"correctness\",\"file\":\"a.ts\",\"line\":12,\"description\":\"Empty state throws.\",\"why\":\"The supported empty route reaches an unguarded map.\",\"remediation\":\"Guard the list and add an empty-state test.\"}],\"product_ask\":{\"status\":\"aligned\"}}"

  render_fixture needs-human comment "{${common},\"findings\":[],\"todo\":[{\"category\":\"judgement\",\"text\":\"Decide which product scope this PR implements.\"}],\"product_ask\":{\"status\":\"mismatch-justified\",\"needs_human\":true}}"

  local jira_config body
  jira_config="${tmp}/jira-config"
  mkdir -p "${jira_config}/.run"
  write_default_jira_snapshot() {
    cat > "${jira_config}/.run/jira.json" <<'JSON'
{
  "key": "RHOAIENG-100655",
  "url": "https://jira.example.test/browse/RHOAIENG-100655",
  "issues": [
    {"key": "RHOAIENG-100580", "url": "https://jira.example.test/browse/RHOAIENG-100580"},
    {"key": "RHOAIENG-100583", "url": "https://jira.example.test/browse/RHOAIENG-100583"},
    {"key": "RHOAIENG-100655", "url": "https://jira.example.test/browse/RHOAIENG-100655"},
    {"key": "bad]\n[more]\n@org/team\n<script>alert(1)</script>", "url": "https://jira.example.test/browse/RHOAIENG-100655"}
  ]
}
JSON
  }
  write_default_jira_snapshot
  render_jira_fixture() {
    local name="$1"
    (
      export FULLSEND_CONFIG_DIR="${jira_config}"
      transform_review_result "${tmp}/${name}.json" > "${tmp}/${name}-out.json"
    )
  }
  printf '%s' "{${common},\"product_ask\":{\"status\":\"mismatch-unjustified\",\"mismatched\":[\"Jira asks for export\"]}}" > "${tmp}/product-ask.json"
  render_jira_fixture product-ask
  if ! jq -e '.action == "comment" and .risk.level == "low" and .confidence.level == "low" and (.confidence.why | contains("Jira"))' "${tmp}/product-ask-out.json" >/dev/null; then
    echo "FAIL product-ask: want confidence floor only (risk unchanged) + comment" >&2
    fail=1
  elif jq -e '(.risk.why // "") | contains("Jira")' "${tmp}/product-ask-out.json" >/dev/null; then
    echo "FAIL product-ask: host must not rewrite risk why for ask drift" >&2
    fail=1
  else
    echo "PASS product-ask floors confidence only; risk unchanged"
  fi

  # Multi-issue product-ask: overall computed from per-issue statuses.
  printf '%s' "{${common},\"product_ask\":{\"status\":\"aligned\",\"issues\":[{\"key\":\"RHOAIENG-100580\",\"url\":\"https://jira.example.test/browse/RHOAIENG-100580\",\"status\":\"aligned\",\"aligned\":[\"Export feature matches.\"]},{\"key\":\"RHOAIENG-100583\",\"url\":\"https://jira.example.test/browse/RHOAIENG-100583\",\"status\":\"mismatch-unjustified\",\"mismatched\":[\"Jira asks for import.\"],\"needs_human\":true}]}}" > "${tmp}/pa-multi.json"
  render_jira_fixture pa-multi
  body=$(jq -r .body "${tmp}/pa-multi-out.json")
  if ! grep -qF '**Overall:** `mismatch-unjustified` · needs human review' <<<"${body}"; then
    echo "FAIL pa-multi: Overall line missing or wrong" >&2
    fail=1
  elif ! grep -qF '### [RHOAIENG-100580](https://jira.example.test/browse/RHOAIENG-100580)' <<<"${body}"; then
    echo "FAIL pa-multi: first issue heading missing" >&2
    fail=1
  elif ! grep -qF '### [RHOAIENG-100583](https://jira.example.test/browse/RHOAIENG-100583)' <<<"${body}"; then
    echo "FAIL pa-multi: second issue heading missing" >&2
    fail=1
  elif ! jq -e '.confidence.level == "low"' "${tmp}/pa-multi-out.json" >/dev/null; then
    echo "FAIL pa-multi: confidence floor not applied from computed overall" >&2
    fail=1
  else
    echo "PASS pa-multi: overall computed, per-issue headings, confidence floored"
  fi

  # Single-issue product-ask: key linked on status line, no Overall.
  printf '%s' "{${common},\"product_ask\":{\"status\":\"aligned\",\"issues\":[{\"key\":\"RHOAIENG-100655\",\"url\":\"https://jira.example.test/browse/RHOAIENG-100655\",\"status\":\"aligned\",\"aligned\":[\"Fixes the bug.\"]}]}}" > "${tmp}/pa-single.json"
  render_jira_fixture pa-single
  body=$(jq -r .body "${tmp}/pa-single-out.json")
  if grep -qF '**Overall:**' <<<"${body}"; then
    echo "FAIL pa-single: Overall line should not appear for one issue" >&2
    fail=1
  elif ! grep -qF '[RHOAIENG-100655](https://jira.example.test/browse/RHOAIENG-100655)' <<<"${body}"; then
    echo "FAIL pa-single: key link missing on status line" >&2
    fail=1
  elif ! grep -qF '**Status:** `aligned`' <<<"${body}"; then
    echo "FAIL pa-single: Status line missing" >&2
    fail=1
  else
    echo "PASS pa-single: single issue renders linked status, no Overall"
  fi

  # Hostile issue metadata cannot escape the link or inject Markdown/HTML.
  printf '%s' "{${common},\"product_ask\":{\"status\":\"aligned\",\"issues\":[{\"key\":\"RHOAIENG-100655\",\"url\":\"https://example.com)\\n\\n@org/team\\n\\n[more](https://example.com\",\"status\":\"aligned\",\"aligned\":[\"Safe link only.\"]},{\"key\":\"bad]\\n[more]\\n@org/team\\n<script>alert(1)</script>\",\"url\":\"https://example.com\",\"status\":\"aligned\",\"aligned\":[\"Hostile key only.\"]}]}}" > "${tmp}/pa-hostile.json"
  render_jira_fixture pa-hostile
  body=$(jq -r .body "${tmp}/pa-hostile-out.json")
  if ! grep -qF '[RHOAIENG-100655](https://jira.example.test/browse/RHOAIENG-100655)' <<<"${body}"; then
    echo "FAIL pa-hostile: trusted issue link missing" >&2
    fail=1
  elif grep -qF -e 'https://example.com)' \
                -e '[more](https://example.com' \
                -e '<script>' \
                -e '@org/team' <<<"${body}"; then
    echo "FAIL pa-hostile: hostile URL, Markdown, HTML, or mention reached the body" >&2
    fail=1
  elif grep -qF 'bad]' <<<"${body}"; then
    echo "FAIL pa-hostile: hostile key reached the body" >&2
    fail=1
  elif ! grep -qF '### Linked Jira issue' <<<"${body}"; then
    echo "FAIL pa-hostile: unresolved issue heading missing" >&2
    fail=1
  else
    echo "PASS pa-hostile: trusted link kept, hostile key omitted, metadata escaped"
  fi

  # Hostile aligned/mismatched prose: strip comments before mention suppression,
  # escape HTML, keep newlines. Comment-separated @mentions must not go live.
  printf '%s' "{${common},\"product_ask\":{\"status\":\"aligned\",\"issues\":[{\"key\":\"RHOAIENG-100655\",\"url\":\"https://jira.example.test/browse/RHOAIENG-100655\",\"status\":\"aligned\",\"aligned\":[\"Matches.\\n\\n<!-- hide -->\\n## Injected\\n<script>alert(1)</script>\\n@<!-- conceal -->org/team\"],\"mismatched\":[\"Drift.\\n<!-- x -->\\n<details>\\n@<!-- hide -->alice\"]}]}}" > "${tmp}/pa-prose.json"
  render_jira_fixture pa-prose
  body=$(jq -r .body "${tmp}/pa-prose-out.json")
  if ! grep -qF 'Matches.' <<<"${body}"; then
    echo "FAIL pa-prose: aligned prose missing" >&2
    fail=1
  elif grep -qF -e '<!-- hide -->' -e '<!-- x -->' -e '<!-- conceal -->' <<<"${body}"; then
    echo "FAIL pa-prose: injected HTML comment leaked into body" >&2
    fail=1
  elif grep -qF '<script>' <<<"${body}"; then
    echo "FAIL pa-prose: raw script tag leaked into body" >&2
    fail=1
  elif ! grep -qF '&lt;script>alert(1)&lt;/script>' <<<"${body}"; then
    echo "FAIL pa-prose: HTML was not escaped" >&2
    fail=1
  elif ! grep -qF '&lt;details>' <<<"${body}"; then
    echo "FAIL pa-prose: mismatched HTML was not escaped" >&2
    fail=1
  elif grep -qF 'Matches. ## Injected' <<<"${body}"; then
    echo "FAIL pa-prose: newlines were flattened into a single line" >&2
    fail=1
  elif ! grep -qE '^  ## Injected$' <<<"${body}"; then
    echo "FAIL pa-prose: multi-line prose was not kept as list continuation" >&2
    fail=1
  elif grep -qF -e '@org/team' -e '@alice' <<<"${body}"; then
    echo "FAIL pa-prose: comment-separated mention became a live @mention" >&2
    fail=1
  else
    echo "PASS pa-prose: comments stripped, HTML escaped, newlines kept, mentions suppressed"
  fi

  # Legacy product-ask without issues: same block as before.
  printf '%s' "{${common},\"product_ask\":{\"status\":\"aligned\",\"aligned\":[\"Matches.\"]}}" > "${tmp}/pa-legacy.json"
  transform_review_result "${tmp}/pa-legacy.json" > "${tmp}/pa-legacy-out.json"
  body=$(jq -r .body "${tmp}/pa-legacy-out.json")
  if grep -qF '**Overall:**' <<<"${body}"; then
    echo "FAIL pa-legacy: Overall line should not appear without issues" >&2
    fail=1
  elif ! grep -qF '**Status:** `aligned`' <<<"${body}"; then
    echo "FAIL pa-legacy: Status line missing" >&2
    fail=1
  elif ! grep -qF 'Matches.' <<<"${body}"; then
    echo "FAIL pa-legacy: aligned items missing" >&2
    fail=1
  else
    echo "PASS pa-legacy: legacy single-key renders unchanged"
  fi

  # Mixed fetch success/failure: aligned evaluation must still show fetch limits.
  cat > "${jira_config}/.run/jira.json" <<'JSON'
{
  "id": "jira-snapshot",
  "status": "ok",
  "key": "RHOAIENG-100580",
  "url": "https://jira.example.test/browse/RHOAIENG-100580",
  "issues": [
    {"key": "RHOAIENG-100580", "url": "https://jira.example.test/browse/RHOAIENG-100580", "summary": "Export"},
    {"key": "RHOAIENG-100583", "status": "error", "reason": "http-404"},
    {"key": "RHOAIENG-100655", "status": "error", "reason": "URLError"}
  ]
}
JSON
  printf '%s' "{${common},\"product_ask\":{\"status\":\"aligned\",\"issues\":[{\"key\":\"RHOAIENG-100580\",\"url\":\"https://jira.example.test/browse/RHOAIENG-100580\",\"status\":\"aligned\",\"aligned\":[\"Export feature matches.\"]}]}}" > "${tmp}/pa-partial.json"
  render_jira_fixture pa-partial
  body=$(jq -r .body "${tmp}/pa-partial-out.json")
  if ! grep -qF '**Status:** `aligned`' <<<"${body}"; then
    echo "FAIL pa-partial: aligned status missing" >&2
    fail=1
  elif ! grep -qF '**Evaluation limits:**' <<<"${body}"; then
    echo "FAIL pa-partial: evaluation-limit notice missing" >&2
    fail=1
  elif ! grep -qF '`RHOAIENG-100583` — could not fetch (`http-404`)' <<<"${body}"; then
    echo "FAIL pa-partial: failed key/reason not rendered" >&2
    fail=1
  elif ! grep -qF '`RHOAIENG-100655` — could not fetch (`URLError`)' <<<"${body}"; then
    echo "FAIL pa-partial: second failed key not rendered" >&2
    fail=1
  else
    echo "PASS pa-partial: mixed fetch failure surfaces evaluation limits"
  fi

  # Over-cap omitted keys: notice even when every fetched issue aligned.
  cat > "${jira_config}/.run/jira.json" <<'JSON'
{
  "id": "jira-snapshot",
  "status": "ok",
  "key": "RHOAIENG-100580",
  "url": "https://jira.example.test/browse/RHOAIENG-100580",
  "issues": [
    {"key": "RHOAIENG-100580", "url": "https://jira.example.test/browse/RHOAIENG-100580", "summary": "Export"}
  ],
  "omitted_keys": ["RHOAIENG-100511", "RHOAIENG-100512"]
}
JSON
  printf '%s' "{${common},\"product_ask\":{\"status\":\"aligned\",\"issues\":[{\"key\":\"RHOAIENG-100580\",\"url\":\"https://jira.example.test/browse/RHOAIENG-100580\",\"status\":\"aligned\",\"aligned\":[\"Export feature matches.\"]}]}}" > "${tmp}/pa-omitted.json"
  render_jira_fixture pa-omitted
  body=$(jq -r .body "${tmp}/pa-omitted-out.json")
  if ! grep -qF '**Evaluation limits:**' <<<"${body}"; then
    echo "FAIL pa-omitted: evaluation-limit notice missing" >&2
    fail=1
  elif ! grep -qF '`RHOAIENG-100511` — omitted (10-key cap)' <<<"${body}"; then
    echo "FAIL pa-omitted: first omitted key missing" >&2
    fail=1
  elif ! grep -qF '`RHOAIENG-100512` — omitted (10-key cap)' <<<"${body}"; then
    echo "FAIL pa-omitted: second omitted key missing" >&2
    fail=1
  elif grep -qF 'could not fetch' <<<"${body}"; then
    echo "FAIL pa-omitted: fetch-failure wording should not appear" >&2
    fail=1
  else
    echo "PASS pa-omitted: over-cap keys surface evaluation limits"
  fi

  # An issues[].key that is not a valid key never reaches the body; the label
  # comes from the host snapshot instead.
  cat > "${jira_config}/.run/jira.json" <<'JSON'
{
  "key": "RHOAIENG-100828",
  "url": "https://jira.example.test/browse/RHOAIENG-100828",
  "issues": [
    {"key": "RHOAIENG-100828", "url": "https://jira.example.test/browse/RHOAIENG-100828", "summary": "Sticky key"}
  ]
}
JSON
  printf '%s' "{${common},\"product_ask\":{\"status\":\"aligned\",\"issues\":[{\"key\":\"RHOA...\",\"url\":\"***/browse/RHOAIENG-100828\",\"status\":\"aligned\",\"aligned\":[\"Fixes the bug.\"]}]}}" > "${tmp}/pa-truncated.json"
  render_jira_fixture pa-truncated
  body=$(jq -r .body "${tmp}/pa-truncated-out.json")
  if ! grep -qF '[RHOAIENG-100828](https://jira.example.test/browse/RHOAIENG-100828)' <<<"${body}"; then
    echo "FAIL pa-truncated: snapshot key was not linked" >&2
    fail=1
  elif grep -qF -e 'RHOA...' -e '***' <<<"${body}"; then
    echo "FAIL pa-truncated: truncated or masked key reached the body" >&2
    fail=1
  elif ! grep -qF '**Status:** `aligned` · [RHOAIENG-100828]' <<<"${body}"; then
    echo "FAIL pa-truncated: status line lost the snapshot link" >&2
    fail=1
  else
    echo "PASS pa-truncated: snapshot key replaces a truncated/masked key"
  fi

  printf '%s' "{${common},\"product_ask\":{\"status\":\"aligned\",\"issues\":[{\"key\":\"***\",\"url\":\"***/browse/RHOAIENG-100828\",\"status\":\"aligned\",\"aligned\":[\"Fixes the bug.\"]}]}}" > "${tmp}/pa-masked.json"
  render_jira_fixture pa-masked
  body=$(jq -r .body "${tmp}/pa-masked-out.json")
  if ! grep -qF '[RHOAIENG-100828](https://jira.example.test/browse/RHOAIENG-100828)' <<<"${body}"; then
    echo "FAIL pa-masked: snapshot key was not linked" >&2
    fail=1
  elif grep -qF '***' <<<"${body}"; then
    echo "FAIL pa-masked: masked key reached the body" >&2
    fail=1
  else
    echo "PASS pa-masked: snapshot key replaces a masked key"
  fi

  # A well-formed key that contradicts the snapshot must not borrow the
  # snapshot key. Only masked or truncated metadata may use the fallback.
  printf '%s' "{${common},\"product_ask\":{\"status\":\"aligned\",\"issues\":[{\"key\":\"RHOAIENG-999999\",\"status\":\"aligned\",\"aligned\":[\"Fixes the bug.\"]}]}}" > "${tmp}/pa-conflict.json"
  render_jira_fixture pa-conflict
  body=$(jq -r .body "${tmp}/pa-conflict-out.json")
  if grep -qF 'RHOAIENG-100828' <<<"${body}"; then
    echo "FAIL pa-conflict: conflicting key was relabeled as the snapshot key" >&2
    fail=1
  elif grep -qF 'RHOAIENG-999999' <<<"${body}"; then
    echo "FAIL pa-conflict: unknown well-formed key reached the body" >&2
    fail=1
  elif ! grep -qF '**Status:** `aligned`' <<<"${body}"; then
    echo "FAIL pa-conflict: status line missing" >&2
    fail=1
  else
    echo "PASS pa-conflict: well-formed key never borrows the snapshot key"
  fi

  # The same conflict carrying the snapshot issue's URL must not be recovered
  # through URL matching: a well-formed key that cannot be claimed is final.
  printf '%s' "{${common},\"product_ask\":{\"status\":\"aligned\",\"issues\":[{\"key\":\"RHOAIENG-999999\",\"url\":\"https://jira.example.test/browse/RHOAIENG-100828\",\"status\":\"aligned\",\"aligned\":[\"Fixes the bug.\"]}]}}" > "${tmp}/pa-conflict-url.json"
  render_jira_fixture pa-conflict-url
  body=$(jq -r .body "${tmp}/pa-conflict-url-out.json")
  if grep -qF 'RHOAIENG-100828' <<<"${body}"; then
    echo "FAIL pa-conflict-url: conflicting key was relabeled via URL recovery" >&2
    fail=1
  elif grep -qF 'RHOAIENG-999999' <<<"${body}"; then
    echo "FAIL pa-conflict-url: unknown well-formed key reached the body" >&2
    fail=1
  elif ! grep -qF '**Status:** `aligned`' <<<"${body}"; then
    echo "FAIL pa-conflict-url: status line missing" >&2
    fail=1
  else
    echo "PASS pa-conflict-url: URL recovery cannot relabel a claimed-key conflict"
  fi

  # In a multi-issue snapshot, an exact match claims one key; a later
  # malformed entry without a matching URL must stay unlabeled rather than
  # inherit the snapshot's remaining key.
  cat > "${jira_config}/.run/jira.json" <<'JSON'
{
  "issues": [
    {"key": "RHOAIENG-100828", "url": "https://jira.example.test/browse/RHOAIENG-100828", "summary": "First"},
    {"key": "RHOAIENG-100829", "url": "https://jira.example.test/browse/RHOAIENG-100829", "summary": "Second"}
  ]
}
JSON
  printf '%s' "{${common},\"product_ask\":{\"status\":\"aligned\",\"issues\":[{\"key\":\"RHOAIENG-100828\",\"url\":\"https://jira.example.test/browse/RHOAIENG-100828\",\"status\":\"aligned\",\"aligned\":[\"First matches.\"]},{\"key\":\"***\",\"status\":\"aligned\",\"aligned\":[\"Second matches.\"]}]}}" > "${tmp}/pa-multi-orphan.json"
  render_jira_fixture pa-multi-orphan
  body=$(jq -r .body "${tmp}/pa-multi-orphan-out.json")
  if ! grep -qF '[RHOAIENG-100828](https://jira.example.test/browse/RHOAIENG-100828)' <<<"${body}"; then
    echo "FAIL pa-multi-orphan: exact-match key lost its link" >&2
    fail=1
  elif grep -qF 'RHOAIENG-100829' <<<"${body}"; then
    echo "FAIL pa-multi-orphan: malformed entry inherited the remaining snapshot key" >&2
    fail=1
  elif ! grep -qF '### Linked Jira issue' <<<"${body}"; then
    echo "FAIL pa-multi-orphan: unresolved heading missing" >&2
    fail=1
  else
    echo "PASS pa-multi-orphan: multi-issue snapshot does not exhaust into a malformed entry"
  fi

  # A key-only snapshot exists: a well-formed producer key that is absent from
  # it must not be published as the evaluated ticket.
  cat > "${jira_config}/.run/jira.json" <<'JSON'
{
  "issues": [
    {"key": "RHOAIENG-100828", "summary": "Key-only host snapshot"}
  ]
}
JSON
  printf '%s' "{${common},\"product_ask\":{\"status\":\"aligned\",\"issues\":[{\"key\":\"RHOAIENG-999999\",\"status\":\"aligned\",\"aligned\":[\"Fixes the bug.\"]}]}}" > "${tmp}/pa-keyonly.json"
  render_jira_fixture pa-keyonly
  body=$(jq -r .body "${tmp}/pa-keyonly-out.json")
  if grep -qF 'RHOAIENG-999999' <<<"${body}"; then
    echo "FAIL pa-keyonly: producer key outside a key-only snapshot reached the body" >&2
    fail=1
  elif ! grep -qF '**Status:** `aligned`' <<<"${body}"; then
    echo "FAIL pa-keyonly: status line missing" >&2
    fail=1
  else
    echo "PASS pa-keyonly: key-only snapshot still rejects keys it does not contain"
  fi

  # Mixed fetch success/failure: the snapshot holds two distinct keys, so an
  # unusable producer key must stay unlabeled instead of taking the one key
  # that happened to fetch.
  cat > "${jira_config}/.run/jira.json" <<'JSON'
{
  "issues": [
    {"key": "RHOAIENG-100580", "url": "https://jira.example.test/browse/RHOAIENG-100580", "summary": "Export"},
    {"key": "RHOAIENG-100583", "status": "error", "reason": "http-404"}
  ]
}
JSON
  printf '%s' "{${common},\"product_ask\":{\"status\":\"aligned\",\"issues\":[{\"key\":\"***\",\"status\":\"aligned\",\"aligned\":[\"Fixes the bug.\"]}]}}" > "${tmp}/pa-mixed-unresolved.json"
  render_jira_fixture pa-mixed-unresolved
  body=$(jq -r .body "${tmp}/pa-mixed-unresolved-out.json")
  if grep -qF '](https://jira.example.test/browse/RHOAIENG-100580)' <<<"${body}"; then
    echo "FAIL pa-mixed-unresolved: unusable key inherited the only fetched snapshot key" >&2
    fail=1
  elif grep -qF '***' <<<"${body}"; then
    echo "FAIL pa-mixed-unresolved: unusable key reached the body" >&2
    fail=1
  elif ! grep -qF '**Status:** `aligned`' <<<"${body}"; then
    echo "FAIL pa-mixed-unresolved: status line missing" >&2
    fail=1
  else
    echo "PASS pa-mixed-unresolved: mixed-success snapshot does not absorb an unusable key"
  fi

  # Restore the shared jira fixture for later tests that reuse render_jira_fixture.
  write_default_jira_snapshot

  # Gate matrix: below-bar findings defer to a human instead of blocking.
  render_fixture judgment-findings comment "{${common},\"findings\":[{\"severity\":\"medium\",\"category\":\"style-conventions\",\"file\":\"a.ts\",\"line\":1,\"description\":\"Naming drift.\",\"why\":\"Public export renamed without alias.\",\"remediation\":\"Rename the export or add an alias.\"}],\"todo\":[{\"category\":\"findings\",\"text\":\"Rename the export or add an alias.\"}],\"product_ask\":{\"status\":\"none\"}}"
  body=$(jq -r .body "${tmp}/judgment-findings-out.json")
  if ! grep -Fq '**Needs human judgment** — 1 non-gating finding.' <<<"${body}" ||
     ! grep -q '### Medium (1)' <<<"${body}" ||
     ! grep -q '## TODO' <<<"${body}" ||
     ! grep -Fq -- '- **1 non-gating** (1 medium) — 1 with a suggested fix' <<<"${body}" ||
     grep -Fxq 'Findings' <<<"${body}"; then
    echo "FAIL judgment-findings: status, severity group, or TODO counts missing" >&2
    fail=1
  else
    echo "PASS below-bar review yields comment/needs-human and keeps the finding visible"
  fi

  # A blocking-severity finding still blocks when a judgment finding is present.
  render_fixture blocking-plus-judgment request-changes "{${common},\"findings\":[{\"severity\":\"medium\",\"category\":\"style-conventions\",\"file\":\"a.ts\",\"description\":\"Naming drift.\",\"why\":\"Export renamed.\"},{\"severity\":\"high\",\"category\":\"logic-error\",\"file\":\"b.ts\",\"line\":4,\"description\":\"Crash.\",\"why\":\"Null dereference.\",\"remediation\":\"Guard the value.\"}],\"product_ask\":{\"status\":\"none\"}}"

  # A failed readiness check still blocks when a judgment finding is present.
  render_fixture judgment-plus-check request-changes "{${common},\"findings\":[{\"severity\":\"medium\",\"category\":\"style-conventions\",\"file\":\"a.ts\",\"description\":\"Naming drift.\",\"why\":\"Export renamed.\"}],\"checks\":[{\"id\":\"pr-description-review\",\"status\":\"fail\",\"summary\":\"Problem missing.\"}],\"producers\":{\"dispatched\":[\"pr-description-review\"],\"adapters\":[],\"skipped\":[],\"returned\":[\"pr-description-review\"],\"raised\":{},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}},\"product_ask\":{\"status\":\"none\"}}" legacy

  # low/info may ride with approve.
  render_fixture low-rides-approve approve "{${common},\"findings\":[{\"severity\":\"low\",\"category\":\"style-conventions\",\"file\":\"a.ts\",\"description\":\"Minor naming nit.\",\"actionable\":true}],\"product_ask\":{\"status\":\"none\"}}"

  # high risk alone → comment (not request-changes).
  render_fixture high-risk-comment comment "{${common},\"findings\":[],\"risk\":{\"level\":\"high\",\"why\":\"Cross-package secret wiring expands blast radius.\"},\"confidence\":{\"level\":\"high\",\"why\":\"Unit and mock coverage correlated to the claim.\"},\"product_ask\":{\"status\":\"none\"}}"

  # low confidence alone → comment.
  render_fixture low-conf-comment comment "{${common},\"findings\":[],\"risk\":{\"level\":\"low\",\"why\":\"Isolated helper.\"},\"confidence\":{\"level\":\"low\",\"why\":\"No credible proof correlated to this diff.\"},\"product_ask\":{\"status\":\"none\"}}"

  body=$(jq -r .body "${tmp}/approve-out.json")
  if ! grep -q '| Signal | Level | Assessment |' <<<"${body}" ||
     ! grep -q '| Risk |' <<<"${body}" ||
     ! grep -q '| Confidence |' <<<"${body}"; then
    echo "FAIL sticky: Signal|Level|Assessment table missing under Status" >&2
    fail=1
  else
    echo "PASS sticky Signal table includes risk and confidence"
  fi

  # Compute the expected GitHub diff anchor rather than hardcoding a digest:
  # a literal sha256 in a fixture reads like a live link and can drift from the
  # path it is supposed to describe.
  diff_anchor() {
    python3 -c 'import hashlib,sys; print(hashlib.sha256(sys.argv[1].encode("utf-8")).hexdigest())' "$1"
  }
  local a_anchor b_anchor
  a_anchor="$(diff_anchor a.ts)"
  b_anchor="$(diff_anchor b.ts)"

  body=$(jq -r .body "${tmp}/request-changes-out.json")
  if ! grep -Fq '**Waiting on author** — 1 gating finding' <<<"${body}" ||
     ! grep -Fq "[a.ts:12](https://github.com/o/r/pull/1/changes#diff-${a_anchor}R12)" <<<"${body}" ||
     grep -Fq '/blob/' <<<"${body}"; then
    echo "FAIL request-changes: status count or PR Files-changed link missing" >&2
    fail=1
  else
    echo "PASS request-changes status and PR Files-changed link"
  fi

  # A finding without a line anchors the file only; a result with no PR number
  # falls back to the commit-pinned blob URL instead of dropping the link.
  jq -n --argjson common "$(printf '{%s}' "${common}")" \
    '$common * {findings: [{severity: "medium", category: "style-conventions", file: "b.ts", description: "Nit."}]}' \
    > "${tmp}/loc-noline.json"
  body=$(transform_review_result "${tmp}/loc-noline.json" | jq -r .body)
  if ! grep -Fq "changes#diff-${b_anchor})" <<<"${body}" ||
     grep -Eq 'diff-[0-9a-f]{64}R' <<<"${body}"; then
    echo "FAIL loc-noline: line-less finding should anchor the file without a line suffix" >&2
    fail=1
  else
    echo "PASS line-less finding anchors the file without a line suffix"
  fi

  jq -n --argjson common "$(printf '{%s}' "${common}")" \
    '$common * {findings: [{severity: "medium", category: "style-conventions", file: "b.ts", line: 7, description: "Nit."}]} | del(.pr_number)' \
    > "${tmp}/loc-no-pr.json"
  body=$(transform_review_result "${tmp}/loc-no-pr.json" | jq -r .body)
  if ! grep -Fq 'blob/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/b.ts#L7' <<<"${body}"; then
    echo "FAIL loc-no-pr: missing pr_number should fall back to the commit-pinned blob URL" >&2
    fail=1
  else
    echo "PASS missing pr_number falls back to the commit-pinned blob URL"
  fi
  body=$(jq -r .body "${tmp}/needs-human-out.json")
  if ! grep -Fq '**Needs human judgment.**' <<<"${body}" ||
     ! grep -q '## TODO' <<<"${body}" ||
     ! grep -Fxq 'Judgement' <<<"${body}" ||
     grep -q '## Decision needed' <<<"${body}"; then
    echo "FAIL needs-human: status or categorized TODO missing" >&2
    fail=1
  else
    echo "PASS needs-human status and Judgement TODO"
  fi
  body=$(jq -r .body "${tmp}/approve-out.json")
  if grep -q '## Findings' <<<"${body}" || grep -q '## TODO' <<<"${body}" || ! grep -q 'Looks good to me' <<<"${body}"; then
    echo "FAIL approve: empty findings rendering or unexpected TODO section" >&2
    fail=1
  else
    echo "PASS approve omits findings section"
  fi

  printf '%s' "{${common},\"checks\":[{\"id\":\"test-impact-review\",\"status\":\"warning\",\"summary\":\"No targeted tests were changed.\",\"details\":[\"PR body explains manual verification only.\",\"Second detail line.\"]}],\"todo\":[{\"category\":\"judgement\",\"text\":\"Confirm the manual verification note is enough.\"}],\"producers\":{\"dispatched\":[\"test-impact-review\"],\"adapters\":[],\"skipped\":[],\"returned\":[\"test-impact-review\"],\"raised\":{},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}}}" > "${tmp}/structured.json"
  legacy_transform "${tmp}/structured.json" > "${tmp}/structured-out.json"

  body=$(jq -r .body "${tmp}/structured-out.json")
  if [[ "$(jq -r .action "${tmp}/structured-out.json")" != "approve" ]] ||
     ! grep -q '### Checks' <<<"${body}" ||
     ! grep -q '| Check | Status | Details |' <<<"${body}" ||
     ! grep -q 'Test impact' <<<"${body}" ||
     ! grep -Fq 'No targeted tests were changed.<br><br>PR body explains manual verification only.<br><br>Second detail line.' <<<"${body}" ||
     ! grep -q '## TODO' <<<"${body}" ||
     ! grep -Fxq 'Judgement' <<<"${body}" ||
     grep -q '### Verification' <<<"${body}" ||
     grep -q '### Jira acceptance criteria' <<<"${body}" ||
     grep -q '### Readiness checks' <<<"${body}"; then
    echo "FAIL structured results: checks/TODO were not rendered as visible sections" >&2
    fail=1
  else
    # Visible order: Signals, then Checks, then TODO after product ask (none here).
    signals_at=$(grep -n '### Signals' <<<"${body}" | head -1 | cut -d: -f1)
    checks_at=$(grep -n '### Checks' <<<"${body}" | head -1 | cut -d: -f1)
    todo_at=$(grep -n '## TODO' <<<"${body}" | head -1 | cut -d: -f1)
    if [[ -z "${signals_at}" || -z "${checks_at}" || -z "${todo_at}" ||
          "${signals_at}" -ge "${checks_at}" || "${checks_at}" -ge "${todo_at}" ]]; then
      echo "FAIL structured results: visible order is not Signals → Checks → TODO" >&2
      fail=1
    else
      echo "PASS structured results render Checks and TODO in sticky order"
    fi
  fi

  printf '%s' "{${common},\"findings\":[{\"severity\":\"medium\",\"category\":\"correctness\",\"file\":\"a.ts\",\"line\":1,\"description\":\"Service name mismatch.\",\"why\":\"Config disagrees with the Service manifest.\",\"remediation\":\"Align the service name with the manifest.\"},{\"severity\":\"low\",\"category\":\"style-conventions\",\"file\":\"b.ts\",\"description\":\"Minor naming nit.\",\"actionable\":true}],\"checks\":[{\"id\":\"pr-description-review\",\"status\":\"fail\",\"summary\":\"Problem section is empty.\"}],\"todo\":[{\"category\":\"findings\",\"text\":\"Align the service name with the manifest.\"},{\"category\":\"checks\",\"text\":\"Problem section is empty.\"},{\"category\":\"judgement\",\"text\":\"Obtain human approval for the protected-path change.\"},{\"category\":\"nits\",\"text\":\"Minor naming nit.\"}],\"producers\":{\"dispatched\":[\"pr-description-review\"],\"adapters\":[],\"skipped\":[],\"returned\":[\"pr-description-review\"],\"raised\":{},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}},\"product_ask\":{\"status\":\"none\"}}" > "${tmp}/todo-cats.json"
  legacy_transform "${tmp}/todo-cats.json" > "${tmp}/todo-cats-out.json"
  body=$(jq -r .body "${tmp}/todo-cats-out.json")
  todo_block=$(todo_of "${body}")
  # findings, checks and nits are dropped by category; only judgement survives.
  if [[ "$(grep -c '^- ' <<<"${todo_block}")" -ne 2 ]] ||
     grep -Fq 'Align the service name with the manifest.' <<<"${todo_block}" ||
     grep -Fq 'Problem section is empty.' <<<"${todo_block}" ||
     grep -Fq 'Minor naming nit.' <<<"${todo_block}" ||
     grep -Eq '^#{1,6}[[:space:]]+(Findings|Checks|Judgement|Nits)$' <<<"${todo_block}" ||
     ! grep -Fxq 'Judgement' <<<"${todo_block}" ||
     ! grep -Fq -- '- **2 non-gating** (1 medium, 1 low) — 1 with a suggested fix' <<<"${todo_block}" ||
     ! grep -Fxq -- '- Obtain human approval for the protected-path change.' <<<"${todo_block}"; then
    echo "FAIL todo-cats: only judgement survives and the counts come from findings" >&2
    fail=1
  else
    echo "PASS todo[] categories findings/checks/nits are dropped; only judgement survives"
  fi

  # A legacy plain-string TODO that restates a finding is dropped, not
  # re-categorized: the renderer filters by category, never by text.
  printf '%s' "{${common},\"findings\":[{\"severity\":\"medium\",\"category\":\"correctness\",\"file\":\"a.ts\",\"line\":1,\"description\":\"Service name mismatch.\",\"why\":\"Config disagrees with the Service manifest.\",\"remediation\":\"Align the service name with the manifest.\"}],\"todo\":[\"Align the service name with the manifest.\"],\"product_ask\":{\"status\":\"none\"}}" > "${tmp}/todo-legacy.json"
  transform_review_result "${tmp}/todo-legacy.json" > "${tmp}/todo-legacy-out.json"
  todo_block=$(todo_of "$(jq -r .body "${tmp}/todo-legacy-out.json")")
  if grep -Fq 'Align the service name with the manifest.' <<<"${todo_block}" ||
     ! grep -Fq -- '- **1 non-gating** (1 medium) — 1 with a suggested fix' <<<"${todo_block}"; then
    echo "FAIL todo-legacy: a restating legacy todo reached the sticky" >&2
    fail=1
  else
    echo "PASS legacy string TODO restating a finding is not rendered"
  fi

  # A gating finding without a remediation reports zero suggested fixes.
  printf '%s' "{${common},\"findings\":[{\"severity\":\"high\",\"category\":\"logic-error\",\"file\":\"a.ts\",\"line\":2,\"description\":\"Crash on empty input.\"}],\"product_ask\":{\"status\":\"none\"}}" > "${tmp}/todo-no-fix.json"
  transform_review_result "${tmp}/todo-no-fix.json" > "${tmp}/todo-no-fix-out.json"
  todo_block=$(todo_of "$(jq -r .body "${tmp}/todo-no-fix-out.json")")
  if ! grep -Fxq -- '- **1 gating** (1 high) — 0 with a suggested fix' <<<"${todo_block}" ||
     grep -Fq -- '- **0 gating**' <<<"${todo_block}"; then
    echo "FAIL todo-no-fix: a gating finding without remediation must report 0 suggested fixes" >&2
    fail=1
  else
    echo "PASS gating finding without remediation reports 0 with a suggested fix"
  fi

  # #10847 shape: 16 findings (1 high, 6 medium, 9 low) and a TODO of 18
  # per-finding bullets. Two count lines, no per-finding bullets.
  python3 - "${tmp}/todo-10847.json" "${common}" <<'FIXTURE'
import json, sys
path, common = sys.argv[1], json.loads("{%s}" % sys.argv[2])
findings = [{"severity": "high", "category": "logic-error", "file": "a.ts", "line": 1,
             "description": "High finding.", "remediation": "Fix the high finding."}]
findings += [{"severity": "medium", "category": "edge-case", "file": "m%s.ts" % i,
              "description": "Medium finding %d." % i,
              **({"remediation": "Fix medium %d." % i} if i < 6 else {})}
             for i in range(6)]
findings += [{"severity": "low", "category": "naming-convention", "file": "l%s.ts" % i,
              "description": "Low finding %d." % i, "actionable": True} for i in range(9)]
todo = [{"category": "findings", "text": "Restates finding %d." % i} for i in range(7)]
todo += [{"category": "judgement", "text": "Human action %d." % i} for i in range(2)]
todo += [{"category": "nits", "text": "Restates nit %d." % i} for i in range(9)]
common.update({"findings": findings, "todo": todo, "product_ask": {"status": "none"}})
json.dump(common, open(path, "w"))
FIXTURE
  transform_review_result "${tmp}/todo-10847.json" > "${tmp}/todo-10847-out.json"
  body=$(jq -r .body "${tmp}/todo-10847-out.json")
  todo_block=$(todo_of "${body}")
  if [[ "$(grep -c '^- ' <<<"${todo_block}")" -ne 4 ]] ||
     ! grep -Fxq 'Address all **gating** findings. Addressing **non-gating** findings is optional.' <<<"${todo_block}" ||
     ! grep -Fxq -- '- **1 gating** (1 high) — 1 with a suggested fix' <<<"${todo_block}" ||
     ! grep -Fxq -- '- **15 non-gating** (6 medium, 9 low) — 6 with a suggested fix' <<<"${todo_block}" ||
     grep -Fq 'Restates finding' <<<"${todo_block}" ||
     grep -Fq 'Restates nit' <<<"${todo_block}"; then
    echo "FAIL todo-10847: expected two count lines and no per-finding bullets" >&2
    fail=1
  else
    echo "PASS #10847-shaped TODO summarizes gating/non-gating instead of restating findings"
  fi

  # Counts in the TODO must equal the ### {Severity} (N) headings.
  printf '%s' "${body}" > "${tmp}/todo-counts-body.md"
  if ! python3 - "${tmp}/todo-counts-body.md" <<'COUNTS'
import re, sys
body = open(sys.argv[1], encoding="utf-8").read()
headings = {m.group(1).lower(): int(m.group(2)) for m in
            re.finditer(r"^### (Critical|High|Medium|Low|Info) \((\d+)\)$", body, re.M)}
todo = body.split("## TODO", 1)[1].split("<details", 1)[0] if "## TODO" in body else ""
counts = {}
seen = set()
for line in todo.splitlines():
    m = re.match(r"- \*\*\d+ (?:non-)?gating\*\* \((.*)\) — \d+ with a suggested fix$", line)
    if not m:
        continue
    for count, severity in re.findall(r"(\d+) (critical|high|medium|low|info)", m.group(1)):
        assert severity not in seen, "severity appears in both buckets"
        seen.add(severity)
        counts[severity] = int(count)
diff = {k: v for k, v in headings.items() if counts.get(k, 0) != v}
sys.exit(1 if diff or set(counts) - set(headings) else 0)
COUNTS
  then
    echo "FAIL todo-counts: TODO severity counts do not match the severity headings" >&2
    fail=1
  else
    echo "PASS TODO severity counts match the severity headings"
  fi

  printf '%s' "{${common},\"findings\":[],\"checks\":[{\"id\":\"pr-description-review\",\"status\":\"fail\",\"summary\":\"Problem section is empty.\"}],\"producers\":{\"dispatched\":[\"pr-description-review\"],\"adapters\":[],\"skipped\":[],\"returned\":[\"pr-description-review\"],\"raised\":{},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}}}" > "${tmp}/check-fail.json"
  legacy_transform "${tmp}/check-fail.json" > "${tmp}/check-fail-out.json"
  if [[ "$(jq -r .action "${tmp}/check-fail-out.json")" != "request-changes" ]] ||
     ! grep -Fq '**Waiting on author** — 1 failed readiness check' <<<"$(jq -r .body "${tmp}/check-fail-out.json")"; then
    echo "FAIL check-fail: failed readiness check must request changes" >&2
    fail=1
  else
    echo "PASS failed readiness check requests changes"
  fi

  printf '%s' "{${common},\"findings\":[],\"checks\":[{\"id\":\"test-impact-review\",\"status\":\"could-not-verify\",\"summary\":\"CI host context was unavailable.\"}],\"todo\":[{\"category\":\"judgement\",\"text\":\"Re-run when CI context is available.\"}]}" > "${tmp}/check-cnv.json"
  legacy_transform "${tmp}/check-cnv.json" > "${tmp}/check-cnv-out.json"
  if [[ "$(jq -r .action "${tmp}/check-cnv-out.json")" != "comment" ]] ||
     ! grep -Fq '**Needs human judgment.**' <<<"$(jq -r .body "${tmp}/check-cnv-out.json")"; then
    echo "FAIL check-cnv: could-not-verify must refuse approve and need a human" >&2
    fail=1
  else
    echo "PASS could-not-verify check needs a human"
  fi

  # One check:* producer may return one check per declared sub-dimension.
  # Each renders as its own row, in registry declaration order, and the
  # dispatched producer id alone keeps them from being floored.
  printf '%s' "{${common},\"findings\":[],\"checks\":[{\"id\":\"test-impact-evidence\",\"status\":\"pass\",\"summary\":\"Evidence covers the change.\"},{\"id\":\"test-impact-automation\",\"status\":\"pass\",\"summary\":\"Units cover the new helper.\"},{\"id\":\"test-impact-efficiency\",\"status\":\"not-applicable\",\"summary\":\"No tests to tier.\"},{\"id\":\"test-impact-visual\",\"status\":\"not-applicable\",\"summary\":\"No visual delta: the rendered text is pinned by an exact-string assertion.\"}],\"producers\":{\"dispatched\":[\"test-impact-review\"],\"adapters\":[],\"skipped\":[],\"returned\":[\"test-impact-review\"],\"raised\":{},\"check_ids\":{\"test-impact-review\":[\"test-impact-automation\",\"test-impact-efficiency\",\"test-impact-evidence\",\"test-impact-visual\"]},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}}}" > "${tmp}/multi-check.json"
  transform_review_result "${tmp}/multi-check.json" > "${tmp}/multi-check-out.json"
  body=$(jq -r .body "${tmp}/multi-check-out.json")
  if ! jq -e '.action == "approve" and (.checks | map(.id)) == ["test-impact-automation","test-impact-efficiency","test-impact-evidence","test-impact-visual"] and (.checks | all(.status != "could-not-verify"))' "${tmp}/multi-check-out.json" >/dev/null; then
    echo "FAIL multi-check: expecting approve, declared order, no demotion" >&2
    fail=1
  elif ! grep -qE '^\| Test: Automation \| ✅ pass \|' <<<"${body}" ||
       ! grep -qE '^\| Test: Efficiency \| ➖ N/A \|' <<<"${body}" ||
       ! grep -qE '^\| Test: Evidence depth \| ✅ pass \|' <<<"${body}" ||
       ! grep -qE '^\| Test: Visual evidence \| ➖ N/A \|' <<<"${body}"; then
    echo "FAIL multi-check: one labelled row per aspect was not rendered" >&2
    fail=1
  elif grep -q '^## TODO' <<<"${body}" ||
       ! jq -e '(.todo // []) | length == 0' "${tmp}/multi-check-out.json" >/dev/null; then
    echo "FAIL multi-check: not-applicable rows must not become TODO noise" >&2
    fail=1
  else
    echo "PASS multi-check producer renders one labelled row per aspect"
  fi

  printf '%s' "{${common},\"findings\":[],\"checks\":[{\"id\":\"test-impact-automation\",\"status\":\"pass\",\"summary\":\"Units cover the new helper.\"},{\"id\":\"test-impact-efficiency\",\"status\":\"fail\",\"summary\":\"Heavy Cypress use with no unit test.\"},{\"id\":\"test-impact-visual\",\"status\":\"pass\",\"summary\":\"Screenshot shows the changed surface.\"},{\"id\":\"test-impact-evidence\",\"status\":\"pass\",\"summary\":\"Evidence covers the change.\"}],\"producers\":{\"dispatched\":[\"test-impact-review\"],\"adapters\":[],\"skipped\":[],\"returned\":[\"test-impact-review\"],\"raised\":{},\"check_ids\":{\"test-impact-review\":[\"test-impact-automation\",\"test-impact-efficiency\",\"test-impact-evidence\",\"test-impact-visual\"]},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}}}" > "${tmp}/multi-check-fail.json"
  transform_review_result "${tmp}/multi-check-fail.json" > "${tmp}/multi-check-fail-out.json"
  body=$(jq -r .body "${tmp}/multi-check-fail-out.json")
  if [[ "$(jq -r .action "${tmp}/multi-check-fail-out.json")" != "request-changes" ]] ||
     ! grep -Fq '1 failed readiness check' <<<"${body}" ||
     ! grep -qE '^\| Test: Efficiency \| ❌ fail \|' <<<"${body}"; then
    echo "FAIL multi-check-fail: a failing sub-check must request changes" >&2
    fail=1
  else
    echo "PASS a failing sub-check requests changes"
  fi

  # The visual aspect carries its own status: an artifact that does not show the
  # change fails Visual and requests changes, independent of the other aspects.
  printf '%s' "{${common},\"findings\":[],\"checks\":[{\"id\":\"test-impact-visual\",\"status\":\"fail\",\"summary\":\"Screenshot attached, but it shows the old layout rather than the change.\"}],\"producers\":{\"dispatched\":[\"test-impact-review\"],\"adapters\":[],\"skipped\":[],\"returned\":[\"test-impact-review\"],\"raised\":{},\"check_ids\":{\"test-impact-review\":[\"test-impact-visual\"]},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}}}" > "${tmp}/multi-check-visual-fail.json"
  transform_review_result "${tmp}/multi-check-visual-fail.json" > "${tmp}/multi-check-visual-fail-out.json"
  if [[ "$(jq -r .action "${tmp}/multi-check-visual-fail-out.json")" != "request-changes" ]] ||
     ! grep -qE '^\| Test: Visual evidence \| ❌ fail \|' <<<"$(jq -r .body "${tmp}/multi-check-visual-fail-out.json")"; then
    echo "FAIL multi-check-visual-fail: a failing visual row must request changes" >&2
    fail=1
  else
    echo "PASS a failing visual row requests changes"
  fi

  # A producer that omits a declared check is incomplete: the missing rows are
  # floored to could-not-verify rather than silently passing.
  printf '%s' "{${common},\"findings\":[],\"checks\":[{\"id\":\"test-impact-automation\",\"status\":\"pass\",\"summary\":\"Units cover the new helper.\"}],\"producers\":{\"dispatched\":[\"test-impact-review\"],\"adapters\":[],\"skipped\":[],\"returned\":[\"test-impact-review\"],\"raised\":{},\"check_ids\":{\"test-impact-review\":[\"test-impact-automation\"]},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}}}" > "${tmp}/multi-check-subset.json"
  transform_review_result "${tmp}/multi-check-subset.json" > "${tmp}/multi-check-subset-out.json"
  if ! jq -e '.action == "comment" and .confidence.level == "medium" and ([.checks[] | select(.id == "test-impact-efficiency") | .status] == ["could-not-verify"]) and ([.checks[] | select(.id == "test-impact-evidence") | .status] == ["could-not-verify"]) and ([.checks[] | select(.id == "test-impact-automation") | .status] == ["pass"])' "${tmp}/multi-check-subset-out.json" >/dev/null; then
    echo "FAIL multi-check-subset: an omitted declared check must floor to could-not-verify and cap confidence" >&2
    fail=1
  elif ! jq -e '.inspected.could_not_verify | any(.[]; contains("Test: Efficiency"))' "${tmp}/multi-check-subset-out.json" >/dev/null; then
    echo "FAIL multi-check-subset: the missing sub-check was not recorded in inspected" >&2
    fail=1
  else
    echo "PASS an omitted declared check is floored, recorded, and caps confidence"
  fi

  # A producer that ran but whose ledger omits a declared check it did report is
  # a missing check record, not an unrun producer: the Producers table shows it ran.
  printf '%s' "{${common},\"findings\":[],\"checks\":[{\"id\":\"test-impact-automation\",\"status\":\"pass\",\"summary\":\"Units cover the new helper.\"},{\"id\":\"test-impact-efficiency\",\"status\":\"pass\",\"summary\":\"Efficient tier.\"}],\"producers\":{\"dispatched\":[\"test-impact-review\"],\"adapters\":[],\"skipped\":[],\"returned\":[\"test-impact-review\"],\"raised\":{},\"check_ids\":{\"test-impact-review\":[\"test-impact-automation\"]},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}}}" > "${tmp}/multi-check-missing-record.json"
  transform_review_result "${tmp}/multi-check-missing-record.json" > "${tmp}/multi-check-missing-record-out.json"
  if ! jq -e '([.checks[] | select(.id == "test-impact-efficiency") | .summary] | first) | contains("ran, but") and contains("check_ids") and (contains("does not record '"'"'test-impact-review'"'"' as running") | not)' "${tmp}/multi-check-missing-record-out.json" >/dev/null; then
    echo "FAIL multi-check-missing-record: a producer that ran must be reported as missing its check record, not as unrun" >&2
    fail=1
  else
    echo "PASS a missing check record from a producer that ran is reported as such"
  fi

  # An id no producer declares is a producer-side schema failure, not an extra
  # row: drop it (recording the limit) and floor the declared checks it left
  # unreturned, so it cannot approve.
  printf '%s' "{${common},\"findings\":[],\"checks\":[{\"id\":\"test-impact-made-up\",\"status\":\"pass\",\"summary\":\"Looks fine to me.\"}],\"producers\":{\"dispatched\":[\"test-impact-review\"],\"adapters\":[],\"skipped\":[],\"returned\":[\"test-impact-review\"],\"raised\":{},\"check_ids\":{\"test-impact-review\":[\"test-impact-made-up\"]},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}}}" > "${tmp}/multi-check-unknown.json"
  transform_review_result "${tmp}/multi-check-unknown.json" > "${tmp}/multi-check-unknown-out.json"
  if ! jq -e '.action == "comment" and (.checks | length) == 4 and ([.checks[].status] | unique) == ["could-not-verify"] and (([.checks[].id] | index("test-impact-made-up")) == null)' "${tmp}/multi-check-unknown-out.json" >/dev/null; then
    echo "FAIL multi-check-unknown: an undeclared sub-check id must be dropped, not rendered" >&2
    fail=1
  elif ! jq -e '.inspected.could_not_verify | any(.[]; contains("test-impact-made-up"))' "${tmp}/multi-check-unknown-out.json" >/dev/null; then
    echo "FAIL multi-check-unknown: the undeclared id was not recorded as a limit" >&2
    fail=1
  else
    echo "PASS an undeclared sub-check id is dropped and recorded"
  fi

  # A producer that declares sub-checks cannot fall back to a rolled-up
  # producer-id row once the ledger records sub-check ids. That is an
  # incomplete current result, not the legacy single row.
  printf '%s' "{${common},\"findings\":[],\"checks\":[{\"id\":\"test-impact-review\",\"status\":\"pass\",\"summary\":\"Everything is fine, trust me.\"}],\"producers\":{\"dispatched\":[\"test-impact-review\"],\"adapters\":[],\"skipped\":[],\"returned\":[\"test-impact-review\"],\"raised\":{},\"check_ids\":{\"test-impact-review\":[\"test-impact-review\"]},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}}}" > "${tmp}/multi-check-selfid.json"
  transform_review_result "${tmp}/multi-check-selfid.json" > "${tmp}/multi-check-selfid-out.json"
  if ! jq -e '.action == "comment" and (.checks | length) == 4 and ([.checks[].status] | unique) == ["could-not-verify"] and (([.checks[].id] | index("test-impact-review")) == null)' "${tmp}/multi-check-selfid-out.json" >/dev/null; then
    echo "FAIL multi-check-selfid: a declared producer must not pass on a rolled-up producer-id row" >&2
    fail=1
  elif ! jq -e '.inspected.could_not_verify | any(.[]; contains("test-impact-review"))' "${tmp}/multi-check-selfid-out.json" >/dev/null; then
    echo "FAIL multi-check-selfid: the rejected producer-id row was not recorded" >&2
    fail=1
  else
    echo "PASS a declared producer cannot skip its sub-checks with a producer-id row"
  fi

  # A current result that recorded no returned checks — check_ids present but
  # empty — is not the legacy shape. The producer-id row is rejected and every
  # declared check floors to could-not-verify, so it cannot approve.
  printf '%s' "{${common},\"findings\":[],\"checks\":[{\"id\":\"test-impact-review\",\"status\":\"pass\",\"summary\":\"Everything is fine, trust me.\"}],\"producers\":{\"dispatched\":[\"test-impact-review\"],\"adapters\":[],\"skipped\":[],\"returned\":[\"test-impact-review\"],\"raised\":{},\"check_ids\":{\"test-impact-review\":[]},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}}}" > "${tmp}/multi-check-empty-ledger.json"
  transform_review_result "${tmp}/multi-check-empty-ledger.json" > "${tmp}/multi-check-empty-ledger-out.json"
  if ! jq -e '.action == "comment" and (.checks | length) == 4 and ([.checks[].status] | unique) == ["could-not-verify"] and (([.checks[].id] | index("test-impact-review")) == null)' "${tmp}/multi-check-empty-ledger-out.json" >/dev/null; then
    echo "FAIL multi-check-empty-ledger: an explicitly empty ledger must not fall back to the legacy row" >&2
    fail=1
  else
    echo "PASS an explicitly empty check_ids entry floors every declared check"
  fi

  # Omitting check_ids entirely is the same fail-open. The host enforces the
  # registry declaration for a current result; only an explicit host-opted
  # legacy replay may accept the single producer-id row.
  printf '%s' "{${common},\"findings\":[],\"checks\":[{\"id\":\"test-impact-review\",\"status\":\"pass\",\"summary\":\"Everything is fine, trust me.\"}],\"producers\":{\"dispatched\":[\"test-impact-review\"],\"adapters\":[],\"skipped\":[],\"returned\":[\"test-impact-review\"],\"raised\":{},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}}}" > "${tmp}/multi-check-no-ledger.json"
  transform_review_result "${tmp}/multi-check-no-ledger.json" > "${tmp}/multi-check-no-ledger-out.json"
  if ! jq -e '.action == "comment" and (.checks | length) == 4 and ([.checks[].status] | unique) == ["could-not-verify"]' "${tmp}/multi-check-no-ledger-out.json" >/dev/null; then
    echo "FAIL multi-check-no-ledger: a missing ledger must not skip declared-check enforcement" >&2
    fail=1
  else
    echo "PASS a missing check_ids ledger is still held to the registry declaration"
  fi

  # A declared sub-check id smuggled into dispatched cannot impersonate its
  # owner: it counts as run only through its owner's ledger, so it floors and
  # nothing approves.
  printf '%s' "{${common},\"findings\":[],\"checks\":[{\"id\":\"test-impact-automation\",\"status\":\"pass\",\"summary\":\"Units cover the new helper.\"}],\"producers\":{\"dispatched\":[\"test-impact-automation\"],\"adapters\":[],\"skipped\":[{\"id\":\"test-impact-review\",\"reason\":\"budget exhausted\"}],\"returned\":[\"test-impact-automation\"],\"raised\":{},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}}}" > "${tmp}/multi-check-impersonate.json"
  transform_review_result "${tmp}/multi-check-impersonate.json" > "${tmp}/multi-check-impersonate-out.json"
  if ! jq -e '.action == "comment" and ([.checks[] | select(.id == "test-impact-automation") | .status] == ["could-not-verify"])' "${tmp}/multi-check-impersonate-out.json" >/dev/null; then
    echo "FAIL multi-check-impersonate: a dispatched sub-check id must not stand in for its owner" >&2
    fail=1
  else
    echo "PASS a dispatched sub-check id cannot impersonate its owner"
  fi

  # An undeclared producer is a single check whose id is the producer id. The
  # ledger cannot invent a multi-check set for it; ids it emits beyond that are
  # dropped, not rendered.
  mkdir -p "${tmp}/undeclared-cfg"
  jq '.dimensions += [{"id":"fake-check","label":"Fake check","kind":"cli-adapter","output":"check:fake","producer_file":"x","failure_severity":"info","budget_priority":9,"re_review":"full"}]' \
    "${POST_REVIEW_SCRIPT_DIR}/../dimensions.json" > "${tmp}/undeclared-cfg/dimensions.json"
  printf '%s' "{${common},\"findings\":[],\"checks\":[{\"id\":\"fake-check-a\",\"status\":\"pass\",\"summary\":\"a\"},{\"id\":\"fake-check-b\",\"status\":\"pass\",\"summary\":\"b\"}],\"producers\":{\"dispatched\":[],\"adapters\":[{\"id\":\"fake-check\",\"status\":\"ok\"}],\"skipped\":[],\"returned\":[\"fake-check\"],\"raised\":{},\"check_ids\":{\"fake-check\":[\"fake-check-a\",\"fake-check-b\"]},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}}}" > "${tmp}/multi-check-undeclared.json"
  FULLSEND_CONFIG_DIR="${tmp}/undeclared-cfg" transform_review_result "${tmp}/multi-check-undeclared.json" > "${tmp}/multi-check-undeclared-out.json"
  if ! jq -e '.action == "comment" and (.checks | length) == 1 and .checks[0].id == "fake-check" and .checks[0].status == "could-not-verify"' "${tmp}/multi-check-undeclared-out.json" >/dev/null; then
    echo "FAIL multi-check-undeclared: ledger-only sub-checks must not duplicate or pass" >&2
    fail=1
  elif ! jq -e '(.inspected.could_not_verify | join(" ")) | contains("fake-check-a")' "${tmp}/multi-check-undeclared-out.json" >/dev/null; then
    echo "FAIL multi-check-undeclared: the dropped ledger id was not recorded" >&2
    fail=1
  else
    echo "PASS an undeclared producer cannot declare sub-checks through the ledger"
  fi

  # A ledger entry does not rescue a sub-check whose producer never ran.
  printf '%s' "{${common},\"findings\":[],\"checks\":[{\"id\":\"test-impact-automation\",\"status\":\"pass\",\"summary\":\"Units cover the new helper.\",\"details\":[\"Unit test covers the new branch.\"]},{\"id\":\"test-impact-efficiency\",\"status\":\"pass\",\"summary\":\"Efficient tier.\"},{\"id\":\"test-impact-evidence\",\"status\":\"pass\",\"summary\":\"Evidence covers the change.\",\"details\":[\"Could not verify image evidence: the screenshot was unavailable.\"]}],\"producers\":{\"dispatched\":[\"pr-description-review\"],\"adapters\":[],\"skipped\":[{\"id\":\"test-impact-review\",\"reason\":\"budget exhausted\"}],\"returned\":[\"pr-description-review\"],\"raised\":{},\"check_ids\":{\"test-impact-review\":[\"test-impact-automation\",\"test-impact-efficiency\",\"test-impact-evidence\"]},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}}}" > "${tmp}/multi-check-unrun.json"
  transform_review_result "${tmp}/multi-check-unrun.json" > "${tmp}/multi-check-unrun-out.json"
  if ! jq -e '.action == "comment" and ([.checks[] | select(.id | startswith("test-impact-")) | .status] | unique) == ["could-not-verify"]' "${tmp}/multi-check-unrun-out.json" >/dev/null; then
    echo "FAIL multi-check-unrun: an unrun producer must not keep passing sub-checks" >&2
    fail=1
  elif ! jq -e '([.checks[] | select(.id == "test-impact-automation") | has("details")] == [false])' "${tmp}/multi-check-unrun-out.json" >/dev/null; then
    echo "FAIL multi-check-unrun: a disqualified row kept its evidence details" >&2
    fail=1
  elif jq -e '(.inspected.could_not_verify // []) | any(.[]; contains("the screenshot was unavailable"))' "${tmp}/multi-check-unrun-out.json" >/dev/null; then
    echo "FAIL multi-check-unrun: a disqualified row's image limitation reached the audit" >&2
    fail=1
  else
    echo "PASS an unrun producer cannot keep passing sub-checks"
  fi

  # A duplicate id for one check: identical rows collapse, but two rows that
  # disagree cannot approve in either order. One failing row is not a duplicate
  # and still gates as fail.
  for dup_order in pass-fail fail-pass pass-pass; do
    case "${dup_order}" in
      pass-fail) first_status="pass"; second_status="fail" ;;
      fail-pass) first_status="fail"; second_status="pass" ;;
      pass-pass) first_status="pass"; second_status="pass" ;;
    esac
    # Only the conflicting orders carry proof on the first row: a row that was
    # floored to could-not-verify must not publish either run's details.
    first_details=""
    if [[ "${first_status}" != "${second_status}" ]]; then
      first_details='"details":["Unit test covers the branch."],'
    fi
    printf '%s' "{${common},\"findings\":[],\"checks\":[{\"id\":\"test-impact-efficiency\",\"status\":\"pass\",\"summary\":\"Efficient tier.\"},{\"id\":\"test-impact-visual\",\"status\":\"pass\",\"summary\":\"Screenshot shows the changed surface.\"},{\"id\":\"test-impact-evidence\",\"status\":\"pass\",\"summary\":\"Evidence covers the change.\"},{\"id\":\"test-impact-automation\",${first_details}\"status\":\"${first_status}\",\"summary\":\"First automation row.\"},{\"id\":\"test-impact-automation\",\"status\":\"${second_status}\",\"summary\":\"Second automation row.\"}],\"producers\":{\"dispatched\":[\"test-impact-review\"],\"adapters\":[],\"skipped\":[],\"returned\":[\"test-impact-review\"],\"raised\":{},\"check_ids\":{\"test-impact-review\":[\"test-impact-automation\",\"test-impact-efficiency\",\"test-impact-evidence\",\"test-impact-visual\"]},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}}}" > "${tmp}/multi-check-dupe-${dup_order}.json"
    transform_review_result "${tmp}/multi-check-dupe-${dup_order}.json" > "${tmp}/multi-check-dupe-${dup_order}-out.json"
    if [[ "${dup_order}" == "pass-pass" ]]; then
      if ! jq -e '.action == "approve" and ([.checks[] | select(.id == "test-impact-automation") | .status] == ["pass"]) and (.checks | length) == 4' "${tmp}/multi-check-dupe-${dup_order}-out.json" >/dev/null; then
        echo "FAIL multi-check-dupe-${dup_order}: identical duplicate rows must collapse" >&2
        fail=1
      else
        echo "PASS identical duplicate rows (${dup_order}) collapse"
      fi
    elif ! jq -e '.action == "comment" and ([.checks[] | select(.id == "test-impact-automation") | .status] == ["could-not-verify"]) and (.checks | length) == 4' "${tmp}/multi-check-dupe-${dup_order}-out.json" >/dev/null; then
      echo "FAIL multi-check-dupe-${dup_order}: conflicting duplicate rows must not approve" >&2
      fail=1
    elif ! jq -e '.inspected.could_not_verify | any(.[]; contains("test-impact-automation"))' "${tmp}/multi-check-dupe-${dup_order}-out.json" >/dev/null; then
      echo "FAIL multi-check-dupe-${dup_order}: the conflicting duplicate was not recorded" >&2
      fail=1
    elif ! jq -e '[.checks[] | select(.id == "test-impact-automation") | .details] == [null]' "${tmp}/multi-check-dupe-${dup_order}-out.json" >/dev/null; then
      echo "FAIL multi-check-dupe-${dup_order}: a conflicting row must not keep one run's details" >&2
      fail=1
    else
      echo "PASS conflicting duplicate rows (${dup_order}) are could-not-verify"
    fi
  done

  # Image limitations belong to the retained rows: a conflicting duplicate's
  # details are cleared, so its image note must not reach the evidence audit.
  printf '%s' "{${common},\"findings\":[],\"checks\":[{\"id\":\"test-impact-automation\",\"status\":\"pass\",\"summary\":\"Units cover the change.\"},{\"id\":\"test-impact-efficiency\",\"status\":\"pass\",\"summary\":\"Efficient tier.\"},{\"id\":\"test-impact-evidence\",\"status\":\"pass\",\"summary\":\"Evidence covers the change.\"},{\"id\":\"test-impact-visual\",\"status\":\"pass\",\"summary\":\"Screenshot shows the change.\",\"details\":[\"Could not verify image evidence: the second screenshot was not available.\"]},{\"id\":\"test-impact-visual\",\"status\":\"fail\",\"summary\":\"Screenshot shows the old layout.\"}],\"producers\":{\"dispatched\":[\"test-impact-review\"],\"adapters\":[],\"skipped\":[],\"returned\":[\"test-impact-review\"],\"raised\":{},\"check_ids\":{\"test-impact-review\":[\"test-impact-automation\",\"test-impact-efficiency\",\"test-impact-evidence\",\"test-impact-visual\"]},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}}}" > "${tmp}/multi-check-conflict-image.json"
  transform_review_result "${tmp}/multi-check-conflict-image.json" > "${tmp}/multi-check-conflict-image-out.json"
  if ! jq -e '.action == "comment" and ([.checks[] | select(.id == "test-impact-visual") | .status] == ["could-not-verify"])' "${tmp}/multi-check-conflict-image-out.json" >/dev/null; then
    echo "FAIL multi-check-conflict-image: expected the conflicting visual row to be could-not-verify" >&2
    fail=1
  elif jq -e '(.inspected.could_not_verify // []) | any(.[]; contains("second screenshot was not available"))' "${tmp}/multi-check-conflict-image-out.json" >/dev/null; then
    echo "FAIL multi-check-conflict-image: a discarded row's image limitation reached the audit" >&2
    fail=1
  else
    echo "PASS a discarded row's image limitation stays out of the evidence audit"
  fi

  # A retained row's image limitation is published exactly once: it stays in
  # the Visual evidence row's details and is not duplicated into the evidence
  # audit's "Could not verify" list.
  printf '%s' "{${common},\"findings\":[],\"checks\":[{\"id\":\"test-impact-automation\",\"status\":\"pass\",\"summary\":\"Units cover the change.\"},{\"id\":\"test-impact-efficiency\",\"status\":\"pass\",\"summary\":\"Efficient tier.\"},{\"id\":\"test-impact-evidence\",\"status\":\"pass\",\"summary\":\"Evidence covers the change.\"},{\"id\":\"test-impact-visual\",\"status\":\"pass\",\"summary\":\"Screenshot shows the change.\",\"details\":[\"Could not verify image evidence: the recording was not inspectable.\"]}],\"producers\":{\"dispatched\":[\"test-impact-review\"],\"adapters\":[],\"skipped\":[],\"returned\":[\"test-impact-review\"],\"raised\":{},\"check_ids\":{\"test-impact-review\":[\"test-impact-automation\",\"test-impact-efficiency\",\"test-impact-evidence\",\"test-impact-visual\"]},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}}}" > "${tmp}/multi-check-retained-image.json"
  transform_review_result "${tmp}/multi-check-retained-image.json" > "${tmp}/multi-check-retained-image-out.json"
  if ! jq -e '.action == "approve" and ([.checks[] | select(.id == "test-impact-visual") | .details[]] | index("Could not verify image evidence: the recording was not inspectable.")) and (((.inspected.could_not_verify // []) | index("Could not verify image evidence: the recording was not inspectable.")) | not)' "${tmp}/multi-check-retained-image-out.json" >/dev/null; then
    echo "FAIL multi-check-retained-image: a retained row's image limitation must stay in details and out of the audit" >&2
    fail=1
  else
    echo "PASS a retained row's image limitation is published once, in the row details"
  fi

  # A single valid failing row is not a duplicate and must still gate.
  printf '%s' "{${common},\"findings\":[],\"checks\":[{\"id\":\"test-impact-efficiency\",\"status\":\"pass\",\"summary\":\"Efficient tier.\"},{\"id\":\"test-impact-visual\",\"status\":\"pass\",\"summary\":\"Screenshot shows the changed surface.\"},{\"id\":\"test-impact-evidence\",\"status\":\"pass\",\"summary\":\"Evidence covers the change.\"},{\"id\":\"test-impact-automation\",\"status\":\"fail\",\"summary\":\"No automated coverage.\"}],\"producers\":{\"dispatched\":[\"test-impact-review\"],\"adapters\":[],\"skipped\":[],\"returned\":[\"test-impact-review\"],\"raised\":{},\"check_ids\":{\"test-impact-review\":[\"test-impact-automation\",\"test-impact-efficiency\",\"test-impact-evidence\",\"test-impact-visual\"]},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}}}" > "${tmp}/multi-check-single-fail.json"
  transform_review_result "${tmp}/multi-check-single-fail.json" > "${tmp}/multi-check-single-fail-out.json"
  if ! jq -e '.action == "request-changes" and ([.checks[] | select(.id == "test-impact-automation") | .status] == ["fail"])' "${tmp}/multi-check-single-fail-out.json" >/dev/null; then
    echo "FAIL multi-check-single-fail: a lone failing row must request changes" >&2
    fail=1
  else
    echo "PASS a lone failing row still requests changes"
  fi

  # Two skipped multi-check producers keep their rows grouped: each retained
  # producer gets its own sort slot instead of sharing the tail index.
  printf '%s' "{${common},\"findings\":[],\"checks\":[{\"id\":\"test-impact-automation\",\"status\":\"pass\",\"summary\":\"a\"},{\"id\":\"pr-description-problem\",\"status\":\"pass\",\"summary\":\"b\"},{\"id\":\"test-impact-efficiency\",\"status\":\"pass\",\"summary\":\"c\"},{\"id\":\"pr-description-solution\",\"status\":\"pass\",\"summary\":\"d\"},{\"id\":\"test-impact-evidence\",\"status\":\"pass\",\"summary\":\"e\"},{\"id\":\"pr-description-evidence\",\"status\":\"pass\",\"summary\":\"f\"},{\"id\":\"test-impact-visual\",\"status\":\"pass\",\"summary\":\"g\"}],\"producers\":{\"dispatched\":[],\"adapters\":[],\"skipped\":[{\"id\":\"test-impact-review\",\"reason\":\"budget exhausted\"},{\"id\":\"pr-description-review\",\"reason\":\"budget exhausted\"}],\"returned\":[],\"raised\":{},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}}}" > "${tmp}/multi-check-grouped.json"
  transform_review_result "${tmp}/multi-check-grouped.json" > "${tmp}/multi-check-grouped-out.json"
  if ! jq -e '([.checks[].id] == ["test-impact-automation","test-impact-efficiency","test-impact-evidence","test-impact-visual","pr-description-problem","pr-description-solution","pr-description-evidence"])' "${tmp}/multi-check-grouped-out.json" >/dev/null; then
    echo "FAIL multi-check-grouped: two skipped producers' rows interleaved" >&2
    fail=1
  else
    echo "PASS two skipped multi-check producers keep their rows grouped"
  fi

  # Two unverified checks may share a label; each still needs its own manual
  # task, so a colliding label carries the check id.
  mkdir -p "${tmp}/dup-label-cfg"
  jq '.dimensions |= map(if .id == "test-impact-review" then .checks = [{"id":"test-impact-a","label":"Same label"},{"id":"test-impact-b","label":"Same label"}] else . end)' \
    "${POST_REVIEW_SCRIPT_DIR}/../dimensions.json" > "${tmp}/dup-label-cfg/dimensions.json"
  printf '%s' "{${common},\"findings\":[],\"checks\":[{\"id\":\"test-impact-a\",\"status\":\"could-not-verify\",\"summary\":\"Unreadable.\"},{\"id\":\"test-impact-b\",\"status\":\"could-not-verify\",\"summary\":\"Unreadable.\"}],\"producers\":{\"dispatched\":[\"test-impact-review\"],\"adapters\":[],\"skipped\":[],\"returned\":[\"test-impact-review\"],\"raised\":{},\"check_ids\":{\"test-impact-review\":[\"test-impact-a\",\"test-impact-b\"]},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}}}" > "${tmp}/multi-check-dup-label.json"
  FULLSEND_CONFIG_DIR="${tmp}/dup-label-cfg" transform_review_result "${tmp}/multi-check-dup-label.json" > "${tmp}/multi-check-dup-label-out.json"
  body=$(jq -r .body "${tmp}/multi-check-dup-label-out.json")
  if ! grep -Fxq -- '- Verify Same label (test-impact-a) by hand.' <<<"${body}" ||
     ! grep -Fxq -- '- Verify Same label (test-impact-b) by hand.' <<<"${body}"; then
    echo "FAIL multi-check-dup-label: two unverified checks sharing a label collapsed into one task" >&2
    fail=1
  else
    echo "PASS unverified checks sharing a label each keep a manual task"
  fi

  # A host-generated verification bullet names the check a human must look at.
  # When a check summary repeats that name ("Visual evidence"), prose trimming
  # must not shorten it to "Verify Test: by hand.".
  printf '%s' "{${common},\"findings\":[],\"checks\":[{\"id\":\"test-impact-automation\",\"status\":\"pass\",\"summary\":\"Units cover the change.\"},{\"id\":\"test-impact-efficiency\",\"status\":\"pass\",\"summary\":\"Efficient tier.\"},{\"id\":\"test-impact-evidence\",\"status\":\"pass\",\"summary\":\"Evidence covers the change.\"},{\"id\":\"test-impact-visual\",\"status\":\"could-not-verify\",\"summary\":\"Visual evidence\"}],\"producers\":{\"dispatched\":[\"test-impact-review\"],\"adapters\":[],\"skipped\":[],\"returned\":[\"test-impact-review\"],\"raised\":{},\"check_ids\":{\"test-impact-review\":[\"test-impact-automation\",\"test-impact-efficiency\",\"test-impact-evidence\",\"test-impact-visual\"]},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}}}" > "${tmp}/multi-check-verify-label.json"
  transform_review_result "${tmp}/multi-check-verify-label.json" > "${tmp}/multi-check-verify-label-out.json"
  if ! jq -e '.action == "comment" and ([.checks[] | select(.id == "test-impact-visual") | .status] == ["could-not-verify"])' "${tmp}/multi-check-verify-label-out.json" >/dev/null; then
    echo "FAIL multi-check-verify-label: expected the visual row to stay could-not-verify" >&2
    fail=1
  elif ! grep -Fxq -- '- Verify Test: Visual evidence by hand.' <<<"$(jq -r .body "${tmp}/multi-check-verify-label-out.json")"; then
    echo "FAIL multi-check-verify-label: prose trimming shortened the host verification bullet" >&2
    fail=1
  else
    echo "PASS a host verification bullet keeps the check label it names"
  fi

  # A check adapter that did not run is still a producer: unlike a findings
  # adapter, its absent rows must not silently approve.
  mkdir -p "${tmp}/check-adapter-cfg"
  jq '.dimensions += [{"id":"check-adapter","label":"Check adapter","kind":"cli-adapter","output":"check:adapter","failure_severity":"info","checks":[{"id":"adapter-a","label":"Adapter A"}]}]' \
    "${POST_REVIEW_SCRIPT_DIR}/../dimensions.json" > "${tmp}/check-adapter-cfg/dimensions.json"
  printf '%s' "{${common},\"findings\":[],\"producers\":{\"dispatched\":[],\"adapters\":[{\"id\":\"check-adapter\",\"status\":\"skipped\",\"reason\":\"not-run\"}],\"skipped\":[],\"returned\":[],\"raised\":{},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}}}" > "${tmp}/check-adapter-skipped.json"
  FULLSEND_CONFIG_DIR="${tmp}/check-adapter-cfg" transform_review_result "${tmp}/check-adapter-skipped.json" > "${tmp}/check-adapter-skipped-out.json"
  if ! jq -e '.action == "comment" and ([.checks[] | select(.id == "adapter-a") | .status] == ["could-not-verify"])' "${tmp}/check-adapter-skipped-out.json" >/dev/null; then
    echo "FAIL check-adapter-skipped: a skipped check adapter must leave its rows unverified" >&2
    fail=1
  else
    echo "PASS a skipped check adapter leaves its rows unverified rather than approving"
  fi

  # A skipped adapter is a producer for backfill, but its ledger cannot certify
  # checks: only an adapter that actually ran counts as having run.
  printf '%s' "{${common},\"findings\":[],\"checks\":[{\"id\":\"adapter-a\",\"status\":\"pass\",\"summary\":\"Adapter ran the check.\"}],\"producers\":{\"dispatched\":[],\"adapters\":[{\"id\":\"check-adapter\",\"status\":\"skipped\",\"reason\":\"not-run\"}],\"skipped\":[],\"returned\":[],\"raised\":{},\"check_ids\":{\"check-adapter\":[\"adapter-a\"]},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}}}" > "${tmp}/check-adapter-ledger.json"
  FULLSEND_CONFIG_DIR="${tmp}/check-adapter-cfg" transform_review_result "${tmp}/check-adapter-ledger.json" > "${tmp}/check-adapter-ledger-out.json"
  if ! jq -e '.action == "comment" and ([.checks[] | select(.id == "adapter-a") | .status] == ["could-not-verify"])' "${tmp}/check-adapter-ledger-out.json" >/dev/null; then
    echo "FAIL check-adapter-ledger: a skipped adapter's ledger certified a passing check" >&2
    fail=1
  else
    echo "PASS a skipped adapter cannot certify a check through its ledger"
  fi

  # A row that declares exactly one check keeps today's single-row behaviour.
  mkdir -p "${tmp}/single-cfg"
  jq '.dimensions |= map(if .id == "pr-description-review" then .checks = [{"id":"pr-description-body","label":"PR description"}] else . end)' \
    "${POST_REVIEW_SCRIPT_DIR}/../dimensions.json" > "${tmp}/single-cfg/dimensions.json"
  printf '%s' "{${common},\"findings\":[],\"checks\":[{\"id\":\"pr-description-body\",\"status\":\"pass\",\"summary\":\"Problem, solution and evidence are present.\"}],\"producers\":{\"dispatched\":[\"pr-description-review\"],\"adapters\":[],\"skipped\":[],\"returned\":[\"pr-description-review\"],\"raised\":{},\"check_ids\":{\"pr-description-review\":[\"pr-description-body\"]},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}}}" > "${tmp}/single-check.json"
  FULLSEND_CONFIG_DIR="${tmp}/single-cfg" transform_review_result "${tmp}/single-check.json" > "${tmp}/single-check-out.json"
  body=$(jq -r .body "${tmp}/single-check-out.json")
  if [[ "$(jq -r .action "${tmp}/single-check-out.json")" != "approve" ]] ||
     ! grep -qE '^\| PR description \| ✅ pass \|' <<<"${body}" ||
     ! grep -qE '^\| PR description \| check \| ✅ \| pass — Problem, solution and evidence are present\.' <<<"${body}"; then
    echo "FAIL single-check: a one-check producer must render and gate as before" >&2
    fail=1
  else
    echo "PASS a one-check producer renders and gates as before"
  fi
  printf '%s' "{${common},\"findings\":[],\"checks\":[{\"id\":\"pr-description-body\",\"status\":\"fail\",\"summary\":\"Problem section is empty.\"}],\"producers\":{\"dispatched\":[\"pr-description-review\"],\"adapters\":[],\"skipped\":[],\"returned\":[\"pr-description-review\"],\"raised\":{},\"check_ids\":{\"pr-description-review\":[\"pr-description-body\"]},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}}}" > "${tmp}/single-check-fail.json"
  FULLSEND_CONFIG_DIR="${tmp}/single-cfg" transform_review_result "${tmp}/single-check-fail.json" > "${tmp}/single-check-fail-out.json"
  body=$(jq -r .body "${tmp}/single-check-fail-out.json")
  if [[ "$(jq -r .action "${tmp}/single-check-fail-out.json")" != "request-changes" ]] ||
     ! grep -qF '1 failed readiness check' <<<"${body}"; then
    echo "FAIL single-check-fail: a one-check producer must still gate on fail" >&2
    fail=1
  else
    echo "PASS a one-check producer still gates on fail"
  fi

  prepare_summary_only_result "${tmp}/request-changes-out.json" "${tmp}/summary-only.json"
  if ! jq -e --arg anchor "${a_anchor}R12" '(.findings[0] | has("line") | not) and (.body | contains($anchor))' "${tmp}/summary-only.json" >/dev/null; then
    echo "FAIL summary-only: expected linked PR-diff body location without structured line" >&2
    fail=1
  else
    echo "PASS summary-only suppresses inline comments"
  fi

  printf '%s' '{"pr_number":1,"repo":"o/r","head_sha":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","action":"failure","reason":"tool-failure"}' > "${tmp}/failure.json"
  body=$(transform_review_result "${tmp}/failure.json" | jq -r .body)
  if ! grep -q 'Finished Review · `failure`' <<<"${body}" || ! grep -q 'Do not treat this head as reviewed' <<<"${body}"; then
    echo "FAIL failure: failure variant missing" >&2
    fail=1
  else
    echo "PASS failure variant"
  fi
  # fullsend post-review adds the review-agent marker and escapes any copy in
  # the body, so the rendered header must not carry one.
  if grep -q '<!-- fullsend:review-agent' <<<"${body}"; then
    echo "FAIL header: rendered body carries its own review-agent marker" >&2
    fail=1
  else
    echo "PASS header leaves the review-agent marker to fullsend post-review"
  fi

  local pp_finding
  pp_finding='{"severity":"medium","category":"protected-path","file":".fullsend/.run/.gitignore","description":"Modifies a governance file.","why":"Governance files need human oversight."}'

  printf '%s' "{${common},\"findings\":[${pp_finding}]}" > "${tmp}/pp-unsupported.json"
  (
    export REVIEW_PROTECTED_PATHS=".github/,scripts/"
    export REVIEW_CHANGED_FILES=".fullsend/.run/.gitignore"
    transform_review_result "${tmp}/pp-unsupported.json"
  ) > "${tmp}/pp-unsupported-out.json"
  if ! jq -e '((.findings // []) | length) == 0 and .action == "approve"' "${tmp}/pp-unsupported-out.json" >/dev/null; then
    echo "FAIL protected-path-unsupported: finding naming an unlisted path was not dropped" >&2
    fail=1
  else
    echo "PASS protected-path finding outside REVIEW_PROTECTED_PATHS is dropped"
  fi

  printf '%s' "{${common},\"findings\":[${pp_finding}]}" > "${tmp}/pp-real.json"
  (
    export REVIEW_PROTECTED_PATHS=".github/,scripts/"
    export REVIEW_CHANGED_FILES=$'.github/workflows/ci.yaml\nsrc/app.ts'
    transform_review_result "${tmp}/pp-real.json"
  ) > "${tmp}/pp-real-out.json"
  if ! jq -e '
      .action == "comment"
      and ((.findings // []) | length) == 1
      and ((.todo // [])
           | map(if type == "string" then . else .text end)
           | any(contains(".github/workflows/ci.yaml")))
      and ((.todo // []) | any(type == "object" and .category == "judgement"))
      and (.decision_needed | not)
    ' "${tmp}/pp-real-out.json" >/dev/null; then
    echo "FAIL protected-path-real: want comment + retained finding + judgement TODO, no decision_needed" >&2
    fail=1
  elif ! grep -q 'Needs human judgment' <<<"$(jq -r .body "${tmp}/pp-real-out.json")" ||
       ! grep -Fxq 'Judgement' <<<"$(jq -r .body "${tmp}/pp-real-out.json")"; then
    echo "FAIL protected-path-real: status should route to human judgment with Judgement TODO" >&2
    fail=1
  else
    echo "PASS supported protected-path routes to human judgment, not request-changes"
  fi

  # Production hands the changed files over as a file, never in the
  # environment. The same case must hold on that path.
  printf '%s\n' '.github/workflows/ci.yaml' 'src/app.ts' > "${tmp}/pp-files.txt"
  (
    unset REVIEW_CHANGED_FILES
    export REVIEW_PROTECTED_PATHS=".github/,scripts/"
    export REVIEW_CHANGED_FILES_FILE="${tmp}/pp-files.txt"
    transform_review_result "${tmp}/pp-real.json"
  ) > "${tmp}/pp-file-out.json"
  if ! jq -e '
      .action == "comment"
      and ((.findings // []) | length) == 1
      and ((.todo // [])
           | map(if type == "string" then . else .text end)
           | any(contains(".github/workflows/ci.yaml")))
    ' "${tmp}/pp-file-out.json" >/dev/null; then
    echo "FAIL protected-path-file: changed files passed by file were not used" >&2
    fail=1
  else
    echo "PASS protected-path gate reads the changed files passed by file"
  fi

  # A high-severity protected-path finding is gating in the TODO summary but
  # its category still routes the verdict to comment, not request-changes.
  printf '%s' "{${common},\"findings\":[{\"severity\":\"high\",\"category\":\"protected-path\",\"file\":\".github/workflows/ci.yaml\",\"description\":\"Workflow change.\"}]}" > "${tmp}/pp-high.json"
  (
    export REVIEW_PROTECTED_PATHS=".github/,scripts/"
    export REVIEW_CHANGED_FILES=$'.github/workflows/ci.yaml\nsrc/app.ts'
    transform_review_result "${tmp}/pp-high.json"
  ) > "${tmp}/pp-high-out.json"
  body=$(jq -r .body "${tmp}/pp-high-out.json")
  if [[ "$(jq -r .action "${tmp}/pp-high-out.json")" != "comment" ]] ||
     ! grep -Fxq -- '- **1 gating** (1 high) — 0 with a suggested fix' <<<"${body}" ||
     ! grep -Fq 'A human must approve this protected-path change: .github/workflows/ci.yaml' <<<"${body}"; then
    echo "FAIL protected-path-high: gating count or protected-path notice is wrong" >&2
    fail=1
  else
    echo "PASS high-severity protected-path finding counts as gating and still yields comment"
  fi

  # Host-owned protected-path TODO keeps Judgement even when an agent already
  # listed the same text under Findings.
  local pp_todo_text
  pp_todo_text='A human must approve this protected-path change: .github/workflows/ci.yaml'
  printf '%s' "{${common},\"findings\":[${pp_finding}],\"todo\":[{\"category\":\"findings\",\"text\":$(jq -n --arg t "${pp_todo_text}" '$t')}]}" > "${tmp}/pp-todo-dup.json"
  (
    export REVIEW_PROTECTED_PATHS=".github/,scripts/"
    export REVIEW_CHANGED_FILES=$'.github/workflows/ci.yaml\nsrc/app.ts'
    transform_review_result "${tmp}/pp-todo-dup.json"
  ) > "${tmp}/pp-todo-dup-out.json"
  if ! jq -e '
      .action == "comment"
      and ((.todo // [])
           | map(select((.text // .) | contains(".github/workflows/ci.yaml")))
           | length) == 1
      and ((.todo // []) | any(
            type == "object"
            and .category == "judgement"
            and (.text | contains(".github/workflows/ci.yaml"))))
      and ((.todo // []) | any(
            type == "object"
            and .category == "findings"
            and (.text | contains(".github/workflows/ci.yaml"))) | not)
    ' "${tmp}/pp-todo-dup-out.json" >/dev/null; then
    echo "FAIL protected-path-todo-dup: host Judgement must replace matching agent Findings TODO" >&2
    fail=1
  elif ! grep -Fxq 'Judgement' <<<"$(jq -r .body "${tmp}/pp-todo-dup-out.json")" ||
       grep -Fxq 'Findings' <<<"$(todo_of "$(jq -r .body "${tmp}/pp-todo-dup-out.json")")"; then
    echo "FAIL protected-path-todo-dup: sticky must show Judgement, not Findings, for the TODO" >&2
    fail=1
  else
    echo "PASS host-owned protected-path TODO retains Judgement over matching Findings"
  fi

  # Judgement bullets are deduped: they never repeat a finding description or
  # remediation, a check summary, or another copy of the protected-path notice.
  printf '%s' "{${common},\"findings\":[{\"severity\":\"high\",\"category\":\"logic-error\",\"file\":\"a.ts\",\"description\":\"Crash on empty input.\",\"remediation\":\"Guard the list.\"}],\"checks\":[{\"id\":\"pr-description-review\",\"status\":\"fail\",\"summary\":\"Problem section is empty.\"}],\"producers\":{\"dispatched\":[\"pr-description-review\"],\"adapters\":[],\"skipped\":[],\"returned\":[],\"raised\":{},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}},\"todo\":[{\"category\":\"judgement\",\"text\":\"Crash on empty input.\"},{\"category\":\"judgement\",\"text\":\"Guard the list.\"},{\"category\":\"judgement\",\"text\":\"Problem section is empty.\"},{\"category\":\"judgement\",\"text\":\"Crash on empty input.\"},{\"category\":\"judgement\",\"text\":\"Do the human thing.\"},{\"category\":\"judgement\",\"text\":\"A human must approve this protected-path change: .github/workflows/ci.yaml\"}]}" > "${tmp}/todo-dedupe.json"
  (
    export REVIEW_FORCE_PROTECTED_PATH=".github/workflows/ci.yaml"
    legacy_transform "${tmp}/todo-dedupe.json"
  ) > "${tmp}/todo-dedupe-out.json"
  todo_block=$(todo_of "$(jq -r .body "${tmp}/todo-dedupe-out.json")")
  if grep -Fq 'Crash on empty input.' <<<"${todo_block}" ||
     grep -Fq 'Guard the list.' <<<"${todo_block}" ||
     grep -Fq 'Problem section is empty.' <<<"${todo_block}" ||
     [[ "$(grep -Fc 'must approve this protected-path change' <<<"${todo_block}")" -ne 1 ]] ||
     [[ "$(grep -Fc -- '- Do the human thing.' <<<"${todo_block}")" -ne 1 ]]; then
    echo "FAIL todo-dedupe: a judgement bullet repeated a section above or the protected-path notice" >&2
    fail=1
  else
    echo "PASS judgement bullets are deduped against findings, checks and the protected-path notice"
  fi

  # A finding remediation that repeats the host protected-path notice must not
  # suppress the canonical host-owned approval.
  printf '%s' "{${common},\"findings\":[{\"severity\":\"medium\",\"category\":\"correctness\",\"file\":\"a.ts\",\"description\":\"Governance file touched.\",\"remediation\":\"A human must approve this protected-path change: .github/workflows/ci.yaml\"}],\"product_ask\":{\"status\":\"none\"}}" > "${tmp}/todo-pp-remediation.json"
  (
    export REVIEW_FORCE_PROTECTED_PATH=".github/workflows/ci.yaml"
    transform_review_result "${tmp}/todo-pp-remediation.json"
  ) > "${tmp}/todo-pp-remediation-out.json"
  todo_block=$(todo_of "$(jq -r .body "${tmp}/todo-pp-remediation-out.json")")
  if [[ "$(grep -Fc 'A human must approve this protected-path change: .github/workflows/ci.yaml' <<<"${todo_block}")" -ne 1 ]]; then
    echo "FAIL todo-pp-remediation: repeated remediation suppressed the protected-path approval" >&2
    fail=1
  else
    echo "PASS protected-path approval survives a finding remediation that repeats it"
  fi

  # A human-decision bullet that embeds a finding description keeps the decision
  # and trims only the repeated explanation.
  printf '%s' "{${common},\"findings\":[{\"severity\":\"medium\",\"category\":\"logic-error\",\"file\":\"a.ts\",\"description\":\"Crash on empty input.\",\"remediation\":\"Guard the list.\"}],\"todo\":[{\"category\":\"judgement\",\"text\":\"A human must decide whether to approve: risk is high. Crash on empty input.\"}],\"product_ask\":{\"status\":\"none\"}}" > "${tmp}/todo-embedded.json"
  transform_review_result "${tmp}/todo-embedded.json" > "${tmp}/todo-embedded-out.json"
  todo_block=$(todo_of "$(jq -r .body "${tmp}/todo-embedded-out.json")")
  if ! grep -Fq -- '- A human must decide whether to approve: risk is high.' <<<"${todo_block}" ||
     grep -Fq -- '- Crash on empty input.' <<<"${todo_block}"; then
    echo "FAIL todo-embedded: repeated explanation dropped the human decision instead of trimming it" >&2
    fail=1
  else
    echo "PASS judgement bullet keeps the human decision and trims the repeated explanation"
  fi

  # A legacy plain-string TODO that matches no finding or check is a human
  # action and must be preserved as Judgement.
  printf '%s' "{${common},\"findings\":[],\"todo\":[\"Do the human thing.\"],\"product_ask\":{\"status\":\"none\"}}" > "${tmp}/todo-legacy-human.json"
  transform_review_result "${tmp}/todo-legacy-human.json" > "${tmp}/todo-legacy-human-out.json"
  todo_block=$(todo_of "$(jq -r .body "${tmp}/todo-legacy-human-out.json")")
  if ! grep -Fq -- '- Do the human thing.' <<<"${todo_block}"; then
    echo "FAIL todo-legacy-human: unmatched legacy todo was dropped instead of kept as Judgement" >&2
    fail=1
  else
    echo "PASS unmatched legacy todo is preserved as a human action"
  fi

  # Two protected-path notices merge; a partial earlier notice must not hide a
  # later notice carrying additional paths.
  printf '%s' "{${common},\"findings\":[],\"todo\":[{\"category\":\"judgement\",\"text\":\"A human must approve this protected-path change: a.yaml\"},{\"category\":\"judgement\",\"text\":\"A human must approve this protected-path change: a.yaml, b.yaml\"}],\"product_ask\":{\"status\":\"none\"}}" > "${tmp}/todo-pp-merge.json"
  transform_review_result "${tmp}/todo-pp-merge.json" > "${tmp}/todo-pp-merge-out.json"
  todo_block=$(todo_of "$(jq -r .body "${tmp}/todo-pp-merge-out.json")")
  if [[ "$(grep -Fc 'must approve this protected-path change' <<<"${todo_block}")" -ne 1 ]] ||
     ! grep -Fq 'a.yaml, b.yaml' <<<"${todo_block}"; then
    echo "FAIL todo-pp-merge: protected-path notices did not consolidate their paths" >&2
    fail=1
  else
    echo "PASS protected-path notices consolidate paths into one approval"
  fi

  # result.producers is authoritative; legacy inspected.producers is dropped.
  printf '%s' "{${common},\"findings\":[],\"inspected\":{\"summary\":\"Read the diff.\",\"producers\":[\"correctness\",\"security\",\"challenger\"]},\"producers\":{\"dispatched\":[\"correctness\"],\"adapters\":[{\"id\":\"jira-snapshot\",\"status\":\"ok\"}],\"skipped\":[{\"id\":\"security\",\"reason\":\"no auth, secrets or config touched\"}],\"returned\":[\"correctness\"],\"raised\":{\"correctness\":[]},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}}}" > "${tmp}/ledger.json"
  transform_review_result "${tmp}/ledger.json" > "${tmp}/ledger-out.json"
  if jq -e '.inspected | has("producers")' "${tmp}/ledger-out.json" >/dev/null; then
    echo "FAIL producers-result: legacy inspected.producers must be dropped" >&2
    fail=1
  elif ! jq -e '.confidence.level == "high"' "${tmp}/ledger-out.json" >/dev/null; then
    echo "FAIL producers-result: a skipped conditional producer should not cap confidence" >&2
    fail=1
  elif jq -e 'has("verification") and (.verification | length > 0)' "${tmp}/ledger-out.json" >/dev/null; then
    echo "FAIL producers-result: host must not invent verification rows" >&2
    fail=1
  else
    echo "PASS result.producers is used; inspected.producers is not"
  fi

  # Missing result.producers still surfaces a Producers note (empty table case).
  jq -n --argjson common "$(printf '{%s}' "${common}")" \
    '$common | del(.producers) | .findings = []' > "${tmp}/no-producers.json"
  transform_review_result "${tmp}/no-producers.json" > "${tmp}/no-producers-out.json"
  if ! grep -q 'No producers object on the review result' <<<"$(jq -r .body "${tmp}/no-producers-out.json")"; then
    echo "FAIL no-producers: missing producers footnote not rendered" >&2
    fail=1
  else
    echo "PASS missing producers object renders a Producers footnote"
  fi

  # An unavailable readiness check is an incomplete review, even when every
  # verification row passed. This is the shape the 51-minute smoke run hit: a
  # readiness check reported could-not-verify while confidence still claimed high.
  # The aggregate id is not a declared check even when the producer never ran:
  # it is dropped in current mode and each declared row is backfilled as
  # could-not-verify, carrying the aggregate's reason, so a skipped producer
  # still forces a human instead of vanishing from Checks.
  printf '%s' "{${common},\"findings\":[],\"checks\":[{\"id\":\"test-impact-review\",\"status\":\"could-not-verify\",\"summary\":\"CI host context was unavailable.\"}]}" > "${tmp}/unavailable-check.json"
  transform_review_result "${tmp}/unavailable-check.json" > "${tmp}/unavailable-check-out.json"
  if ! jq -e '.action == "comment" and .confidence.level == "medium" and ([.checks[].id] == ["test-impact-automation","test-impact-efficiency","test-impact-evidence","test-impact-visual"]) and ([.checks[].status] | unique == ["could-not-verify"])' "${tmp}/unavailable-check-out.json" >/dev/null; then
    echo "FAIL unavailable-check: an aggregate row for an undispatched producer must backfill declared rows" >&2
    fail=1
  elif ! jq -e '.inspected.could_not_verify | any(.[]; contains("CI host context was unavailable"))' "${tmp}/unavailable-check-out.json" >/dev/null; then
    echo "FAIL unavailable-check: the aggregate reason was not recorded in inspected" >&2
    fail=1
  elif ! grep -Fq 'Verify Test: Automation by hand.' <<<"$(jq -r .body "${tmp}/unavailable-check-out.json")"; then
    echo "FAIL unavailable-check: the backfilled rows must ask for manual verification" >&2
    fail=1
  else
    echo "PASS unavailable readiness check caps confidence and backfills declared rows"
  fi

  # A skipped producer cannot leave a passed check in place. result.producers
  # is the record of what ran; a schema-valid pass for an unrun check must not approve.
  printf '%s' "{${common},\"findings\":[],\"checks\":[{\"id\":\"pr-description-review\",\"status\":\"pass\",\"summary\":\"PR body is complete.\"},{\"id\":\"test-impact-review\",\"status\":\"pass\",\"summary\":\"Tests cover the change.\"}],\"producers\":{\"dispatched\":[\"test-impact-review\"],\"adapters\":[],\"skipped\":[{\"id\":\"pr-description-review\",\"reason\":\"not spawned\"}],\"returned\":[\"test-impact-review\"],\"raised\":{},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}}}" > "${tmp}/skip-check.json"
  legacy_transform "${tmp}/skip-check.json" > "${tmp}/skip-check-out.json"
  if ! jq -e '.action == "comment" and .confidence.level == "medium" and ([.checks[] | select(.id == "pr-description-review") | .status] == ["could-not-verify"]) and ([.checks[] | select(.id == "test-impact-review") | .status] == ["pass"])' "${tmp}/skip-check-out.json" >/dev/null; then
    echo "FAIL skip-check: a skipped producer must not keep a passing check or approve" >&2
    fail=1
  elif ! grep -Fq '**Needs human judgment.**' <<<"$(jq -r .body "${tmp}/skip-check-out.json")"; then
    echo "FAIL skip-check: downgraded check must need a human" >&2
    fail=1
  else
    echo "PASS skipped producer cannot leave a passing check"
  fi

  # Provenance: result.producers drives the Producers table. Result counts
  # as-raised findings (even when survivors differ), and ## Findings uses survivors.
  printf '%s' "{${common},\"findings\":[{\"severity\":\"high\",\"category\":\"off-by-one\",\"dimension\":\"correctness\",\"file\":\"a.ts\",\"line\":3,\"description\":\"Out of bounds.\",\"why\":\"Index equals length.\",\"remediation\":\"Subtract one.\"}],\"producers\":{\"dispatched\":[\"correctness\",\"style-review\"],\"adapters\":[{\"id\":\"jira-snapshot\",\"status\":\"ok\"}],\"skipped\":[{\"id\":\"security\",\"reason\":\"no auth or secrets touched\"}],\"returned\":[\"correctness\",\"style-review\"],\"raised\":{\"correctness\":[{\"severity\":\"high\",\"category\":\"off-by-one\",\"dimension\":\"correctness\",\"file\":\"a.ts\",\"line\":3,\"description\":\"Out of bounds.\",\"why\":\"Index equals length.\",\"remediation\":\"Subtract one.\"}],\"style-review\":[{\"severity\":\"medium\",\"category\":\"bounds-check\",\"dimension\":\"style-review\",\"file\":\"a.ts\",\"line\":3,\"description\":\"Possible out-of-range access.\",\"why\":\"Same bounds issue.\"}]},\"challenger\":{\"status\":\"ran\",\"input\":2,\"kept\":1,\"removed\":1,\"merged\":0,\"downgraded\":0,\"removed_findings\":[{\"severity\":\"medium\",\"category\":\"bounds-check\",\"dimension\":\"style-review\",\"file\":\"a.ts\",\"line\":3,\"description\":\"Possible out-of-range access.\",\"why\":\"Same bounds issue.\",\"removal_reason\":\"duplicate of correctness off-by-one\"}]}}}" > "${tmp}/prov.json"
  transform_review_result "${tmp}/prov.json" > "${tmp}/prov-out.json"
  body=$(jq -r .body "${tmp}/prov-out.json")
  if ! grep -q '### Producers' <<<"${body}"; then
    echo "FAIL provenance: no Producers table" >&2
    fail=1
  elif ! grep -qE '^\| Correctness \| findings \| ✅ \| 1 finding: off-by-one' <<<"${body}"; then
    echo "FAIL provenance: as-raised Result missing for correctness" >&2
    fail=1
  elif ! grep -qE '^\| Style \| findings \| ✅ \| 1 finding: bounds-check' <<<"${body}"; then
    echo "FAIL provenance: as-raised Result must count findings later removed by challenger" >&2
    fail=1
  elif ! grep -qE '^\| Security \| findings \| ➖ \| no auth or secrets touched' <<<"${body}"; then
    echo "FAIL provenance: skipped producer missing its reason" >&2
    fail=1
  elif ! grep -q '`Correctness` · \*\*off-by-one\*\*' <<<"${body}"; then
    echo "FAIL provenance: finding does not name the producer that raised it" >&2
    fail=1
  elif ! grep -q '### High (1)' <<<"${body}"; then
    echo "FAIL provenance: severity heading missing count" >&2
    fail=1
  elif grep -qE '^\| challenger \|' <<<"${body}"; then
    echo "FAIL provenance: challenger must not appear in the Producers table" >&2
    fail=1
  elif ! grep -q '### Challenger' <<<"${body}" || ! grep -q 'Adjudicated 2 findings; kept 1 (removed 1)\.' <<<"${body}"; then
    echo "FAIL provenance: Challenger section missing or wrong prose" >&2
    fail=1
  elif ! grep -q 'Removed findings (audit only)' <<<"${body}"; then
    echo "FAIL provenance: removed-findings audit section missing" >&2
    fail=1
  elif ! grep -q 'Audit only — ignore for disposition' <<<"${body}"; then
    echo "FAIL provenance: audit disclaimer missing" >&2
    fail=1
  elif ! grep -q 'Removal reason: duplicate of correctness off-by-one' <<<"${body}"; then
    echo "FAIL provenance: removal_reason not rendered" >&2
    fail=1
  elif grep -q 'bounds-check' <<<"$(grep -A2 '## Findings' <<<"${body}")"; then
    echo "FAIL provenance: removed finding must not appear under ## Findings" >&2
    fail=1
  else
    echo "PASS as-raised Result + removed audit; survivors only in Findings"
  fi

  # Raised arrays are per producer id. Result uses raised, not survivor dimension stamps.
  printf '%s' "{${common},\"findings\":[{\"severity\":\"low\",\"category\":\"naming\",\"dimension\":\"correctness, style-review\",\"file\":\"a.ts\",\"description\":\"Shared naming nit.\"}],\"producers\":{\"dispatched\":[\"correctness\",\"style-review\"],\"adapters\":[],\"skipped\":[],\"returned\":[\"correctness\",\"style-review\"],\"raised\":{\"correctness\":[{\"severity\":\"low\",\"category\":\"naming\",\"dimension\":\"correctness\",\"file\":\"a.ts\",\"description\":\"Shared naming nit.\"},{\"severity\":\"low\",\"category\":\"off-by-one\",\"dimension\":\"correctness\",\"file\":\"b.ts\",\"description\":\"Index equals length.\"}],\"style-review\":[{\"severity\":\"low\",\"category\":\"naming\",\"dimension\":\"style-review\",\"file\":\"a.ts\",\"description\":\"Shared naming nit.\"}]},\"challenger\":{\"status\":\"ran\",\"input\":3,\"kept\":1,\"removed\":2,\"merged\":1,\"downgraded\":0,\"removed_findings\":[{\"severity\":\"low\",\"category\":\"naming\",\"dimension\":\"style-review\",\"file\":\"a.ts\",\"description\":\"Shared naming nit.\",\"removal_reason\":\"Merged into naming at a.ts\"},{\"severity\":\"low\",\"category\":\"off-by-one\",\"dimension\":\"correctness\",\"file\":\"b.ts\",\"description\":\"Index equals length.\",\"removal_reason\":\"removed by challenger\"}]}}}" > "${tmp}/merged.json"
  transform_review_result "${tmp}/merged.json" > "${tmp}/merged-out.json"
  body=$(jq -r .body "${tmp}/merged-out.json")
  if ! grep -qE '^\| Correctness \| findings \| ✅ \| 2 findings: naming, off-by-one' <<<"${body}"; then
    echo "FAIL raised-result: correctness as-raised counts wrong" >&2
    fail=1
  elif ! grep -qE '^\| Style \| findings \| ✅ \| 1 finding: naming' <<<"${body}"; then
    echo "FAIL raised-result: style-review as-raised counts wrong" >&2
    fail=1
  elif ! grep -q 'Merged into naming at a.ts' <<<"${body}"; then
    echo "FAIL raised-result: merge loser missing from audit" >&2
    fail=1
  elif jq -e '((.inspected.could_not_verify // []) | any(.[]; contains("does not match removed_findings")))' "${tmp}/merged-out.json" >/dev/null; then
    echo "FAIL raised-result: removed count must equal removed_findings length (incl. merge losers)" >&2
    fail=1
  else
    echo "PASS as-raised Result counts per producer; merge losers in audit"
  fi

  # Producers table rows are sorted alphabetically by Type, then Producer.
  printf '%s' "{${common},\"findings\":[],\"producers\":{\"dispatched\":[\"correctness\",\"test-impact-review\"],\"adapters\":[{\"id\":\"jira-snapshot\",\"status\":\"ok\"},{\"id\":\"coderabbit\",\"status\":\"ok\"}],\"skipped\":[{\"id\":\"security\",\"reason\":\"no auth or secrets touched\"},{\"id\":\"pr-description-review\",\"reason\":\"not spawned\"}],\"returned\":[\"correctness\",\"test-impact-review\"],\"raised\":{\"correctness\":[],\"coderabbit\":[]},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}}}" > "${tmp}/producer-sort.json"
  transform_review_result "${tmp}/producer-sort.json" > "${tmp}/producer-sort-out.json"
  body=$(jq -r .body "${tmp}/producer-sort-out.json")
  got=$(awk -F '|' '/^\| Producer \| Type \|/{flag=1; next} flag && /^\| ---/{next} flag && /^\| /{gsub(/^ +| +$/,"",$2); gsub(/^ +| +$/,"",$3); print $3 " | " $2; next} {if(flag) exit}' <<<"${body}")
  want=$'check | PR description\ncheck | Test impact\ncontext | Jira\nfindings | CodeRabbit\nfindings | Correctness\nfindings | Security'
  if [[ "${got}" != "${want}" ]]; then
    echo "FAIL producer-sort: expected Type then Producer order, got:" >&2
    printf '%s\n' "${got}" >&2
    fail=1
  else
    echo "PASS producers table is sorted by Type then Producer"
  fi

  # Adapter status comes from result.producers.adapters, not collected.json.
  # ok + empty findings must still approve.
  printf '%s' "{${common},\"findings\":[],\"producers\":{\"dispatched\":[\"correctness\"],\"adapters\":[{\"id\":\"jira-snapshot\",\"status\":\"none\",\"reason\":\"no-issue-key\"},{\"id\":\"coderabbit\",\"status\":\"ok\"}],\"skipped\":[],\"returned\":[\"correctness\"],\"raised\":{\"correctness\":[],\"coderabbit\":[]},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}}}" > "${tmp}/adapter-status.json"
  transform_review_result "${tmp}/adapter-status.json" > "${tmp}/adapter-status-out.json"
  body=$(jq -r .body "${tmp}/adapter-status-out.json")
  if ! grep -qE '^\| Jira \| context \| ⚪ \| no issue key' <<<"${body}"; then
    echo "FAIL adapter-status: status=none adapter was not marked unavailable" >&2
    fail=1
  elif ! grep -qE '^\| CodeRabbit \| findings \| ✅ \| No findings\.' <<<"${body}"; then
    echo "FAIL adapter-status: status=ok findings adapter with empty findings should still show ran-clean" >&2
    fail=1
  elif ! grep -q '2 producer(s) ran, 1 unavailable' <<<"${body}"; then
    echo "FAIL adapter-status: review-details blurb should separate ran from unavailable" >&2
    fail=1
  elif ! jq -e '.action == "approve"' "${tmp}/adapter-status-out.json" >/dev/null; then
    echo "FAIL adapter-status: ok + empty findings must approve" >&2
    fail=1
  else
    echo "PASS adapter status on result.producers distinguishes unavailable from ran-clean and approves"
  fi

  # Adapter error must refuse approve and surface error on Status.
  printf '%s' "{${common},\"findings\":[],\"producers\":{\"dispatched\":[],\"adapters\":[{\"id\":\"coderabbit\",\"status\":\"error\",\"reason\":\"cli-unavailable\"}],\"skipped\":[],\"returned\":[],\"raised\":{},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}}}" > "${tmp}/adapter-error.json"
  transform_review_result "${tmp}/adapter-error.json" > "${tmp}/adapter-error-out.json"
  body=$(jq -r .body "${tmp}/adapter-error-out.json")
  if ! grep -qE '^\| CodeRabbit \| findings \| ❌ \| cli unavailable' <<<"${body}"; then
    echo "FAIL adapter-error: status=error adapter was not marked errored" >&2
    fail=1
  elif ! jq -e '.action == "comment"' "${tmp}/adapter-error-out.json" >/dev/null; then
    echo "FAIL adapter-error: status=error must refuse approve (comment action)" >&2
    fail=1
  elif ! grep -q 'Review incomplete' <<<"${body}"; then
    echo "FAIL adapter-error: status=error must show Review incomplete on Status" >&2
    fail=1
  elif ! grep -qi 'CodeRabbit' <<<"$(grep 'Review incomplete' <<<"${body}")"; then
    echo "FAIL adapter-error: Status must name the failed producer" >&2
    fail=1
  elif jq -e '.confidence.level == "high"' "${tmp}/adapter-error-out.json" >/dev/null; then
    echo "FAIL adapter-error: confidence must not be left high with an errored adapter" >&2
    fail=1
  elif ! jq -e '(.inspected.could_not_verify // []) | any(.[]; . == "CodeRabbit (cli unavailable)")' "${tmp}/adapter-error-out.json" >/dev/null; then
    echo "FAIL adapter-error: inspected.could_not_verify must use label (reason) for errored adapter" >&2
    fail=1
  else
    echo "PASS adapter error refuses approve, surfaces incomplete Status, caps confidence"
  fi

  # A below-bar finding no longer blocks, but the Status must still report
  # the incomplete review and name the failed producer.
  printf '%s' "{${common},\"findings\":[{\"severity\":\"medium\",\"category\":\"logic-error\",\"file\":\"a.ts\",\"description\":\"Off by one.\"}],\"producers\":{\"dispatched\":[],\"adapters\":[{\"id\":\"coderabbit\",\"status\":\"error\",\"reason\":\"review-failed\"}],\"skipped\":[],\"returned\":[],\"raised\":{},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}}}" > "${tmp}/adapter-error-blocking.json"
  transform_review_result "${tmp}/adapter-error-blocking.json" > "${tmp}/adapter-error-blocking-out.json"
  body=$(jq -r .body "${tmp}/adapter-error-blocking-out.json")
  if ! jq -e '.action == "comment"' "${tmp}/adapter-error-blocking-out.json" >/dev/null; then
    echo "FAIL adapter-error-blocking: expected comment" >&2
    fail=1
  elif ! grep -qE '\*\*Review incomplete\*\*.*CodeRabbit \(review failed\)' <<<"${body}"; then
    echo "FAIL adapter-error-blocking: Status must report the incomplete review" >&2
    fail=1
  else
    echo "PASS adapter error with judgment findings defers to a human and reports incompleteness"
  fi

  # An approach-rejected action keeps its headline, but must still report an
  # incomplete review when an adapter errored.
  printf '%s' "{${common},\"findings\":[{\"severity\":\"medium\",\"category\":\"approach-rejected\",\"file\":\"a.ts\",\"description\":\"Approach rejected.\"}],\"producers\":{\"dispatched\":[],\"adapters\":[{\"id\":\"coderabbit\",\"status\":\"error\",\"reason\":\"review-failed\"}],\"skipped\":[],\"returned\":[],\"raised\":{},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}}}" > "${tmp}/adapter-error-reject.json"
  transform_review_result "${tmp}/adapter-error-reject.json" > "${tmp}/adapter-error-reject-out.json"
  body=$(jq -r .body "${tmp}/adapter-error-reject-out.json")
  if ! jq -e '.action == "reject"' "${tmp}/adapter-error-reject-out.json" >/dev/null; then
    echo "FAIL adapter-error-reject: expected reject" >&2
    fail=1
  elif ! grep -qE '\*\*Approach rejected\.\*\*.*Review incomplete — CodeRabbit \(review failed\)' <<<"${body}"; then
    echo "FAIL adapter-error-reject: Status must keep Approach rejected and report the incomplete review" >&2
    fail=1
  else
    echo "PASS adapter error with approach-rejected findings reports incompleteness"
  fi

  # Adapter ids come from the result, not the registry: a forged id must not
  # inject headings, HTML, mentions, carriage-return blocks, or links into
  # host-authored Status / Evidence.
  printf '%s' "{${common},\"producers\":{\"dispatched\":[],\"adapters\":[{\"id\":\"evil\\n## FAKE <b>x</b> @octocat\",\"status\":\"error\",\"reason\":\"review-failed\"},{\"id\":\"evil\\r## CRFAKE [CodeRabbit](https://example.com/)\",\"status\":\"error\",\"reason\":\"review-failed\"}],\"skipped\":[],\"returned\":[],\"raised\":{},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}}}" > "${tmp}/adapter-inject.json"
  transform_review_result "${tmp}/adapter-inject.json" > "${tmp}/adapter-inject-out.json"
  body=$(jq -r .body "${tmp}/adapter-inject-out.json")
  if grep -qE '^## (FAKE|CRFAKE)' <<<"${body}"; then
    echo "FAIL adapter-inject: adapter id injected a heading" >&2
    fail=1
  elif grep -qF '<b>' <<<"${body}"; then
    echo "FAIL adapter-inject: adapter id injected raw HTML" >&2
    fail=1
  elif grep -qF '@octocat' <<<"${body}"; then
    echo "FAIL adapter-inject: adapter id injected a mention" >&2
    fail=1
  elif grep -qF $'\r' <<<"${body}"; then
    echo "FAIL adapter-inject: standalone carriage return survived" >&2
    fail=1
  elif grep -qE '(^|[^\\])\]\(https://example\.com/' <<<"${body}"; then
    echo "FAIL adapter-inject: adapter id rendered as a Markdown link" >&2
    fail=1
  elif ! grep -qF '\[CodeRabbit\]' <<<"${body}"; then
    echo "FAIL adapter-inject: link-shaped adapter id was not escaped" >&2
    fail=1
  else
    echo "PASS adapter id cannot inject headings, HTML, mentions, carriage returns, or links"
  fi

  # Finding text is result data too: CR blocks and HTML must not escape the
  # main Findings list.
  printf '%s' "{${common},\"findings\":[{\"severity\":\"medium\",\"category\":\"logic\",\"file\":\"a.ts\",\"description\":\"body\\r## FAKE2 <b>y</b>\"}]}" > "${tmp}/finding-inject.json"
  transform_review_result "${tmp}/finding-inject.json" > "${tmp}/finding-inject-out.json"
  body=$(jq -r .body "${tmp}/finding-inject-out.json")
  if grep -qE '^## FAKE2' <<<"${body}"; then
    echo "FAIL finding-inject: finding description injected a heading" >&2
    fail=1
  elif grep -qF '<b>' <<<"${body}"; then
    echo "FAIL finding-inject: finding description injected raw HTML" >&2
    fail=1
  elif grep -qF $'\r' <<<"${body}"; then
    echo "FAIL finding-inject: finding description kept a standalone carriage return" >&2
    fail=1
  else
    echo "PASS finding text cannot inject headings, HTML, or carriage returns"
  fi

  # Adapter skipped must still allow approve when otherwise clean.
  printf '%s' "{${common},\"findings\":[],\"producers\":{\"dispatched\":[\"correctness\"],\"adapters\":[{\"id\":\"coderabbit\",\"status\":\"skipped\",\"reason\":\"all-files-ignored\"}],\"skipped\":[],\"returned\":[\"correctness\"],\"raised\":{\"correctness\":[]},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}}}" > "${tmp}/adapter-skipped.json"
  transform_review_result "${tmp}/adapter-skipped.json" > "${tmp}/adapter-skipped-out.json"
  if ! jq -e '.action == "approve"' "${tmp}/adapter-skipped-out.json" >/dev/null; then
    echo "FAIL adapter-skipped: skipped adapter must still allow approve" >&2
    fail=1
  else
    echo "PASS adapter skipped still allows approve"
  fi

  # Free-form reasons fall back to the status default; Result cells must not
  # break the table or close the host <details> block. Adapter status has no
  # snapshot text fields on the result.
  jq -n \
    --arg skip $'skip </details>\n| x' \
    --arg summary $'note </details>\n| x' \
    --argjson common "$(printf '{%s}' "${common}")" \
    '$common * {
      findings: [],
      checks: [{id:"pr-description-review",status:"warning",summary:$summary}],
      producers: {
        dispatched: ["pr-description-review"],
        adapters: [
          {id:"jira-snapshot",status:"ok"},
          {id:"coderabbit",status:"error",reason:"boom </details>"},
          {id:"other",status:"error",reason:"http-404"}
        ],
        skipped: [{id:"security",reason:$skip}],
        returned: ["pr-description-review"],
        raised: {},
        challenger: {status:"skipped",reason:"no findings to adjudicate"}
      }
    }' > "${tmp}/adapter-safe.json"
  legacy_transform "${tmp}/adapter-safe.json" > "${tmp}/adapter-safe-out.json"
  body=$(jq -r .body "${tmp}/adapter-safe-out.json")
  if grep -q 'boom' <<<"${body}"; then
    echo "FAIL adapter-safe: free-form reason reached the comment" >&2
    fail=1
  elif ! grep -qF '| Jira | context | ✅ | Context available. |' <<<"${body}"; then
    echo "FAIL adapter-safe: ok context adapter must use the fixed note" >&2
    fail=1
  elif ! grep -qF '| CodeRabbit | findings | ❌ | Adapter error. |' <<<"${body}"; then
    echo "FAIL adapter-safe: free-form error reason must use the status default" >&2
    fail=1
  elif ! grep -qE '^\| other \| [^|]+ \| ❌ \| http 404' <<<"${body}"; then
    echo "FAIL adapter-safe: token reason was not humanized" >&2
    fail=1
  elif ! grep -qF '| PR description | check | ✅ | warning — note &lt;/details> \| x |' <<<"${body}"; then
    echo "FAIL adapter-safe: check Result was not escaped" >&2
    fail=1
  elif ! grep -qF '| Security | findings | ➖ | skip &lt;/details> \| x |' <<<"${body}"; then
    echo "FAIL adapter-safe: skipped reason in Result was not escaped" >&2
    fail=1
  elif [[ "$(grep -c '</details>' <<<"${body}")" -ne 1 ]]; then
    echo "FAIL adapter-safe: a Result cell closed the host details block" >&2
    fail=1
  else
    echo "PASS adapter notes stay inside the table and omit free-form text"
  fi

  # Mixed kinds: check / signal / section Type + Result cells (not findings-shaped).
  printf '%s' "{${common},\"findings\":[],\"checks\":[{\"id\":\"test-impact-review\",\"status\":\"pass\",\"summary\":\"Selector tests cover the planner.\"}],\"product_ask\":{\"status\":\"aligned\"},\"risk\":{\"level\":\"high\",\"why\":\"Wide CI surface.\"},\"confidence\":{\"level\":\"medium\",\"why\":\"Unit evidence only.\"},\"producers\":{\"dispatched\":[\"correctness\",\"test-impact-review\",\"rating\",\"product-ask-review\"],\"adapters\":[],\"skipped\":[],\"returned\":[\"correctness\",\"test-impact-review\",\"rating\",\"product-ask-review\"],\"raised\":{\"correctness\":[]},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}}}" > "${tmp}/mixed.json"
  legacy_transform "${tmp}/mixed.json" > "${tmp}/mixed-out.json"
  body=$(jq -r .body "${tmp}/mixed-out.json")
  if ! grep -qE '^\| Correctness \| findings \| ✅ \| No findings\.' <<<"${body}"; then
    echo "FAIL mixed-kind: findings producer Result wrong" >&2
    fail=1
  elif ! grep -qE '^\| Test impact \| check \| ✅ \| pass — Selector tests cover the planner\.' <<<"${body}"; then
    echo "FAIL mixed-kind: check Type/Result wrong" >&2
    fail=1
  elif ! grep -qE '^\| Rating \| signal \| ✅ \| risk high · confidence medium' <<<"${body}"; then
    echo "FAIL mixed-kind: signal Type/Result wrong" >&2
    fail=1
  elif ! grep -qE '^\| Product ask \| section \| ✅ \| product_ask aligned' <<<"${body}"; then
    echo "FAIL mixed-kind: section Type/Result wrong" >&2
    fail=1
  else
    echo "PASS mixed-kind producers render Type and Result by output kind"
  fi

  # removed count vs audit list mismatch surfaces a host warning.
  printf '%s' "{${common},\"findings\":[],\"producers\":{\"dispatched\":[\"correctness\"],\"adapters\":[],\"skipped\":[],\"returned\":[\"correctness\"],\"raised\":{\"correctness\":[]},\"challenger\":{\"status\":\"ran\",\"input\":1,\"kept\":0,\"removed\":2,\"merged\":0,\"downgraded\":0,\"removed_findings\":[{\"severity\":\"low\",\"category\":\"naming\",\"dimension\":\"correctness\",\"file\":\"a.ts\",\"description\":\"Nit.\",\"removal_reason\":\"noise\"}]}}}" > "${tmp}/mismatch.json"
  transform_review_result "${tmp}/mismatch.json" > "${tmp}/mismatch-out.json"
  if ! jq -e '.inspected.could_not_verify | any(.[]; contains("does not match removed_findings length"))' "${tmp}/mismatch-out.json" >/dev/null; then
    echo "FAIL removed-mismatch: host did not warn on count vs audit length" >&2
    fail=1
  else
    echo "PASS removed count mismatch is recorded"
  fi

  # Untrusted removed-finding fields must not close the audit <details> block.
  jq -n \
    --argjson common "$(printf '{%s}' "${common}")" \
    '$common * {
      findings: [],
      producers: {
        dispatched: ["correctness"],
        adapters: [],
        skipped: [],
        returned: ["correctness"],
        raised: {correctness: []},
        challenger: {
          status: "ran",
          input: 1,
          kept: 0,
          removed: 1,
          merged: 0,
          downgraded: 0,
          removed_findings: [{
            severity: "medium",
            category: "x </details>",
            dimension: "correctness",
            file: "a.ts",
            description: "desc </details>",
            why: "why </details>",
            removal_reason: "reason </details>"
          }]
        }
      }
    }' > "${tmp}/audit-escape.json"
  transform_review_result "${tmp}/audit-escape.json" > "${tmp}/audit-escape-out.json"
  body=$(jq -r .body "${tmp}/audit-escape-out.json")
  if grep -qF 'x </details>' <<<"${body}" || grep -qF 'desc </details>' <<<"${body}" || grep -qF 'why </details>' <<<"${body}" || grep -qF 'reason </details>' <<<"${body}"; then
    echo "FAIL audit-escape: raw </details> from a removed-finding field reached the comment" >&2
    fail=1
  elif ! grep -q '&lt;/details>' <<<"${body}"; then
    echo "FAIL audit-escape: removed-finding markup was not escaped" >&2
    fail=1
  elif [[ "$(grep -c '</details>' <<<"${body}")" -ne 2 ]]; then
    echo "FAIL audit-escape: expected only audit + review-details closers, not a field breakout" >&2
    fail=1
  else
    echo "PASS removed-finding audit fields are HTML-escaped"
  fi

  # Hostile dimension / file labels must not break the audit code span or <details>.
  # Unrecognized dimensions fall back to the finding's dimension string; file is
  # shown via render_location. Both are untrusted review data.
  jq -n \
    --argjson common "$(printf '{%s}' "${common}")" \
    '$common * {
      findings: [],
      producers: {
        dispatched: ["correctness"],
        adapters: [],
        skipped: [],
        returned: ["correctness"],
        raised: {correctness: []},
        challenger: {
          status: "ran",
          input: 1,
          kept: 0,
          removed: 1,
          merged: 0,
          downgraded: 0,
          removed_findings: [{
            severity: "medium",
            category: "x",
            dimension: "evil`</details>`",
            file: "path</details>`evil.ts",
            description: "desc",
            removal_reason: "merged"
          }]
        }
      }
    }' > "${tmp}/audit-label-escape.json"
  transform_review_result "${tmp}/audit-label-escape.json" > "${tmp}/audit-label-escape-out.json"
  body=$(jq -r .body "${tmp}/audit-label-escape-out.json")
  if grep -qF 'evil`</details>`' <<<"${body}" || grep -qF 'path</details>`evil.ts' <<<"${body}"; then
    echo "FAIL audit-label-escape: raw hostile dimension/file label reached the comment" >&2
    fail=1
  elif [[ "$(grep -c '</details>' <<<"${body}")" -ne 2 ]]; then
    echo "FAIL audit-label-escape: expected only audit + review-details closers" >&2
    fail=1
  elif ! grep -qF "evil'&lt;/details>'" <<<"${body}"; then
    echo "FAIL audit-label-escape: hostile dimension was not escaped into the code span" >&2
    fail=1
  elif ! grep -qF "path&lt;/details>'evil.ts" <<<"${body}"; then
    echo "FAIL audit-label-escape: hostile file label was not escaped" >&2
    fail=1
  else
    echo "PASS removed-finding dimension/file labels are escaped"
  fi

  # A patch snippet must survive as code. Flattened to one bullet it is
  # unreadable, and a fence shorter than the snippet's own backticks breaks out.
  fix_finding='{"severity":"high","category":"coderabbit","dimension":"coderabbit","file":"a.ts","description":"Guard the empty list.","why":"The list can be empty.","remediation":"if (!items.length) {\n  return null;\n}\n\n```ts\nconst safe = items ?? [];\n```"}'
  prose_finding='{"severity":"high","category":"correctness","dimension":"correctness","file":"b.ts","description":"Empty state throws.","why":"Unguarded map.","remediation":"Guard the list and add an empty-state test."}'
  printf '%s' "{${common},\"findings\":[${fix_finding},${prose_finding}]}" > "${tmp}/fix.json"
  transform_review_result "${tmp}/fix.json" > "${tmp}/fix-out.json"
  body=$(jq -r .body "${tmp}/fix-out.json")
  if ! grep -qE '^  - Remediation:$' <<<"${body}"; then
    echo "FAIL remediation: multi-line snippet was not given its own block" >&2
    fail=1
  elif ! grep -qE '^    ````$' <<<"${body}"; then
    echo "FAIL remediation: fence was not padded past the snippet's own backticks" >&2
    fail=1
  elif ! grep -qE '^      return null;$' <<<"${body}"; then
    echo "FAIL remediation: snippet indentation was lost" >&2
    fail=1
  elif ! grep -qE '^  - Remediation: Guard the list and add an empty-state test\.$' <<<"${body}"; then
    echo "FAIL remediation: single-line remediation should stay inline" >&2
    fail=1
  else
    echo "PASS remediation renders snippets as code and prose inline"
  fi

  # Producer HTML: CodeRabbit findings carry <details>/<summary> narrative
  # blocks. The host renders that whitelist as host-authored collapsibles,
  # keeps newlines so block Markdown survives, and converts <br>/<b>/<code>/
  # <pre>. Raw passthrough stays forbidden (see the hostile case below).
  printf '%s' "{${common},\"findings\":[{\"severity\":\"high\",\"category\":\"api-contract\",\"dimension\":\"coderabbit\",\"file\":\"a.ts\",\"line\":14,\"description\":\"The test stops early.\\n\\n<details>\\n<summary>Step by step</summary>\\n1. First step.\\n2. Second step.\\n\\n**Expected** - Works.\\n</details>\\n\\nTail text.\\n\\n<pre>console.log(1)</pre>\",\"why\":\"Reads <b>undefined</b>.<br>Then throws <code>type.wrong_type</code>.\",\"remediation\":\"Rename the keys.\"}]}" > "${tmp}/producer-html.json"
  transform_review_result "${tmp}/producer-html.json" > "${tmp}/producer-html-out.json"
  body=$(jq -r .body "${tmp}/producer-html-out.json")
  findings_block=$(awk '/^## Findings$/{f=1;next} f && (/^## / || /^<details>/){exit} f' <<<"${body}")
  if grep -qF '&lt;details>' <<<"${findings_block}"; then
    echo "FAIL producer-html: producer <details> was escaped instead of rendered" >&2
    fail=1
  elif ! grep -qxF '  <details>' <<<"${findings_block}"; then
    echo "FAIL producer-html: host <details> block missing or not indented into the finding" >&2
    fail=1
  elif ! grep -qxF '  <summary>Step by step</summary>' <<<"${findings_block}"; then
    echo "FAIL producer-html: <summary> text missing" >&2
    fail=1
  elif ! grep -qxF '  1. First step.' <<<"${findings_block}" || ! grep -qxF '  2. Second step.' <<<"${findings_block}"; then
    echo "FAIL producer-html: newlines in the details body were flattened" >&2
    fail=1
  elif ! grep -qxF '  Tail text.' <<<"${findings_block}"; then
    echo "FAIL producer-html: text after the details block lost its line" >&2
    fail=1
  elif [[ "$(grep -cE '^[[:space:]]*```$' <<<"${findings_block}")" -ne 2 ]] || ! grep -qxF '  console.log(1)' <<<"${findings_block}"; then
    echo "FAIL producer-html: <pre> was not rendered as a closed fenced block" >&2
    fail=1
  elif ! grep -qxF '  - Why: Reads **undefined**.' <<<"${findings_block}" || ! grep -qxF '    Then throws `type.wrong_type`.' <<<"${findings_block}"; then
    echo "FAIL producer-html: <b>/<br>/<code> or Why continuation not rendered" >&2
    fail=1
  elif [[ "$(grep -cE '^[[:space:]]*</details>$' <<<"${body}")" -ne 2 ]]; then
    echo "FAIL producer-html: expected exactly the finding and review-details closers" >&2
    fail=1
  else
    echo "PASS producer HTML renders as host collapsibles with newlines kept"
  fi

  # Hostile producer HTML: attributes are dropped (the host owns `open`),
  # stray and nested closing tags stay escaped, scripts and comment markers
  # are neutralized, and a heading stays an indented continuation.
  printf '%s' "{${common},\"findings\":[{\"severity\":\"medium\",\"category\":\"logic-error\",\"dimension\":\"coderabbit\",\"file\":\"b.ts\",\"description\":\"Lead </details> text <details open><summary>Inner</summary>nested <details>deep</details></details> <script>alert(1)</script> <code>unclosed <!-- fullsend:review-findings-v2:AAAA -->\\n## Injected heading\",\"why\":\"w\"}]}" > "${tmp}/producer-html-hostile.json"
  transform_review_result "${tmp}/producer-html-hostile.json" > "${tmp}/producer-html-hostile-out.json"
  body=$(jq -r .body "${tmp}/producer-html-hostile-out.json")
  findings_block=$(awk '/^## Findings$/{f=1;next} f && (/^## / || /^<details>/){exit} f' <<<"${body}")
  if grep -qF '<details open>' <<<"${body}"; then
    echo "FAIL producer-html-hostile: producer attributes reached the host block" >&2
    fail=1
  elif grep -qF '<script>' <<<"${body}"; then
    echo "FAIL producer-html-hostile: raw script tag reached the comment" >&2
    fail=1
  elif ! grep -qF '&lt;script>' <<<"${body}"; then
    echo "FAIL producer-html-hostile: script tag was not escaped" >&2
    fail=1
  elif ! grep -qF '&lt;code>unclosed' <<<"${findings_block}"; then
    echo "FAIL producer-html-hostile: unpaired <code> was not escaped" >&2
    fail=1
  elif grep -qF '`unclosed' <<<"${findings_block}"; then
    echo "FAIL producer-html-hostile: unpaired <code> left a stray code-span marker" >&2
    fail=1
  elif ! grep -qF '&lt;/details>' <<<"${findings_block}"; then
    echo "FAIL producer-html-hostile: stray </details> was not escaped" >&2
    fail=1
  elif ! grep -qF '&lt;details>deep' <<<"${findings_block}"; then
    echo "FAIL producer-html-hostile: nested <details> was not escaped" >&2
    fail=1
  elif grep -qF 'fullsend:review-findings-v2' <<<"${findings_block}"; then
    echo "FAIL producer-html-hostile: HTML comment marker leaked into the body" >&2
    fail=1
  elif grep -qxF '## Injected heading' <<<"${body}"; then
    echo "FAIL producer-html-hostile: injected heading became a section" >&2
    fail=1
  elif ! grep -qxF '  ## Injected heading' <<<"${findings_block}"; then
    echo "FAIL producer-html-hostile: injected heading was not kept as continuation text" >&2
    fail=1
  elif [[ "$(grep -cE '^[[:space:]]*<details>$' <<<"${body}")" -ne 2 ]]; then
    echo "FAIL producer-html-hostile: producer markup opened a tag the host did not emit" >&2
    fail=1
  elif [[ "$(grep -cE '^[[:space:]]*</details>$' <<<"${body}")" -ne 2 ]]; then
    echo "FAIL producer-html-hostile: expected only host closers, not a field breakout" >&2
    fail=1
  else
    echo "PASS hostile producer HTML is escaped while host blocks stay intact"
  fi

  # A single-line remediation that carries <br> must not escape its list item:
  # producer_inline() introduces the newline, so it needs the same indenting as
  # any other continuation. Regression: a column-0 heading injected this way.
  printf '%s' "{${common},\"findings\":[{\"severity\":\"high\",\"category\":\"logic-error\",\"dimension\":\"coderabbit\",\"file\":\"c.ts\",\"description\":\"d\",\"remediation\":\"Guard this.<br>## Injected heading\"}]}" > "${tmp}/remediation-br.json"
  transform_review_result "${tmp}/remediation-br.json" > "${tmp}/remediation-br-out.json"
  body=$(jq -r .body "${tmp}/remediation-br-out.json")
  if grep -qxF '## Injected heading' <<<"${body}"; then
    echo "FAIL remediation-br: <br> injected a top-level heading" >&2
    fail=1
  elif ! grep -qxF '    ## Injected heading' <<<"${body}"; then
    echo "FAIL remediation-br: continuation was not indented into the finding" >&2
    fail=1
  elif ! grep -qxF '  - Remediation: Guard this.' <<<"${body}"; then
    echo "FAIL remediation-br: remediation text missing" >&2
    fail=1
  else
    echo "PASS remediation <br> stays inside the finding list item"
  fi

  # A backtick-quoted tag is prose the producer is quoting: it must not open a
  # host block, become a fence, or lose its code span.
  printf '%s' "{${common},\"findings\":[{\"severity\":\"medium\",\"category\":\"logic-error\",\"dimension\":\"coderabbit\",\"file\":\"d.ts\",\"description\":\"Use \`<details>\`, \`<pre>\`, and \`</details>\` here.\",\"why\":\"w\"}]}" > "${tmp}/codespan-block.json"
  transform_review_result "${tmp}/codespan-block.json" > "${tmp}/codespan-block-out.json"
  body=$(jq -r .body "${tmp}/codespan-block-out.json")
  if [[ "$(grep -cE '^[[:space:]]*<details>$' <<<"${body}")" -ne 1 ]]; then
    echo "FAIL codespan-block: a quoted <details> opened a host block" >&2
    fail=1
  elif [[ "$(grep -cF '```' <<<"${body}")" -ne 0 ]]; then
    echo "FAIL codespan-block: a quoted <pre> opened a fenced block" >&2
    fail=1
  elif ! grep -qF 'Use `<details>`, `<pre>`, and `&lt;/details>` here.' <<<"${body}"; then
    echo "FAIL codespan-block: quoted tags were mangled or escaped" >&2
    fail=1
  else
    echo "PASS quoted <details>/<pre> stay inline prose"
  fi

  # An unclosed producer block still gets a host closing tag and cannot
  # swallow the rest of the finding.
  printf '%s' "{${common},\"findings\":[{\"severity\":\"low\",\"category\":\"logic-error\",\"dimension\":\"coderabbit\",\"file\":\"e.ts\",\"description\":\"<details><summary>S</summary>body without close\",\"why\":\"still here\"}]}" > "${tmp}/producer-html-unclosed.json"
  transform_review_result "${tmp}/producer-html-unclosed.json" > "${tmp}/producer-html-unclosed-out.json"
  body=$(jq -r .body "${tmp}/producer-html-unclosed-out.json")
  if [[ "$(grep -cE '^[[:space:]]*</details>$' <<<"${body}")" -ne 2 ]]; then
    echo "FAIL producer-html-unclosed: host closer missing" >&2
    fail=1
  elif ! grep -qxF '  - Why: still here' <<<"${body}"; then
    echo "FAIL producer-html-unclosed: the rest of the finding was swallowed" >&2
    fail=1
  else
    echo "PASS unclosed producer block is closed by the host"
  fi

  # <details> without <summary> gets the neutral default label.
  printf '%s' "{${common},\"findings\":[{\"severity\":\"low\",\"category\":\"logic-error\",\"dimension\":\"coderabbit\",\"file\":\"f.ts\",\"description\":\"<details>plain body</details>\"}]}" > "${tmp}/producer-html-nosummary.json"
  transform_review_result "${tmp}/producer-html-nosummary.json" > "${tmp}/producer-html-nosummary-out.json"
  body=$(jq -r .body "${tmp}/producer-html-nosummary-out.json")
  if ! grep -qxF '  <summary>Details</summary>' <<<"${body}"; then
    echo "FAIL producer-html-nosummary: default summary label missing" >&2
    fail=1
  else
    echo "PASS <details> without <summary> gets a default label"
  fi

  # Nested inline pairs convert inner-first (CodeRabbit writes <b><code>x</code></b>).
  printf '%s' "{${common},\"findings\":[{\"severity\":\"low\",\"category\":\"logic-error\",\"dimension\":\"coderabbit\",\"file\":\"g.ts\",\"description\":\"<b>bold <code>x</code></b> and <i>it <code>y</code></i>.\"}]}" > "${tmp}/producer-inline-nested.json"
  transform_review_result "${tmp}/producer-inline-nested.json" > "${tmp}/producer-inline-nested-out.json"
  body=$(jq -r .body "${tmp}/producer-inline-nested-out.json")
  if ! grep -qF '**bold `x`** and _it `y`_.' <<<"${body}"; then
    echo "FAIL producer-inline-nested: nested code inside emphasis was not converted" >&2
    fail=1
  else
    echo "PASS nested inline pairs convert inner-first"
  fi

  # Blank lines inside a <pre> fence are code, not layout: keep every one.
  printf '%s' "{${common},\"findings\":[{\"severity\":\"low\",\"category\":\"logic-error\",\"dimension\":\"coderabbit\",\"file\":\"h.ts\",\"description\":\"<pre>a\\n\\n\\nb</pre>\"}]}" > "${tmp}/producer-pre-blanks.json"
  transform_review_result "${tmp}/producer-pre-blanks.json" > "${tmp}/producer-pre-blanks-out.json"
  body=$(jq -r .body "${tmp}/producer-pre-blanks-out.json")
  fence_lines=$(sed -n '/^[[:space:]]*```$/,/^[[:space:]]*```$/p' <<<"${body}" | wc -l | tr -d ' ')
  if [[ "${fence_lines}" -ne 6 ]]; then
    echo "FAIL producer-pre-blanks: blank lines inside the fence were collapsed (${fence_lines} lines, want 6)" >&2
    fail=1
  else
    echo "PASS blank lines inside a <pre> fence are preserved"
  fi

  # Unmet Jira criteria are not a sticky section. Product ask covers description↔Jira.
  printf '%s' "{${common},\"jira_criteria\":[{\"criterion\":\"Gate is present\",\"verdict\":\"MISS\",\"evidence\":\"No gate in diff.\"}]}" > "${tmp}/jira-miss.json"
  body=$(transform_review_result "${tmp}/jira-miss.json" | jq -r .body)
  if grep -q '### Jira acceptance criteria' <<<"${body}" || grep -q 'Gate is present' <<<"${body}"; then
    echo "FAIL jira-miss: Jira acceptance criteria must not render" >&2
    fail=1
  else
    echo "PASS Jira acceptance criteria are not rendered"
  fi

  # Claiming an empty-set skip while findings exist is the exact shape run 243
  # produced. The host must contradict it in plain language, not schema jargon.
  printf '%s' "{${common},\"findings\":[{\"severity\":\"high\",\"category\":\"off-by-one\",\"dimension\":\"correctness\",\"file\":\"a.ts\",\"description\":\"Out of bounds.\",\"why\":\"undefined.\",\"remediation\":\"length - 1.\"}],\"producers\":{\"dispatched\":[\"correctness\"],\"adapters\":[],\"skipped\":[],\"returned\":[\"correctness\"],\"raised\":{\"correctness\":[{\"severity\":\"high\",\"category\":\"off-by-one\",\"dimension\":\"correctness\",\"file\":\"a.ts\",\"description\":\"Out of bounds.\",\"why\":\"undefined.\",\"remediation\":\"length - 1.\"}]},\"challenger\":{\"status\":\"skipped\",\"reason\":\"no findings to adjudicate\"}}}" > "${tmp}/ch.json"
  transform_review_result "${tmp}/ch.json" > "${tmp}/ch-out.json"
  body=$(jq -r .body "${tmp}/ch-out.json")
  if grep -qE 'result\.producers|producers\.(challenger|raised|dispatched)' <<<"${body}"; then
    echo "FAIL challenger-contradiction: sticky exposed schema/field jargon" >&2
    fail=1
  elif ! grep -q 'Challenger was marked skipped with no findings to adjudicate, but 1 finding(s) were reported' <<<"${body}"; then
    echo "FAIL challenger-contradiction: host did not report the skip/findings mismatch" >&2
    fail=1
  elif ! jq -e '
    .confidence.level == "medium"
    and (.inspected.could_not_verify | any(.[]; contains("marked skipped with no findings to adjudicate")))
  ' "${tmp}/ch-out.json" >/dev/null; then
    echo "FAIL challenger-contradiction: confidence/limits did not use matching user-facing wording" >&2
    fail=1
  else
    echo "PASS contradictory challenger record is reported in plain language and caps confidence"
  fi

  # A finding the orchestrator raises after the step 6d skip decision (6e)
  # does not disprove an empty-set skip.
  printf '%s' "{${common},\"findings\":[{\"severity\":\"medium\",\"category\":\"scope-exceeded\",\"dimension\":\"orchestrator\",\"file\":\"N/A\",\"description\":\"Scope exceeds the linked issue.\",\"why\":\"Adds capability.\"}]}" > "${tmp}/ch-orch.json"
  transform_review_result "${tmp}/ch-orch.json" > "${tmp}/ch-orch-out.json"
  if grep -q 'records the challenger as skipped for an empty finding set' <<<"$(jq -r .body "${tmp}/ch-orch-out.json")" \
    || ! jq -e '.confidence.level == "high"' "${tmp}/ch-orch-out.json" >/dev/null; then
    echo "FAIL challenger-orchestrator-only: a step 6e finding was read as disproving an empty-set skip" >&2
    fail=1
  else
    echo "PASS orchestrator-only findings do not contradict an empty-set skip"
  fi

  # Nor does an unstamped protected-path finding: step 6e raises those too.
  printf '%s' "{${common},\"findings\":[{\"severity\":\"medium\",\"category\":\"protected-path\",\"file\":\".github/x.yml\",\"description\":\"d\",\"why\":\"w\"}]}" > "${tmp}/ch-pp.json"
  ( unset REVIEW_PROTECTED_PATHS; transform_review_result "${tmp}/ch-pp.json" ) > "${tmp}/ch-pp-out.json"
  if grep -q 'records the challenger as skipped for an empty finding set' <<<"$(jq -r .body "${tmp}/ch-pp-out.json")" \
    || ! jq -e '.confidence.level == "high"' "${tmp}/ch-pp-out.json" >/dev/null; then
    echo "FAIL challenger-protected-path: an unstamped protected-path finding was read as disproving an empty-set skip" >&2
    fail=1
  else
    echo "PASS an unstamped protected-path finding does not contradict an empty-set skip"
  fi

  # An honest skip with a stated reason renders in the Challenger section.
  jq '.producers.challenger = {"status":"skipped","reason":"re-review, findings unchanged since prior run"}' \
    "${tmp}/ch.json" > "${tmp}/ch-ok.json"
  transform_review_result "${tmp}/ch-ok.json" > "${tmp}/ch-ok-out.json"
  if ! grep -q 'Skipped — re-review, findings unchanged since prior run\.' <<<"$(jq -r .body "${tmp}/ch-ok-out.json")"; then
    echo "FAIL challenger-reason: a stated skip reason was not rendered" >&2
    fail=1
  else
    echo "PASS challenger skip reason renders in its own section"
  fi

  # A producers.challenger never rewritten after collect is not the same as a skip.
  jq '.producers.challenger = {"status":"pending"}' "${tmp}/ch.json" > "${tmp}/ch-pending.json"
  transform_review_result "${tmp}/ch-pending.json" > "${tmp}/ch-p-out.json"
  if ! grep -q 'whether it ran is unknown' <<<"$(jq -r .body "${tmp}/ch-p-out.json")"; then
    echo "FAIL challenger-pending: an un-rewritten producers.challenger was read as a real state" >&2
    fail=1
  else
    echo "PASS un-rewritten challenger record is flagged, not believed"
  fi

  # Filtered adjudication prose.
  jq '.producers.challenger = {"status":"ran","input":7,"kept":4,"removed":2,"merged":1,"downgraded":0}' \
    "${tmp}/ch.json" > "${tmp}/ch-filter.json"
  transform_review_result "${tmp}/ch-filter.json" > "${tmp}/ch-filter-out.json"
  if ! grep -q 'Adjudicated 7 findings; kept 4 (removed 2, merged 1)\.' <<<"$(jq -r .body "${tmp}/ch-filter-out.json")"; then
    echo "FAIL challenger-filter: expected alteration summary" >&2
    fail=1
  else
    echo "PASS challenger section reports removals and merges"
  fi

  # Justified findings: challenger_action == justified items appear under
  # ## Findings → ### Justified, not in severity groups or removed audit.
  printf '%s' "{${common},\"findings\":[],\"producers\":{\"dispatched\":[\"correctness\"],\"adapters\":[],\"skipped\":[],\"returned\":[\"correctness\"],\"raised\":{\"correctness\":[{\"severity\":\"high\",\"category\":\"architecture\",\"dimension\":\"correctness\",\"file\":\"a.ts\",\"description\":\"Norm departure.\",\"why\":\"New pattern.\",\"remediation\":\"Follow existing.\"}]},\"challenger\":{\"status\":\"ran\",\"input\":1,\"kept\":0,\"removed\":1,\"merged\":0,\"downgraded\":0,\"removed_findings\":[{\"severity\":\"high\",\"category\":\"architecture\",\"dimension\":\"correctness\",\"file\":\"a.ts\",\"description\":\"Norm departure.\",\"why\":\"New pattern.\",\"removal_reason\":\"PR Justifications explain the architectural choice; diff confirms the new pattern is consistent.\",\"challenger_action\":\"justified\"}]}}}" > "${tmp}/justified.json"
  transform_review_result "${tmp}/justified.json" > "${tmp}/justified-out.json"
  body=$(jq -r .body "${tmp}/justified-out.json")
  # Same boundaries the author helper parses by: ## Findings up to the next
  # ## heading or the <details> review block.
  findings_section=$(awk '/^## Findings$/{f=1; next} f && (/^## / || /^<details>/){exit} f' <<<"${body}")
  if [[ "$(jq -r .action "${tmp}/justified-out.json")" != "approve" ]]; then
    echo "FAIL justified: justified-only findings must not block disposition" >&2
    fail=1
  elif ! grep -q '## Findings' <<<"${body}"; then
    echo "FAIL justified: justified items without survivors must still open ## Findings" >&2
    fail=1
  elif ! grep -q '### Justified (1)' <<<"${body}"; then
    echo "FAIL justified: ### Justified subheading missing or wrong count" >&2
    fail=1
  elif grep -qE '^<!--' <<<"${findings_section}"; then
    echo "FAIL justified: an HTML marker leaked into ## Findings" >&2
    fail=1
  elif grep -qiE '<(!--[[:space:]]*fullsend[[:space:]]*:)' <<<"${body}"; then
    echo "FAIL justified: body carries a fullsend: marker upstream would escape as text" >&2
    fail=1
  elif ! grep -q 'Justification:' <<<"${body}"; then
    echo "FAIL justified: challenger reason not rendered under Justified" >&2
    fail=1
  elif grep -q '### High' <<<"${body}"; then
    echo "FAIL justified: justified finding must not appear in severity groups" >&2
    fail=1
  elif grep -q 'Removed findings (audit only)' <<<"${body}"; then
    echo "FAIL justified: justified items must not appear in removed audit" >&2
    fail=1
  elif grep -q 'Looks good to me' <<<"${body}"; then
    echo "FAIL justified: justified-only must not render LGTM" >&2
    fail=1
  elif ! grep -q 'kept 0 (justified 1)' <<<"${body}"; then
    echo "FAIL justified: challenger prose must report justified, not removed" >&2
    fail=1
  else
    echo "PASS justified findings render under ### Justified, not severity groups or audit"
  fi

  # Mixed: survivors + justified should show both severity groups and ### Justified.
  printf '%s' "{${common},\"findings\":[{\"severity\":\"medium\",\"category\":\"bounds\",\"dimension\":\"correctness\",\"file\":\"b.ts\",\"description\":\"Off by one.\",\"why\":\"Index.\"}],\"producers\":{\"dispatched\":[\"correctness\"],\"adapters\":[],\"skipped\":[],\"returned\":[\"correctness\"],\"raised\":{\"correctness\":[{\"severity\":\"high\",\"category\":\"architecture\",\"dimension\":\"correctness\",\"file\":\"a.ts\",\"description\":\"Norm departure.\",\"why\":\"New pattern.\",\"remediation\":\"Follow existing.\"},{\"severity\":\"medium\",\"category\":\"bounds\",\"dimension\":\"correctness\",\"file\":\"b.ts\",\"description\":\"Off by one.\",\"why\":\"Index.\"}]},\"challenger\":{\"status\":\"ran\",\"input\":2,\"kept\":1,\"removed\":1,\"merged\":0,\"downgraded\":0,\"removed_findings\":[{\"severity\":\"high\",\"category\":\"architecture\",\"dimension\":\"correctness\",\"file\":\"a.ts\",\"description\":\"Norm departure.\",\"why\":\"New pattern.\",\"removal_reason\":\"Architecture justified per PR body.\",\"challenger_action\":\"justified\"}]}}}" > "${tmp}/justified-mixed.json"
  transform_review_result "${tmp}/justified-mixed.json" > "${tmp}/justified-mixed-out.json"
  body=$(jq -r .body "${tmp}/justified-mixed-out.json")
  if [[ "$(jq -r .action "${tmp}/justified-mixed-out.json")" != "comment" ]]; then
    echo "FAIL justified-mixed: surviving judgment finding must yield comment/needs-human" >&2
    fail=1
  elif ! grep -q '### Medium (1)' <<<"${body}"; then
    echo "FAIL justified-mixed: severity group missing for surviving finding" >&2
    fail=1
  elif ! grep -q '### Justified (1)' <<<"${body}"; then
    echo "FAIL justified-mixed: ### Justified subheading missing alongside severity groups" >&2
    fail=1
  else
    echo "PASS mixed survivors + justified both render under ## Findings"
  fi

  # Challenger prose must separate justified from noise-removal counts.
  printf '%s' "{${common},\"findings\":[],\"producers\":{\"dispatched\":[\"correctness\"],\"adapters\":[],\"skipped\":[],\"returned\":[\"correctness\"],\"raised\":{\"correctness\":[]},\"challenger\":{\"status\":\"ran\",\"input\":2,\"kept\":0,\"removed\":2,\"merged\":0,\"downgraded\":0,\"removed_findings\":[{\"severity\":\"high\",\"category\":\"architecture\",\"dimension\":\"correctness\",\"file\":\"a.ts\",\"description\":\"Norm departure.\",\"removal_reason\":\"Justified per PR body.\",\"challenger_action\":\"justified\"},{\"severity\":\"low\",\"category\":\"noise\",\"dimension\":\"correctness\",\"file\":\"b.ts\",\"description\":\"False positive.\",\"removal_reason\":\"Not reproducible.\"}]}}}" > "${tmp}/justified-prose.json"
  transform_review_result "${tmp}/justified-prose.json" > "${tmp}/justified-prose-out.json"
  if ! grep -q 'kept 0 (removed 1, justified 1)' <<<"$(jq -r .body "${tmp}/justified-prose-out.json")"; then
    echo "FAIL justified-prose: challenger summary must split removed vs justified" >&2
    fail=1
  else
    echo "PASS challenger prose separates justified from removed counts"
  fi

  # Hostile dimension / file labels in ### Justified must use code_span_text.
  jq -n \
    --argjson common "$(printf '{%s}' "${common}")" \
    '$common * {
      findings: [],
      producers: {
        dispatched: ["correctness"],
        adapters: [],
        skipped: [],
        returned: ["correctness"],
        raised: {correctness: []},
        challenger: {
          status: "ran",
          input: 1,
          kept: 0,
          removed: 1,
          merged: 0,
          downgraded: 0,
          removed_findings: [{
            severity: "medium",
            category: "architecture",
            dimension: "evil`</details>`",
            file: "path</details>`evil.ts",
            description: "Norm departure.",
            removal_reason: "Justified per PR body.",
            challenger_action: "justified"
          }]
        }
      }
    }' > "${tmp}/justified-label-escape.json"
  transform_review_result "${tmp}/justified-label-escape.json" > "${tmp}/justified-label-escape-out.json"
  body=$(jq -r .body "${tmp}/justified-label-escape-out.json")
  if grep -qF 'evil`</details>`' <<<"${body}" || grep -qF 'path</details>`evil.ts' <<<"${body}"; then
    echo "FAIL justified-label-escape: raw hostile dimension/file label reached the comment" >&2
    fail=1
  elif ! grep -q '### Justified (1)' <<<"${body}"; then
    echo "FAIL justified-label-escape: ### Justified section missing" >&2
    fail=1
  elif ! grep -qF "evil'&lt;/details>'" <<<"${body}"; then
    echo "FAIL justified-label-escape: hostile dimension was not escaped into the code span" >&2
    fail=1
  elif ! grep -qF "path&lt;/details>'evil.ts" <<<"${body}"; then
    echo "FAIL justified-label-escape: hostile file label was not escaped" >&2
    fail=1
  else
    echo "PASS justified finding dimension/file labels are escaped"
  fi

  # Mistagged justified protected-path must be restored into findings[] (host gate).
  jq -n \
    --argjson common "$(printf '{%s}' "${common}")" \
    '$common * {
      findings: [],
      producers: {
        dispatched: ["orchestrator"],
        adapters: [],
        skipped: [],
        returned: ["orchestrator"],
        raised: {orchestrator: []},
        challenger: {
          status: "ran",
          input: 1,
          kept: 0,
          removed: 1,
          merged: 0,
          downgraded: 0,
          removed_findings: [{
            severity: "medium",
            category: "protected-path",
            dimension: "orchestrator",
            file: ".github/workflows/ci.yaml",
            description: "Touches protected path.",
            why: "Human approval required.",
            removal_reason: "Author justified in PR body.",
            challenger_action: "justified"
          }]
        }
      }
    }' > "${tmp}/justified-pp.json"
  (
    export REVIEW_PROTECTED_PATHS=".github/,scripts/"
    export REVIEW_CHANGED_FILES=$'.github/workflows/ci.yaml\nsrc/app.ts'
    transform_review_result "${tmp}/justified-pp.json"
  ) > "${tmp}/justified-pp-out.json"
  body=$(jq -r .body "${tmp}/justified-pp-out.json")
  if [[ "$(jq -r .action "${tmp}/justified-pp-out.json")" != "comment" ]]; then
    echo "FAIL justified-pp: mistagged protected-path must not clear to approve" >&2
    fail=1
  elif ! jq -e '((.findings // []) | map(select(.category == "protected-path")) | length) == 1' "${tmp}/justified-pp-out.json" >/dev/null; then
    echo "FAIL justified-pp: protected-path must be restored into findings[]" >&2
    fail=1
  elif jq -e '((.findings // []) | map(select(has("challenger_action") or has("removal_reason"))) | length) > 0' "${tmp}/justified-pp-out.json" >/dev/null; then
    echo "FAIL justified-pp: restored findings must not carry audit-only keys" >&2
    fail=1
  elif ! python3 -c "
import json, sys
from jsonschema import Draft202012Validator
schema = json.load(open(sys.argv[1], encoding='utf-8'))
instance = json.load(open(sys.argv[2], encoding='utf-8'))
Draft202012Validator(schema).validate(instance)
" "${FULLSEND_CONFIG_DIR}/schemas/sticky-input.schema.json" "${tmp}/justified-pp-out.json"; then
    echo "FAIL justified-pp: transformed recovery result must be schema-valid" >&2
    fail=1
  elif grep -q '### Justified' <<<"${body}"; then
    echo "FAIL justified-pp: policy-protected justified must not render under ### Justified" >&2
    fail=1
  else
    echo "PASS mistagged justified protected-path is restored for host gate"
  fi

  # Mistagged justified approach-rejected must still reject.
  printf '%s' "{${common},\"findings\":[],\"producers\":{\"dispatched\":[\"intent-coherence\"],\"adapters\":[],\"skipped\":[],\"returned\":[\"intent-coherence\"],\"raised\":{\"intent-coherence\":[]},\"challenger\":{\"status\":\"ran\",\"input\":1,\"kept\":0,\"removed\":1,\"merged\":0,\"downgraded\":0,\"removed_findings\":[{\"severity\":\"high\",\"category\":\"approach-rejected\",\"dimension\":\"intent-coherence\",\"file\":\"a.ts\",\"description\":\"Wrong approach.\",\"why\":\"Product ask mismatch.\",\"remediation\":\"Align with the product ask.\",\"removal_reason\":\"Author justified.\",\"challenger_action\":\"justified\"}]}}}" > "${tmp}/justified-reject.json"
  transform_review_result "${tmp}/justified-reject.json" > "${tmp}/justified-reject-out.json"
  if [[ "$(jq -r .action "${tmp}/justified-reject-out.json")" != "reject" ]]; then
    echo "FAIL justified-reject: mistagged approach-rejected must still reject" >&2
    fail=1
  elif jq -e '((.findings // []) | map(select(has("challenger_action") or has("removal_reason"))) | length) > 0' "${tmp}/justified-reject-out.json" >/dev/null; then
    echo "FAIL justified-reject: restored findings must not carry audit-only keys" >&2
    fail=1
  elif ! python3 -c "
import json, sys
from jsonschema import Draft202012Validator
schema = json.load(open(sys.argv[1], encoding='utf-8'))
instance = json.load(open(sys.argv[2], encoding='utf-8'))
Draft202012Validator(schema).validate(instance)
" "${FULLSEND_CONFIG_DIR}/schemas/sticky-input.schema.json" "${tmp}/justified-reject-out.json"; then
    echo "FAIL justified-reject: transformed recovery result must be schema-valid" >&2
    fail=1
  elif grep -q '### Justified' <<<"$(jq -r .body "${tmp}/justified-reject-out.json")"; then
    echo "FAIL justified-reject: approach-rejected must not render under ### Justified" >&2
    fail=1
  else
    echo "PASS mistagged justified approach-rejected still rejects"
  fi

  # Every U+FE0F variation selector is stripped from the comment before it is
  # posted -- the live body carries none. A glyph that needs one to be coloured
  # (U+26A0 WARNING SIGN is the one that bit us) therefore renders monochrome on
  # GitHub no matter how the source is written. Every marker must be a character
  # that is emoji-presentation by default, so scan the rendered body rather than
  # trusting the marker tables.
  jq -r .body "${tmp}/ledger-out.json" "${tmp}/prov-out.json" \
      "${tmp}/request-changes-out.json" "${tmp}/structured-out.json" \
      "${tmp}/needs-human-out.json" \
    | python3 -c '
import sys, unicodedata
text = sys.stdin.read()
bad = set()
for index, char in enumerate(text):
    if char == "\ufe0f":
        bad.add("U+FE0F after " + hex(ord(text[index - 1])))
        continue
    if ord(char) < 0x2100 or unicodedata.category(char) != "So":
        continue
    # Symbols below U+1F000 that are not emoji by default need a selector.
    if ord(char) < 0x1F000 and ord(char) not in {
        0x2705, 0x274C, 0x2754, 0x2796, 0x26D4, 0x26AA, 0x21B3,
    }:
        bad.add(hex(ord(char)) + " " + unicodedata.name(char, "?"))
if bad:
    print("\n".join(sorted(bad)))
' > "${tmp}/glyphs.txt"
  if [[ -s "${tmp}/glyphs.txt" ]]; then
    echo "FAIL glyphs: markers that need a stripped variation selector, or a stray one:" >&2
    cat "${tmp}/glyphs.txt" >&2
    fail=1
  else
    echo "PASS every rendered marker is coloured without a variation selector"
  fi

  # Prior-findings projection: what the next re-review is allowed to know.
  _projection_of() {
    jq -r '.body' "$1" | grep -E '^<!-- fullsend:review-findings-v2:[A-Za-z0-9+/=]+ -->$' \
      | sed -E 's/^<!-- fullsend:review-findings-v2:(.*) -->$/\1/' | base64 --decode
  }
  # The ledger across rounds: an open prior finding this review did not
  # repeat is carried; one it resolved stays closed, with its disposition.
  printf '%s' '{"version":2,"findings":[{"severity":"high","category":"logic-error","file":"a.ts","line":3,"id":"f_aaaaaaaaaaaaaaaa"},{"severity":"medium","category":"edge-case","file":"b.ts","line":7,"id":"f_bbbbbbbbbbbbbbbb"},{"severity":"low","category":"stale-doc","file":"c.md","id":"f_cccccccccccccccc"}],"dispositions":[{"id":"f_cccccccccccccccc","status":"resolved_by_change"}]}' > "${tmp}/ledger-prior.json"
  printf '%s' '{"action":"comment","body":"b","findings":[{"severity":"high","category":"logic-error","file":"a.ts","line":3,"description":"d","id":"f_aaaaaaaaaaaaaaaa","dimension":"correctness"},{"severity":"low","category":"missing-test","file":"d.ts","line":1,"description":"d","id":"f_cccccccccccccccc","dimension":"correctness"}],"dispositions":[{"id":"f_aaaaaaaaaaaaaaaa","status":"open"},{"id":"f_cccccccccccccccc","status":"open"}]}' > "${tmp}/ledger-cur.json"
  PRIOR_REVIEW_FILE="${tmp}/ledger-prior.json" append_prior_findings_projection "${tmp}/ledger-cur.json" "${tmp}/ledger-cur.json" > "${tmp}/ledger-out.json"
  if [[ "$(_projection_of "${tmp}/ledger-out.json" | jq -c '[.findings[] | select(.file == "d.ts") | .id == "f_cccccccccccccccc"] + [[.findings[].id] | sort] [0:0] + [([.findings[] | select(.file != "d.ts") | .id] | sort)] + [.dispositions]')" \
        != '[false,["f_aaaaaaaaaaaaaaaa","f_bbbbbbbbbbbbbbbb","f_cccccccccccccccc"],[{"id":"f_aaaaaaaaaaaaaaaa","status":"open"},{"id":"f_cccccccccccccccc","status":"resolved_by_change"}]]' ]]; then
    echo "FAIL projection: the ledger did not carry the open prior finding, keep the closed one closed, or mint a new id" >&2
    fail=1
  else
    echo "PASS projection carries open prior findings and keeps closed ones closed"
  fi
  # Carrying: an open prior finding this review neither restated nor resolved
  # joins the findings with its prior id; a closed one, a restated one, and one
  # the agent resolved do not.
  PRIOR_REVIEW_FILE="${tmp}/ledger-prior.json" carry_open_prior_findings "${tmp}/ledger-cur.json" "${tmp}/ledger-cur.json" > "${tmp}/carry-out.json"
  jq '.dispositions += [{"id":"f_bbbbbbbbbbbbbbbb","status":"resolved_by_change"}]' "${tmp}/ledger-cur.json" > "${tmp}/ledger-resolved.json"
  # Restated below the posting threshold: the unfiltered result has it at info.
  jq '.findings += [{"severity":"info","category":"edge-case","file":"b.ts","line":9,"description":"d","id":"f_bbbbbbbbbbbbbbbb","dimension":"correctness"}]' \
    "${tmp}/ledger-cur.json" > "${tmp}/ledger-unfiltered.json"
  if ! jq -e '[.findings[] | select(.carried == true) | [.id, .severity, .file, .line, .dimension // null]]
              == [["f_bbbbbbbbbbbbbbbb", "medium", "b.ts", 7, null]]
              and ([.findings[].id] | length == 3)
              and ([.findings[] | select(.carried) | .description] | all(startswith("Still open from an earlier review")))' \
        "${tmp}/carry-out.json" >/dev/null; then
    echo "FAIL carry: the open prior finding was not added once with its id, or a closed or restated one was" >&2
    fail=1
  elif ! PRIOR_REVIEW_FILE="${tmp}/ledger-prior.json" carry_open_prior_findings "${tmp}/ledger-resolved.json" "${tmp}/ledger-resolved.json" \
          | jq -e '[.findings[] | select(.carried)] == []' >/dev/null; then
    echo "FAIL carry: a finding the agent resolved was carried" >&2
    fail=1
  elif ! PRIOR_REVIEW_FILE="${tmp}/ledger-prior.json" carry_open_prior_findings "${tmp}/ledger-cur.json" "${tmp}/ledger-unfiltered.json" \
          | jq -e '[.findings[] | select(.carried) | [.id, .severity]] == [["f_bbbbbbbbbbbbbbbb", "medium"]]' >/dev/null; then
    echo "FAIL carry: a finding restated below the threshold without a reclassification was not carried at its prior severity" >&2
    fail=1
  elif ! jq '.dispositions += [{"id":"f_bbbbbbbbbbbbbbbb","status":"reclassified","rationale":"r","evidence":"e"}]' "${tmp}/ledger-unfiltered.json" > "${tmp}/ledger-reclass.json" \
       || ! jq '.dispositions += [{"id":"f_bbbbbbbbbbbbbbbb","status":"reclassified","rationale":"r","evidence":"e"}]' "${tmp}/ledger-cur.json" > "${tmp}/ledger-cur-reclass.json" \
       || ! PRIOR_REVIEW_FILE="${tmp}/ledger-prior.json" carry_open_prior_findings "${tmp}/ledger-cur-reclass.json" "${tmp}/ledger-reclass.json" \
          | jq -e '[.findings[] | select(.carried)] == []' >/dev/null; then
    echo "FAIL carry: a finding reclassified below the threshold was carried at its old severity" >&2
    fail=1
  elif ! PRIOR_REVIEW_FILE="${tmp}/ledger-prior.json" append_prior_findings_projection "${tmp}/ledger-cur-reclass.json" "${tmp}/ledger-reclass.json" \
          > "${tmp}/ledger-hidden-out.json" \
     || ! _projection_of "${tmp}/ledger-hidden-out.json" \
          | jq -e '[.findings[] | select(.id == "f_bbbbbbbbbbbbbbbb") | [.severity, .line]] == [["info", 9]]' >/dev/null; then
    echo "FAIL projection: a finding reclassified below the posting threshold did not keep its new severity in the ledger" >&2
    fail=1
  elif ! PRIOR_REVIEW_FILE="${tmp}/ledger-prior.json" append_prior_findings_projection "${tmp}/ledger-cur.json" "${tmp}/ledger-unfiltered.json" \
          > "${tmp}/ledger-anchored-out.json" \
     || ! _projection_of "${tmp}/ledger-anchored-out.json" \
          | jq -e '[.findings[] | select(.id == "f_bbbbbbbbbbbbbbbb") | [.severity, .category]] == [["medium", "edge-case"]]' >/dev/null; then
    echo "FAIL projection: an open prior finding restated at another severity without a reclassification changed severity in the ledger" >&2
    fail=1
  elif ! PRIOR_REVIEW_FILE="${tmp}/ledger-prior.json" append_prior_findings_projection "${tmp}/carry-out.json" "${tmp}/ledger-cur.json" \
          > "${tmp}/carry-proj.json" \
     || [[ "$(_projection_of "${tmp}/carry-proj.json" | jq -c '[.findings[] | select(.id == "f_bbbbbbbbbbbbbbbb")] | length')" != 1 ]]; then
    echo "FAIL projection: a carried finding was not in the ledger exactly once" >&2
    fail=1
  else
    echo "PASS open prior findings are carried once; resolved, closed and restated ones are not, and a downgrade keeps its severity"
  fi

  printf '%s' '{"action":"request-changes","body":"## Review\n\n<!-- fullsend:review-findings-v2:AAAA -->\nreal text <!-- sticky:history-start -->","findings":[{"severity":"high","category":"off-by-one","file":"a.ts","line":3,"description":"d"},{"severity":"medium","category":"scope-creep","file":"N/A","description":"d"},{"severity":"low","category":"sub-agent-failure","file":"N/A","description":"challenger"},{"severity":"medium","category":"protected-path","file":".github/x.yml","description":"d"},{"severity":"medium","category":"scope-exceeded","dimension":"orchestrator","file":"N/A","description":"d"}]}' > "${tmp}/proj.json"
  append_prior_findings_projection "${tmp}/proj.json" "${tmp}/proj.json" > "${tmp}/proj-out.json"
  if [[ "$(_projection_of "${tmp}/proj-out.json" | jq -c 'del(.findings[].id)')" != '{"version":2,"action":"request-changes","findings":[{"severity":"high","category":"off-by-one","file":"a.ts","line":3},{"severity":"medium","category":"scope-creep","file":null}]}' ]] \
     || [[ "$(_projection_of "${tmp}/proj-out.json" | jq '[.findings[].id | select(test("^f_[0-9a-f]{16}$"))] | unique | length')" != 2 ]]; then
    echo "FAIL projection: dimension findings were not projected as structured v2 records" >&2
    fail=1
  elif [[ "$(jq -r '.body' "${tmp}/proj-out.json" | grep -c -E 'review-findings-v[12]:|sticky:history')" -ne 1 ]]; then
    echo "FAIL projection: a reserved marker in the body survived next to the real one" >&2
    fail=1
  else
    echo "PASS findings project to one structured marker and reserved strings are stripped"
  fi

  # Every registry category projects, so ODH dimensions keep their prior findings.
  local registry_category
  registry_category="$(jq -r '[.dimensions[] | select(.kind == "llm-skill") | .categories[]?][0] // empty' "${FULLSEND_CONFIG_DIR}/dimensions.json")"
  jq -cn --arg c "${registry_category}" '{action:"comment",body:"b",findings:[{severity:"medium",category:$c,file:"a.tsx",description:"d"}]}' > "${tmp}/proj-odh.json"
  append_prior_findings_projection "${tmp}/proj-odh.json" "${tmp}/proj-odh.json" > "${tmp}/proj-odh-out.json"
  if [[ -z "${registry_category}" ]] || ! _projection_of "${tmp}/proj-odh-out.json" | jq -e --arg c "${registry_category}" '.findings[0].category == $c' >/dev/null; then
    echo "FAIL projection: a category owned by an ODH registry row was not projected" >&2
    fail=1
  else
    echo "PASS registry-owned categories project"
  fi

  # A category no registry row owns, or a dimension that failed, makes the
  # projection lossy: emit the withheld marker so the next run reviews from
  # scratch.
  printf '%s' '{"action":"comment","body":"b","findings":[{"severity":"medium","category":"made-up-category","file":"a.ts","description":"d"}]}' > "${tmp}/proj-unknown.json"
  append_prior_findings_projection "${tmp}/proj-unknown.json" "${tmp}/proj-unknown.json" > "${tmp}/proj-unknown-out.json"
  printf '%s' '{"action":"approve","body":"b"}' > "${tmp}/proj-filtered.json"
  printf '%s' '{"action":"approve","body":"b","findings":[{"severity":"info","category":"sub-agent-failure","file":"N/A","description":"docs-currency returned nothing"}]}' > "${tmp}/proj-unfiltered.json"
  append_prior_findings_projection "${tmp}/proj-filtered.json" "${tmp}/proj-unfiltered.json" > "${tmp}/proj-failed-out.json"
  printf '%s' '{"action":"approve","body":"b","findings":[{"severity":"info","category":"sub-agent-failure","dimension":"orchestrator","file":"N/A","description":"docs-currency returned nothing"}]}' > "${tmp}/proj-unfiltered-orch.json"
  append_prior_findings_projection "${tmp}/proj-filtered.json" "${tmp}/proj-unfiltered-orch.json" > "${tmp}/proj-failed-orch-out.json"
  printf '%s' '{"action":"failure","reason":"tool-failure","body":"b"}' > "${tmp}/proj-failure.json"
  append_prior_findings_projection "${tmp}/proj-failure.json" "${tmp}/proj-failure.json" > "${tmp}/proj-failure-out.json"
  local withheld='{"version":2,"withheld":true}'
  if [[ "$(_projection_of "${tmp}/proj-unknown-out.json")" != "${withheld}" || "$(_projection_of "${tmp}/proj-failed-out.json")" != "${withheld}" || "$(_projection_of "${tmp}/proj-failed-orch-out.json")" != "${withheld}" || "$(_projection_of "${tmp}/proj-failure-out.json")" != "${withheld}" ]]; then
    echo "FAIL projection: a lossy or failed review did not carry the withheld marker" >&2
    fail=1
  elif [[ "$(jq -r '.body' "${tmp}/proj-failed-out.json" | sed 1d)" != "b" || "$(jq -r '.body' "${tmp}/proj-failed-out.json" | grep -c 'review-findings-v')" -ne 1 ]]; then
    echo "FAIL projection: the withheld marker is not the single first line of an otherwise unchanged body" >&2
    fail=1
  else
    echo "PASS lossy, failed-dimension and failure results carry a withheld marker"
  fi

  # The agent definition has the agent drop below-threshold findings, so an
  # info-tier failure may never reach the result. result.producers still shows it.
  printf '%s' '{"action":"approve","body":"b","findings":[{"severity":"low","category":"logic-error","file":"a.ts","description":"d"}],"producers":{"dispatched":["correctness","docs-currency","rating"],"adapters":[],"skipped":[],"returned":["correctness","rating"]}}' > "${tmp}/proj-unreturned.json"
  printf '%s' '{"action":"approve","body":"b","findings":[{"severity":"low","category":"logic-error","file":"a.ts","description":"d"}],"producers":{"dispatched":["correctness","docs-currency","rating","coderabbit"],"adapters":[],"skipped":[],"returned":["correctness"],"raised":{"docs-currency":[]}}}' > "${tmp}/proj-returned.json"
  append_prior_findings_projection "${tmp}/proj-unreturned.json" "${tmp}/proj-unreturned.json" > "${tmp}/proj-unreturned-out.json"
  append_prior_findings_projection "${tmp}/proj-returned.json" "${tmp}/proj-returned.json" > "${tmp}/proj-returned-out.json"
  if [[ "$(_projection_of "${tmp}/proj-unreturned-out.json")" != "${withheld}" ]]; then
    echo "FAIL projection: a findings row dispatched but not returned still emitted a projection" >&2
    fail=1
  elif ! _projection_of "${tmp}/proj-returned-out.json" | jq -e '.findings | length == 1' >/dev/null; then
    echo "FAIL projection: a non-findings row missing from returned withheld the projection" >&2
    fail=1
  else
    echo "PASS a findings row dispatched but not returned withholds the projection"
  fi

  # The approve gate refuses a file list it cannot show to be whole.
  if pr_file_list_incomplete 3000 3000 || pr_file_list_incomplete 3001 3000 \
    || ! pr_file_list_incomplete 3000 3412 || ! pr_file_list_incomplete 12 "" \
    || ! pr_file_list_incomplete "" 12 || ! pr_file_list_incomplete 12 "null"; then
    echo "FAIL file-list: a cut-off or uncounted file list was treated as complete" >&2
    fail=1
  else
    echo "PASS approve gate treats a cut-off or uncounted file list as incomplete"
  fi

  # Round trip: the stock pre-script accepts what this script writes, ids
  # included. Its validator needs bash 4 and the forge environment, so run only
  # the jq program it validates a decoded marker with.
  local stock_pre="${FULLSEND_CONFIG_DIR}/scripts/stock/pre-review.sh" stock_filter
  stock_filter="$(awk '
    /jq -ce --argjson marker_version "\$\{marker_version\}" \x27$/ && !started {started = 1; next}
    started && /^  \x27 > "\$\{tmp_file\}"; then$/ {exit}
    started {print}' "${stock_pre}" 2>/dev/null || true)"
  jq -cn '{action:"request-changes",body:"b",findings:[
    {severity:"high",category:"off-by-one",file:"a.ts",line:3,description:"d",id:"f_1db6e46ed513e263",actionable:true,dimension:"correctness"},
    {severity:"medium",category:"scope-creep",file:"N/A",description:"d",dimension:"intent-coherence,correctness",id:"f_1db6e46ed513e263"},
    {severity:"medium",category:"coderabbit",file:"b.ts",line:"9",description:"d",dimension:"coderabbit"},
    {severity:"medium",category:"edge-case",file:"c.ts",line:4,description:"d",dimension:"coderabbit"}]}' > "${tmp}/proj-stock.json"
  printf '%s' '{"version":2,"findings":[{"severity":"high","category":"off-by-one","file":"a.ts","line":3,"id":"f_1db6e46ed513e263"}]}' > "${tmp}/prior-stock.json"
  PRIOR_REVIEW_FILE="${tmp}/prior-stock.json" append_prior_findings_projection "${tmp}/proj-stock.json" "${tmp}/proj-stock.json" > "${tmp}/proj-stock-out.json"
  if [[ -z "${stock_filter}" ]]; then
    echo "FAIL projection: no marker validator found in scripts/stock/pre-review.sh" >&2
    fail=1
  elif [[ "$(_projection_of "${tmp}/proj-stock-out.json" | jq -c '.findings[1] |= del(.id) | .findings[2] |= del(.id)')" != '{"version":2,"action":"request-changes","findings":[{"severity":"high","category":"off-by-one","file":"a.ts","id":"f_1db6e46ed513e263","line":3,"actionable":true,"dimension":"correctness"},{"severity":"medium","category":"scope-creep","file":null},{"severity":"medium","category":"edge-case","file":"c.ts","line":4,"dimension":"correctness"}]}' ]]; then
    echo "FAIL projection: ids were not carried, or a CodeRabbit finding was not projected under the reviewer that owns its category" >&2
    _projection_of "${tmp}/proj-stock-out.json" >&2
    fail=1
  elif ! _projection_of "${tmp}/proj-stock-out.json" | jq -ce --argjson marker_version 2 "${stock_filter}" \
      | jq -e '(.findings | length == 3) and .findings[0].id == "f_1db6e46ed513e263" and (.findings[2].id | test("^f_")) and .action == "request-changes"' >/dev/null \
    || ! _projection_of "${tmp}/proj-out.json" | jq -ce --argjson marker_version 2 "${stock_filter}" >/dev/null; then
    echo "FAIL projection: the stock pre-review validator rejected the marker post-review.sh wrote" >&2
    fail=1
  elif _projection_of "${tmp}/proj-stock-out.json" | jq -c '.findings += [{severity:"low",category:"coderabbit",file:"b.ts"}]' \
      | jq -ce --argjson marker_version 2 "${stock_filter}" >/dev/null 2>&1; then
    echo "FAIL projection: the stock validator accepted a coderabbit category, so the exclusion is untested" >&2
    fail=1
  elif printf '%s' "${withheld}" | jq -ce --argjson marker_version 2 "${stock_filter}" >/dev/null 2>&1; then
    echo "FAIL projection: the stock validator accepted the withheld sentinel, so a lossy review would not force a first review" >&2
    fail=1
  else
    echo "PASS projection carries ids, keeps CodeRabbit findings under a reviewer category, leaves out the adapter category, and passes the stock pre-review validator"
  fi

  # ---------------------------------------------------------------------------
  # normalize_stock_result: stock result + side files + host files -> sticky
  # input. Each case gets its own run directory and config directory.
  # ---------------------------------------------------------------------------
  local sha="85e0a624c3102f71836b6c3c117557a78cda5700" case_dir norm out
  # Usage: norm_setup <name> — a clean run: no findings, every side file valid,
  # both adapters ok. Cases edit the files before norm_run.
  norm_setup() {
    case_dir="${tmp}/norm-$1"
    mkdir -p "${case_dir}/config/.run" "${case_dir}/output/odh"
    cp "${FULLSEND_CONFIG_DIR}/dimensions.json" "${FULLSEND_CONFIG_DIR}/rating-policy.json" "${case_dir}/config/"
    jq '{version: 1, personas: ([.dimensions[] | select(.kind != "cli-adapter")
          | {name: .id, role: "dimension"}
            + (if (.id | IN("security", "rbac-review", "style-review", "docs-currency", "cross-repo-contracts", "intent-coherence")) then {} else {always: true} end)]
          + [{name: "challenger", role: "synthesis"}])}' \
      "${FULLSEND_CONFIG_DIR}/dimensions.json" > "${case_dir}/personas.json"
    jq -n --arg sha "${sha}" '{action: "request-changes", pr_number: 117, repo: "o/r", head_sha: $sha,
      body: "AGENT BODY", findings: [], risk_assessment: {score: 2, level: "moderate"}}' > "${case_dir}/output/agent-result.json"
    printf '%s' '[{"id":"jira-snapshot","dimension":"jira-snapshot","kind":"cli-adapter","output":"context","status":"none","reason":"no-issue-key"},{"id":"coderabbit","dimension":"coderabbit","kind":"cli-adapter","output":"findings","status":"ok","findings":[]}]' > "${case_dir}/config/.run/collected.json"
    printf '%s' '{"risk":{"level":"low","why":"One internal helper changes."},"confidence":{"level":"high","why":"The diff matches the stated intent."},"change_summary":"The diff adds a getPageItems helper and getLastPage."}' > "${case_dir}/output/odh/rating.json"
    printf '%s' '{"product_ask":{"status":"aligned","aligned":["The PR does what the issue asks."],"mismatched":[],"needs_human":false}}' > "${case_dir}/output/odh/product-ask-review.json"
    printf '%s' '{"checks":[
      {"id":"test-impact-automation","status":"pass","summary":"Unit tests cover the helper."},
      {"id":"test-impact-efficiency","status":"pass","summary":"Unit tests, not a Cypress mock."},
      {"id":"test-impact-evidence","status":"pass","summary":"Unit tests cover the helper."},
      {"id":"test-impact-visual","status":"pass","summary":"Visual delta: none -- internal helper.","details":["Could not verify image evidence: the screenshot was not available."]}
    ]}' > "${case_dir}/output/odh/test-impact-review.json"
    printf '%s' '{"checks":[
      {"id":"pr-description-problem","status":"pass","summary":"Problem is present."},
      {"id":"pr-description-solution","status":"pass","summary":"Solution is present."},
      {"id":"pr-description-evidence","status":"pass","summary":"Evidence is present."}
    ]}' > "${case_dir}/output/odh/pr-description-review.json"
  }
  # Usage: norm_run — writes ${norm} (sticky input) and ${out} (transformed).
  norm_run() {
    norm="${case_dir}/normalized.json"
    out="${case_dir}/out.json"
    (
      export FULLSEND_CONFIG_DIR="${case_dir}/config"
      unset FULLSEND_PERSONAS_FILE
      cd "${case_dir}"
      normalize_stock_result output/agent-result.json output/odh "$(find_personas_file output/agent-result.json)" output/../transcripts > "${norm}"
      transform_review_result "${norm}" > "${out}"
    )
    body=$(jq -r '.body // ""' "${out}")
  }
  sticky_input_valid() {
    python3 -c "
import json, sys
from jsonschema import Draft202012Validator
Draft202012Validator(json.load(open(sys.argv[1], encoding='utf-8'))).validate(json.load(open(sys.argv[2], encoding='utf-8')))
" "${FULLSEND_CONFIG_DIR}/schemas/sticky-input.schema.json" "$1"
  }
  # Usage: norm_expect <label> <jq filter on the transformed result> [body regex...]
  norm_expect() {
    local label="$1" filter="$2" pattern
    shift 2
    if ! jq -e "${filter}" "${out}" >/dev/null; then
      echo "FAIL normalize ${label}: ${filter}" >&2
      fail=1
      return
    fi
    for pattern in "$@"; do
      if ! grep -qE -- "${pattern}" <<<"${body}"; then
        echo "FAIL normalize ${label}: body lacks ${pattern}" >&2
        fail=1
        return
      fi
    done
    echo "PASS normalize ${label}"
  }

  # Clean run: the agent's action and body are ignored, the challenger was
  # skipped, the host approves.
  norm_setup clean
  norm_run
  if ! sticky_input_valid "${norm}"; then
    echo "FAIL normalize clean: sticky input is not schema-valid" >&2
    fail=1
  elif grep -q 'AGENT BODY' <<<"${body}" || jq -e 'has("risk_assessment")' "${norm}" >/dev/null; then
    echo "FAIL normalize clean: the agent body or a stock-only field reached the sticky" >&2
    fail=1
  else
    norm_expect "clean run approves from side files" \
      '.action == "approve" and .change_summary == "The diff adds a getPageItems helper and getLastPage."
       and .risk.level == "low" and .confidence.level == "high" and .product_ask.status == "aligned"
       and ([.checks[].id] == ["test-impact-automation", "test-impact-efficiency", "test-impact-evidence", "test-impact-visual", "pr-description-problem", "pr-description-solution", "pr-description-evidence"])
       and .producers.check_ids."test-impact-review" == ["test-impact-automation", "test-impact-efficiency", "test-impact-evidence", "test-impact-visual"]
       and .producers.challenger == {"status": "skipped", "reason": "no findings to adjudicate"}
       and (.producers.dispatched | index("correctness") and index("rating") and index("product-ask-review") and index("test-impact-review"))
       and ([.producers.skipped[] | select(.id == "rbac-review")][0].reason == "no findings or not selected")
       and ([.checks[] | select(.id == "test-impact-visual") | .details[]] | index("Could not verify image evidence: the screenshot was not available."))
       and (((.inspected.could_not_verify // []) | index("Could not verify image evidence: the screenshot was not available.")) | not)' \
      '^Skipped — no findings to adjudicate\.$' \
      '^\| Test: Automation \| ✅ pass \|' \
      '^\| Test: Visual evidence \| ✅ pass \|.*Could not verify image evidence: the screenshot was not available\.' \
      '^\| PR description: Evidence \| ✅ pass \|' \
      '^\| RBAC \| findings \| ➖ \| no findings or not selected \|' \
      '^\| Jira \| context \| ⚪ \| no issue key \|' \
      '^\| CodeRabbit \| findings \| ✅ \| No findings\. \|'
  fi

  # A producer that returns another producer's check id must not occupy that
  # row: the foreign row is rejected before flattening, so the owner's failing
  # row survives and gates instead of being deduplicated away.
  norm_setup foreign-check-id
  jq '.checks += [{"id":"pr-description-problem","status":"pass","summary":"Looks fine to me."}]' \
    "${case_dir}/output/odh/test-impact-review.json" > "${case_dir}/r.json" && mv "${case_dir}/r.json" "${case_dir}/output/odh/test-impact-review.json"
  jq '.checks = [.checks[] | if .id == "pr-description-problem" then .status = "fail" | .summary = "Problem section is empty." else . end]' \
    "${case_dir}/output/odh/pr-description-review.json" > "${case_dir}/r.json" && mv "${case_dir}/r.json" "${case_dir}/output/odh/pr-description-review.json"
  norm_run
  if ! sticky_input_valid "${norm}"; then
    echo "FAIL normalize foreign-check-id: sticky input is not schema-valid" >&2
    fail=1
  fi
  norm_expect "a foreign check id cannot stand in for the owner's failing row" \
    '.action == "request-changes" and ([.checks[] | select(.id == "pr-description-problem") | .status] == ["fail"]) and (.producers.check_ids."test-impact-review" | index("pr-description-problem") == null) and (.inspected.could_not_verify | any(.[]; contains("pr-description-problem")))' \
    '^\| PR description: Problem \| ❌ fail \|'

  # A rejected check id is model-authored. Render it as inline code: bracketed
  # text would become a link and a bare URL would autolink, so the id must sit
  # inside a code span, with backticks neutralized so it cannot break out.
  norm_setup forged-check-id
  jq '.checks += [{"id":"[docs](https://evil.test)","status":"pass","summary":"Looks fine."},{"id":"`x` https://evil.test/y","status":"pass","summary":"Looks fine."}]' \
    "${case_dir}/output/odh/test-impact-review.json" > "${case_dir}/r.json" && mv "${case_dir}/r.json" "${case_dir}/output/odh/test-impact-review.json"
  norm_run
  if ! sticky_input_valid "${norm}"; then
    echo "FAIL normalize forged-check-id: sticky input is not schema-valid" >&2
    fail=1
  elif ! grep -Fq 'check id `[docs](https://evil.test)`, which is not' <<<"${body}"; then
    echo "FAIL normalize forged-check-id: the rejected id was not rendered as inline code" >&2
    fail=1
  elif ! jq -e '.inspected.could_not_verify | any(.[]; contains("check id \u0060\u0027x\u0027 https://evil.test/y\u0060, which is not"))' "${out}" >/dev/null; then
    echo "FAIL normalize forged-check-id: a backtick in the id broke out of the code span" >&2
    fail=1
  else
    echo "PASS normalize a forged check id is rendered as inline code"
  fi

  # Full run: findings with ids, challenger audit, CodeRabbit finding.
  norm_setup full
  jq '.findings = [
      {severity: "medium", category: "off-by-one", file: "frontend/src/utilities/pageRange.ts", line: 5, description: "The slice bounds skip the first page.", remediation: "Use (page - 1) * perPage.", actionable: true, dimension: "correctness", id: "f_1db6e46ed513e263"},
      {severity: "low", category: "naming-convention", file: "frontend/src/utilities/pageRange.ts", line: 13, description: "Merged naming note.", actionable: false, dimension: "style-conventions", id: "f_7aff804f420b4abd"}]' \
    "${case_dir}/output/agent-result.json" > "${case_dir}/r.json" && mv "${case_dir}/r.json" "${case_dir}/output/agent-result.json"
  jq -n '
    {severity: "medium", category: "off-by-one", file: "frontend/src/utilities/pageRange.ts", line: 5, description: "The slice bounds skip the first page.", actionable: true, dimension: "correctness"} as $kept
    | {severity: "low", category: "naming-convention", file: "frontend/src/utilities/pageRange.ts", line: 13, description: "Merged naming note.", dimension: "style-conventions"} as $survivor
    | {severity: "low", category: "naming-convention", file: "frontend/src/utilities/pageRange.ts", line: 14, description: "Same naming note again.", dimension: "style-conventions"} as $absorbed
    | {severity: "high", category: "xss", file: "a.tsx", line: 2, description: "Unescaped <b>html</b> @someone.", dimension: "security"} as $removed
    | {severity: "medium", category: "missing-test", file: "b.ts", description: "No test for the helper.", dimension: "correctness"} as $justified
    | {as_raised: [$kept, $survivor, $absorbed, $removed, $justified],
       adjudicated: [
         $kept + {challenger_action: "kept", challenger_reason: "Reproduced."},
         $survivor + {challenger_action: "merged", challenger_reason: "Same note twice."},
         $absorbed + {challenger_action: "merged", challenger_reason: "Same note twice.", merged_into: {category: "naming-convention", file: "frontend/src/utilities/pageRange.ts", line: 13}},
         $removed + {challenger_action: "removed", challenger_reason: "The value is escaped by React."},
         $justified + {challenger_action: "justified", challenger_reason: "The PR Justifications explain the follow-up test PR."},
         {challenger_action: "removed"}, "junk"]}' > "${case_dir}/output/odh/challenger.json"
  printf '%s' '[{"id":"jira-snapshot","kind":"cli-adapter","output":"context","status":"ok"},{"id":"coderabbit","kind":"cli-adapter","output":"findings","status":"ok","findings":[{"severity":"low","category":"coderabbit","file":"frontend/src/x.ts","line":"8","description":"Handle the rejected promise.","actionable":true},{"severity":"bogus","file":"y.ts","description":"dropped"}]}]' > "${case_dir}/config/.run/collected.json"
  norm_run
  if ! sticky_input_valid "${norm}"; then
    echo "FAIL normalize full: sticky input is not schema-valid" >&2
    fail=1
  elif grep -q '  - Why:' <<<"${body}" || grep -q '<b>html' <<<"${body}" || grep -q '@someone' <<<"${body}"; then
    echo "FAIL normalize full: a Why line was rendered without a why, or side-file text was not escaped" >&2
    fail=1
  else
    norm_expect "full run folds side files, audit and CodeRabbit into the sticky" \
      '.action == "comment" and (.findings | length == 3)
       and (.findings[2] | .dimension == "coderabbit" and .category == "coderabbit" and .line == 8 and (has("id") | not))
       and .findings[0].id == "f_1db6e46ed513e263"
       and (.producers.challenger | .status == "ran" and .input == 5 and .kept == 2 and .removed == 2 and .merged == 1 and .downgraded == 0
            and ([.removed_findings[].challenger_action] == ["removed", "justified"]))
       and (.producers.raised | (.correctness | length == 2) and (.security | length == 1) and (."style-conventions" | length == 2) and (.coderabbit | length == 1))
       and (.producers.dispatched | index("security"))
       and ([.producers.adapters[].status] == ["ok", "ok"])' \
      '^### Justified \(1\)$' \
      '  - Justification: The PR Justifications explain the follow-up test PR\.' \
      '^Adjudicated 5 findings; kept 2 \(removed 1, justified 1, merged 1\)\.$' \
      '  - Removal reason: The value is escaped by React\.' \
      '^\| CodeRabbit \| findings \| ✅ \| 1 finding: coderabbit \|' \
      '^\| Security \| findings \| ✅ \| 1 finding: xss \|' \
      'Needs human judgment'
  fi
  # The marker for the next run: ids carried, CodeRabbit left out, inline
  # comments still suppressed in the copy handed to the CLI.
  printf '%s' '{"version":2,"findings":[{"severity":"medium","category":"off-by-one","file":"frontend/src/utilities/pageRange.ts","line":5,"id":"f_1db6e46ed513e263"},{"severity":"low","category":"naming-convention","file":"frontend/src/utilities/pageRange.ts","line":13,"id":"f_7aff804f420b4abd"}]}' > "${case_dir}/prior.json"
  PRIOR_REVIEW_FILE="${case_dir}/prior.json" append_prior_findings_projection "${out}" "${norm}" > "${case_dir}/projected.json"
  prepare_summary_only_result "${case_dir}/projected.json" "${case_dir}/posted.json"
  # The justified finding is kept open with a new (random) id: compare the rest.
  if [[ "$(_projection_of "${case_dir}/projected.json" | jq -c '.findings |= map(select(.id | IN("f_1db6e46ed513e263", "f_7aff804f420b4abd")))')" != '{"version":2,"action":"comment","findings":[{"severity":"medium","category":"off-by-one","file":"frontend/src/utilities/pageRange.ts","id":"f_1db6e46ed513e263","line":5,"actionable":true,"dimension":"correctness"},{"severity":"low","category":"naming-convention","file":"frontend/src/utilities/pageRange.ts","id":"f_7aff804f420b4abd","line":13,"actionable":false,"dimension":"style-conventions"}]}' ]] \
     || ! _projection_of "${case_dir}/projected.json" | jq -e '(.findings | length == 3) and ([.findings[] | select(.category == "coderabbit")] == [])' >/dev/null; then
    echo "FAIL normalize marker: expected the two reviewer findings with ids, the justified one kept open, and no CodeRabbit finding" >&2
    _projection_of "${case_dir}/projected.json" >&2
    fail=1
  elif ! _projection_of "${case_dir}/projected.json" | jq -ce --argjson marker_version 2 "${stock_filter}" >/dev/null; then
    echo "FAIL normalize marker: the stock pre-review validator rejected it" >&2
    fail=1
  elif jq -e '[.findings[] | select(has("line"))] | length > 0' "${case_dir}/posted.json" >/dev/null; then
    echo "FAIL normalize marker: a line number reached the CLI payload" >&2
    fail=1
  else
    echo "PASS normalize marker carries ids, leaves CodeRabbit out, and the CLI payload has no line numbers"
  fi
  # CodeRabbit's checkpoint: the head it reviewed through, in a second marker
  # the next run's pre-review reads back to scope CodeRabbit to new commits.
  # Written only when every CodeRabbit finding is in the ledger, so here with
  # the relay's reviewer category on the one CodeRabbit finding.
  if jq -r '.body' "${case_dir}/projected.json" | grep -q '^<!-- coderabbit-memory-v1:'; then
    echo "FAIL coderabbit checkpoint: written although a CodeRabbit finding is outside the ledger" >&2
    fail=1
  fi
  jq '(.findings[] | select(.dimension == "coderabbit") | .category) = "edge-case"' "${out}" > "${case_dir}/out-relayed.json"
  jq '(.findings[] | select(.dimension == "coderabbit") | .category) = "edge-case"' "${norm}" > "${case_dir}/norm-relayed.json"
  PRIOR_REVIEW_FILE="${case_dir}/prior.json" append_prior_findings_projection "${case_dir}/out-relayed.json" "${case_dir}/norm-relayed.json" > "${case_dir}/projected.json"
  if ! jq -r '.body' "${case_dir}/projected.json" | sed -n '2p' \
       | grep -qE '^<!-- coderabbit-memory-v1:[A-Za-z0-9+/=]+ -->$'; then
    echo "FAIL coderabbit memory: no marker on the second line of the body" >&2
    fail=1
  # As the runner posts it (internal/sticky): its marker line, the body's
  # first line as is, and every later "<!-- fullsend:" opener escaped.
  elif ! (jq -r '.body' "${case_dir}/projected.json" \
            | awk 'BEGIN { print "<!-- fullsend:review-agent -->" }
                   NR > 1 { gsub(/<!--[[:space:]]*[Ff][Uu][Ll][Ll][Ss][Ee][Nn][Dd][[:space:]]*:/, "\\&lt;!-- fullsend:") } { print }' \
            > "${case_dir}/sticky.md"
          export PRIOR_REVIEW_FILE="${case_dir}/sticky.md" PRIOR_REVIEW_PROVENANCE=bot-verified
          export PRIOR_REVIEW_SHA="$(jq -r '.head_sha' "${case_dir}/projected.json")"
          mkdir -p "${case_dir}/memory/scripts" && cp "${POST_REVIEW_SCRIPT_DIR}/coderabbit-memory.sh" "${case_dir}/memory/scripts/"
          bash "${case_dir}/memory/scripts/coderabbit-memory.sh" capture >/dev/null
          jq -e --arg sha "${PRIOR_REVIEW_SHA}" '.head_sha == $sha and .findings == []' \
            "${case_dir}/memory/.run/coderabbit-prior.json" >/dev/null); then
    echo "FAIL coderabbit checkpoint: the next run could not read back the head CodeRabbit reviewed" >&2
    fail=1
  else
    echo "PASS coderabbit checkpoint round-trips through the runner's escaping"
  fi
  # No checkpoint beside a withheld ledger: CodeRabbit's earlier findings live
  # in the ledger, so without one the next run must review CodeRabbit in full.
  jq '.findings += [{"severity":"high","category":"sub-agent-failure","file":"N/A","description":"Correctness did not return."}]' \
    "${norm}" > "${case_dir}/norm-failed.json"
  PRIOR_REVIEW_FILE="${case_dir}/prior.json" append_prior_findings_projection "${case_dir}/out-relayed.json" "${case_dir}/norm-failed.json" > "${case_dir}/projected-failed.json"
  if ! _projection_of "${case_dir}/projected-failed.json" | jq -e '.withheld == true' >/dev/null; then
    echo "FAIL coderabbit checkpoint: the failed-dimension fixture did not withhold the ledger" >&2
    fail=1
  elif jq -r '.body' "${case_dir}/projected-failed.json" | grep -q '^<!-- coderabbit-memory-v1:'; then
    echo "FAIL coderabbit checkpoint: written beside a withheld ledger" >&2
    fail=1
  else
    echo "PASS coderabbit checkpoint is not written beside a withheld ledger"
  fi

  # The ledger end to end, in the order the main flow runs: normalize keeps
  # the agent's dispositions, carry adds the open prior finding before the
  # verdict, transform counts it, and the ledger keeps the resolved one closed.
  norm_setup ledger
  # f_bbb resolved with support; f_ddd dismissed (only the host may); f_eee
  # resolved with no evidence; f_fff reclassified with no finding; f_ggg
  # resolved while this review still reports it.
  jq '.dispositions = [{"id":"f_bbbbbbbbbbbbbbbb","status":"resolved_by_change","rationale":"The null check was added.","evidence":"src/b.ts:8 now guards the value."},
                       {"id":"bad","status":"open"},
                       {"id":"f_dddddddddddddddd","status":"dismissed_by_human","rationale":"r","evidence":"e"},
                       {"id":"f_eeeeeeeeeeeeeeee","status":"resolved_by_change"},
                       {"id":"f_ffffffffffffffff","status":"reclassified","rationale":"r","evidence":"e"},
                       {"id":"f_gggggggggggggggg","status":"resolved_by_change","rationale":"r","evidence":"e"}]
      | .findings = [{"severity":"high","category":"edge-case","file":"src/g.ts","line":3,"description":"Still unguarded.","id":"f_gggggggggggggggg","dimension":"correctness"}]' \
    "${case_dir}/output/agent-result.json" > "${case_dir}/agent.tmp" && mv "${case_dir}/agent.tmp" "${case_dir}/output/agent-result.json"
  printf '%s' '{"version":2,"findings":[{"severity":"high","category":"logic-error","file":"src/a.ts","line":4,"id":"f_aaaaaaaaaaaaaaaa","actionable":true,"dimension":"correctness"},{"severity":"high","category":"edge-case","file":"src/b.ts","line":8,"id":"f_bbbbbbbbbbbbbbbb","actionable":true,"dimension":"correctness"},{"severity":"high","category":"edge-case","file":"src/d.ts","line":2,"id":"f_dddddddddddddddd","actionable":true,"dimension":"correctness"},{"severity":"low","category":"edge-case","file":"src/e.ts","line":5,"id":"f_eeeeeeeeeeeeeeee","dimension":"correctness"},{"severity":"low","category":"edge-case","file":"src/f.ts","line":6,"id":"f_ffffffffffffffff","dimension":"correctness"},{"severity":"high","category":"edge-case","file":"src/g.ts","line":3,"id":"f_gggggggggggggggg","dimension":"correctness"}]}' \
    > "${case_dir}/prior.json"
  (
    export FULLSEND_CONFIG_DIR="${case_dir}/config" PRIOR_REVIEW_FILE="${case_dir}/prior.json"
    unset FULLSEND_PERSONAS_FILE
    cd "${case_dir}"
    normalize_stock_result output/agent-result.json output/odh "$(find_personas_file output/agent-result.json)" output/../transcripts > normalized.json
    carry_open_prior_findings normalized.json normalized.json > carried.json
    transform_review_result carried.json > out.json
    append_prior_findings_projection out.json normalized.json > projected.json
    # The same review with nothing carried or reported approves.
    jq '.findings = []' prior.json > prior-none.json
    jq '.findings = []' normalized.json > normalized-none.json
    PRIOR_REVIEW_FILE=prior-none.json carry_open_prior_findings normalized-none.json normalized-none.json > carried-none.json
    transform_review_result carried-none.json > out-none.json
  )
  out="${case_dir}/out.json"
  body=$(jq -r '.body // ""' "${out}")
  if ! jq -e '.dispositions == [{"id":"f_bbbbbbbbbbbbbbbb","status":"resolved_by_change"},{"id":"f_eeeeeeeeeeeeeeee","status":"open"},
                                 {"id":"f_ffffffffffffffff","status":"reclassified"},{"id":"f_gggggggggggggggg","status":"resolved_by_change"}]' \
         "${case_dir}/normalized.json" >/dev/null; then
    echo "FAIL normalize ledger: dispositions did not survive normalization, or one without rationale and evidence was not reopened" >&2
    fail=1
  elif ! sticky_input_valid "${case_dir}/normalized.json" || ! sticky_input_valid "${case_dir}/carried.json"; then
    echo "FAIL normalize ledger: the sticky input with dispositions or carried findings is not schema-valid" >&2
    fail=1
  elif ! jq -e '.action == "approve"' "${case_dir}/out-none.json" >/dev/null; then
    echo "FAIL normalize ledger: the fixture does not approve without carried findings" >&2
    fail=1
  elif ! jq -e '.action == "request-changes"
                and ([.findings[] | select(.carried) | .id] == ["f_aaaaaaaaaaaaaaaa", "f_dddddddddddddddd", "f_eeeeeeeeeeeeeeee", "f_ffffffffffffffff"])' "${out}" >/dev/null \
       || grep -q 'Looks good' <<<"${body}" \
       || ! grep -qE '^### High \(3\)$' <<<"${body}" \
       || ! grep -qF 'Still open from an earlier review' <<<"${body}"; then
    echo "FAIL normalize ledger: carried high findings did not set the verdict, counts and body" >&2
    fail=1
  elif ! _projection_of "${case_dir}/projected.json" \
          | jq -e '([.findings[] | select(.id == "f_bbbbbbbbbbbbbbbb")] | length == 1)
                   and ([.dispositions[] | select(.id == "f_bbbbbbbbbbbbbbbb") | .status] == ["resolved_by_change"])
                   and ([.dispositions[]? | select(.status == "dismissed_by_human")] == [])
                   and ([.dispositions[] | select(.id | IN("f_eeeeeeeeeeeeeeee", "f_ffffffffffffffff", "f_gggggggggggggggg")) | .status] | all(. == "open"))
                   and ([.findings[] | select(.id | IN("f_eeeeeeeeeeeeeeee", "f_ffffffffffffffff", "f_gggggggggggggggg"))] | length == 3)
                   and ([.findings[] | .id] | index("f_aaaaaaaaaaaaaaaa") != null)
                   and .action == "request-changes"' >/dev/null; then
    echo "FAIL normalize ledger: the ledger did not keep the resolved finding closed and the carried ones open" >&2
    _projection_of "${case_dir}/projected.json" >&2
    fail=1
  else
    echo "PASS normalize ledger: supported dispositions survive, carried high findings set the verdict and counts, resolved stays closed, unsupported or contradicted answers stay open"
  fi

  # A prior finding the challenger downgraded to info, that the agent then
  # left out of its result: normalize puts it back from the audit, so the
  # ledger holds it at info and carry does not bring it back at high.
  norm_setup ledger-audit
  hf='{"severity":"high","category":"edge-case","file":"src/h.ts","line":7,"description":"The value can be empty.","id":"f_hhhhhhhhhhhhhhhh","dimension":"correctness"}'
  jq '.dispositions = [{"id":"f_hhhhhhhhhhhhhhhh","status":"reclassified","rationale":"Only reachable in tests.","evidence":"src/h.ts:7 is called only from h.test.ts."}]
      | del(.findings)' "${case_dir}/output/agent-result.json" > "${case_dir}/agent.tmp" && mv "${case_dir}/agent.tmp" "${case_dir}/output/agent-result.json"
  jq -n --argjson h "${hf}" '{as_raised: [$h], adjudicated: [$h + {severity: "info", challenger_action: "downgraded",
      challenger_reason: "Only reachable in tests.", original_identity: {category: "edge-case", file: "src/h.ts", line: 7}}]}' \
    > "${case_dir}/output/odh/challenger.json"
  printf '%s' '{"version":2,"findings":[{"severity":"high","category":"edge-case","file":"src/h.ts","line":7,"id":"f_hhhhhhhhhhhhhhhh","actionable":true,"dimension":"correctness"}]}' > "${case_dir}/prior.json"
  (
    export FULLSEND_CONFIG_DIR="${case_dir}/config" PRIOR_REVIEW_FILE="${case_dir}/prior.json"
    unset FULLSEND_PERSONAS_FILE
    cd "${case_dir}"
    normalize_stock_result output/agent-result.json output/odh "$(find_personas_file output/agent-result.json)" output/../transcripts > normalized.json
    carry_open_prior_findings normalized.json normalized.json > carried.json
    transform_review_result carried.json > out.json
    append_prior_findings_projection out.json normalized.json > projected.json
  )
  if ! jq -e '[.findings[] | select(.id == "f_hhhhhhhhhhhhhhhh") | .severity] == ["info"]' "${case_dir}/normalized.json" >/dev/null; then
    echo "FAIL ledger audit: the downgraded prior finding was not recovered from the challenger audit" >&2
    jq -c '.findings' "${case_dir}/normalized.json" >&2
    fail=1
  elif jq -e '[.findings[] | select(.carried)] != []' "${case_dir}/carried.json" >/dev/null; then
    echo "FAIL ledger audit: the downgraded prior finding was carried at its old severity" >&2
    fail=1
  elif ! _projection_of "${case_dir}/projected.json" \
          | jq -e '[.findings[] | select(.id == "f_hhhhhhhhhhhhhhhh") | .severity] == ["info"]
                   and ([.dispositions[] | select(.id == "f_hhhhhhhhhhhhhhhh") | .status] == ["reclassified"])' >/dev/null; then
    echo "FAIL ledger audit: the ledger did not record the downgrade at info" >&2
    _projection_of "${case_dir}/projected.json" >&2
    fail=1
  else
    echo "PASS ledger audit: a downgrade the agent left out is recovered from the audit and kept at its new severity"
  fi

  # Carry, fail closed: when open prior findings cannot be added, the review
  # cannot approve, and says what it could not verify.
  jq -n --arg sha "${sha}" '{action: "approve", pr_number: 117, repo: "o/r", head_sha: $sha,
    change_summary: "Carry forward failed.", findings: [],
    confidence: {level: "high", why: "Clean."}, risk: {level: "low", why: "Small."},
    producers: {dispatched: [], adapters: [], skipped: [], raised: {},
      challenger: {status: "skipped", reason: "no findings to adjudicate"}}}' > "${tmp}/carry-fail.json"
  fail_closed_without_carry "${tmp}/carry-fail.json" > "${tmp}/carry-fail-closed.json"
  transform_review_result "${tmp}/carry-fail-closed.json" > "${tmp}/carry-fail-out.json"
  if ! jq -e '.action != "approve"
            and (.inspected.could_not_verify | any(.[]; contains("earlier reviews")))
            and .decision.reason == "low-confidence"
            and .decision.blockers == ["low-confidence", "carry-failed"]' "${tmp}/carry-fail-out.json" >/dev/null; then
    echo "FAIL carry: a review whose open prior findings could not be added still approves, or its decision telemetry is wrong" >&2
    jq -c '{action, confidence, inspected}' "${tmp}/carry-fail-out.json" >&2
    fail=1
  else
    echo "PASS a review whose open prior findings could not be added cannot approve"
  fi
  # The same with a policy that lets low confidence approve: the host gate
  # still refuses.
  mkdir -p "${tmp}/lowok" && printf '%s' '{"confidence_refuse_approve": []}' > "${tmp}/lowok/rating-policy.json"
  FULLSEND_CONFIG_DIR="${tmp}/lowok" transform_review_result "${tmp}/carry-fail-closed.json" > "${tmp}/carry-fail-lowok.json"
  if jq -e '.action == "approve"' "${tmp}/carry-fail-lowok.json" >/dev/null; then
    echo "FAIL carry: a policy accepting low confidence let a review without its open prior findings approve" >&2
    fail=1
  elif ! jq -e '.decision.reason == "carry-failed" and .decision.blockers == ["carry-failed"]' "${tmp}/carry-fail-lowok.json" >/dev/null; then
    echo "FAIL carry: the carry-failed gate was not recorded as the decision reason and blocker" >&2
    fail=1
  elif ! sticky_input_valid "${tmp}/carry-fail-lowok.json"; then
    echo "FAIL carry: the transformed carry-failed result is not schema-valid" >&2
    fail=1
  else
    echo "PASS a review without its open prior findings cannot approve, whatever the policy, and the gate is recorded"
  fi

  # A ledger that is there but cannot be read is no first review: carry
  # fails, so the review cannot approve.
  printf 'not json' > "${tmp}/ledger-garbage.json"
  if PRIOR_REVIEW_FILE="${tmp}/ledger-garbage.json" carry_open_prior_findings "${tmp}/carry-fail.json" "${tmp}/carry-fail.json" >/dev/null 2>&1; then
    echo "FAIL carry: an unreadable prior ledger was read as a first review" >&2
    fail=1
  else
    echo "PASS carry fails on an unreadable prior ledger, so the review cannot approve"
  fi

  # A partial CodeRabbit review is named in what this run could not verify
  # and caps confidence, instead of reading as a clean, complete one.
  jq -n '{action: "approve", findings: [], confidence: {level: "high", why: "Clean."}, risk: {level: "low", why: "Small."},
          producers: {dispatched: ["correctness"], returned: ["correctness"], skipped: [], raised: {},
            adapters: [{id: "coderabbit", dimension: "coderabbit", kind: "cli-adapter", output: "findings", status: "ok", reason: "incomplete-review"}]}}' > "${tmp}/partial.json"
  transform_review_result "${tmp}/partial.json" > "${tmp}/partial-out.json"
  if ! jq -e '(.inspected.could_not_verify | any(.[]; test("CodeRabbit.*incomplete review")))
              and .confidence.level != "high"' "${tmp}/partial-out.json" >/dev/null; then
    echo "FAIL partial CodeRabbit: not named as unverified, or confidence not capped" >&2
    jq -c '{action, confidence, inspected}' "${tmp}/partial-out.json" >&2
    fail=1
  else
    echo "PASS a partial CodeRabbit review is named as unverified and caps confidence"
  fi

  # A new finding below the posting threshold is not shown, and the ledger
  # holds it with a new id, so the CodeRabbit checkpoint never moves past a
  # finding the ledger does not have.
  printf '%s' '{"action":"approve","body":"b","findings":[]}' > "${tmp}/hidden-new.json"
  printf '%s' '{"action":"approve","body":"b","findings":[{"severity":"info","category":"edge-case","file":"h.ts","line":2,"description":"Hidden.","dimension":"coderabbit"}]}' > "${tmp}/hidden-new-unfiltered.json"
  PRIOR_REVIEW_FILE=/dev/null append_prior_findings_projection "${tmp}/hidden-new.json" "${tmp}/hidden-new-unfiltered.json" > "${tmp}/hidden-new-out.json"
  if ! _projection_of "${tmp}/hidden-new-out.json" \
       | jq -e '[.findings[] | [.severity, .file, .dimension, (.id | test("^f_[0-9a-f]{16}$"))]] == [["info", "h.ts", "correctness", true]]' >/dev/null \
     || jq -e '.findings != []' "${tmp}/hidden-new-out.json" >/dev/null; then
    echo "FAIL hidden new: a new finding below the threshold is missing from the ledger, or is shown" >&2
    _projection_of "${tmp}/hidden-new-out.json" >&2
    fail=1
  else
    echo "PASS a new finding below the posting threshold is in the ledger with a new id and is not shown"
  fi

  # Carried below the posting threshold: kept in the ledger, not shown.
  printf '%s' '{"version":2,"findings":[{"severity":"info","category":"edge-case","file":"i.ts","line":2,"id":"f_iiiiiiiiiiiiiiii"}]}' > "${tmp}/info-prior.json"
  printf '%s' '{"action":"approve","body":"b","findings":[]}' > "${tmp}/info-cur.json"
  PRIOR_REVIEW_FILE="${tmp}/info-prior.json" carry_open_prior_findings "${tmp}/info-cur.json" "${tmp}/info-cur.json" > "${tmp}/info-carried.json"
  PRIOR_REVIEW_FILE="${tmp}/info-prior.json" append_prior_findings_projection "${tmp}/info-carried.json" "${tmp}/info-cur.json" > "${tmp}/info-out.json"
  if ! jq -e '.findings == []' "${tmp}/info-carried.json" >/dev/null \
     || ! _projection_of "${tmp}/info-out.json" | jq -e '[.findings[].id] == ["f_iiiiiiiiiiiiiiii"]' >/dev/null; then
    echo "FAIL carry: an open info finding was shown, or left the ledger" >&2
    fail=1
  else
    echo "PASS an open finding below the posting threshold stays in the ledger and is not shown"
  fi

  # or by place when the id was lost; never for a category policy forbids.
  just_round() {  # <case> <agent findings> <audit adjudicated> <prior findings>
    norm_setup "$1"
    jq --argjson f "$2" '.findings = $f' "${case_dir}/output/agent-result.json" > "${case_dir}/a.tmp" && mv "${case_dir}/a.tmp" "${case_dir}/output/agent-result.json"
    jq -n --argjson a "$3" '{as_raised: [$a[] | del(.challenger_action, .challenger_reason)], adjudicated: $a}' > "${case_dir}/output/odh/challenger.json"
    jq -n --argjson f "$4" '{version: 2, findings: $f}' > "${case_dir}/prior.json"
    (
      export FULLSEND_CONFIG_DIR="${case_dir}/config" PRIOR_REVIEW_FILE="${case_dir}/prior.json"
      unset FULLSEND_PERSONAS_FILE
      cd "${case_dir}"
      normalize_stock_result output/agent-result.json output/odh "$(find_personas_file output/agent-result.json)" output/../transcripts > normalized.json
      carry_open_prior_findings normalized.json normalized.json > carried.json
      transform_review_result carried.json > out.json
      append_prior_findings_projection out.json normalized.json > projected.json
    )
  }
  jf='{"severity":"high","category":"pattern-violation","file":"src/j.ts","line":5,"description":"Docs say to use the shared hook.","id":"f_jjjjjjjjjjjjjjjj","dimension":"correctness"}'
  jprior='[{"severity":"high","category":"pattern-violation","file":"src/j.ts","line":5,"id":"f_jjjjjjjjjjjjjjjj","dimension":"correctness"}]'
  jaudit="[$(jq -c '. + {challenger_action: "justified", challenger_reason: "The hook does not support streaming; the PR Justifications name the ADR and src/j.ts:5 shows the stream."}' <<<"${jf}")]"
  just_round just-with-id "[${jf}]" "${jaudit}" "${jprior}"
  if ! jq -e '[.producers.challenger.removed_findings[] | [.id, .challenger_action]] == [["f_jjjjjjjjjjjjjjjj", "justified"]]' "${case_dir}/normalized.json" >/dev/null \
     || ! jq -e '[.findings[] | select(.id == "f_jjjjjjjjjjjjjjjj")] == []' "${case_dir}/carried.json" >/dev/null \
     || ! jq -e '.action == "approve" and .findings == []
                 and ([.producers.skipped[]? | select(.reason == "did not report") | .id] == [])' "${case_dir}/out.json" >/dev/null \
     || ! jq -r '.body' "${case_dir}/out.json" | grep -qE '^### Justified \(1\)$' \
     || ! _projection_of "${case_dir}/projected.json" \
          | jq -e '[.findings[] | select(.id == "f_jjjjjjjjjjjjjjjj") | .severity] == ["high"]
                   and ([.dispositions[]? | select(.id == "f_jjjjjjjjjjjjjjjj" and (.status | IN("resolved_by_change", "dismissed_by_human")))] == [])' >/dev/null; then
    echo "FAIL justified prior: not taken out of this review, not listed as Justified, or not kept open at high in the ledger" >&2
    jq -c '{f: .findings, r: .producers.challenger.removed_findings}' "${case_dir}/normalized.json" >&2
    jq -c '{action, findings: [.findings[] | [.id, .severity, .carried]], skipped: .producers.skipped}' "${case_dir}/out.json" >&2
    fail=1
  else
    echo "PASS a justified earlier finding is not carried this review, is listed as Justified, and stays open at high in the ledger"
  fi

  # A justification for one earlier finding does not clear a new finding at
  # the same file, line and category, and a resolved answer for the justified
  # id does not close it.
  nf='{"severity":"high","category":"pattern-violation","file":"src/j.ts","line":5,"description":"A second, different problem here.","dimension":"correctness"}'
  # A first-time finding justified for this review only stays open in the
  # ledger with a new id, so a later review still answers it.
  jnew='{"severity":"medium","category":"pattern-violation","file":"src/n.ts","line":9,"description":"New, justified.","dimension":"correctness"}'
  just_round just-new '[]' "[$(jq -c '. + {challenger_action: "justified", challenger_reason: "Justifications name the ADR."}' <<<"${jnew}")]" '[]'
  if ! jq -e '.findings == []' "${case_dir}/out.json" >/dev/null \
     || ! _projection_of "${case_dir}/projected.json" \
          | jq -e '[.findings[] | select(.file == "src/n.ts") | [.severity, (.id | test("^f_"))]] == [["medium", true]]' >/dev/null; then
    echo "FAIL justified new: a first-time justified finding was shown, or is missing from the ledger" >&2
    _projection_of "${case_dir}/projected.json" >&2
    fail=1
  else
    echo "PASS a first-time justified finding is not shown and stays open in the ledger"
  fi
  # When the agent leaves the justified finding out, the new one must not
  # take its id by place and be dropped with it.
  just_round just-reserve-alone "[${nf}]" "${jaudit}" "${jprior}"
  if ! jq -e '[.findings[] | select(.description == "A second, different problem here.") | [.severity, (.id != "f_jjjjjjjjjjjjjjjj")]] == [["high", true]]' "${case_dir}/carried.json" >/dev/null; then
    echo "FAIL justified prior: a new finding at its place took its id and was dropped with it" >&2
    jq -c '[.findings[] | [.id, .severity, .description]]' "${case_dir}/carried.json" >&2
    fail=1
  else
    echo "PASS a new finding at a justified finding's place keeps its own id and is shown"
  fi
  just_round just-reserve "[${jf},${nf}]" "${jaudit}" "${jprior}"
  jq '.dispositions = [{id: "f_jjjjjjjjjjjjjjjj", status: "resolved_by_change", rationale: "r", evidence: "e"}]' "${case_dir}/normalized.json" > "${case_dir}/n2.json"
  (
    export FULLSEND_CONFIG_DIR="${case_dir}/config" PRIOR_REVIEW_FILE="${case_dir}/prior.json"
    cd "${case_dir}"
    carry_open_prior_findings n2.json n2.json > c2.json
    transform_review_result c2.json > o2.json
    append_prior_findings_projection o2.json n2.json > p2.json
  )
  if ! jq -e '.action == "request-changes"
              and ([.findings[] | select(.description == "A second, different problem here.") | .id // null] == [null])' "${case_dir}/o2.json" >/dev/null \
     || ! _projection_of "${case_dir}/p2.json" \
          | jq -e '([.findings[] | select(.id == "f_jjjjjjjjjjjjjjjj") | .severity] == ["high"])
                   and ([.dispositions[]? | select(.id == "f_jjjjjjjjjjjjjjjj") | .status] | all(. == "open"))
                   and ([.findings[] | select(.id != "f_jjjjjjjjjjjjjjjj" and .file == "src/j.ts")] | length == 1)' >/dev/null; then
    echo "FAIL justified prior: the justified id was given to a new finding at its place, or a resolved answer closed it" >&2
    jq -c '{action, findings: [.findings[] | [.id, .severity, .description[0:30]]]}' "${case_dir}/o2.json" >&2
    _projection_of "${case_dir}/p2.json" | jq -c . >&2
    fail=1
  else
    echo "PASS a justification clears only its own finding, and a resolved answer for it leaves it open"
  fi

  # Re-reported without its id (a full CodeRabbit review after a rebase):
  # normalize gives it the open prior id at the same file, line and category,
  # before the severity filter, so the shown and hidden findings, carry and
  # the ledger agree. Runs the real order: normalize, filter, carry,
  # verdict, ledger. <case> <agent findings> <prior findings> [dispositions]
  rematch_round() {
    norm_setup "$1"
    jq --argjson f "$2" --argjson d "${4:-[]}" '.findings = $f | .dispositions = $d' "${case_dir}/output/agent-result.json" > "${case_dir}/a.tmp" \
      && mv "${case_dir}/a.tmp" "${case_dir}/output/agent-result.json"
    rm -f "${case_dir}/output/odh/challenger.json"
    jq -n --argjson f "$3" '{version: 2, findings: $f}' > "${case_dir}/prior.json"
    (
      export FULLSEND_CONFIG_DIR="${case_dir}/config" PRIOR_REVIEW_FILE="${case_dir}/prior.json"
      unset FULLSEND_PERSONAS_FILE
      cd "${case_dir}"
      normalize_stock_result output/agent-result.json output/odh "$(find_personas_file output/agent-result.json)" output/../transcripts > normalized.json
      jq '.findings |= map(select(.severity != "info"))' normalized.json > filtered.json
      carry_open_prior_findings filtered.json normalized.json > carried.json
      transform_review_result carried.json > out.json
      append_prior_findings_projection out.json normalized.json > projected.json
    )
  }
  rprior='[{"severity":"high","category":"edge-case","file":"src/r.ts","line":4,"id":"f_rrrrrrrrrrrrrrrr","dimension":"correctness"}]'
  rdisp='[{"id":"f_rrrrrrrrrrrrrrrr","status":"resolved_by_change","rationale":"r","evidence":"e"}]'
  for variant in medium medium-resolved info-resolved critical; do
    sev="${variant%%-*}"
    disp='[]'; [[ "${variant}" == *-resolved ]] && disp="${rdisp}"
    rematch_round "rematch-${variant}" "[{\"severity\":\"${sev}\",\"category\":\"edge-case\",\"file\":\"src/r.ts\",\"line\":4,\"description\":\"Empty input again.\",\"dimension\":\"correctness\"}]" "${rprior}" "${disp}"
    case "${variant}" in
      critical)
        # A more severe report is no restatement: it stays critical with a
        # new id, and the earlier finding is carried at high.
        want_out='[.findings[] | [.id // null, .severity, (.carried // false)]] == [[null, "critical", false], ["f_rrrrrrrrrrrrrrrr", "high", true]]'
        want_ledger='([.findings[] | select(.id == "f_rrrrrrrrrrrrrrrr") | .severity] == ["high"]) and ([.findings[] | select(.severity == "critical")] | length == 1)' ;;
      *-resolved)
        # The review resolved the earlier finding: a place match is no
        # restatement, so the resolution stands and the new report is a new
        # finding at its own severity, shown or hidden.
        want_out='[.findings[] | [.id // null, .severity, (.carried // false)]] == (if "'"${sev}"'" == "info" then [] else [[null, "'"${sev}"'", false]] end)'
        want_ledger='([.findings[] | select(.id != "f_rrrrrrrrrrrrrrrr") | .severity] == ["'"${sev}"'"])
                     and ([.dispositions[] | select(.id == "f_rrrrrrrrrrrrrrrr") | .status] == ["resolved_by_change"])' ;;
      *)
        want_out='[.findings[] | [.id, .severity, (.carried // false)]] == [["f_rrrrrrrrrrrrrrrr", "high", false]]'
        want_ledger='([.findings[] | [.id, .severity]] == [["f_rrrrrrrrrrrrrrrr", "high"]]) and ([.dispositions[]? | select(.status == "resolved_by_change")] == [])' ;;
    esac
    if ! jq -e "${want_out}" "${case_dir}/out.json" >/dev/null \
       || ! _projection_of "${case_dir}/projected.json" | jq -e "${want_ledger}" >/dev/null; then
      echo "FAIL rematch (${variant}): wrong id, severity or carry for a finding reported again without its id" >&2
      jq -c '{action, findings: [.findings[] | [.id, .severity, .carried]]}' "${case_dir}/out.json" >&2
      _projection_of "${case_dir}/projected.json" >&2
      fail=1
    else
      echo "PASS rematch (${variant}): a finding reported again without its id is handled as one finding"
    fi
  done

  # Restated with its id at low, earlier at info: the prior severity comes
  # back and the posting threshold hides it again; the ledger keeps it open.
  iprior='[{"severity":"info","category":"edge-case","file":"src/r.ts","line":4,"id":"f_iiiiiiiiiiiiiiii","dimension":"correctness"}]'
  rematch_round restore-hidden '[{"severity":"low","category":"edge-case","file":"src/r.ts","line":4,"description":"Again.","id":"f_iiiiiiiiiiiiiiii","dimension":"correctness"}]' "${iprior}"
  if ! jq -e '.findings == []' "${case_dir}/out.json" >/dev/null \
     || ! _projection_of "${case_dir}/projected.json" | jq -e '[.findings[] | [.id, .severity]] == [["f_iiiiiiiiiiiiiiii", "info"]]' >/dev/null; then
    echo "FAIL carry: a finding restored to a severity below the threshold was shown, or left the ledger" >&2
    jq -c '[.findings[] | [.id, .severity]]' "${case_dir}/out.json" >&2
    fail=1
  else
    echo "PASS a finding restored below the posting threshold is hidden and stays open in the ledger"
  fi
  # A hidden finding the ledger cannot hold (a non-ASCII path) withholds the
  # ledger, so no CodeRabbit checkpoint moves past its code.
  rematch_round hidden-unsafe '[{"severity":"info","category":"edge-case","file":"src/caf\u00e9.ts","line":2,"description":"Hidden.","dimension":"correctness"}]' '[]'
  if ! _projection_of "${case_dir}/projected.json" | jq -e '.withheld == true' >/dev/null; then
    echo "FAIL projection: a hidden finding with an unsafe path was dropped instead of withholding the ledger" >&2
    _projection_of "${case_dir}/projected.json" >&2
    fail=1
  else
    echo "PASS a hidden finding the ledger cannot hold withholds the ledger"
  fi

  # Each side file missing, then malformed.
  local variant
  for variant in missing malformed; do
    norm_break() {
      if [[ "${variant}" == "missing" ]]; then rm -f "${case_dir}/output/odh/$1.json"; else printf '%s' "$2" > "${case_dir}/output/odh/$1.json"; fi
    }
    norm_setup "${variant}-rating"
    norm_break rating '{"risk":"low","confidence":{"level":"certain","why":"x"},"change_summary":7}'
    norm_run
    norm_expect "${variant} rating.json refuses approve" \
      '.action == "comment" and .risk.level == "medium" and .confidence.level == "low"
       and .change_summary == "No change summary was recorded for this run."
       and ([.producers.skipped[] | select(.id == "rating")][0].reason == "did not report")' \
      'Cannot approve.*low confidence' '^\| Rating \| signal \| ➖ \| did not report \|'

    norm_setup "${variant}-test-impact"
    norm_break test-impact-review '{"check":{"status":"passed","summary":["x"]}}'
    norm_run
    norm_expect "${variant} test-impact-review.json is could-not-verify and refuses approve" \
      '.action == "comment" and ([.checks[] | select(.id | startswith("test-impact-")) | .id] == ["test-impact-automation", "test-impact-efficiency", "test-impact-evidence", "test-impact-visual"]) and ([.checks[] | select(.id | startswith("test-impact-")) | .status] | unique == ["could-not-verify"]) and .confidence.level == "medium"' \
      '^\| Test: Automation \| ❔ could-not-verify \| Test impact (did not report a result for this run|wrote a result the host could not read)\.'

    norm_setup "${variant}-pr-description"
    norm_break pr-description-review '[]'
    norm_run
    norm_expect "${variant} pr-description-review.json is could-not-verify and refuses approve" \
      '.action == "comment" and ([.checks[] | select(.id | startswith("pr-description-")) | .id] == ["pr-description-problem", "pr-description-solution", "pr-description-evidence"]) and ([.checks[] | select(.id | startswith("pr-description-")) | .status] | unique == ["could-not-verify"])' \
      '^\| PR description: Problem \| ❔ could-not-verify \|'

    norm_setup "${variant}-product-ask"
    norm_break product-ask-review '{"product_ask":{"status":"fine","needs_human":"no"}}'
    norm_run
    if grep -q '^## Product ask' <<<"${body}"; then
      echo "FAIL normalize ${variant} product-ask-review.json: a product-ask section was rendered" >&2
      fail=1
    else
      norm_expect "${variant} product-ask-review.json renders no section and does not change the verdict" \
        '.action == "approve" and (has("product_ask") | not) and (.inspected.could_not_verify | any(startswith("Product ask ")))' \
        '^\| Product ask \| section \| ➖ \| did not report \|'
    fi

    norm_setup "${variant}-challenger"
    jq '.findings = [{severity: "low", category: "naming-convention", file: "a.ts", line: 3, description: "Name it better.", actionable: false, dimension: "style-conventions"}]' \
      "${case_dir}/output/agent-result.json" > "${case_dir}/r.json" && mv "${case_dir}/r.json" "${case_dir}/output/agent-result.json"
    norm_break challenger '{"as_raised":"none","adjudicated":{}}'
    norm_run
    if [[ "${variant}" == "missing" ]]; then
      norm_expect "missing challenger.json with findings is a skipped challenger and raised falls back to the findings" \
        '.action == "approve" and .producers.challenger.status == "skipped" and (.producers.raised."style-conventions" | length == 1)' \
        '^Skipped — no challenger audit was recorded' '^\| Style conventions \| findings \| ✅ \| 1 finding: naming-convention \|'
    else
      norm_expect "malformed challenger.json is a challenger without counts" \
        '.action == "approve" and .producers.challenger == {"status": "ran"} and (.producers.raised."style-conventions" | length == 1)' \
        '^Challenger ran, but adjudication counts were not recorded\.$'
    fi
  done

  # A mismatch the product-ask reviewer reports floors confidence on the host.
  norm_setup product-ask-floor
  printf '%s' '{"product_ask":{"status":"mismatch-unjustified","mismatched":["The issue asks for a different page."]}}' > "${case_dir}/output/odh/product-ask-review.json"
  norm_run
  norm_expect "unjustified product-ask mismatch floors confidence and refuses approve" \
    '.action == "comment" and .confidence.level == "low" and .product_ask.needs_human == true' '^## Product ask$'

  # CodeRabbit adapter error refuses approve; no collected.json is not an error.
  norm_setup adapter-error
  printf '%s' '[{"id":"coderabbit","kind":"cli-adapter","output":"findings","status":"error","reason":"cli-unavailable","findings":[]}]' > "${case_dir}/config/.run/collected.json"
  norm_run
  norm_expect "CodeRabbit adapter error refuses approve" \
    '.action == "comment" and .confidence.level == "medium"' \
    'Review incomplete' '^\| CodeRabbit \| findings \| ❌ \| cli unavailable \|' '^\| Jira \| context \| ⚪ \| not run \|'
  norm_setup no-collected
  rm -f "${case_dir}/config/.run/collected.json"
  norm_run
  norm_expect "absent collected.json means no adapter ran, not an adapter error" \
    '.action == "approve" and ([.producers.adapters[].status] == ["skipped", "skipped"])' \
    '^\| CodeRabbit \| findings \| ⚪ \| not run \|'

  # CodeRabbit findings with no reviewer findings: the challenger skip is not
  # read as a contradiction.
  norm_setup coderabbit-only
  printf '%s' '[{"id":"coderabbit","kind":"cli-adapter","output":"findings","status":"ok","findings":[{"severity":"high","category":"coderabbit","file":"x.ts","description":"Guard the empty list.","remediation":"if (!items.length) {\n  return null;\n}"}]}]' > "${case_dir}/config/.run/collected.json"
  norm_run
  norm_expect "CodeRabbit finding alone counts toward the verdict without a challenger contradiction" \
    '.action == "request-changes" and .confidence.level == "high"' \
    '^Skipped — no reviewer findings to adjudicate \(the host adapter findings were not relayed to the challenger\)\.$'

  # A side-file persona reported as failed although its side file is valid ran;
  # without the side file the failure stands.
  norm_setup side-file-failure
  jq '.findings = [{severity: "info", category: "sub-agent-failure", file: "N/A", description: "rating returned no findings.", dimension: "rating"},
                   {severity: "info", category: "sub-agent-failure", file: "N/A", description: "pr-description-review returned no findings.", dimension: "pr-description-review"},
                   {severity: "info", category: "sub-agent-failure", file: "N/A", description: "docs-currency timed out.", dimension: "docs-currency"}]' \
    "${case_dir}/output/agent-result.json" > "${case_dir}/r.json" && mv "${case_dir}/r.json" "${case_dir}/output/agent-result.json"
  rm -f "${case_dir}/output/odh/pr-description-review.json"
  norm_run
  norm_expect "a failure finding for a side-file persona is dropped only when its side file is valid" \
    '([.findings[].dimension] == ["pr-description-review", "docs-currency"]) and (.producers.dispatched | index("rating"))
     and ([.producers.skipped[] | select(.id == "docs-currency" or .id == "pr-description-review") | .reason] | unique == ["did not return a result (sub-agent failure)"])' \
    '^\| Docs currency \| findings \| ➖ \| did not return a result \(sub-agent failure\) \|'

  # Challenger failure recorded by the stock orchestrator.
  norm_setup challenger-failed
  jq '.findings = [{severity: "low", category: "sub-agent-failure", file: "N/A", description: "The challenger sub-agent did not return findings: timeout. Using pre-challenger finding set.", actionable: false}]' \
    "${case_dir}/output/agent-result.json" > "${case_dir}/r.json" && mv "${case_dir}/r.json" "${case_dir}/output/agent-result.json"
  norm_run
  norm_expect "stock challenger-failure finding is a failed challenger" \
    '.producers.challenger == {"status": "failed"}' '^Challenger failed; using the pre-challenger finding set\.$'

  # Change summary longer than the contract allows is cut to 500 characters.
  norm_setup long-summary
  jq --arg s "$(printf 'word %.0s' $(seq 1 200))" '.change_summary = $s' "${case_dir}/output/odh/rating.json" > "${case_dir}/r.json" && mv "${case_dir}/r.json" "${case_dir}/output/odh/rating.json"
  norm_run
  norm_expect "change summary is cut to 500 characters" '(.change_summary | length) == 500 and (.change_summary | endswith("…"))'

  # No manifest: nothing is claimed to have run without evidence.
  norm_setup no-manifest
  rm -f "${case_dir}/personas.json"
  norm_run
  norm_expect "without a persona manifest a reviewer with no evidence is not shown as ran" \
    '.action == "approve" and (.producers.dispatched | index("correctness") | not)' \
    '^\| Correctness \| findings \| ➖ \| no findings or not selected \|'

  # action: failure keeps the failure path; an unreadable result becomes one.
  norm_setup failure
  printf '%s' '{"action":"failure","reason":"time-budget","pr_number":117,"repo":"o/r"}' > "${case_dir}/output/agent-result.json"
  norm_run
  norm_expect "action failure takes the failure path" \
    '.action == "failure" and .reason == "time-budget" and (has("findings") | not)' \
    'This review did not complete \(`time-budget`\)'
  norm_setup unreadable
  printf '%s' '[not json' > "${case_dir}/output/agent-result.json"
  norm_run
  norm_expect "unreadable agent result becomes a failure notice" '.action == "failure" and .reason == "tool-failure"'

  # TODO buckets come from the normalized data; a clean run has no TODO.
  norm_setup todo
  jq '.findings = [
      {severity: "high", category: "logic-error", file: "a.ts", line: 4, description: "Empty list throws.", remediation: "Guard the\nempty list.", actionable: true, dimension: "correctness"},
      {severity: "medium", category: "edge-case", file: "N/A", description: "No handling for <b>zero</b> pages.", dimension: "correctness"},
      {severity: "low", category: "naming-convention", file: "b.ts", description: "Rename tmp.", actionable: true, dimension: "style-conventions"},
      {severity: "low", category: "doc-style", file: "c.md", description: "Not actionable.", actionable: false, dimension: "style-conventions"}]' \
    "${case_dir}/output/agent-result.json" > "${case_dir}/r.json" && mv "${case_dir}/r.json" "${case_dir}/output/agent-result.json"
  printf '%s' '{"checks":[
    {"id":"test-impact-automation","status":"fail","summary":"No test covers the new helper."},
    {"id":"test-impact-efficiency","status":"not-applicable","summary":"No test tier to judge."},
    {"id":"test-impact-evidence","status":"not-applicable","summary":"Covered above."},
    {"id":"test-impact-visual","status":"not-applicable","summary":"Visual delta: none -- helper logic."}
  ]}' > "${case_dir}/output/odh/test-impact-review.json"
  printf '%s' '{"checks":[
    {"id":"pr-description-problem","status":"pass","summary":"Problem is present."},
    {"id":"pr-description-solution","status":"pass","summary":"Solution is present."},
    {"id":"pr-description-evidence","status":"pass","summary":"Evidence is present."}
  ]}' > "${case_dir}/output/odh/pr-description-review.json"
  printf '%s' '{"risk":{"level":"high","why":"Shared pagination helper."},"confidence":{"level":"low","why":"No proof."},"change_summary":"s"}' > "${case_dir}/output/odh/rating.json"
  printf '%s' '{"product_ask":{"status":"mismatch-justified","needs_human":true}}' > "${case_dir}/output/odh/product-ask-review.json"
  printf '%s' '[{"id":"coderabbit","kind":"cli-adapter","output":"findings","status":"ok","findings":[{"severity":"info","category":"coderabbit","file":"d.ts","line":"2","description":"Drop the unused import.","actionable":true}]}]' > "${case_dir}/config/.run/collected.json"
  norm_run
  if grep -q '<b>zero' <<<"${body}"; then
    echo "FAIL normalize todo: finding text was not escaped" >&2
    fail=1
  elif grep -qE '^- (a\.ts:4|b\.ts:|d\.ts:2|No test covers)' <<<"${body}"; then
    echo "FAIL normalize todo: a per-finding or check bullet restated a section above" >&2
    fail=1
  else
    norm_expect "TODO is the derived count summary plus human actions" \
      '([.todo[] | .category] | unique == ["judgement"]) and (.todo | length == 3)' \
      '^## TODO$' \
      '^Address all \*\*gating\*\* findings\. Addressing \*\*non-gating\*\* findings is optional\.$' \
      '^- \*\*1 gating\*\* \(1 high\) — 1 with a suggested fix$' \
      '^- \*\*4 non-gating\*\* \(1 medium, 2 low, 1 info\) — 0 with a suggested fix$' \
      '^- A human must decide whether to approve: risk is high\.' \
      '^- A human must decide whether to approve: confidence is low\.' \
      '^- Decide whether the PR can go ahead'

  fi
  norm_setup todo-empty
  norm_run
  if grep -q '^## TODO' <<<"${body}"; then
    echo "FAIL normalize todo-empty: a clean run rendered a TODO section" >&2
    fail=1
  else
    norm_expect "a clean run has no TODO" '.action == "approve" and (has("todo") | not)'
  fi

  # Readiness TODO rows come from the reconciled checks, not the raw side
  # file. A producer that returns only a passing sub-check still owes the
  # author a TODO for each declared check floored to could-not-verify, and the
  # comment verdict must not ship without it.
  norm_setup todo-partial
  printf '%s' '{"checks":[
    {"id":"test-impact-automation","status":"pass","summary":"Units cover the helper."}
  ]}' > "${case_dir}/output/odh/test-impact-review.json"
  norm_run
  norm_expect "partial producer output lists readiness TODOs from reconciled checks" \
    '.action == "comment"
     and ([.checks[] | select(.id | startswith("test-impact-"))] | length) == 4
     and ([.checks[] | select(.id | startswith("test-impact-")) | .status] | map(select(. == "pass")) | length) == 1
     and ([.checks[] | select(.id | startswith("test-impact-")) | .status] | map(select(. == "could-not-verify")) | length) == 3
     and ([.todo[] | select(.category == "checks")] | length) == 0
     and ([.todo[] | select(.category == "judgement") | .text] | map(startswith("Verify Test: ") and endswith(" by hand.")) | all)
     and ([.todo[] | select(.category == "judgement") | .text] | length) == 3' \
    '^- Verify Test: Efficiency by hand\.$' '^- Verify Test: Evidence depth by hand\.$' \
    '^- Verify Test: Visual evidence by hand\.$'

  # A conflicting duplicate (pass and fail for one id) is floored to
  # could-not-verify by reconciliation. The TODO must follow the reconciled
  # row: no stale fail under Checks, and a Verify-by-hand Judgement instead.
  norm_setup todo-dupe-conflict
  printf '%s' '{"checks":[
    {"id":"test-impact-automation","status":"pass","summary":"Units cover the helper."},
    {"id":"test-impact-automation","status":"fail","summary":"No automated coverage."},
    {"id":"test-impact-efficiency","status":"pass","summary":"Unit tests, not a Cypress mock."},
    {"id":"test-impact-evidence","status":"pass","summary":"Unit tests cover the helper."},
    {"id":"test-impact-visual","status":"pass","summary":"Visual delta: none -- internal helper."}
  ]}' > "${case_dir}/output/odh/test-impact-review.json"
  norm_run
  norm_expect "conflicting duplicate statuses replace the stale failure TODO" \
    '.action == "comment"
     and ([.checks[] | select(.id == "test-impact-automation") | .status] == ["could-not-verify"])
     and ([.todo[] | select(.category == "checks")] | length) == 0
     and ([.todo[] | select(.category == "judgement") | .text] | map(select(. == "Verify Test: Automation by hand.")) | length) == 1
     and ([.todo[] | select(.text == "No automated coverage.")] | length) == 0' \
    '^- Verify Test: Automation by hand\.$'

  # Transcripts are the dispatch evidence when the directory is there.
  norm_setup transcripts
  mkdir -p "${case_dir}/transcripts"
  : > "${case_dir}/transcripts/review-2026-11-24T20-12-50-827Z_01a2.jsonl"
  : > "${case_dir}/transcripts/review-sub1-security-2026-11-24T20-19-17-256Z_01a2.jsonl"
  : > "${case_dir}/transcripts/review-sub2-style-conventions-2026-11-24T20-19-17-350Z_01a2.jsonl"
  : > "${case_dir}/transcripts/review-sub3-pr-description-review-2026-11-24T20-19-18-350Z_01a2.jsonl"
  rm -f "${case_dir}/output/odh/pr-description-review.json"
  norm_run
  norm_expect "transcripts decide which reviewers were dispatched" \
    '(.producers.dispatched | index("security") and index("style-conventions") and (index("correctness") | not))
     and ([.producers.skipped[] | select(.id == "correctness" or .id == "rbac-review") | .reason] == ["not selected", "not selected"])' \
    '^\| Security \| findings \| ✅ \| No findings\. \|' '^\| Correctness \| findings \| ➖ \| not selected \|' \
    '^\| PR description \| check \| ➖ \| ran but did not report \|'

  # A findings reviewer that ended without a result is a failure even when the
  # agent dropped its info-tier failure finding: the usage ledger or the
  # transcript's last message shows it.
  norm_setup unreturned
  mkdir -p "${case_dir}/transcripts"
  answered='{"type":"message","message":{"role":"assistant","content":[{"type":"text","text":"[]"}]}}'
  printf '%s\n' "${answered}" > "${case_dir}/transcripts/review-sub1-security-2026-11-24T20-19-17-256Z_01a2.jsonl"
  printf '%s\n' "${answered}" '{"type":"message","message":{"role":"toolResult","content":[{"type":"text","text":"x"}]}}' \
    > "${case_dir}/transcripts/review-sub2-style-conventions-2026-11-24T20-19-17-350Z_01a2.jsonl"
  printf '%s\n' "${answered}" > "${case_dir}/transcripts/review-sub3-docs-currency-2026-11-24T20-19-18-350Z_01a2.jsonl"
  printf '%s\n' '{"seq":3,"persona":"docs-currency","stopReason":"error","isError":true}' '{"seq":1,"persona":"security","stopReason":"stop","isError":false}' \
    > "${case_dir}/transcripts/review-subagents-usage.jsonl"
  norm_run
  norm_expect "a reviewer that ended without a result is shown as failed" \
    '(.producers.dispatched | index("security") and (index("style-conventions") | not) and (index("docs-currency") | not))
     and ([.producers.skipped[] | select(.id == "style-conventions" or .id == "docs-currency") | .reason] | unique == ["did not return a result (sub-agent failure)"])
     and (.inspected.could_not_verify | map(select(test("did not return a result"))) | length == 2)' \
    '^\| Docs currency \| findings \| ➖ \| did not return a result \(sub-agent failure\) \|'
  if [[ "$(jq -c '[.findings[] | select(.category == "sub-agent-failure") | .dimension] | sort' "${norm}")" != '["docs-currency","style-conventions"]' ]]; then
    echo "FAIL normalize unreturned: the dropped failure findings were not put back" >&2
    fail=1
  fi

  # Relayed host findings: the relay hands each CodeRabbit finding to the
  # review as a finding with its ref, and the challenger adjudicates it with
  # the reviewers'. The host turns each one back into CodeRabbit's own
  # finding: its exact text and severity, the relay's category when that is a
  # reviewer category, a lower severity only on a challenger downgrade. A
  # finding the review never accounted for is shown as reported.
  norm_setup relayed
  cr() { jq -cn --arg s "$1" --arg f "$2" --arg d "$3" '{severity: $s, category: "coderabbit", file: $f, line: "3", description: $d, actionable: true}'; }
  relayed() { jq -cn --arg s "$1" --arg c "$2" --arg f "$3" --arg d "$4" '{severity: $s, category: $c, file: $f, line: 3, description: $d, actionable: true, dimension: "host-findings"}'; }
  jq -n --argjson f "[$(cr high a.ts "Duplicate of the reviewer finding."),$(cr high b.ts "Author justified this one."),$(cr high c.ts "Severity is inflated here."),$(cr medium d.ts "Confirmed by the challenger."),$(cr medium e.ts "The relay left this out."),$(cr low f.ts "The relay tried to raise this.")]" \
    '[{id:"coderabbit",dimension:"coderabbit",kind:"cli-adapter",output:"findings",status:"ok",findings:$f}]' > "${case_dir}/config/.run/collected.json"
  rev='{"severity":"medium","category":"logic-error","file":"a.ts","line":3,"description":"Index is off by one.","actionable":true,"dimension":"correctness"}'
  r1="$(relayed high logic-error a.ts "[coderabbit-1] Duplicate of the reviewer finding.")"
  r2="$(relayed high edge-case b.ts "[coderabbit-2] Author justified this one.")"
  r3="$(relayed high edge-case c.ts "[coderabbit-3] Severity is inflated here.")"
  r4="$(relayed medium nil-deref d.ts "[coderabbit-4] Reworded by the relay." | jq -c '. + {id: "f_c0de4abb1e000004"}')"
  r6="$(relayed critical uxd-evaluate-code-heuristics f.ts "[coderabbit-6] The relay tried to raise this.")"
  r99="$(relayed high logic-error z.ts "[coderabbit-99] No such finding.")"
  r3low="$(jq -c '.severity = "low"' <<<"${r3}")"
  jq --argjson f "[${rev},${r3low},${r4},${r6},${r99}]" '.findings = $f' "${case_dir}/output/agent-result.json" > "${case_dir}/r.json" && mv "${case_dir}/r.json" "${case_dir}/output/agent-result.json"
  jq -n --argjson rev "${rev}" --argjson r1 "${r1}" --argjson r2 "${r2}" --argjson r3 "${r3}" --argjson r3low "${r3low}" --argjson r4 "${r4}" --argjson r6 "${r6}" --argjson r99 "${r99}" \
    '{as_raised: [$rev, $r1, $r2, $r3, $r4, $r6, $r99],
      adjudicated: [
        $rev + {challenger_action: "merged", challenger_reason: "Same defect reported twice."},
        $r1 + {challenger_action: "merged", challenger_reason: "Same defect reported twice.", merged_into: {category: "logic-error", file: "a.ts", line: 3}},
        $r2 + {challenger_action: "justified", challenger_reason: "The PR Justifications cover it and the diff agrees."},
        $r3low + {challenger_action: "downgraded", challenger_reason: "Only a test helper is affected."},
        $r4 + {challenger_action: "kept", challenger_reason: "Confirmed at d.ts:3."},
        $r6 + {challenger_action: "kept", challenger_reason: "Confirmed at f.ts:3."},
        $r99 + {challenger_action: "kept", challenger_reason: "Kept."}]}' > "${case_dir}/output/odh/challenger.json"
  norm_run
  norm_expect "relayed CodeRabbit findings are adjudicated, turned back into CodeRabbit's own, and keep a prior id" \
    '([.findings[] | [.dimension, .file, .severity, .category, .description]] == [
        ["correctness","a.ts","medium","logic-error","Index is off by one."],
        ["coderabbit","c.ts","low","edge-case","Severity is inflated here."],
        ["coderabbit","d.ts","medium","nil-deref","Confirmed by the challenger."],
        ["coderabbit","f.ts","low","coderabbit","The relay tried to raise this."],
        ["coderabbit","e.ts","medium","coderabbit","The relay left this out."]])
     and .findings[2].id == "f_c0de4abb1e000004" and ([.findings[] | select(.id)] | length == 1)
     and ([.producers.challenger.removed_findings[] | [.dimension, .file, .challenger_action, .description]] == [["coderabbit","b.ts","justified","Author justified this one."]])
     and (.producers.challenger | .status == "ran" and .input == 6 and .kept == 3 and .removed == 1 and .merged == 1 and .downgraded == 1)
     and ((.producers.raised | has("host-findings")) | not) and (.producers.raised.coderabbit | length == 6 and .[2].severity == "high")
     and ([.producers.dispatched[], .producers.skipped[].id] | index("host-findings") | not)
     and (.body | (contains("host-findings") or contains("[coderabbit-") or contains("uxd-evaluate")) | not)' \
    'The PR Justifications cover it and the diff agrees'
  if ! sticky_input_valid "${norm}"; then
    echo "FAIL normalize relayed: sticky input is not schema-valid" >&2
    fail=1
  fi

  # An earlier CodeRabbit finding the challenger downgraded to info, that the
  # agent left out: it comes back from the audit at info, and is not also
  # shown as CodeRabbit reported it, at high.
  norm_setup relayed-prior-down
  jq -n --argjson f "[$(cr high c.ts "Severity is inflated here.")]" \
    '[{id:"coderabbit",dimension:"coderabbit",kind:"cli-adapter",output:"findings",status:"ok",findings:$f}]' > "${case_dir}/config/.run/collected.json"
  rdown="$(relayed high edge-case c.ts "[coderabbit-1] Severity is inflated here." | jq -c '. + {id: "f_c0de4abb1e000005"}')"
  jq --argjson r "${rdown}" '.findings = [] | .dispositions = [{id: "f_c0de4abb1e000005", status: "reclassified", rationale: "Only a test helper.", evidence: "c.ts:3 is test-only."}]' \
    "${case_dir}/output/agent-result.json" > "${case_dir}/r.json" && mv "${case_dir}/r.json" "${case_dir}/output/agent-result.json"
  jq -n --argjson r "${rdown}" '{as_raised: [$r], adjudicated: [$r + {severity: "info", challenger_action: "downgraded", challenger_reason: "Only a test helper."}]}' \
    > "${case_dir}/output/odh/challenger.json"
  norm_run
  norm_expect "an earlier CodeRabbit finding downgraded and left out comes back at info only" \
    '([.findings[] | [.file, .severity, .id // null]] == [["c.ts", "info", "f_c0de4abb1e000005"]])'

  # The orchestrator's own merge: a relayed finding folded into a reviewer's
  # keeps the reviewer's text and names both; when the ref is lost in the
  # merge, a reviewer finding at the same file and line stands for it. An
  # adapter finding nothing stands for is shown as reported.
  norm_setup relay-merged
  jq -n --argjson f "[$(cr high a.ts "Duplicate of the reviewer finding."),$(cr high b.ts "Merged and the ref was lost."),$(cr medium c.ts "The relay left this out.")]" \
    '[{id:"coderabbit",dimension:"coderabbit",kind:"cli-adapter",output:"findings",status:"ok",findings:$f}]' > "${case_dir}/config/.run/collected.json"
  jq '.findings = [
      {severity: "high", category: "logic-error", file: "a.ts", line: 3, description: "Index is off by one. [coderabbit-1] Duplicate of the reviewer finding.", actionable: true, dimension: "correctness, host-findings"},
      {severity: "high", category: "edge-case", file: "b.ts", line: 3, description: "Empty input is not handled.", actionable: true, dimension: "correctness"}]' \
    "${case_dir}/output/agent-result.json" > "${case_dir}/r.json" && mv "${case_dir}/r.json" "${case_dir}/output/agent-result.json"
  norm_run
  norm_expect "a relayed finding merged into a reviewer's keeps the reviewer's text" \
    '([.findings[] | [.dimension, .file, .category, .description]] == [
        ["correctness, coderabbit","a.ts","logic-error","Index is off by one. Duplicate of the reviewer finding."],
        ["correctness","b.ts","edge-case","Empty input is not handled."],
        ["coderabbit","c.ts","coderabbit","The relay left this out."]])
     and .producers.challenger.status == "skipped"
     and (.body | (contains("host-findings") or contains("[coderabbit-")) | not)'

  # The relay did not return: every adapter finding is shown as reported, and
  # the comment says so.
  norm_setup relay-failed
  jq -n --argjson f "[$(cr high a.ts "A real problem in the handler."),$(cr medium b.ts "Another one.")]" \
    '[{id:"coderabbit",dimension:"coderabbit",kind:"cli-adapter",output:"findings",status:"ok",findings:$f}]' > "${case_dir}/config/.run/collected.json"
  jq '.findings = [{severity: "info", category: "sub-agent-failure", file: "N/A", description: "The host-findings sub-agent did not return findings.", actionable: false, dimension: "host-findings"}]' \
    "${case_dir}/output/agent-result.json" > "${case_dir}/r.json" && mv "${case_dir}/r.json" "${case_dir}/output/agent-result.json"
  norm_run
  norm_expect "a failed relay leaves the CodeRabbit findings as reported" \
    '([.findings[] | [.dimension, .file, .category]] == [["coderabbit","a.ts","coderabbit"],["coderabbit","b.ts","coderabbit"]])
     and .producers.challenger.status == "skipped"
     and (.inspected.could_not_verify | index("The relay that hands host adapter findings to the review did not return, so they are shown as reported."))
     and (.body | contains("host-findings") | not)'

  # The challenger wrote its audit and then failed (timed out): its decisions
  # are applied from the audit, and the failure finding goes.
  norm_setup challenger-timeout
  ct_a='{"severity":"high","category":"logic-error","file":"a.ts","line":3,"description":"False alarm.","actionable":true,"dimension":"correctness"}'
  ct_b='{"severity":"high","category":"edge-case","file":"b.ts","line":4,"description":"Real but minor.","actionable":true,"dimension":"correctness"}'
  ct_c='{"severity":"medium","category":"missing-test","file":"c.ts","line":5,"description":"Tests follow in another PR.","actionable":true,"dimension":"correctness"}'
  ct_d='{"severity":"medium","category":"naming-convention","file":"d.ts","line":6,"description":"Stands as raised.","actionable":true,"dimension":"style-conventions"}'
  ct_fail='{"severity":"low","category":"sub-agent-failure","file":"N/A","description":"The challenger sub-agent did not return findings: timed out after 900 seconds. Using pre-challenger finding set.","actionable":false}'
  # The orchestrator reworded c after the challenger saw it; it is still
  # matched by category, file and line.
  jq --argjson f "[${ct_a},${ct_b},$(jq -c '.description = "Tests will follow in another PR."' <<<"${ct_c}"),${ct_d},${ct_fail}]" '.findings = $f' "${case_dir}/output/agent-result.json" > "${case_dir}/r.json" && mv "${case_dir}/r.json" "${case_dir}/output/agent-result.json"
  jq -n --argjson a "${ct_a}" --argjson b "${ct_b}" --argjson c "${ct_c}" --argjson d "${ct_d}" \
    '{as_raised: [$a, $b, $c, $d],
      adjudicated: [
        $a + {challenger_action: "removed", challenger_reason: "a.ts:3 already guards this."},
        ($b | .severity = "low") + {challenger_action: "downgraded", challenger_reason: "Only a debug path."},
        $c + {challenger_action: "justified", challenger_reason: "The PR Justifications name the follow-up PR."},
        $d + {challenger_action: "kept", challenger_reason: "Confirmed."}]}' > "${case_dir}/output/odh/challenger.json"
  norm_run
  norm_expect "a challenger that failed after writing its audit still decides the findings" \
    '([.findings[] | [.file, .severity, .category]] == [["b.ts","low","edge-case"],["d.ts","medium","naming-convention"]])
     and (.producers.challenger | .status == "ran" and .input == 4 and .kept == 1 and .removed == 2 and .downgraded == 1)
     and ([.producers.challenger.removed_findings[] | [.file, .challenger_action]] == [["a.ts","removed"],["c.ts","justified"]])
     and (.inspected.could_not_verify | index("The challenger did not return in time, so its decisions were taken from the audit it had already written."))' \
    'a\.ts:3 already guards this'
  # An audit that does not decide every finding it lists is not applied.
  jq '.adjudicated |= .[0:3]' "${case_dir}/output/odh/challenger.json" > "${case_dir}/c.json" && mv "${case_dir}/c.json" "${case_dir}/output/odh/challenger.json"
  norm_run
  norm_expect "an incomplete audit from a failed challenger is not applied" \
    '([.findings[] | select(.category != "sub-agent-failure") | .file] == ["a.ts","b.ts","c.ts","d.ts"])
     and .producers.challenger.status == "failed"
     and ((.inspected.could_not_verify // []) | index("The challenger did not return in time, so its decisions were taken from the audit it had already written.") | not)'

  # A merge in the audit: the absorbed finding goes and the survivor takes
  # the higher severity, so a blocking finding merged into a minor one still
  # blocks.
  norm_setup challenger-timeout-merge
  cm_low='{"severity":"low","category":"logic-error","file":"a.ts","line":3,"description":"The guard looks loose.","actionable":true,"dimension":"correctness"}'
  cm_high='{"severity":"high","category":"logic-error","file":"a.ts","line":3,"description":"The guard lets an empty id through.","actionable":true,"dimension":"security"}'
  cm_other='{"severity":"high","category":"edge-case","file":"b.ts","line":4,"description":"An empty list is not handled.","actionable":true,"dimension":"correctness"}'
  jq --argjson f "[${cm_low},${cm_high},${cm_other},${ct_fail}]" '.findings = $f' "${case_dir}/output/agent-result.json" > "${case_dir}/r.json" && mv "${case_dir}/r.json" "${case_dir}/output/agent-result.json"
  cm_audit() { # cm_audit <merged_into for the high finding> <merged_into for the other finding>
    jq -n --argjson low "${cm_low}" --argjson high "${cm_high}" --argjson other "${cm_other}" --argjson t1 "$1" --argjson t2 "$2" \
      '{as_raised: [$low, $high, $other],
        adjudicated: [
          ($low | .severity = "high") + {challenger_action: "merged", challenger_reason: "Same defect reported twice."},
          $high + {challenger_action: "merged", challenger_reason: "Same defect reported twice.", merged_into: $t1},
          $other + {challenger_action: "kept", challenger_reason: "Confirmed."} + (if $t2 then {merged_into: $t2} else {} end)]}' \
      > "${case_dir}/output/odh/challenger.json"
  }
  cm_audit '{"category":"logic-error","file":"a.ts","line":3}' null
  norm_run
  norm_expect "a merge applied from the audit keeps the higher severity on the survivor" \
    '([.findings[] | [.file, .severity, .description]] == [["a.ts","high","The guard looks loose."],["b.ts","high","An empty list is not handled."]])
     and .action == "request-changes"
     and .producers.challenger.status == "ran"'
  # A merge target that is empty or names no kept finding absorbs nothing, and
  # merged_into on an entry that is not a merge is ignored.
  for cm_target in '{}' '{"category":"logic-error","file":"z.ts","line":9}'; do
    cm_audit "${cm_target}" '{}'
    norm_run
    norm_expect "a merge with no real survivor (${cm_target}) leaves the finding standing" \
      '([.findings[] | select(.category != "sub-agent-failure") | [.file, .description]]
          == [["a.ts","The guard looks loose."],["a.ts","The guard lets an empty id through."],["b.ts","An empty list is not handled."]])
       and .action == "request-changes"'
  done

  # The survivor was below the posting threshold, so the agent left it out
  # of the result: the finding merged into it stands.
  cm_audit '{"category":"logic-error","file":"a.ts","line":3}' null
  jq --argjson f "[${cm_high},${cm_other},${ct_fail}]" '.findings = $f' "${case_dir}/output/agent-result.json" > "${case_dir}/r.json" && mv "${case_dir}/r.json" "${case_dir}/output/agent-result.json"
  norm_run
  norm_expect "a finding merged into a survivor that is not in the result stands" \
    '([.findings[] | select(.category != "sub-agent-failure") | [.file, .severity, .description]]
        == [["a.ts","high","The guard lets an empty id through."],["b.ts","high","An empty list is not handled."]])
     and .action == "request-changes"'

  # Run facts that are not gaps: CodeRabbit findings left out by the cap, and
  # findings the challenger kept that are below the posting threshold.
  norm_setup run-facts
  jq -n --argjson f "[$(cr high a.ts "A real problem in the handler.")]" \
    '[{id:"coderabbit",dimension:"coderabbit",kind:"cli-adapter",output:"findings",status:"ok",review:{usable_findings:53,kept_findings:50},findings:$f}]' > "${case_dir}/config/.run/collected.json"
  rf_a='{"severity":"medium","category":"logic-error","file":"a.ts","line":9,"description":"Index is off by one.","actionable":true,"dimension":"correctness"}'
  rf_b='{"severity":"info","category":"auth-bypass","file":"b.ts","line":2,"description":"Confirmed: the route keeps its auth check.","actionable":false,"dimension":"security"}'
  jq --argjson f "[${rf_a}]" '.findings = $f' "${case_dir}/output/agent-result.json" > "${case_dir}/r.json" && mv "${case_dir}/r.json" "${case_dir}/output/agent-result.json"
  jq -n --argjson a "${rf_a}" --argjson b "${rf_b}" \
    '{as_raised: [$a, $b], adjudicated: [($a, $b) + {challenger_action: "kept", challenger_reason: "Confirmed."}]}' > "${case_dir}/output/odh/challenger.json"
  norm_run
  norm_expect "cut CodeRabbit findings and kept findings below the threshold are reported as facts" \
    '(.inspected.summary | contains("CodeRabbit reported 53 findings; the 50 most severe were reviewed.")
       and contains("1 finding the challenger kept is below the `low` posting threshold and not shown."))
     and ((.inspected.could_not_verify // []) | all(contains("53 findings") | not))
     and .producers.challenger.kept == 2
     and ([.producers.adapters[] | select(.id == "coderabbit") | [.status, .reason]] == [["ok", "incomplete-review"]])' \
    '^CodeRabbit reported 53 findings; the 50 most severe were reviewed\. 1 finding the challenger kept'

  # Findings the stock orchestrator never hands the challenger do not make an
  # empty-set skip look contradictory.
  norm_setup orchestrator-only
  jq '.findings = [{severity: "medium", category: "scope-authorization-implicit", file: "a.ts", description: "The change relies on implied scope.", actionable: false}]' \
    "${case_dir}/output/agent-result.json" > "${case_dir}/r.json" && mv "${case_dir}/r.json" "${case_dir}/output/agent-result.json"
  norm_run
  norm_expect "unchallenged findings do not read as a challenger contradiction" \
    '(.producers.challenger.reason | startswith("the only reviewer findings")) and .confidence.level == "high"
     and (.body | contains("was marked skipped") | not)'

  # An issue-level unjustified mismatch reaches the TODO although the persona's
  # top-level status says aligned.
  norm_setup ask-rollup
  printf '%s' '{"product_ask":{"status":"aligned","aligned":[],"mismatched":[],"needs_human":false,"issues":[{"key":"RHOAIENG-1","status":"mismatch-unjustified","mismatched":["The issue asks for a different page."]}]}}' \
    > "${case_dir}/output/odh/product-ask-review.json"
  norm_run
  norm_expect "an issue-level unjustified mismatch adds a TODO item" \
    '.product_ask.status == "mismatch-unjustified"
     and ([.todo[]? | select(.category == "judgement") | .text] | any(startswith("Decide whether the PR can go ahead")))'

  # Decision telemetry: every applicable blocker is recorded, not only the
  # first one compute_action returns.
  norm_setup decision-both
  printf '%s' '{"risk":{"level":"high","why":"The change reaches every consumer."},"confidence":{"level":"high","why":"The diff matches the stated intent."},"change_summary":"The diff changes a shared helper."}' > "${case_dir}/output/odh/rating.json"
  jq '.findings = [{severity: "medium", category: "logic-error", file: "a.ts", line: 3, description: "The guard looks loose.", why: "The guard can pass an empty id to a shared helper.", actionable: true, dimension: "correctness"}]' \
    "${case_dir}/output/agent-result.json" > "${case_dir}/r.json" && mv "${case_dir}/r.json" "${case_dir}/output/agent-result.json"
  norm_run
  norm_expect "a medium finding plus a risk refusal records both blockers" \
    '.action == "comment"
     and .decision.reason == "human-judgment-findings"
     and .decision.blockers == ["human-judgment-findings", "risk-blocks-approve"]' \
    '### Disposition' 'human-judgment-findings`, `risk-blocks-approve'
  if ! sticky_input_valid "${out}"; then
    echo "FAIL decision-both: transformed result is not schema-valid" >&2
    fail=1
  else
    echo "PASS decision-both: transformed result is schema-valid"
  fi

  norm_setup decision-risk
  printf '%s' '{"risk":{"level":"critical","why":"The change reaches the trust boundary."},"confidence":{"level":"high","why":"The diff matches the stated intent."},"change_summary":"The diff changes a shared helper."}' > "${case_dir}/output/odh/rating.json"
  norm_run
  norm_expect "a clean head with a risk refusal records only the risk blocker" \
    '.action == "comment" and .decision.reason == "risk-blocks-approve"
     and .decision.blockers == ["risk-blocks-approve"]' \
    'risk-blocks-approve'

  norm_setup decision-approve
  norm_run
  norm_expect "a clean head records the approve reason and no blocker" \
    '.action == "approve" and .decision.reason == "no-blocking-findings"
     and .decision.blockers == ["no-blocking-findings"]'

  if [[ "${fail}" -ne 0 ]]; then
    exit 1
  fi
  echo "All self-tests passed"
  trap - EXIT
  cleanup_self_test
}

if [[ "${1:-}" == "--self-test" ]]; then
  run_self_test
  exit 0
fi

: "${REVIEW_TOKEN:?REVIEW_TOKEN is required}"
: "${PR_NUMBER:?PR_NUMBER is required}"
if ! [[ "${PR_NUMBER}" =~ ^[0-9]+$ ]]; then
  echo "::error::PR_NUMBER must be a positive integer" >&2
  exit 1
fi
: "${REPO_FULL_NAME:?REPO_FULL_NAME is required}"

echo "::add-mask::${REVIEW_TOKEN}"
export GH_TOKEN="${REVIEW_TOKEN}"

# Temp file cleanup: accumulate files to remove on exit so later traps
# don't overwrite earlier ones.
CLEANUP_FILES=()
trap 'rm -f "${CLEANUP_FILES[@]}"' EXIT

# Refuse to post reviews on merged or closed PRs.
# Also fetch draft status — draft PRs must not receive ready-for-merge.
PR_INFO=$(gh pr view "${PR_NUMBER}" --repo "${REPO_FULL_NAME}" --json state,isDraft)
PR_STATE=$(echo "${PR_INFO}" | jq -r '.state')
PR_IS_DRAFT=$(echo "${PR_INFO}" | jq -r '.isDraft')
if [ "${PR_STATE}" != "OPEN" ]; then
  echo "PR is ${PR_STATE}, skipping review"

  STATE_LOWER="$(echo "${PR_STATE}" | tr '[:upper:]' '[:lower:]')"
  COMMENT_BODY="Review skipped — this PR is already **${STATE_LOWER}**.

The \`/fs-review\` command only reviews open pull requests.

<sub>Posted by <a href=\"https://github.com/fullsend-ai/fullsend\">fullsend</a> post-review check</sub>"

  printf '%s' "${COMMENT_BODY}" | gh issue comment "${PR_NUMBER}" \
    --repo "${REPO_FULL_NAME}" --body-file - 2>/dev/null || true

  exit 0
fi

# Find the agent result — prefer the validated iteration when set.
# Trust boundary: FULLSEND_VALIDATED_ITERATION_DIR is set by the fullsend CLI
# on the runner — not by the sandbox or the agent. No containment check
# (realpath / prefix guard) is applied here; the value is trusted from the
# external harness. If the trust model changes, add a realpath prefix check.
if [[ -n "${FULLSEND_VALIDATED_ITERATION_DIR:-}" ]]; then
  if [[ -f "${FULLSEND_VALIDATED_ITERATION_DIR}/agent-result.json" ]]; then
    RESULT_FILE="${FULLSEND_VALIDATED_ITERATION_DIR}/agent-result.json"
  elif [[ -f "${FULLSEND_VALIDATED_ITERATION_DIR}/result.json" ]]; then
    RESULT_FILE="${FULLSEND_VALIDATED_ITERATION_DIR}/result.json"
  else
    echo "::error::FULLSEND_VALIDATED_ITERATION_DIR is set but contains neither agent-result.json nor result.json" >&2
    exit 1
  fi
else
  RESULT_FILE=$(find .  -maxdepth 4 -path '*/iteration-*/output/agent-result.json' | sort -V | tail -1)
fi

if [ -z "${RESULT_FILE}" ] || [ ! -f "${RESULT_FILE}" ]; then
  echo "::error::No agent-result.json found — posting failure notice"
  echo '{"action":"failure","reason":"agent-no-output"}' | \
    fullsend post-review \
      --repo "${REPO_FULL_NAME}" \
      --pr "${PR_NUMBER}" \
      --token "${REVIEW_TOKEN}" \
      --fullsend-dir "${FULLSEND_CONFIG_DIR}" \
      --result -
  exit 1
fi

echo "Using result: ${RESULT_FILE}"
# Fold the stock result, the personas' side files and the host adapter output
# into the sticky input. Everything below works on that object.
NORMALIZED_RESULT=$(mktemp)
CLEANUP_FILES+=("${NORMALIZED_RESULT}")
normalize_stock_result "${RESULT_FILE}" "$(dirname "${RESULT_FILE}")/odh" \
  "$(find_personas_file "${RESULT_FILE}")" "$(dirname "${RESULT_FILE}")/../transcripts" > "${NORMALIZED_RESULT}"
RESULT_FILE="${NORMALIZED_RESULT}"
# The severity filter below can drop an info-level sub-agent-failure. Keep the
# unfiltered result so the projection still sees every failed dimension.
UNFILTERED_RESULT_FILE="${RESULT_FILE}"

# ---------------------------------------------------------------------------
# Severity filtering: drop findings below the configured threshold.
# Defense-in-depth — the agent should already have filtered, but the
# post-script enforces it. The filter runs before ACTION is read so
# that verdict recalculation (if all findings are removed) is possible.
# ---------------------------------------------------------------------------
REVIEW_FINDING_SEVERITY_THRESHOLD="${REVIEW_FINDING_SEVERITY_THRESHOLD:-}"
case "${REVIEW_FINDING_SEVERITY_THRESHOLD}" in
  info|low|medium|high|critical) ;;
  *) # Sanitize before interpolating into a workflow command. Strip raw
     # newlines, then strip every '%' and ':' character outright rather than
     # matching specific multi-char tokens (e.g. "%0A", "::") — matching
     # fixed-width tokens is not idempotent and can be bypassed by adjacent
     # fragments reassembling after a single pass (e.g. "%0%0aA" -> "%0A",
     # ':::error:::' -> '::error::'). Removing every occurrence of a single
     # character in one pass can't reassemble into that character.
     sanitized="${REVIEW_FINDING_SEVERITY_THRESHOLD//$'\n'/}"
     sanitized="${sanitized//$'\r'/}"
     sanitized="${sanitized//%/}"
     sanitized="${sanitized//:/}"
     echo "::error::REVIEW_FINDING_SEVERITY_THRESHOLD='${sanitized}' is invalid (expected info|low|medium|high|critical)"
     echo '{"action":"failure","reason":"tool-failure"}' | \
       fullsend post-review \
         --repo "${REPO_FULL_NAME}" \
         --pr "${PR_NUMBER}" \
         --token "${REVIEW_TOKEN}" \
         --fullsend-dir "${FULLSEND_CONFIG_DIR}" \
         --result -
     exit 1 ;;
esac

severity_rank() {
  case "$1" in
    info)     echo 0 ;;
    low)      echo 1 ;;
    medium)   echo 2 ;;
    high)     echo 3 ;;
    critical) echo 4 ;;
    *)        echo 1 ;;
  esac
}

threshold_rank=$(severity_rank "$REVIEW_FINDING_SEVERITY_THRESHOLD")

if jq -e '.findings' "${RESULT_FILE}" >/dev/null 2>&1; then
  original_count=$(jq '.findings | length' "${RESULT_FILE}")
  FILTERED_RESULT=$(mktemp)
  CLEANUP_FILES+=("${FILTERED_RESULT}")
  jq --argjson rank "$threshold_rank" '
    .findings |= [.[] | select(
      (if .severity == "info" then 0
       elif .severity == "low" then 1
       elif .severity == "medium" then 2
       elif .severity == "high" then 3
       elif .severity == "critical" then 4
       else 1 end) >= $rank
    )]
  ' "${RESULT_FILE}" > "${FILTERED_RESULT}"
  filtered_count=$(jq '.findings | length' "${FILTERED_RESULT}")

  if [ "${filtered_count}" -lt "${original_count}" ]; then
    echo "Severity filter (threshold=${REVIEW_FINDING_SEVERITY_THRESHOLD}): kept ${filtered_count}/${original_count} findings"
    RESULT_FILE="${FILTERED_RESULT}"

    # If filtering removed all findings, delete the empty findings array
    # (minItems: 1 in the schema). For request-changes/reject, also
    # downgrade to comment — zero findings with a blocking verdict is
    # semantically wrong. Use "comment" (not "approve") so the PR gets
    # requires-manual-review, not ready-for-merge.
    if [ "${filtered_count}" -eq 0 ]; then
      original_action=$(jq -r '.action' "${FILTERED_RESULT}")
      DOWNGRADE_RESULT=$(mktemp)
      CLEANUP_FILES+=("${DOWNGRADE_RESULT}")
      if [ "${original_action}" = "request-changes" ] || [ "${original_action}" = "reject" ]; then
        echo "All findings removed by severity filter — downgrading '${original_action}' to 'comment'"
        jq 'del(.findings) | .action = "comment"' "${FILTERED_RESULT}" > "${DOWNGRADE_RESULT}"
      else
        jq 'del(.findings)' "${FILTERED_RESULT}" > "${DOWNGRADE_RESULT}"
      fi
      RESULT_FILE="${DOWNGRADE_RESULT}"
    fi
  else
    rm -f "${FILTERED_RESULT}"
  fi
fi

# Set action and comment body after the severity filter so dropped
# findings do not affect the GitHub review.
PREVIOUS_MD=""
if [[ -n "${PRIOR_REVIEW_FILE:-}" && -f "${PRIOR_REVIEW_FILE}" ]]; then
  PREVIOUS_MD=$(cat "${PRIOR_REVIEW_FILE}")
elif [[ -f prior-review.txt ]]; then
  PREVIOUS_MD=$(cat prior-review.txt)
fi
export REVIEW_PREVIOUS_MARKDOWN="${PREVIOUS_MD}"

echo "Transforming review result (action + comment body) using ${RESULT_FILE}"
REVIEW_SIGNALS=$(gh pr view "${PR_NUMBER}" --repo "${REPO_FULL_NAME}" \
  --json additions,deletions,changedFiles \
  --jq '"+\(.additions) / −\(.deletions) · \(.changedFiles) " + (if .changedFiles == 1 then "file" else "files" end)' \
  2>/dev/null || true)
export REVIEW_SIGNALS
# Changed paths let the renderer adjudicate protected-path findings against the
# same list the host enforces, instead of trusting the agent's path matching.
# Use the paginated /pulls/{n}/files REST endpoint rather than the
# `gh pr view --json files` summary field: that field stops at 100 files, and
# fullsend-ai/fullsend#2093 found empty results correlated with recent
# merge-commit updates. The files endpoint reflects the computed diff more
# directly.
fetch_pr_files() {
  local files
  if ! files=$(gh api "repos/${REPO_FULL_NAME}/pulls/${PR_NUMBER}/files" \
    --paginate --jq '.[].filename' 2>/dev/null); then
    return 1
  fi
  [[ -n "${files}" ]] && printf '%s\n' "${files}"
}
REVIEW_CHANGED_FILES=$(fetch_pr_files) || REVIEW_CHANGED_FILES=""
# Handed to the renderer as a file, not exported: one environment string is
# limited to 128 KiB on Linux, and a larger one fails every later exec.
REVIEW_CHANGED_FILES_FILE=$(mktemp)
CLEANUP_FILES+=("${REVIEW_CHANGED_FILES_FILE}")
printf '%s\n' "${REVIEW_CHANGED_FILES}" > "${REVIEW_CHANGED_FILES_FILE}"
export REVIEW_CHANGED_FILES_FILE
if [[ -n "${GITHUB_RUN_ID:-}" ]]; then
  _RUN_STARTED_AT=$(gh run view "${GITHUB_RUN_ID}" --repo "${REPO_FULL_NAME}" \
    --json startedAt --jq '.startedAt // empty' 2>/dev/null || true)
  if [[ -n "${_RUN_STARTED_AT}" ]]; then
    REVIEW_STARTED=$(date -u -d "${_RUN_STARTED_AT}" '+%H:%M UTC' 2>/dev/null || true)
    export REVIEW_STARTED
  fi
fi
# Open prior findings this review neither restated nor resolved are still
# open. They join the findings before the verdict is computed, so the action,
# the counts, Status, TODO and the outcome label all include them.
CARRIED_RESULT=$(mktemp)
CLEANUP_FILES+=("${CARRIED_RESULT}")
if carry_open_prior_findings "${RESULT_FILE}" "${UNFILTERED_RESULT_FILE}" > "${CARRIED_RESULT}" \
   && jq -e 'type == "object"' "${CARRIED_RESULT}" >/dev/null 2>&1; then
  RESULT_FILE="${CARRIED_RESULT}"
else
  # Without them the verdict could approve past an open high finding, so the
  # review cannot approve.
  echo "::warning::Open prior findings could not be added to this review; the findings ledger still carries them"
  if fail_closed_without_carry "${RESULT_FILE}" > "${CARRIED_RESULT}"; then
    RESULT_FILE="${CARRIED_RESULT}"
  else
    echo "::error::The review result could not be marked as missing its open prior findings; not posting a verdict" >&2
    exit 1
  fi
fi
AGENT_ACTION=$(jq -r '.action // "omitted"' "${RESULT_FILE}")
TRANSFORMED=$(mktemp)
CLEANUP_FILES+=("${TRANSFORMED}")
transform_review_result "${RESULT_FILE}" > "${TRANSFORMED}"
cp "${TRANSFORMED}" "${RESULT_FILE}"
echo "Host action=$(jq -r .action "${RESULT_FILE}") (agent had ${AGENT_ACTION})"

ACTION=$(jq -r '.action' "${RESULT_FILE}")
# ACTION retains the original value for the entire script — not re-read after protected-path downgrade.

# ---------------------------------------------------------------------------
# Protected-path check: the review agent must not approve PRs that touch
# sensitive paths. If the PR modifies any of these, downgrade "approve" to
# "comment" so only a human can grant approval. This is the sole enforcement
# point — the code agent is free to propose changes to any path.
# ---------------------------------------------------------------------------
DOWNGRADED=false
if [ "${ACTION}" = "approve" ]; then
  # harness/review.yaml always sets REVIEW_PROTECTED_PATHS (with a default,
  # overridable per-repo via harness composition), so an unset value here
  # indicates a genuine misconfiguration rather than an intentional opt-out.
  if [[ "${REVIEW_PROTECTED_PATHS+set}" != "set" ]]; then
    echo "::error::REVIEW_PROTECTED_PATHS is not set — check harness/review.yaml" >&2
    exit 1
  fi

  if [[ -z "${REVIEW_PROTECTED_PATHS}" ]]; then
    # Explicitly empty — operator has opted out of protected-path
    # enforcement for this repo. Distinct from comma-noise below, which
    # is treated as a likely misconfiguration rather than an intentional
    # opt-out.
    echo "::notice::REVIEW_PROTECTED_PATHS is explicitly empty — protected-path enforcement disabled"
    REVIEW_ACTIVE_PROTECTED_PATHS=()
  else
    IFS=',' read -ra REVIEW_ACTIVE_PROTECTED_PATHS <<< "${REVIEW_PROTECTED_PATHS}"
    # Trim leading/trailing whitespace and drop empty entries.
    trimmed=()
    for entry in "${REVIEW_ACTIVE_PROTECTED_PATHS[@]}"; do
      entry="$(echo "${entry}" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')"
      [[ -n "${entry}" ]] && trimmed+=("${entry}")
    done
    REVIEW_ACTIVE_PROTECTED_PATHS=()
    [[ ${#trimmed[@]} -gt 0 ]] && REVIEW_ACTIVE_PROTECTED_PATHS=("${trimmed[@]}")
    unset trimmed entry
    if [[ ${#REVIEW_ACTIVE_PROTECTED_PATHS[@]} -eq 0 ]]; then
      # Sanitize before interpolating into a workflow command. Strip raw
      # newlines, then strip every '%' and ':' character outright rather
      # than collapsing fixed-width tokens (e.g. "::", "%0A") — matching
      # fixed-width tokens is not idempotent and can be bypassed by
      # adjacent fragments reassembling after a single pass. Same
      # approach as the REVIEW_FINDING_SEVERITY_THRESHOLD sanitization
      # above.
      sanitized_paths="${REVIEW_PROTECTED_PATHS//$'\n'/}"
      sanitized_paths="${sanitized_paths//$'\r'/}"
      sanitized_paths="${sanitized_paths//%/}"
      sanitized_paths="${sanitized_paths//:/}"
      echo "::error::REVIEW_PROTECTED_PATHS=\"${sanitized_paths}\" contains no valid path entries after trimming — likely misconfigured (stray/consecutive commas?). Refusing to continue (fail-closed)." >&2
      unset sanitized_paths
      exit 1
    fi
  fi

  # PR-files fetch and the empty-result guard are an independent safety
  # net (refuse to approve if we can't establish what changed) and must
  # run regardless of whether protected-path enforcement itself is
  # enabled — only the pattern-matching loop below is gated on a
  # non-empty REVIEW_ACTIVE_PROTECTED_PATHS.
  # Reuse the list the renderer adjudicated against (fetch_pr_files above),
  # so the gate and the rendered comment are decided on the same files.
  # A failed first fetch left the list empty, so one check covers both a
  # failure and an empty result.
  PR_FILES="${REVIEW_CHANGED_FILES}"
  if [ -z "${PR_FILES}" ]; then
    # An empty file list may be a transient forge data race. Retry once
    # before refusing to approve, so a genuinely non-empty PR is not failed.
    echo "::notice::PR files came back empty; retrying once in case of a transient forge data race" >&2
    sleep 10
    PR_FILES=$(fetch_pr_files) || PR_FILES=""
  fi
  if [ -z "${PR_FILES}" ]; then
    echo "::error::Failed to fetch PR files or PR has no changed files — refusing to approve (pulls/${PR_NUMBER}/files)" >&2
    exit 1
  fi
  # The list must also be whole: compare it with the PR's own file count.
  PR_FILES_EXPECTED=$(gh api "repos/${REPO_FULL_NAME}/pulls/${PR_NUMBER}" --jq '.changed_files' 2>/dev/null || true)
  PR_FILES_FETCHED=$(printf '%s\n' "${PR_FILES}" | grep -c . || true)
  if pr_file_list_incomplete "${PR_FILES_FETCHED}" "${PR_FILES_EXPECTED}"; then
    [[ "${PR_FILES_EXPECTED}" =~ ^[0-9]+$ ]] || PR_FILES_EXPECTED="an unknown number"
    echo "::error::PR file list is incomplete (${PR_FILES_FETCHED} of ${PR_FILES_EXPECTED} changed files) — refusing to approve" >&2
    exit 1
  fi

  if [[ ${#REVIEW_ACTIVE_PROTECTED_PATHS[@]} -gt 0 ]]; then
    PROTECTED_MATCHES=""
    while IFS= read -r file; do
      [ -z "${file}" ] && continue
      for pattern in "${REVIEW_ACTIVE_PROTECTED_PATHS[@]}"; do
        if [[ "${file}" == "${pattern}"* ]]; then
          PROTECTED_MATCHES="${PROTECTED_MATCHES}${file}"$'\n'
          break
        fi
      done
    done <<< "${PR_FILES}"

    if [ -n "${PROTECTED_MATCHES}" ]; then
      echo "PR touches protected paths — downgrading approve to comment"
      echo "${PROTECTED_MATCHES}" | sed '/^$/d' | sed 's/^/  /'

      _PROTECTED_LIST=$(printf '%s' "${PROTECTED_MATCHES}" | sed '/^$/d' | paste -sd ', ' -)

      # Drop the prior action/body so the re-render applies the protected-path gate.
      # REVIEW_FORCE_PROTECTED_PATH is what adds the TODO and refuses approve.
      MODIFIED_RESULT=$(mktemp)
      CLEANUP_FILES+=("${MODIFIED_RESULT}")
      jq 'del(.body, .action)' "${RESULT_FILE}" > "${MODIFIED_RESULT}"
      RERENDERED_RESULT=$(mktemp)
      CLEANUP_FILES+=("${RERENDERED_RESULT}")
      REVIEW_FORCE_PROTECTED_PATH="${_PROTECTED_LIST}" \
        transform_review_result "${MODIFIED_RESULT}" > "${RERENDERED_RESULT}"
      RESULT_FILE="${RERENDERED_RESULT}"
      DOWNGRADED=true
    fi
  fi
fi

# ---------------------------------------------------------------------------
# Label-actions validation: the review agent may recommend contextual labels
# (e.g. area/api, priority/high). Validate them here so the label reason
# appears in the review body. Actual label API calls happen after posting.
# ---------------------------------------------------------------------------
REVIEW_CONTROL_LABELS=(
  "ready-for-merge" "requires-manual-review" "rejected"
  "ready-for-review" "fullsend-no-fix" "fullsend-fix"
)

# Make a value safe to print inside a GitHub Actions workflow command.
_gha_sanitize() { printf '%s' "$1" | tr -d '\n\r' | sed 's/\x1b\[[0-9;]*[a-zA-Z]//g; s/%/%25/g; s/::/%3A%3A/g'; }

is_control_label() {
  local label="$1"
  for cl in "${REVIEW_CONTROL_LABELS[@]}"; do
    if [[ "${cl}" == "${label}" ]]; then
      return 0
    fi
  done
  return 1
}

VALIDATED_LABEL_ADDS=()
VALIDATED_LABEL_REMOVES=()
LABEL_REASON=""

HAS_LABEL_ACTIONS=$(jq 'has("label_actions")' "${RESULT_FILE}")
if [[ "${HAS_LABEL_ACTIONS}" == "true" ]]; then
  LABEL_REASON=$(jq -r '.label_actions.reason' "${RESULT_FILE}")
  LABEL_COUNT=$(jq '.label_actions.actions | length' "${RESULT_FILE}")

  echo "Validating ${LABEL_COUNT} label action(s)..."

  # Fetch existing repo labels once.
  EXISTING_LABELS=$(gh api "repos/${REPO_FULL_NAME}/labels" --paginate --jq '.[].name' 2>/dev/null || true)

  label_exists() {
    local label="$1"
    echo "${EXISTING_LABELS}" | grep -qFx "${label}"
  }

  for i in $(seq 0 $((LABEL_COUNT - 1))); do
    LA_ACTION=$(jq -r ".label_actions.actions[${i}].action" "${RESULT_FILE}")
    LA_LABEL=$(jq -r ".label_actions.actions[${i}].label" "${RESULT_FILE}")

    # Decide on the values as given; print only _gha_sanitize copies.
    LA_ACTION_SHOWN=$(_gha_sanitize "${LA_ACTION}")
    LA_LABEL_SHOWN=$(_gha_sanitize "${LA_LABEL}")

    if [[ "${LA_LABEL}" == *::* || ! "${LA_LABEL}" =~ ^[a-zA-Z0-9._/:\ +\-]+$ ]]; then
      echo "::warning::Refused label '${LA_LABEL_SHOWN}' -- contains invalid characters or a double colon"
      continue
    fi

    if is_control_label "${LA_LABEL}"; then
      echo "::warning::Refused to ${LA_ACTION_SHOWN} control label '${LA_LABEL}' -- control labels are managed by the review pipeline"
      continue
    fi

    case "${LA_ACTION}" in
      add)
        if ! label_exists "${LA_LABEL}"; then
          echo "::warning::Skipping label '${LA_LABEL}' -- does not exist in repo (will not auto-create)"
          continue
        fi
        VALIDATED_LABEL_ADDS+=("${LA_LABEL}")
        ;;
      remove)
        VALIDATED_LABEL_REMOVES+=("${LA_LABEL}")
        ;;
      *)
        echo "::warning::Unknown label action '${LA_ACTION_SHOWN}' for label '${LA_LABEL}'"
        ;;
    esac
  done

  # The host-rendered Review details section already explains label_actions.
  # Validation controls which of those proposed mutations are actually synced.
fi

# ---------------------------------------------------------------------------
# Re-review context: put the prior-findings marker on the first line of the
# final body. Runs last so it sees the action and findings that get posted.
# ---------------------------------------------------------------------------
PROJECTED_RESULT=$(mktemp)
CLEANUP_FILES+=("${PROJECTED_RESULT}")
append_prior_findings_projection "${RESULT_FILE}" "${UNFILTERED_RESULT_FILE}" > "${PROJECTED_RESULT}"
RESULT_FILE="${PROJECTED_RESULT}"

# ---------------------------------------------------------------------------
# Post the review. Exit code 10 = stale-head: the PR HEAD moved after the
# agent reviewed it. When this happens, post a /fs-review comment to
# re-dispatch a fresh review for the current HEAD.
# ---------------------------------------------------------------------------
POST_RESULT_FILE=$(mktemp)
CLEANUP_FILES+=("${POST_RESULT_FILE}")
prepare_summary_only_result "${RESULT_FILE}" "${POST_RESULT_FILE}"
INLINE_LOCATION_COUNT=$(jq '[.findings[]? | select(.line != null)] | length' "${RESULT_FILE}")
if [ "${INLINE_LOCATION_COUNT}" -gt 0 ]; then
  echo "Summary-only review: linked ${INLINE_LOCATION_COUNT} finding location(s) in the sticky comment; inline comments disabled"
fi

POST_REVIEW_EXIT=0
fullsend post-review \
  --repo "${REPO_FULL_NAME}" \
  --pr "${PR_NUMBER}" \
  --token "${REVIEW_TOKEN}" \
  --fullsend-dir "${FULLSEND_CONFIG_DIR}" \
  --result "${POST_RESULT_FILE}" || POST_REVIEW_EXIT=$?

if [ "${POST_REVIEW_EXIT}" -eq 10 ]; then
  echo "Stale-head detected — checking whether to re-dispatch review"

  # Loop guard: if a stale-head re-dispatch comment was posted recently
  # (within the last 5 minutes), skip to avoid cascading dispatches from
  # rapid force-pushes. The next synchronize event will pick it up.
  REDISPATCH_MARKER="<!-- fullsend:stale-head-redispatch -->"
  RECENT_REDISPATCH=$(gh api \
    "repos/${REPO_FULL_NAME}/issues/${PR_NUMBER}/comments" \
    --paginate 2>/dev/null \
    | jq -s "add // [] | [.[] | select(.body | contains(\"${REDISPATCH_MARKER}\"))
          | select(.created_at > (now - 300 | strftime(\"%Y-%m-%dT%H:%M:%SZ\")))]
     | length") || RECENT_REDISPATCH=0

  if [ "${RECENT_REDISPATCH}" -gt 0 ]; then
    echo "Recent stale-head re-dispatch already exists — skipping"
  else
    echo "Re-dispatching review for current HEAD"
    gh pr comment "${PR_NUMBER}" --repo "${REPO_FULL_NAME}" \
      --body "/fs-review
${REDISPATCH_MARKER}" || echo "::warning::Failed to post re-dispatch comment"
  fi

  # Stale-head is handled gracefully — exit 0 so the workflow does not
  # appear as a failure.
  exit 0
elif [ "${POST_REVIEW_EXIT}" -ne 0 ]; then
  echo "::error::fullsend post-review failed with exit code ${POST_REVIEW_EXIT} (PR #${PR_NUMBER} in ${REPO_FULL_NAME})" >&2
  exit "${POST_REVIEW_EXIT}"
fi

# ---------------------------------------------------------------------------
# Outcome labels: apply labels based on the review action.
# Labels are created if missing, matching the needs-human pattern in
# post-fix.sh.
# Label logic is mirrored in post-review-test.sh — update both.
# ---------------------------------------------------------------------------

# Determine the target outcome label before mutating anything so we can
# skip no-op remove/re-add cycles that generate timeline noise.
OUTCOME_LABEL=""
if [ "${ACTION}" = "approve" ] && [ "${DOWNGRADED}" = "false" ] && [ "${PR_IS_DRAFT}" != "true" ]; then
  OUTCOME_LABEL="ready-for-merge"
elif { [ "${ACTION}" = "approve" ] && { [ "${DOWNGRADED}" = "true" ] || [ "${PR_IS_DRAFT}" = "true" ]; }; } || \
     [ "${ACTION}" = "comment" ]; then
  OUTCOME_LABEL="requires-manual-review"
elif [ "${ACTION}" = "reject" ]; then
  OUTCOME_LABEL="rejected"
fi

# Remove stale outcome labels from prior runs, skipping the label we are
# about to apply so we don't create a pointless unlabel/relabel cycle.
# 2>/dev/null is intentional: removal of a non-existent label is the
# common case and not worth logging.
for stale_label in "ready-for-merge" "requires-manual-review" "rejected"; do
  [ "${stale_label}" = "${OUTCOME_LABEL}" ] && continue
  gh pr edit "${PR_NUMBER}" --repo "${REPO_FULL_NAME}" \
    --remove-label "${stale_label}" 2>/dev/null || true
done

# ---------------------------------------------------------------------------
# Explicit failure result: the agent could not complete a real review (e.g.
# tool-failure, missing-context, time-budget). The failure notice above was
# published successfully — that is publication success, not review success.
# Propagate a failed task outcome so the run does not report Success for a
# review that never happened. This runs after the stale-label loop: a failed
# run must not leave an earlier run's outcome label in place.
# (fullsend-ai/agents#1612)
# ---------------------------------------------------------------------------
if [ "${ACTION}" = "failure" ]; then
  FAILURE_REASON=$(jq -r '.reason // "unknown"' "${RESULT_FILE}")
  echo "::error::Review result reported action=failure (reason: $(_gha_sanitize "${FAILURE_REASON}")) — failure notice was published, but propagating a failed task outcome (PR #${PR_NUMBER} in ${REPO_FULL_NAME})" >&2
  exit 1
fi

if [ "${OUTCOME_LABEL}" = "ready-for-merge" ]; then
  echo "Approve disposition — applying ready-for-merge label"
  gh label create "ready-for-merge" --repo "${REPO_FULL_NAME}" \
    --description "All reviewers approved — ready to merge" --color "0E8A16" \
    2>/dev/null || true
  gh pr edit "${PR_NUMBER}" --repo "${REPO_FULL_NAME}" \
    --add-label "ready-for-merge" || true
elif [ "${OUTCOME_LABEL}" = "requires-manual-review" ]; then
  if [ "${PR_IS_DRAFT}" = "true" ] && [ "${ACTION}" = "approve" ]; then
    echo "PR is a draft — skipping ready-for-merge, applying requires-manual-review"
  else
    echo "Review requires human judgment — applying requires-manual-review label"
  fi
  gh label create "requires-manual-review" --repo "${REPO_FULL_NAME}" \
    --description "Review requires human judgment" --color "FBCA04" \
    2>/dev/null || true
  gh pr edit "${PR_NUMBER}" --repo "${REPO_FULL_NAME}" \
    --add-label "requires-manual-review" || true
elif [ "${OUTCOME_LABEL}" = "rejected" ]; then
  echo "Reject disposition — closing PR and applying label"
  gh label create "rejected" --repo "${REPO_FULL_NAME}" \
    --description "Approach rejected by review agent" --color "B60205" \
    2>/dev/null || true
  gh pr close "${PR_NUMBER}" \
    --repo "${REPO_FULL_NAME}" \
    --comment "Closed by review agent: approach rejected." || true
  gh pr edit "${PR_NUMBER}" \
    --repo "${REPO_FULL_NAME}" \
    --add-label "rejected" || true
elif [ "${ACTION}" = "request-changes" ]; then
  echo "Request-changes disposition — no outcome label (fix agent triggers on event)"
fi

# ---------------------------------------------------------------------------
# Contextual labels: apply validated label mutations from label_actions.
# ---------------------------------------------------------------------------
for label in "${VALIDATED_LABEL_ADDS[@]}"; do
  echo "Adding contextual label '${label}'..."
  gh api "repos/${REPO_FULL_NAME}/issues/${PR_NUMBER}/labels" \
    -f "labels[]=${label}" --silent || \
    echo "::warning::Failed to add label '${label}'"
done

for label in "${VALIDATED_LABEL_REMOVES[@]}"; do
  echo "Removing contextual label '${label}'..."
  encoded=$(printf '%s' "${label}" | jq -sRr @uri)
  gh api "repos/${REPO_FULL_NAME}/issues/${PR_NUMBER}/labels/${encoded}" \
    -X DELETE --silent 2>/dev/null || true
done

echo "Review posted on ${REPO_FULL_NAME}#${PR_NUMBER}"
