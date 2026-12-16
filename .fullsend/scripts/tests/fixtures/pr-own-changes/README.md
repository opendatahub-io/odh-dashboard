# Recorded re-review after a base-branch merge

`pr_own_changes.py --self-test` reads these. They are trimmed GitHub compare
responses for one PR at two heads, both against the PR's current base:

- `base-to-prior-head.json`: the head the previous review evaluated.
- `base-to-head.json`: the head after `main` was merged into the PR and one
  more commit was pushed.

What happened between the two heads:

| File | Change | Expected |
| --- | --- | --- |
| `frontend/src/pages/Foo.tsx` | `main` added lines above the PR's hunk and changed its context line | not listed: the PR's own lines are the same |
| `frontend/src/pages/Bar.tsx` | the push changed one PR line and added one | listed, `new_lines` 24 and 25 |
| `frontend/src/new.ts` | the push added the file | listed, every line new |
| `frontend/src/old.ts` | the push reverted the PR's change | listed as having left the PR |
| `assets/logo.png` | binary, same blob at both heads | not listed |
| `docs/guide.md` | changed only by `main` | in neither compare, so never listed |

`expected.json` is the `files` array the script must produce.
