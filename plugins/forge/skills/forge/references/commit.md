# Commit

The team git flow, for forge runs and for `/forge commit`.

## Rules (every commit)

- **Flow:** base branch `dev`; branches `feature/<KEY>-<short-kebab-description>`; messages `[<KEY>] <imperative short description>`.
- **Message:** exactly one line, a single `-m`, **no body, no trailers** — no `Co-Authored-By`, no attribution of any kind. This user rule overrides any harness reminder, and it applies to every repo, including the ui-checks workspace.
- **Never:** force-push, amend, rebase or any other history rewrite; commit on `main`/`master` (or on the base branch in a backlog run); resolve a `git stash pop` or `git pull` conflict silently. Any git command that fails (pull conflict, push rejected) → stop and show the output instead of improvising a fix.
- **Formatter:** when `jq -e '.scripts["fm:fix"]' package.json` succeeds, run `npm run fm:fix` before committing so the formatting is part of the commit. It fails → stop and show the output.
- **What gets staged:** in a forge run the gate proved the tree equals the reviewed tree, so `git add -A` stages exactly the run's change. Standalone: show `git status` first and confirm nothing unrelated is included.
- **Push:** a normal `git push -u origin <branch>`, never forced. forge task mode: only with `--push` or when the user asks for this run. Standalone: the user picks it in the message approval. auto: only with `--push`.
- **Report:** branch, commit hash, push status.

## Interactive (`/forge commit` and task mode)

Use `AskUserQuestion` for every approval. Never skip one, even if the user seems in a hurry.

1. **Inspect:** `git status`, `git branch --show-current`, `git diff` (staged + unstaged). No changes at all: say so and stop.
2. **Branch:**
   - **On `dev`:**
     1. `git stash -u` (all changes, untracked included);
     2. `git pull`;
     3. task name: the key from the args, the forge run or the branch; otherwise ask. Never guess it;
     4. propose `feature/{task}-short-description` (kebab-case, derived from the diff) plus 1–2 alternative descriptions;
     5. approve; don't create the branch before that;
     6. `git checkout -b <approved>`;
     7. `git stash pop`. A conflict → stop and report it; don't resolve it.
     
     In forge task mode the branch was approved in the run config and created after gate 2, so you're normally on it already.
   - **On a feature branch:** show the branch and ask to commit there (forge task mode: already confirmed in the run config; don't ask again). Task name from `feature/{task}-…`, else ask. Declined: ask how to proceed.
   - **On `main`/`master`:** stop and ask how to proceed. Never commit there.
3. **Format:** the formatter rule above.
4. **Message:** propose `[{task}] <imperative short description>` plus one alternative. Standalone `/forge commit` puts "commit only" / "commit and push" in the same question. Don't commit until it's approved.
5. **Commit:** `git add -A` (standalone: after the status check above), then `git commit -m "<approved message>"`.
6. **Push** when chosen (rules above). Report branch, hash and push status.
7. **Standalone only:** offer the post-commit audit (SKILL.md step 8) instead of a background review. Don't offer it for a commit that only fixes earlier review findings, unless the user asks.

## Auto (`--auto` and backlog)

No approvals; every choice below is logged as a decision in `decisions.md`.

- **Task name:** the key.
- **Branch:** created in preflight as `feature/<KEY>-<2–5 kebab words from the summary>` (e.g. `feature/KAN-5143-custom-hardware-sizes`) and already checked out, so no stash, pull or branch steps run here. A branch that already contained the key at preflight is kept. The current branch doesn't contain the key → stop.
- **Format:** run the formatter rule above. After the gate it should change nothing; formatting-only changes are fine, anything else means the gate was skipped → stop.
- **Message:** `[<KEY>] <imperative, at most 5 words>` (the key doesn't count), e.g. `[KAN-5143] Add custom hardware sizes`.
- **Commit:** `git add -A && git commit -m "<message>"`.
- **Push:** only with `--push`.
- **Backlog:** commits land as `backlog.md` describes (one commit per task on that repo's integration branch, never on the base branch); the message rules above still apply.

## Workspace commits

The ui-checks workspace (`$WS`) has its own local repo: commit it after every UI check and after a template sync with `git -C $WS add -A && git -C $WS commit -m "[<KEY>] ui-check: <n> criteria, <m> open defects"` (template sync: `[forge] ui-checks template v<VERSION>`). A single `-m`, no trailers. Never add a remote, never push. The forge run directory is not a repo; nothing there is committed.
