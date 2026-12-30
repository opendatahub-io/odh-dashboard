#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
source "$SCRIPT_DIR/package-subtree-common.sh"

fixture=$(mktemp -d)
trap 'rm -rf "$fixture"' EXIT
git init -q -b main "$fixture"
cd "$fixture"
git config user.name 'Subtree Test'
git config user.email 'subtree-test@example.com'
git config core.hooksPath /dev/null
git config commit.gpgsign false
git config tag.gpgsign false

printf 'fork\n' > history.txt
printf 'history.txt diff=normalized\n' > .gitattributes
git add history.txt .gitattributes
git commit -qm 'fork'
fork=$(git rev-parse HEAD)

git switch -qc side
printf 'side\n' > side.txt
git add side.txt
git commit -qm 'side change'
side=$(git rev-parse HEAD)

git switch -q main
printf 'already synced\n' >> history.txt
git add history.txt
git commit -qm 'mainline change'
baseline=$(git rev-parse HEAD)

git merge -q --no-ff --no-commit side
printf 'merge only\n' > resolution.txt
git add resolution.txt
git commit -qm 'merge side branch'
merge=$(git rev-parse HEAD)
printf 'new\n' >> history.txt
git add history.txt
git commit -qm 'new change'
target=$(git rev-parse HEAD)

initial=$(remaining_upstream_commits "$baseline" "$baseline" "$target")
remaining=$(remaining_upstream_commits "$baseline" "$merge" "$target")
next=$(git rev-parse HEAD)

if [ "$initial" != "$(printf '%s\n%s' "$merge" "$next")" ]; then
  echo 'Initial range did not include the side branch and following commit' >&2
  exit 1
fi
if [ "$remaining" != "$next" ]; then
  echo 'Restart replayed commits outside the original sync range' >&2
  exit 1
fi
if remaining_upstream_commits "$baseline" "$fork" "$target" >/dev/null 2>&1; then
  echo 'A checkpoint outside the sync range was accepted' >&2
  exit 1
fi

# Exercise the public command from a downstream workspace at the baseline.
(
  downstream="$fixture/downstream"
  git init -q -b main "$downstream"
  cd "$downstream"
  git config user.name 'Subtree Test'
  git config user.email 'subtree-test@example.com'
  git config core.hooksPath /dev/null
  git config commit.gpgsign false
  git config tag.gpgsign false
  mkdir -p scripts pkg/content
  printf '%s\n' 'console.log(JSON.stringify([{name:"fixture",path:"pkg"}]))' > scripts/query-workspace-packages.js
  jq -n --arg repo "$fixture" --arg commit "$baseline" \
    '{subtree: {repo: $repo, commit: $commit, target: "content"}}' > pkg/package.json
  git -C "$fixture" archive "$baseline" | tar -x -C pkg/content
  git add .
  git commit -qm 'downstream baseline'

  # A legacy conflict can belong to a side commit rather than the next merge.
  git -C "$fixture" show "$side:side.txt" > pkg/content/side.txt
  git add pkg/content/side.txt
  original_head=$(git rev-parse HEAD)
  staged_tree=$(git write-tree)
  if output=$(bash "$SCRIPT_DIR/package-subtree.sh" --package=fixture --continue 2>&1); then
    echo 'Accepted a legacy resolution without a pinned target' >&2
    exit 1
  fi
  [[ "$output" == *'run --continue with the version'* ]]
  [ "$(git rev-parse HEAD)" = "$original_head" ]
  [ "$(git write-tree)" = "$staged_tree" ]
  git restore --source=HEAD --staged --worktree -- pkg/content/side.txt

  # The sync clones upstream, so use a fixture-local global config for that clone.
  export GIT_CONFIG_GLOBAL="$downstream/.git/test.gitconfig"
  git config --global color.ui always
  git config --global diff.noprefix true
  # This driver hides every change to history.txt in a display diff.
  git config --global diff.normalized.textconv true
  bash "$SCRIPT_DIR/package-subtree.sh" --package=fixture
  [ "$(git rev-parse HEAD:pkg/content)" = "$(git -C "$fixture" rev-parse "$target^{tree}")" ]
  [ "$(jq -r .subtree.commit pkg/package.json)" = "$target" ]
  synced=$(git rev-parse HEAD)
  bash "$SCRIPT_DIR/package-subtree.sh" --package=fixture
  [ "$(git rev-parse HEAD)" = "$synced" ]
)

PACKAGE_JSON="$fixture/package.json"
printf '{"subtree":{"commit":"%s"}}\n' "$baseline" > "$PACKAGE_JSON"
SYNC_BASE_COMMIT="$baseline"
SYNC_TARGET_COMMIT="$target"
pin_upstream_sync_target "$baseline" "$target"
update_package_json_commit "$side"
if [ "$(jq -r '.subtree.commit' "$PACKAGE_JSON")" != "$side" ] ||
   [ "$(jq -r '.subtree.syncBase' "$PACKAGE_JSON")" != "$baseline" ] ||
   [ "$(jq -r '.subtree.syncTarget' "$PACKAGE_JSON")" != "$target" ]; then
  echo 'The original sync range was not preserved in package tracking' >&2
  exit 1
fi

# An older side branch can become reachable while conflict resolution is
# paused. Its commit then sorts before the checkpoint in the expanded range.
advanced_fixture="$fixture/advanced"
git init -q -b main "$advanced_fixture"
cd "$advanced_fixture"
git config user.name 'Subtree Test'
git config user.email 'subtree-test@example.com'
git config core.hooksPath /dev/null
git config commit.gpgsign false
git config tag.gpgsign false

printf 'base\n' > base.txt
git add base.txt
GIT_AUTHOR_DATE=2020-01-01T00:00:00Z GIT_COMMITTER_DATE=2020-01-01T00:00:00Z git commit -qm 'base'
advanced_base=$(git rev-parse HEAD)

git switch -qc older_side
printf 'older\n' > older.txt
git add older.txt
GIT_AUTHOR_DATE=2020-01-02T00:00:00Z GIT_COMMITTER_DATE=2020-01-02T00:00:00Z git commit -qm 'older side'

git switch -q main
printf 'main\n' > main.txt
git add main.txt
GIT_AUTHOR_DATE=2020-01-04T00:00:00Z GIT_COMMITTER_DATE=2020-01-04T00:00:00Z git commit -qm 'main change'

git switch -qc first_side "$advanced_base"
printf 'first\n' > first.txt
git add first.txt
GIT_AUTHOR_DATE=2020-01-05T00:00:00Z GIT_COMMITTER_DATE=2020-01-05T00:00:00Z git commit -qm 'first side'

git switch -q main
GIT_AUTHOR_DATE=2020-01-06T00:00:00Z GIT_COMMITTER_DATE=2020-01-06T00:00:00Z git merge -q --no-ff first_side -m 'merge first side'
pinned_target=$(git rev-parse HEAD)

PACKAGE_JSON="$advanced_fixture/package.json"
printf '{"subtree":{"commit":"%s"}}\n' "$advanced_base" > "$PACKAGE_JSON"
SYNC_BASE_COMMIT="$advanced_base"
SYNC_TARGET_COMMIT="$pinned_target"
pin_upstream_sync_target "$advanced_base" "$pinned_target"
update_package_json_commit "$pinned_target"

GIT_AUTHOR_DATE=2020-01-07T00:00:00Z GIT_COMMITTER_DATE=2020-01-07T00:00:00Z git merge -q --no-ff older_side -m 'merge older side'
advanced_target=$(git rev-parse HEAD)
resolve_upstream_target_commit "$(jq -r '.subtree.syncTarget' "$PACKAGE_JSON")" ''
if [ "$TARGET_COMMIT" != "$pinned_target" ] ||
   [ -n "$(remaining_upstream_commits "$advanced_base" "$pinned_target" "$TARGET_COMMIT")" ]; then
  echo 'Resume did not stay on the original upstream target' >&2
  exit 1
fi
if [ "$(remaining_upstream_commits "$pinned_target" "$pinned_target" "$advanced_target")" != "$advanced_target" ]; then
  echo 'The later side commit was not left for the next sync' >&2
  exit 1
fi

if resolve_upstream_target_commit HEAD '' || remaining_upstream_commits HEAD HEAD "$advanced_target"; then
  echo 'Accepted a symbolic checkpoint' >&2
  exit 1
fi
echo 'Subtree progress regression test passed'
