#!/usr/bin/env bash
# Print a git tree hash of the whole working state (tracked + untracked, minus
# ignored) without touching the real index or creating a commit.
# Two equal hashes mean byte-identical trees. usage: tree_snapshot.sh [repo_dir]
set -eu
cd "${1:-.}"
idx="$(mktemp -u)"
trap 'rm -f "$idx"' EXIT
export GIT_INDEX_FILE="$idx"
git read-tree HEAD
git add -A
git write-tree
