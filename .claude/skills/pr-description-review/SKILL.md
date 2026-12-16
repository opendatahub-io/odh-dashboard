---
name: pr-description-review
description: "Review a pull request description for substance readiness: Problem, Solution, and Evidence. Scores author-supplied substance only — not CI execution or suite coverage. Use when checking PR description completeness or merge readiness."
argument-hint: "[PR number]"
---

# PR Description Review

Review whether a PR body gives reviewers the information needed to understand, test, and approve the proposed change. This evaluates the PR description only; it does not judge implementation correctness or test quality.

It scores what the author supplied, not whether it is true. It does not inspect CI status, establish which suites required checks run, or verify that cited proof covers the change — the merge gate and other checks own execution, coverage, and proof adequacy. Do not fail, warn, or report a "could not verify" caveat because execution coverage is unknown.

## Invocation contract

This skill owns the substance-readiness criteria, the declared check ids, and the status mapping. A caller may provide an invocation meta-prompt that changes context acquisition, output format, and side-effect rules, but not these criteria. Without one, use the direct CLI defaults and return the Markdown report in [Report](#report).

## Inputs and direct CLI defaults

The caller may supply a PR body, changed paths, diff content, and the PR author. Treat supplied values as authoritative.

Otherwise, require a PR number. Fetch the body, author, changed paths, and diff with:

```bash
gh pr view <PR> --json body,author --jq '{body: .body, author: .author.login}'
gh pr diff <PR> --name-only
gh pr diff <PR>
```

The diff is for impact detection in the Solution aspect and for recognizing UI changes in the Evidence aspect; Problem needs the body and changed paths alone.

With no PR or supplied body, report ➖ not applicable; do not infer a PR description from commits or source files.

When the supplied inputs carry only a body and changed paths, score the impact rules in the Solution and Evidence aspects on what those inputs show and nothing more. Do not guess at changes hidden inside a modified file, and do not turn the missing input into a warning; detecting impacts that only the diff reveals belongs to a diff-aware reviewer.

## Automation dependency PRs

A dependency-file-only diff from an automation account is understood without
the repository's PR template. Treat a PR as an automation dependency PR when
**both** conditions hold:

- The changed paths are dependency manifests, lockfiles or generated dependency
  metadata only (`pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`, `go.mod`,
  `go.sum`, `package.json` dependency entries, or a base-image bump in
  `Dockerfile`/`Containerfile`), with no runtime source change.
- The author is one of `dependabot`, `renovate`, `red-hat-konflux`, or
  `odh-dashboard-agent`. A bot that writes a full PR body of its own, such as
  `redhat-chai-bot`, is scored normally.

For these PRs the version delta is the intent:

- **Problem** and **Solution** pass when the body or the diff identifies the
  package(s) and the version delta. Do not require the repository's
  Problem/Solution prose.
- **Evidence** passes on upstream release notes, the provider's
  compatibility or CI badge, or a statement that required CI covers the bump.
  Never fail Evidence for missing commands, test output or a template.
- An empty or unreadable body on an automation PR is `warning`, not `fail`,
  when the diff shows the version delta.
- Any non-dependency path, or any other author, keeps the normal scoring
  below.

## Review procedure

**Evaluate substance, not format.** Read the entire body end-to-end, ignoring HTML comments, before scoring. Information often appears under a different heading than where a template expects it. A section counts as **present** if the substance appears **anywhere** in the body, regardless of which heading (or no heading) it sits under. Empty headings with only HTML comments or placeholders do not count.

Score these three aspects:

1. **Problem** — What is wrong or missing. The body describes the broken workflow, gap, or motivation — not just a file list or code-level cause. Missing or placeholder-only → ❌. Present but vague (one sentence, no actionable detail) → ⚠️.

2. **Solution** — What changed and why this approach. The body explains what the PR does and the reasoning behind the chosen approach. Missing or placeholder-only → ❌. Present but vague, or a file list with no rationale → ⚠️. When the diff (or, absent diff content, the changed paths) shows security/RBAC, API/contract, migrations, or breaking changes and the body does not note the impact → ⚠️.

3. **Evidence** — Whether the author supplied proof, not whether the proof is adequate. Automated tests covering the change are presumed to run in required CI as a scoring rule, not a verified fact; do not enumerate or verify the required checks, and do not require the author to restate those runs, name the commands, or repeat their output — never score this aspect down for that absence alone. The one hard requirement is that Evidence is not blank: where required CI is the only applicable proof, a plain statement that automated coverage is the evidence satisfies the aspect, in any wording — do not prescribe a phrase. Beyond that, judge only whether the author supplied something a reviewer can check the change against — commands run, cluster checks, screenshots or recordings, log snippets, or a scope statement for non-behavioral edits such as "localization only; no behavior change". Do not assess whether the supplied evidence is accurate, sufficient, or covers the change, and do not ask for proof of a specific kind; that validation is out of scope for this check. A screenshot is never required, including for UI changes: for a UI change, a screenshot, GIF, or recording lifts an otherwise thin Evidence aspect to ✅, and its absence is never a downgrade. A blank or placeholder-only Evidence section → ❌ even when required CI covers the change, because a reviewer needs something to check the change against. Present but thin (e.g., "tested locally" with no details) → ⚠️. Evidence that leaks tokens, passwords, or cluster credentials → ❌.

One classic `## Description` may satisfy **both** Problem and Solution when both substances are clearly present. Do not require separate headings.

## Output brevity

Each aspect is a scannable confirmation, not a re-proof. A pass is the
verdict alone: the body already holds the fact, so repeating it is noise.
Keep every cell to ≤ ~250 characters.

- ✅ pass: one verdict sentence; no supporting line.
- ⚠️ warning / ❌ fail: name the aspect that is thin, vague, absent or
  placeholder-only and what is missing; at most one short supporting line.
- Never paste passages from the body; cite the smallest fragment that makes
  the point.

## Status mapping

The mapping in this section applies to the direct-CLI Markdown report only.

For the single-row report, the overall status is the worst aspect status: any ❌ makes the review failed, otherwise any ⚠️ makes it a warning.

| Status | Meaning |
| --- | --- |
| ✅ passed | All three aspects present with substantive content |
| ⚠️ warning | All aspects present but at least one is thin or vague |
| ❌ failed | At least one aspect is absent or placeholder-only |
| ➖ not applicable | No PR body is available |

## Check ids

Each id below names an aspect this skill scores. When the caller supplies declared checks (`Output checks`), return one object per id under the caller's check output contract; without declared checks, return the single-row Markdown report in [Report](#report).

| Declared id | Aspect | Statuses it may return |
| --- | --- | --- |
| `pr-description-problem` | Problem | `pass`, `warning`, `fail`, `not-applicable` |
| `pr-description-solution` | Solution | `pass`, `warning`, `fail`, `not-applicable` |
| `pr-description-evidence` | Evidence | `pass`, `warning`, `fail`, `not-applicable` |

## Report

```md
## PR Description Review

**Status:** ✅ passed | ⚠️ warning | ❌ failed | ➖ not applicable

| Item | Status | Evidence |
| --- | --- | --- |
| Problem | <status> | <summary> |
| Solution | <status> | <summary> |
| Evidence | <status> | <summary> |
```
