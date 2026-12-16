# Dashboard review personas

The review runs the stock Fullsend `pr-review` skill (pinned by `base:` in
[`../harness/review.yaml`](../harness/review.yaml)). The files here are added
to, or replace files in, that skill's `sub-agents/` directory through the
`skills:` file overrides in the harness. Nothing else in the stock skill is
copied or changed.

| File | Stock role | What it adds |
| --- | --- | --- |
| `challenger.md` | replaces the stock challenger | Stock text plus PR `## Justifications` handling, the challenger audit, and rules for a finding with an open prior id: never removed or absorbed; downgraded to `info` when it fails the evidence check; kept and recorded `justified` with its id when a Justifications claim is Sufficient |
| `rating.md` | added, always dispatched | Risk and confidence for the host verdict, and the change summary |
| `style-conventions.md` | replaces the stock style-conventions | Stock text, unchanged, plus the re-review scope section |
| `docs-currency.md` | replaces the stock docs-currency | Stock text, unchanged, plus the re-review scope section, which also limits the linked docs-review skill |
| `style-review.md` | added, conditional | Runs `.claude/skills/style-review`; has the re-review scope section |
| `rbac-review.md` | added, conditional | Runs `.claude/skills/rbac-review`; has the re-review scope section, and returns to full scope when a permission file or gate changed |
| `product-ask-review.md` | added, always | Runs `.claude/skills/product-ask-review` against the Jira snapshot |
| `test-impact-review.md` | added, always | Runs `.claude/skills/test-impact-review` |
| `pr-description-review.md` | added, always | Runs `.claude/skills/pr-description-review` |
| `host-findings.md` | added, always | Hands the staged CodeRabbit findings to the review as findings, each under the reviewer category that fits it, so the challenger adjudicates them with the rest |

A persona's `name:` must equal its file name, and each one needs a model in
`../config.yaml` under `agents[].subagents`.

A stock persona we replace keeps the stock file byte for byte above a
`BEGIN odh-dashboard additions` line, and our text goes below it. For
`style-conventions.md` and `docs-currency.md`,
[`stock-overrides.sha256`](stock-overrides.sha256) records the stock file's
sha256 and the `fullsend-ai/agents` commit, which must be the one
`../harness/review.yaml` names as `base:`. `../scripts/pre-review.sh
--self-test` checks both.

## Re-review scope

`style-conventions.md`, `docs-currency.md`, `style-review.md` and
`rbac-review.md` each end with the same block, between
`<!-- BEGIN odh re-review scope -->` and `<!-- END odh re-review scope -->`,
followed by a short part of their own. `../scripts/pre-review.sh --self-test`
fails when the block is missing from one of them, differs between them, or
loses the inputs its rules name, so a stock bump or an edit cannot drop it
silently. On a re-review (Changed since prior review is not
`none — first review`):

1. With the changed set `all`, the reviewer reviews the whole PR.
2. The new lines come from `/sandbox/workspace/odh-review/pr-own-changes.json`
   when the host staged it for this prior head, otherwise from the stock
   changed-file list and `/sandbox/workspace/pr-incremental-diff.txt`.
3. A new finding goes only on a new line the PR diff also changes; unchanged
   code is not scanned for issues.
4. Every open prior finding is answered under its id: returned when still
   present, returned with the same id at a new severity or category when that
   is right, left out when fixed. A prior concern is never re-raised as a new
   finding under another category.

Per reviewer: `docs-currency` searches the docs only for identifiers on new
lines; `rbac-review` reviews the whole PR when the new lines touch a
permission, auth or RBAC file or a permission gate, and always rechecks its
prior findings against the current code. The stock `correctness` is not
changed: it reviews the full PR on every run.

`pr-own-changes.json` (written by `../scripts/pr_own_changes.py`):

| Field | Meaning |
| --- | --- |
| `prior_head`, `head`, `base` | The previously reviewed head, this head, and the PR's base at this run |
| `files[].file`, `files[].previous_file` | A file whose PR changes differ between the two heads |
| `files[].reason` | `patch-changed`, `entered-pr`, `left-pr` or `patch-unavailable` |
| `files[].new_lines` | Head line numbers the PR added since the previous review; absent for `left-pr` and `patch-unavailable` |
| `files[].dropped_lines`, `files[].new_removals` | Counts of lines the PR no longer adds, and of base lines it newly removes |

## Findings

The stock orchestrator accepts only findings from a persona, and only with a
`category` from the closed enum in the stock result schema. A persona's
`categories:` frontmatter lists the ones it may use. The dashboard skills'
own category names are mapped to stock ones inside each persona file.

## Side files

The stock result has no place for a check status, the product-ask section,
risk and confidence, the change summary, or what the challenger removed. A persona that produces
one of those writes it as a JSON file under
`/sandbox/workspace/output/odh/`. The runner copies that directory to the
host with the result, and `../scripts/post-review.sh` reads it when it
renders the sticky comment and computes the verdict.

Rules for every side file:

- One file per persona, named `<persona name>.json`, written once with the
  Write tool. This is the only file a persona writes, with one exception:
  `test-impact-review` also extracts the PR image tarball into a temporary
  directory outside the output directory.
- The stock orchestrator never reads it. What the persona returns to the
  orchestrator is still only a findings array (empty for the personas that
  report through a side file).
- Side files are not schema-validated or retried by the runner. The host
  treats a missing or malformed file as that persona not reporting, and still
  posts a review.
- Content is model output derived from untrusted PR text. The host escapes
  it like any other finding text.

| File | Shape | Host use |
| --- | --- | --- |
| `challenger.json` | `{"as_raised": [finding], "adjudicated": [finding + "challenger_action" + "challenger_reason" + optional "merged_into"]}` | Producers table, challenger audit, Justified section |
| `rating.json` | `{"risk": {"level", "why"}, "confidence": {"level", "why"}, "change_summary": string}` | Signal table, verdict policy, change summary |
| `product-ask-review.json` | `{"product_ask": {...}}` | Product ask section |
| `test-impact-review.json` | `{"checks": [{"id": "test-impact-automation"\|"test-impact-efficiency"\|"test-impact-evidence"\|"test-impact-visual", "status", "summary", "details"}]}` | Checks table (one row per aspect) and verdict policy |
| `pr-description-review.json` | `{"checks": [{"id": "pr-description-problem"\|"pr-description-solution"\|"pr-description-evidence", "status", "summary", "details"}]}` | Checks table (one row per aspect) and verdict policy |

Field details:

- `finding` is the stock finding object: `severity`, `category`, `file`,
  optional `line`, `description`, optional `remediation`, `actionable`, and
  `dimension` (the persona that raised it).
- `challenger_action` is one of `kept`, `downgraded`, `merged`, `removed`,
  `justified`. `justified` exists only in the side file: in the answer the
  challenger returns to the orchestrator, a justified finding is dropped like
  a removed one.
- `merged_into` is `{"category", "file", optional "line"}` and identifies
  the surviving finding. It is present only on an input that a merge
  absorbed; the survivor has `challenger_action` `merged` and no
  `merged_into`.
- `challenger.json` exists only when the challenger ran. The stock
  orchestrator skips it when there are no findings to adjudicate.
- `change_summary` is at most 500 characters and describes what the diff
  changes, written from the diff, not from the PR description. It is in
  `rating.json` because the rating persona runs on every review.
- `risk.level` is `low`, `medium`, `high` or `critical`; `confidence.level`
  is `low`, `medium` or `high`. Each `why` is one or two sentences.
- A check persona writes `checks[]`, one object per registry-declared
  sub-check id (`checks[]` in its `dimensions.json` row), and returns exactly
  one object per declared id. The host flattens them into one Checks-table
  row each, labelled from the registry; it drops an undeclared id and floors a
  declared id the persona omitted to `could-not-verify`. A single-check
  persona may still write one `{"check": {...}}` object, which is treated as a
  one-element array. Each object must carry its registry-declared `id`; any
  `label` it writes is ignored, because the host labels every row from the
  registry.
- `check.status` is `pass`, `fail`, `warning`, `not-applicable` or
  `could-not-verify`.
- `check.summary` is the scannable verdict; `check.details` is an optional
  list of short supporting paragraphs, rendered after `summary` with a blank
  line between. A pass is a short summary with no detail lines, except one
  limitation line for an extra artifact offered beside accepted proof that does
  not show the change — a `Could not verify image evidence: <detail>` line when
  it could not be inspected, or a brief note when it was unrelated; a
  `not-applicable` row likewise adds only that line to its one reason. Other
  detail lines carry only the gap and remedy of a `warning` or `fail`.
- `product_ask` keeps the shape the `product-ask-review` skill defines
  (`status`, `aligned`, `mismatched`, `justified_in_description`,
  `needs_human`, `issues`).

## Host-side findings

CodeRabbit runs on the host, in `pre-review.sh`, because its credential must
stay out of the sandbox. Its findings still go through the review like any
reviewer's:

1. `pre-review.sh` writes them, each with a `ref` (`coderabbit-<position>`),
   to `.run/host-findings.json`, which the harness stages at
   `/sandbox/workspace/odh-review/host-findings.json`.
2. The `host-findings` persona returns one finding per entry: the entry's
   text with the ref at the start of the description, its severity and
   `actionable`, and the reviewer category that best fits it. It judges
   nothing else.
3. The orchestrator and the challenger treat them as findings. One that
   repeats a reviewer's finding is merged into it, a false positive is
   removed, a `## Justifications` claim can justify one, and a severity can
   be lowered.
4. `post-review.sh` turns each surviving one back into CodeRabbit's own
   finding by its ref: the adapter's exact text, file, line and severity,
   under the `CodeRabbit` label. It keeps the relay's category when that is a
   reviewer category, and takes a lower severity only when the challenger
   recorded a downgrade. A finding merged with a reviewer's keeps the
   reviewer's text and names both producers.

Nothing is lost when a step fails. An adapter finding that no finding and no
challenger decision stands for is shown as CodeRabbit reported it, under
the `coderabbit` category. That covers a relay that did not run, an entry it
dropped or garbled, and a finding the agent filtered out. The one exception
is a reviewer finding at the same file and line, which is taken to be the
orchestrator's merge of the two.

Findings only CodeRabbit produced are left out of the prior-findings marker,
so each run reports and adjudicates them afresh.
