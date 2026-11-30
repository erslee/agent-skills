#!/usr/bin/env bash
# List a repo's rule documents: the Markdown files that say how code must be
# written there — conventions.md in any case, AGENTS.md, CLAUDE.md, CONTRIBUTING,
# ARCHITECTURE, style guides, ADR / decision records at any depth, editor and
# agent rule folders, and docs named like rules. Prints absolute paths, most
# general (shallowest) first. Then, after a "# related docs" line, every other
# Markdown file in a docs/ folder that governs the same scope: skim those and
# read the ones that cover the files at hand.
#
# usage: find_rules.sh <repo_dir> [file ...]
#   no files : every rule document in the repo
#   files    : only documents that govern those files — the repo root, root
#              docs/, rule folders, and every directory on the path from the
#              root down to each file (a module's docs/ or adr/ governs the module)
set -eu
repo="$(cd "${1:-.}" && pwd)"
[ "$#" -gt 0 ] && shift
cd "$repo"

prune=( -name node_modules -o -name .git -o -name dist -o -name build -o -name .next -o -name out
        -o -name vendor -o -name coverage -o -name .turbo -o -name target -o -name .venv -o -name __pycache__ )
names=( -iname 'conventions.md' -o -iname 'AGENTS.md' -o -iname 'CLAUDE.md' -o -iname 'CLAUDE.local.md'
        -o -iname 'GEMINI.md' -o -iname 'CONTRIBUTING*.md' -o -iname 'ARCHITECTURE*.md' -o -iname 'STYLEGUIDE*.md'
        -o -iname 'STYLE_GUIDE*.md' -o -iname 'CODING_GUIDELINES*.md' -o -iname 'GUIDELINES*.md'
        -o -iname 'CODE_STYLE*.md' -o -iname 'RULES*.md' -o -iname 'copilot-instructions.md' -o -name '.cursorrules' )

tmp="$(mktemp)"
trap 'rm -f "$tmp" "$tmp.docs"' EXIT

{
  find . \( "${prune[@]}" \) -prune -o -type f \( "${names[@]}" \) -print
  find . \( "${prune[@]}" \) -prune -o -type f \( -name '*.md' -o -name '*.mdc' \) \
    \( -path '*/.cursor/rules/*' -o -path '*/.claude/rules/*' -o -path '*/.github/instructions/*' \
       -o -path '*/adr/*' -o -path '*/adrs/*' -o -path '*/decisions/*' \) -print
  find . \( "${prune[@]}" \) -prune -o -type f -name '*.md' \( -path '*/docs/*' -o -path '*/doc/*' \) \
    \( -iname '*convention*' -o -iname '*guideline*' -o -iname '*style*' -o -iname '*standard*' \
       -o -iname '*architecture*' -o -iname '*structure*' -o -iname '*rules*' -o -iname '*patterns*' \) -print
} | sed 's|^\./||' \
  | grep -Eiv '(^|/)(agents|prompts)/(.*/)?[^/]*(guideline|rules|style|standard)[^/]*\.md$' \
  | sort -u > "$tmp" || true

find . \( "${prune[@]}" \) -prune -o -type f -name '*.md' \( -path '*/docs/*' -o -path '*/doc/*' \) -print \
  | sed 's|^\./||' | sort -u | comm -23 - "$tmp" > "$tmp.docs"

files=( "$@" )

governs() {
  local d
  d="$(dirname "$1")"
  case "$d" in
    .|docs|docs/*|doc|doc/*|adr|adr/*|adrs|adrs/*|decisions|decisions/*|.cursor/*|.claude/*|.github/*) return 0 ;;
    */docs|*/docs/*|*/doc|*/doc/*) d="${d%/doc*}" ;;
    */adr|*/adr/*|*/adrs|*/adrs/*) d="${d%/adr*}" ;;
    */decisions|*/decisions/*) d="${d%/decisions*}" ;;
    */.cursor/rules*|*/.claude/rules*) d="${d%/.c*}" ;;
  esac
  local f
  for f in "${files[@]}"; do
    f="${f#"$repo"/}"; f="${f#./}"
    case "$f/" in "$d"/*) return 0 ;; esac
  done
  return 1
}

emit() {
  while IFS= read -r doc; do
    [ -n "$doc" ] || continue
    if [ "${#files[@]}" -eq 0 ] || governs "$doc"; then
      printf '%s\t%s\n' "$(printf '%s' "$doc" | tr -cd '/' | wc -c | tr -d ' ')" "$repo/$doc"
    fi
  done < "$1" | sort -n -k1,1 -s | cut -f2-
}

emit "$tmp"
related="$(emit "$tmp.docs")"
if [ -n "$related" ]; then
  echo "# related docs (skim; read those that cover your files)"
  printf '%s\n' "$related"
fi
