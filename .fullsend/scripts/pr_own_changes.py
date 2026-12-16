#!/usr/bin/env python3
"""The PR's own changes since the previous review, for re-review scoping.

The stock orchestrator's "changed since prior review" is the compare of the
previously reviewed head with this head. After the base branch is merged into
the PR, that compare holds every file the merge brought in, so the reviewers
that scope a re-review to it see code the PR never touched as new.

This script compares the PR's own patch at the two heads instead:

    base...prior_head   the PR's changes as the previous review saw them
    base...head         the PR's changes now

Both are GitHub compare responses against the PR's current base, so each is
the PR's diff from its merge base. A file is in the result when its added or
removed lines differ between the two (or it entered or left the PR). Lines
only the base branch changed do not appear in either patch, and hunk headers
and context lines are ignored, so a merge that moves the PR's hunks does not
mark them changed. For each file, `new_lines` lists the head line numbers of
added lines that were not added at the previous head.

The result carries only paths, line numbers and counts; no PR text. When a
compare is missing, malformed or possibly capped (300 files), nothing is
written and the reviewers fall back to the stock list.

Usage:
  pr_own_changes.py --prior-compare F --head-compare F \
      --prior-head SHA --head SHA --base SHA --out F
  pr_own_changes.py --self-test
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from collections import Counter
from pathlib import Path

SHA_RE = re.compile(r"^[0-9a-f]{40}([0-9a-f]{24})?$")
HUNK_RE = re.compile(r"^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@")
# Same shape the stock compare filter accepts: printable ASCII, relative, no
# dot segments, no doubled or trailing slash, no backslash or angle brackets.
UNSAFE_PATH_RE = re.compile(r"(^/|/$|//|(^|/)\.\.?(/|$)|[\\\r\n<>])")
# GitHub documents a 300-file cap on compare responses.
FILE_CAP = 300


class CompareError(ValueError):
    pass


def safe_path(value: object) -> bool:
    return (
        isinstance(value, str)
        and 0 < len(value) <= 4096
        and all(" " <= ch <= "~" for ch in value)
        and not UNSAFE_PATH_RE.search(value)
    )


def parse_patch(patch: str) -> tuple[list[tuple[int, str]], list[str]]:
    """Added lines with their head line numbers, and removed lines."""
    added: list[tuple[int, str]] = []
    removed: list[str] = []
    new_line = None
    for raw in patch.split("\n"):
        match = HUNK_RE.match(raw)
        if match:
            new_line = int(match.group(1))
            continue
        if new_line is None or raw.startswith("\\"):
            continue
        if raw.startswith("+"):
            added.append((new_line, raw[1:]))
            new_line += 1
        elif raw.startswith("-"):
            removed.append(raw[1:])
        else:
            new_line += 1
    return added, removed


def load_files(compare: object) -> dict[str, dict]:
    if not isinstance(compare, dict) or not isinstance(compare.get("files"), list):
        raise CompareError("compare response has no files array")
    files = compare["files"]
    if len(files) >= FILE_CAP:
        raise CompareError(f"compare lists {len(files)} files; it may be capped")
    by_name: dict[str, dict] = {}
    for entry in files:
        if not isinstance(entry, dict):
            raise CompareError("compare file entry is not an object")
        name = entry.get("filename")
        previous = entry.get("previous_filename")
        if not safe_path(name) or (previous is not None and not safe_path(previous)):
            raise CompareError("compare lists an unsafe path")
        patch = entry.get("patch")
        by_name[name] = {
            "status": entry.get("status"),
            "previous": previous,
            "patch": patch if isinstance(patch, str) and patch else None,
            "blob": entry.get("sha") if isinstance(entry.get("sha"), str) else None,
        }
    return by_name


def own_changes(prior_compare: object, head_compare: object) -> list[dict]:
    prior = load_files(prior_compare)
    head = load_files(head_compare)
    changed: list[dict] = []
    for name in sorted(set(prior) | set(head)):
        before = prior.get(name)
        after = head.get(name)
        if after is None:
            changed.append({"file": name, "reason": "left-pr"})
            continue
        entry: dict = {"file": name}
        if after["previous"]:
            entry["previous_file"] = after["previous"]
        if before is None:
            entry["reason"] = "entered-pr"
        elif before["patch"] is None or after["patch"] is None:
            # Binary, collapsed or too large: GitHub gave no patch. The file
            # is unchanged only when the PR leaves it the same blob as before.
            if before["patch"] is None and after["patch"] is None \
                    and before["blob"] and before["blob"] == after["blob"] \
                    and before["status"] == after["status"] \
                    and before["previous"] == after["previous"]:
                continue
            entry["reason"] = "patch-unavailable"
            changed.append(entry)
            continue
        elif after["patch"] is None:
            entry["reason"] = "patch-unavailable"
            changed.append(entry)
            continue
        head_added, head_removed = parse_patch(after["patch"])
        if before is not None:
            prior_added, prior_removed = parse_patch(before["patch"])
            if [text for _, text in head_added] == [text for _, text in prior_added] \
                    and head_removed == prior_removed \
                    and before["previous"] == after["previous"]:
                continue
            entry["reason"] = "patch-changed"
            remaining = Counter(text for _, text in prior_added)
        else:
            remaining = Counter()
        new_lines = []
        for line, text in head_added:
            if remaining[text] > 0:
                remaining[text] -= 1
            else:
                new_lines.append(line)
        entry["new_lines"] = new_lines
        if before is not None:
            entry["dropped_lines"] = sum(remaining.values())
            entry["new_removals"] = sum(
                (Counter(head_removed) - Counter(prior_removed)).values())
        changed.append(entry)
    return changed


def build(prior_compare: object, head_compare: object,
          prior_head: str, head: str, base: str) -> dict:
    for label, sha in (("prior head", prior_head), ("head", head), ("base", base)):
        if not SHA_RE.match(sha):
            raise CompareError(f"{label} is not a commit SHA")
    return {
        "version": 1,
        "prior_head": prior_head,
        "head": head,
        "base": base,
        "files": own_changes(prior_compare, head_compare),
    }


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--prior-compare", type=Path)
    parser.add_argument("--head-compare", type=Path)
    parser.add_argument("--prior-head")
    parser.add_argument("--head")
    parser.add_argument("--base")
    parser.add_argument("--out", type=Path)
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args(argv)
    if args.self_test:
        return self_test()
    missing = [name for name in ("prior_compare", "head_compare", "prior_head", "head", "base", "out")
               if getattr(args, name) is None]
    if missing:
        parser.error("missing " + ", ".join("--" + m.replace("_", "-") for m in missing))
    try:
        result = build(
            json.loads(args.prior_compare.read_text()),
            json.loads(args.head_compare.read_text()),
            args.prior_head, args.head, args.base)
    except (OSError, ValueError) as error:
        print(f"PR own changes not computed: {error}", file=sys.stderr)
        return 1
    tmp = args.out.with_suffix(args.out.suffix + ".tmp")
    tmp.write_text(json.dumps(result, separators=(",", ":")) + "\n")
    tmp.replace(args.out)
    print(f"PR own changes since {args.prior_head[:12]}: {len(result['files'])} file(s)")
    return 0


# ---------------------------------------------------------------------------
# Self-test: a recorded re-review after the base branch was merged into the PR.
# ---------------------------------------------------------------------------

def self_test() -> int:
    fixture_dir = Path(__file__).resolve().parent / "tests" / "fixtures" / "pr-own-changes"
    failures = 0

    def check(label: str, ok: bool) -> None:
        nonlocal failures
        print(("PASS " if ok else "FAIL ") + label)
        failures += 0 if ok else 1

    prior = json.loads((fixture_dir / "base-to-prior-head.json").read_text())
    head = json.loads((fixture_dir / "base-to-head.json").read_text())
    expected = json.loads((fixture_dir / "expected.json").read_text())
    shas = ("a" * 40, "b" * 40, "c" * 40)
    result = build(prior, head, *shas)
    check("recorded main-merge re-review: only the PR's own edits since the last review",
          result["files"] == expected["files"])
    check("result carries the reviewed head it was computed from", result["prior_head"] == shas[0])

    # A merge that only moves the PR's hunks changes nothing the PR wrote.
    same = build(prior, prior, *shas)
    check("identical PR patches give no files", same["files"] == [])

    for label, bad in (
        ("a possibly capped compare is refused", {"files": [{"filename": f"f{i}"} for i in range(FILE_CAP)]}),
        ("a compare without files is refused", {"status": "ahead"}),
        ("an unsafe path is refused", {"files": [{"filename": "../etc/passwd", "patch": "@@ -0,0 +1 @@\n+x"}]}),
    ):
        try:
            build(prior, bad, *shas)
            check(label, False)
        except CompareError:
            check(label, True)
    try:
        build(prior, head, "not-a-sha", shas[1], shas[2])
        check("an invalid prior head is refused", False)
    except CompareError:
        check("an invalid prior head is refused", True)

    added, removed = parse_patch("@@ -10,3 +12,4 @@ ctx\n a\n-b\n+c\n+d\n e\n\\ No newline at end of file")
    check("hunk parsing numbers added lines from the head side",
          added == [(13, "c"), (14, "d")] and removed == ["b"])

    if failures:
        print(f"{failures} pr_own_changes self-test(s) failed")
        return 1
    print("All pr_own_changes self-tests passed")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
