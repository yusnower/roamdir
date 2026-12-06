#!/usr/bin/env bash
# Create a read-only RoamDir fixture workspace covering the Git topology matrix.
#
# Usage: bash scripts/create-fixtures.sh /tmp/dirdeck-fixtures
#
# The script deletes the target directory and two siblings before recreating
# them, so it insists on an explicit absolute path and refuses anything that
# could plausibly be a home directory or an ancestor of the current one.
set -euo pipefail

BASE="${1:-/tmp/dirdeck-fixtures}"

if [[ "$BASE" != /* ]]; then
  echo "Refusing to use a relative path: $BASE" >&2
  echo "Pass an absolute path, for example: bash scripts/create-fixtures.sh /tmp/dirdeck-fixtures" >&2
  exit 1
fi

# Resolve the parent to a canonical path so the checks below compare real
# paths. The leaf may not exist yet, so only the parent is resolved.
parent="$(dirname "$BASE")"
leaf="$(basename "$BASE")"
if [[ -z "$leaf" || "$leaf" == "." || "$leaf" == "/" ]]; then
  echo "Refusing to use '$BASE' as the fixture root." >&2
  exit 1
fi
if [[ ! -d "$parent" ]]; then
  echo "Refusing to use '$BASE': the parent directory '$parent' does not exist." >&2
  exit 1
fi
parent="$(cd "$parent" && pwd -P)"
BASE="${parent%/}/${leaf}"

# The fixture root must be at least three segments deep, so "/" and "/tmp"
# can never be passed by accident.
segments="$(awk -F/ '{print NF - 1}' <<<"$BASE")"
if [[ "$segments" -lt 3 ]]; then
  echo "Refusing to use '$BASE' as the fixture root: it is too close to the filesystem root." >&2
  exit 1
fi

cwd="$(pwd -P)"
if [[ "$cwd" == "$BASE"/* ]]; then
  echo "Refusing to use '$BASE': it contains the current directory ($cwd)." >&2
  exit 1
fi
if [[ -n "${HOME:-}" && "$BASE" == "$HOME" ]]; then
  echo "Refusing to use '$BASE': it is the home directory." >&2
  exit 1
fi

EXTERNAL="${BASE}-external"
OTHER_CLONE="${BASE}-other-clone"

echo ">>> Recreating fixture at $BASE (and $EXTERNAL)"
rm -rf -- "$BASE" "$EXTERNAL" "$OTHER_CLONE"
mkdir -p "$BASE"/{code,worktrees,remotes,deep/one/two,broken,bare,libs,nested}

init_repo() {
  mkdir -p "$1"
  git -C "$1" init -b main >/dev/null
  git -C "$1" config user.name "RoamDir Fixture"
  git -C "$1" config user.email "fixture@example.com"
}

commit_all() {
  git -C "$1" add . >/dev/null
  git -C "$1" commit -m "$2" >/dev/null
}

# Remote + main repository.
git init --bare -b main "$BASE/remotes/backend.git" >/dev/null
init_repo "$BASE/code/backend"
printf '# Backend\n' > "$BASE/code/backend/README.md"
commit_all "$BASE/code/backend" "Initial backend commit"
git -C "$BASE/code/backend" remote add origin "$BASE/remotes/backend.git"
git -C "$BASE/code/backend" push -u origin main >/dev/null 2>&1

# Linked worktrees: normal, locked, detached, prunable.
git -C "$BASE/code/backend" worktree add -b task/a "$BASE/worktrees/task-a" >/dev/null 2>&1
git -C "$BASE/code/backend" worktree add -b task/b "$BASE/worktrees/task-b" >/dev/null 2>&1
git -C "$BASE/code/backend" worktree add --detach "$BASE/worktrees/task-detached" HEAD >/dev/null 2>&1
git -C "$BASE/code/backend" worktree add -b task/deleted "$BASE/worktrees/task-deleted" >/dev/null 2>&1
rm -rf -- "$BASE/worktrees/task-deleted"
git -C "$BASE/code/backend" worktree lock "$BASE/worktrees/task-b" --reason "fixture locked worktree"

# Dirty worktree.
printf 'uncommitted\n' >> "$BASE/worktrees/task-a/README.md"
printf 'untracked\n' > "$BASE/worktrees/task-a/notes.txt"

# Submodule.
init_repo "$BASE/libs/lib"
printf 'library\n' > "$BASE/libs/lib/lib.txt"
commit_all "$BASE/libs/lib" "Library initial commit"
git -C "$BASE/code/backend" -c protocol.file.allow=always \
  submodule add "$BASE/libs/lib" vendor/lib >/dev/null 2>&1
commit_all "$BASE/code/backend" "Add vendor library submodule"
git -C "$BASE/code/backend" push origin main >/dev/null 2>&1

# Ahead of upstream.
printf 'ahead\n' > "$BASE/code/backend/ahead.txt"
commit_all "$BASE/code/backend" "Local commit ahead of upstream"

# Behind upstream (commit from another clone). The clone lives in a sibling of
# the fixture root so it never shows up in the scanned tree, and it is removed
# again once it has pushed.
git clone -q "$BASE/remotes/backend.git" "$OTHER_CLONE"
(
  cd "$OTHER_CLONE"
  git config user.name "RoamDir Fixture"
  git config user.email "fixture@example.com"
  git -c protocol.file.allow=always submodule update --init >/dev/null 2>&1 || true
  printf 'remote\n' > remote.txt
  commit_all . "Commit from another clone"
  git push origin main >/dev/null 2>&1
)
rm -rf -- "$OTHER_CLONE"
git -C "$BASE/code/backend" fetch origin >/dev/null 2>&1

# Bare repository with a linked worktree.
git init --bare -b main "$BASE/bare/backend.git" >/dev/null
git -C "$BASE/code/backend" push "$BASE/bare/backend.git" main >/dev/null 2>&1
git -C "$BASE/bare/backend.git" worktree add "$BASE/worktrees/from-bare" main >/dev/null 2>&1

# External main repository with a worktree inside the fixture root.
init_repo "$EXTERNAL/mainrepo"
printf 'external main\n' > "$EXTERNAL/mainrepo/README.md"
commit_all "$EXTERNAL/mainrepo" "External main repo initial commit"
git -C "$EXTERNAL/mainrepo" worktree add "$BASE/worktrees/external-wt" -b external/task >/dev/null 2>&1

# Broken .git link.
mkdir -p "$BASE/broken/stale"
printf 'gitdir: /tmp/does-not-exist/.git/worktrees/stale\n' > "$BASE/broken/stale/.git"

# Nested independent repos.
init_repo "$BASE/nested/outer"
printf 'outer\n' > "$BASE/nested/outer/outer.txt"
commit_all "$BASE/nested/outer" "Outer repo"
init_repo "$BASE/nested/outer/inner"
printf 'inner\n' > "$BASE/nested/outer/inner/inner.txt"
commit_all "$BASE/nested/outer/inner" "Inner repo"

# Deep repo.
init_repo "$BASE/deep/one/two/deeprepo"
printf 'deep\n' > "$BASE/deep/one/two/deeprepo/deep.txt"
commit_all "$BASE/deep/one/two/deeprepo" "Deep repo"

# Symlink and a plain folder.
ln -s "$EXTERNAL/mainrepo" "$BASE/symlink-repo"
mkdir -p "$BASE/docs/notes"
printf 'hello\n' > "$BASE/docs/notes/readme.txt"

# Git viewer demo: dirty state, branch, tag and a staged file on the main repo.
(
  cd "$BASE/code/backend"
  printf 'unstaged demo change\n' >> README.md
  printf 'untracked demo file\n' > scratch.txt
  printf 'staged demo file\n' > staged-demo.txt
  git add staged-demo.txt
  git branch feature/demo >/dev/null 2>&1
  git tag -a v0.1-demo -m "fixture tag" >/dev/null 2>&1
)

echo ">>> Fixture ready: $BASE"
echo
git -C "$BASE/code/backend" worktree list --porcelain
echo
echo "Add this root in RoamDir:"
echo "  $BASE"
