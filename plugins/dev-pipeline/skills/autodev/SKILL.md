---
name: autodev
description: Long-running, never-stopping development loop over a prioritized task file (an Obsidian note or any Markdown list). It reads the tasks, adds its own self-found tasks (failing tests, lint/type debt, TODOs) with a priority, then repeats forever. Each wave takes as many file-independent tasks as the machine can handle and runs them in parallel git worktrees through dev-pipeline in automatic mode, making its own decisions. It merges the wave and verifies it once (checks → /simplify → /code-review → fixes, up to 5 cycles per task), then lands one commit per task on an integration branch. Works across several repos: each task is matched to its repo(s), every repo has its own branch and verification, and cross-repo tasks land atomically. A task that still fails is parked with a question in the file while the others keep going. Status, decisions and questions are written back into the task file, and when nothing is runnable it waits for file changes. Use whenever the user says "autodev", hands over a task list / backlog / notebook to work through, asks to "keep working on these tasks", "run overnight", "work through the backlog without stopping", or wants many coding tasks done unattended in parallel. Not for a single task (use dev-pipeline) or a single Jira ticket end to end (use auto-mode).
argument-hint: "<path/to/tasks.md> [--root ~/dev/mts] [--repo <dir>] [--base dev] [--push] [--max-parallel N] [--review-level high]"
disable-model-invocation: false
---

# autodev — work through a task file, forever

You are the **orchestrator** in the main session. The user has handed over a pool of tasks and wants them done without being asked. Make the decisions yourself, write them down, and **keep the loop running**. A task that can't be finished is parked with a question, and the run goes on to the next one. The run ends only when the user says stop.

```
 preflight ─► sync task file ◄──────────────────────────────┐
                 │                                          │
                 ▼                                          │
          pick wave (priority order, file-disjoint, ≤ capacity)
                 │ empty? ─► wait for file change / 20 min ─┘
                 ▼
   ┌─ worktree T1: dev-pipeline --auto ─┐
   ├─ worktree T2: dev-pipeline --auto ─┤  parallel, background agents
   └─ worktree T3: dev-pipeline --auto ─┘
                 ▼
     merge into the wave worktree (uncommitted)
                 ▼
     checks ─► /simplify ─► checks ─► /code-review ─► fix ─┐
                 ▲                                         │ ≤5 cycles per task
                 └─────────────────────────────────────────┘ still failing ─► PARK task, drop it from the wave
                 ▼ gate passes
     one commit per task ─► fast-forward the integration branch ─► back to sync
```

Why it's built this way:
- **State lives in files, not in the conversation.** A run this long will be compacted, and summaries lose the rules. So the run state goes in `state.json` and the user-facing state goes in the task file.
- **Parallel work happens in worktrees.** Each task gets its own copy of the repo, so agents never edit each other's files.
- **Verification is batched per wave**, as the user asked, and it only counts when a script confirms it: an unchanged tree hash and checks compared against the baseline, never your own say-so.

## Arguments

- `<tasks file>`: required. Any Markdown: an Obsidian note, a backlog.md, a checklist.
- `--root <dir>`: where the candidate repos live. Default: `~/dev/mts` when it exists, otherwise the parent folder of the current repo. Tasks can span several repos (see "Repos").
- `--repo <dir>`: pin every task to this one repo and skip repo resolution.
- `--base <branch>`: the branch to start from in every repo. Default per repo: `dev`, or `main` when there is no `dev`.
- `--push`: push each repo's integration branch after a landed wave. **Default: no push.**
- `--max-parallel N`: a hard ceiling on top of the adaptive capacity. Default 4.
- `--review-level`: the `/code-review` level. Default `high`. Use `max`/`ultra` only when the user passed it explicitly.

## Files

```
<tasks file>                         the user's file. Status, decisions and questions are written back here
~/dev/mts/autodev/<run-id>/          run-id = <tasks-file-stem>-<YYYYMMDD-HHMM>
  state.json      machine state: repos, tasks, statuses, cycles, worktrees, failing sets, trees (see below)
  decisions.md    full decision log, DEC-1, DEC-2, … (the task file only gets one-liners)
  timeline.md     one line per stage change: time · wave · repo · stage · result
  baseline/<repo>.md   per repo: typecheck/lint/test results on its base branch
  patches/<repo>/<T>.patch
  wt/<repo>/wave/      that repo's integration worktree (where the wave is assembled and verified)
  wt/<repo>/<T>/       a task's worktree in that repo
```

The worktrees live in the run folder, outside every repo, so they never show up in anyone's `git status`.

`state.json` sketch. Rewrite it at every stage change, **before** you start the next action:

```json
{
  "runId": "sprint-20261127-0930", "tasksFile": "/abs/tasks.md", "root": "/Users/me/dev/mts", "push": false,
  "capacity": 3, "wave": 4, "stage": "verify", "status": "RUNNING",
  "lastSelfScan": "2026-11-27T10:40", "rejectedSelfFound": ["mts-next:todo:src/x.ts:41"],
  "repos": {
    "mts-next": { "path": "/abs/mts-next", "base": "dev", "integration": "feature/autodev-20261127",
                  "wave": "/abs/…/wt/mts-next/wave", "checks": {"ts": "npm run ts", "lint": "…", "test": "…"},
                  "rules": ["/abs/mts-next/CLAUDE.md", "/abs/mts-next/conventions.md"],
                  "stage": "verify", "reviewedTree": null }
  },
  "tasks": {
    "T3": { "title": "…", "fingerprint": "first 80 chars of the task text", "priority": 1,
            "source": "user|self", "status": "QUEUED|RUNNING|VERIFYING|DONE|PARKED|BLOCKED|CANCELLED",
            "repos": ["mts-next", "mts-api"], "repoWhy": "names the /orders endpoint (mts-api) and its page (mts-next)",
            "footprint": {"mts-next": ["src/orders/**"], "mts-api": ["src/routes/orders.ts"]},
            "dependsOn": [], "branch": "autodev/<run>/T3",
            "worktrees": {"mts-next": "/abs/…/wt/mts-next/T3", "mts-api": "/abs/…/wt/mts-api/T3"},
            "cycles": 2, "failing": [["F1","F4"],["F4"]], "commits": {}, "question": null }
  }
}
```

**After a context compaction**, or any time you're unsure which rules apply: re-read this skill, `state.json` and the last entries of `decisions.md` **before** the next action. A summary doesn't carry these rules.

**Resume:** if `state.json` exists for the same tasks file and its status isn't `STOPPED`, continue from it. Keep the worktrees, reset nothing, and re-sync the file first.

## Repos

A run can span several repos. Each task resolves to **one or more** repos; the first rule that settles it wins:
1. `--repo` was given: every task goes there.
2. The task names a repo or a path explicitly (`mts-api:`, `[mts-next]`, a path under `--root`, a repo link).
3. A heading the task sits under names a repo, or the file's frontmatter maps sections to repos (`repos: {Backend: mts-api}`).
4. Inference: the repos under `--root` (directories with `.git`; skip archived and vendored ones) are the candidates. Grep them for the task's identifiers: routes, component names, tables, error messages, file names. The repo where they live wins. When the task clearly needs both sides (e.g. "add a field to the orders API and show it on the page"), it gets both.
5. Still unclear: park it with a question listing the candidate repos and your pick.

Record `repos` and `repoWhy` for every task, and show the repo in its callout title (`autodev · T3 · mts-api · RUNNING`). A wrong guess is cheap to fix: the user edits the task, and the next sync re-resolves it.

**Per repo**, set up lazily the first time a task needs that repo, and only for repos that have tasks:
- its own base branch;
- its integration branch `feature/autodev-<YYYYMMDD>` and wave worktree;
- its baseline and check commands;
- its rules files (`CLAUDE.md`, `AGENTS.md`, `conventions.md`).

Each repo is verified and lands **independently**, so a failing batch in one repo never holds up another.

**A cross-repo task** gets a worktree and a branch in each of its repos, and one agent that works across them. It lands **atomically**: either every repo's part passes the gate in the same wave and lands with the same commit message, or none of it lands. A cross-repo task waits until each of its repos has a wave ready, and it is the one case where repos land together.

## The task file (any format)

### Reading it

Each heading, checkbox item or top-level list item that describes work is a task. Its nested text belongs to it. Ignore prose that isn't a task (notes, links, a "Done" archive section).

**Priority**, first match wins:
1. An explicit marker: `P0`–`P3`, `[high|medium|low]`, `priority:: 1` (Dataview), the Obsidian Tasks emojis 🔺 ⏫ 🔼 🔽 ⏬, or `!!!`/`!!`/`!`.
2. The section it's under ("Urgent", "Next", "Later").
3. Its position in the file: earlier means higher.

Give every task an id (`T1`, `T2`, …) in `state.json`, matched to its text by `fingerprint`. The user will edit the file during the run. Re-match by fingerprint and by similarity, and treat a task that disappeared, was struck through, or was marked cancelled as `CANCELLED`.

**Dependencies:** "after T3", "depends on …", "needs X first", or an obvious one (the task uses something another task creates). A task never starts before the tasks it depends on are `DONE`.

### Writing to it — you are the only writer, the user edits concurrently

- **Never rewrite the whole file, and never touch the user's own text.** Edit with exact-string `Edit` calls, re-reading the file right before every write. Obsidian may have saved a change a second ago, and a full rewrite would silently drop it.
- Under each task, keep **one** autodev callout. Create it the first time and update it in place after that. It renders in Obsidian and reads fine as plain Markdown:

  ```markdown
  > [!info] autodev · T3 · mts-next · RUNNING · P1 · wave 4 · cycle 2/5
  > - Decided: store sizes on the hardware item, not the layout (matches `HardwareItem.dimensions`) — DEC-12
  > - Decided: reuse `SizeInput` instead of a new component — DEC-13
  ```

  The callout type follows the status: `info` QUEUED/RUNNING/VERIFYING, `success` DONE (add the commit hash), `question` PARKED, `warning` BLOCKED, `failure` CANCELLED by an error.
- For a checkbox task, also tick `- [x]` when it's DONE. Don't change the checkbox for any other status.
- **Parked question format.** The user answers inside the file:

  ```markdown
  > [!question] autodev · T5 · PARKED · P2 · needs your decision
  > **Question:** the task says "archive old orders" — delete them, or move them to `orders_archive`? Deleting can't be undone.
  > **Options:** (a) move to orders_archive — my pick, reversible · (b) hard delete after 90 days
  > **Tried:** 5 cycles; the last failure was … (only when it was parked for failing)
  > **Answer:** 
  ```

  Text after `**Answer:**`, an edit to the task text, or a new note right under it all count as the answer. Then: status QUEUED, cycles reset to 0, and the answer logged as a decision quoting the user.
- Keep a run summary callout at the **top** of the file and update it after every wave:

  ```markdown
  > [!abstract] autodev run sprint-20261127-0930 · wave 4 · RUNNING
  > done 7 · running 3 · queued 4 · parked 1 (T5 needs an answer) · log ~/dev/mts/autodev/sprint-20261127-0930/
  > branches: mts-next feature/autodev-20261127 · mts-api feature/autodev-20261127
  ```

- Self-found tasks go in a section at the end of the file, `## autodev — found tasks`, written as `- [ ] [P2] <title> (self-found: <why>)`. From then on they're ordinary tasks.

## Decisions — decide, record, move on

The user wants decisions made, not questions. For every choice dev-pipeline or a reviewer would have put to the user:
1. Pick what you'd recommend: the reading closest to the task text, backed by the code, the docs and the existing patterns.
2. Write a `DEC-n` entry in `decisions.md` with the question, the choice, the alternatives with why they were rejected, the evidence (`file:line`), and how to undo it. Add a one-line `Decided:` bullet to the task's callout.
3. Continue.

**Park with a question only** when you truly can't decide:
- the possible readings lead to clearly different user-visible results, and nothing in the repo favours one;
- the step is irreversible or destructive (deleting data or features, a migration on real data, anything involving money or security policy);
- it needs something only the user has: credentials, access, an external account, a product decision named as theirs in the task;
- the task contradicts another task or the repo rules (`AGENTS.md`/`CLAUDE.md`/`conventions.md` putting a path off limits).

Parking stops **only that task** and the tasks that depend on it (those become `BLOCKED`). Nothing else waits.

## Preflight (once per run; the only place the run may stop before starting)

1. **Task file:** read and parse it, and resolve each task's repos (see "Repos"). Print the parsed queue (id · priority · repo(s) · title · dependencies) in chat. Don't ask for approval; the user can correct the file at any time.
2. **Each repo with tasks** (repos added later get the same setup at the sync that first needs them):
   1. `git fetch`, and find its base branch. **Never touch the user's own checkout**: no checkout, no stash, no commits there. All work happens in worktrees, so the user's uncommitted work is safe.
   2. **Integration branch and wave worktree:** `git -C <repo> worktree add <run>/wt/<repo>/wave -b feature/autodev-<YYYYMMDD> origin/<base>` (or the local `<base>` when there's no remote). If the branch already exists from an earlier run, add a suffix.
   3. **Dependencies and baseline:** install dependencies in the wave worktree with the repo's lockfile command. Then run typecheck, lint and tests there and save each command, its exit code and its failures to `baseline/<repo>.md`. A failure listed there is pre-existing: it never blocks a task, and it is good material for self-found work. Later, "checks pass" means **no failure that isn't in that repo's baseline**.
   4. **Conventions:** find the repo's rules, as in dev-pipeline 0.5 (`CLAUDE.md`, `AGENTS.md`, every `conventions.md`, lint/type configs). Every task agent and reviewer working in that repo gets the paths.

   Independent repos can be set up in parallel, as background Bash tasks for the installs and baselines.
3. **Capacity:** see "Adaptive parallelism".
4. **Keep the Mac awake:** run `caffeinate -ims` as a background task, as dev-pipeline describes. Stop it only when the run is stopped. Restart it if it dies.
5. **Set up:** create the run folder and `state.json` (stage `sync`, status `RUNNING`), write the top summary callout, and post `autodev <run-id>: starting — N tasks in K repos, capacity C`.
6. **Self-found scan** (next section), then enter the loop.

## Self-found work

Scan at preflight, and again when the loop goes idle, but at most once every 2 hours and only once something has landed since the last scan. Scan only the repos the run already works in, never every repo under `--root`. Each found task belongs to the repo it was found in.

What to look for, cheapest first:
- baseline failures (tests, typecheck, lint);
- type holes (`any`, `@ts-ignore`, unchecked casts) in recently changed code;
- `TODO`/`FIXME` with a clear, local fix;
- obvious missing tests for code the run just landed.

Skip anything vague, anything stylistic, and anything that would change product behaviour on its own.

- **Priority**, set by you, with the reason in the task line:
  - a failing test, a type error, or anything with security impact sits **level with the user's top open priority** (broken checks slow every other task down);
  - lint/type debt in code the user's tasks touch: one level below;
  - TODO/cleanup: the lowest priority.
- **Limits:** at most 5 open self-found tasks at a time, deduplicated against the file. If the user deletes a self-found task, add its key to `rejectedSelfFound` and never propose it again.
- After that they are scheduled, run and verified exactly like the user's tasks, alongside them.

## The loop (never ends on its own)

### 1. Sync
Re-read the task file and pick up:
- new tasks;
- edited tasks (a running task's edited text joins its next fix pass as an extra requirement);
- cancelled tasks (stop that agent with `TaskStop` and drop the task from the wave);
- answers to parked questions;
- reordered priorities.

Update `state.json`.

### 2. Pick a wave — adaptive parallelism

**Footprint.** For each runnable task (QUEUED, dependencies DONE), estimate the files and areas it will touch **in each of its repos**. Use a quick look yourself (a grep or two). Spawn `Explore` only when there are many tasks to scope, and then one agent for all of them. Store the footprint as globs per repo. Footprints in different repos never overlap, so tasks in different repos can always run side by side.

**Capacity.** Re-check it each wave:
- start at `min(--max-parallel, max(1, floor(cores / 3)))` (`sysctl -n hw.ncpu`);
- lower it by 1 when the 1-minute load average is above the core count, or when `memory_pressure` reports warn/critical;
- lower it to 2 when tasks need heavy per-worktree setup (a large `node_modules` install, a Docker build).

Log the number in `timeline.md`.

**Selection.** Walk the runnable tasks in priority order and take each task whose footprint doesn't overlap any task already taken, until capacity is reached. The top-priority runnable task is always taken. An overlapping task waits for the next wave; it doesn't get dropped.

**Empty wave** (nothing runnable: everything is DONE, PARKED or BLOCKED):
1. Update the summary callout.
2. Run the self-found scan if it's due.
3. If that still finds nothing, start `scripts/wait_for_change.sh <tasks file> 1200` as a **background** Bash task and end your turn. Its exit re-invokes you, either because the file changed or after 20 minutes; then go to 1.

Don't poll in a foreground loop. A message from the user also wakes you.

### 3. Implement — background agents in worktrees

For each task in the wave, in the same turn:
1. For each of its repos: `git -C <repo> worktree add <run>/wt/<repo>/<T> -b autodev/<run>/<T> <that repo's integration branch>`, then install dependencies there.
2. Spawn a `general-purpose` agent with `run_in_background: true`, named `autodev-<T>`, with the prompt below. A cross-repo task gets one agent covering all its worktrees, so the two sides agree on the contract.

```
You are implementing one task for an unattended autodev run. Work ONLY in these worktrees:
<repo name → abs worktree path, one per line>. For a single repo, cd there first.
For several: build the side others depend on first (usually the API), then the rest against it.
Run each repo's own checks in that repo.
Invoke the `dev-pipeline` skill (Skill tool) with args: --auto autodev <run-id>/<T>: <task title>
Follow it in automatic mode. Wherever it would ask the user, apply the headless rules in
<abs path to this SKILL.md>, section "Headless rules for dev-pipeline". Don't ask anyone; decide.

Task (verbatim from the user's file, including any answers to earlier questions):
<task text>
Acceptance: <what "done" means, from the task text; add the obvious implied checks>
Expected footprint: <globs per repo> — leaving it is fine when the task needs it; say so in the report.
Repo rules — read before writing code: <per repo: CLAUDE.md / AGENTS.md / conventions.md paths>
Checks: <per repo: typecheck / lint / test commands>. Pre-existing failures are in <per repo: baseline/<repo>.md>; ignore those.
If the task turns out to belong to a different repo than the ones listed, stop and report NEEDS_DECISION with the repo you think is right.
<on retries: "Earlier attempt failed: <findings / failing checks>. Fix these first.">

Do NOT commit, push, merge, open a browser, or touch any path outside the worktree.
If the Agent tool isn't available to you, do the work inline.
End with this exact block:
STATUS: IMPLEMENTED | NEEDS_DECISION
FILES: <changed/new/deleted files>
CHECKS: <command → pass/fail, failures not in baseline>
DECISIONS: <one line each: question → choice (why)>
QUESTION: <only for NEEDS_DECISION: the question, options, your pick>
```

While the agents run, stay responsive: answer user messages and keep syncing the file. Don't do an agent's work yourself, and don't poll it. Wait for its notification.

**When an agent returns:**
1. Copy its decisions into `decisions.md` and the callout.
2. Check its claim yourself: read the diff in its worktree and run the checks against the baseline.
3. Then route it:
   - **`IMPLEMENTED` and the checks pass:** the task is ready for the wave.
   - **Checks fail:** `SendMessage` the same agent with the failures (that counts as a cycle). If it's gone, spawn a fresh agent in the same worktree with the "earlier attempt failed" line.
   - **`NEEDS_DECISION`:** decide it yourself if the parking rules allow, and send the answer back. Otherwise park the task.

**A silent agent:** after 20 minutes with no report and no visible progress (no file changes in its worktree), `SendMessage` it once. After 5 more minutes, stop it and spawn a fresh one with the same prompt; its files are still in the worktree. If that one stalls too, park the task (`agent stalled`).

The wave moves on once every task in it is ready or parked. **Don't hold finished tasks hostage to a slow one:** if one task is still running more than 30 minutes after all the others are ready, verify the ready ones now. The slow task joins the next wave.

### 4. Assemble the wave (uncommitted, in each repo's wave worktree)

Steps 4–6 run **per repo**: each repo that has ready tasks assembles, verifies and lands its own batch. Run the repos in parallel where you can; spawn their review and fix agents in the same turn. Only the cross-repo atomic landing rule ties repos together.

Each wave worktree is on its repo's integration branch with a clean tree. Apply each ready task's changes for that repo, in priority order:

```bash
P=~/dev/mts/autodev/<run>/patches/<repo>/<T>.patch; mkdir -p "$(dirname "$P")"
git -C <T worktree in repo> add -A && git -C <T worktree in repo> diff --cached --binary <integration> > "$P"
git -C <repo wave worktree> apply --3way "$P"
```

Footprints are disjoint, so this normally applies cleanly.

**A conflict:**
- If it's mechanical (lockfile, imports, an index/barrel file), resolve it and log the decision.
- If it isn't, undo that task's part (`git checkout -- <its files>` and remove the files it created), send it back to QUEUED with its worktree rebased on the new integration branch after landing (+1 cycle), and continue without it.

Record which files belong to which task. Every changed file in the wave must map to exactly one task, or to `wave-glue`.

### 5. Verify the wave — once for the whole batch, per repo

Run in each repo's wave worktree, in this order:
1. **Checks:** typecheck, lint and tests compared with `baseline/<repo>.md`. A failure goes to the task that owns the file (see the fix rules below).
2. **/simplify:** invoke the `simplify` skill on the wave's uncommitted diff. Run the repo formatter afterwards (e.g. `npm run fm:fix` when it exists). Re-run the checks. If a simplification breaks something you can't fix quickly, revert just that hunk and log it.
3. **/code-review:** invoke the `code-review` skill via the Skill tool with args `<review-level>` (default `high`). It reviews the current uncommitted diff, which is exactly the wave. If the Skill tool refuses it (some installs make it user-only), fall back to a `code-reviewer` agent with `effort` set to the same level, scoped to `git diff` in the wave worktree. Give it the repo rule paths, each task's text and its file list, so it can check task fit as well as correctness. Log the fallback once per run.
4. **Check every finding** before acting on it: open the cited `file:line`. A finding that's plainly wrong is dismissed and logged with the reason. Non-blocking or stylistic findings are logged, not fixed.
5. **Fix:** map each blocking finding to the task that owns the file (findings on `wave-glue` files go to the highest-priority task involved).
   - Spawn one `principal-developer` agent per affected task, all in the same turn. They work **in the wave worktree**: their files are disjoint, so parallel edits are safe. Each gets its findings, its task text, the repo rule paths and the checks. A finding on one side of a cross-repo task that changes the contract (an API shape, for example) needs the other repo's wave fixed in the same round, by the same agent.
   - Each fix round counts as **one cycle for every task it touches**.
6. **Re-verify:** checks again, then `/code-review` again on the whole wave diff (with the earlier findings listed, so the reviewer confirms they're fixed). Repeat from 4 until no blocking finding is left.
7. When the review is clean, store `scripts/tree_snapshot.sh <wave worktree>` as that repo's `reviewedTree`.

**Cycle limit: 5 per task**, counted across implementation retries, conflicts and review fixes.

**Stall rule:** for each task, keep the set of its failing ids (finding titles, failing tests) in every cycle. If a cycle ends with the same set as the one before, or with a set already seen two cycles earlier (A → B → A), the loop isn't converging. Park the task now instead of spending the rest of its cycles.

**Parking a task during verification:**
1. Remove its files from the wave (`git checkout -- <files>`, and delete the files it created; they're still on its task branch). For a cross-repo task, do this in **every** repo it touches.
2. Write its question callout, including what failed last and what was tried.
3. Re-run step 5 on what's left. Removing code changes the tree, so the review has to see the result.

### 6. Gate, then land

Each gate item is a fresh command result:
1. `scripts/tree_snapshot.sh <wave worktree>` equals that repo's `reviewedTree`. If anything changed after the review, go back to 5.6.
2. The checks were run on this exact tree and show no failure outside that repo's baseline.
3. Every file in the diff maps to a task that's still in the wave, or to `wave-glue`.
4. Each cross-repo task in this wave passed the gate in **all** its repos. If one side can't pass, pull the task out of every repo (as when parking) and re-verify before landing the rest.

If the gate can't pass, that repo's wave doesn't land: go back to 5 within the cycle limits.

**Land:**
1. Commit once per task, in priority order: `git add <that task's files>` then `git commit -m "[<id>] <imperative, ≤5 words>"`. `<id>` is the task's Jira key when its text contains one, otherwise its `T` id.
2. Commit any `wave-glue` files as `[autodev] wave <n> glue`.
3. Push only with `--push` (a normal push, never forced).

Then for each landed task:
- status DONE in `state.json` and in its callout (with the commit hash per repo);
- tick its checkbox;
- remove its worktree and task branch in each repo (`git -C <repo> worktree remove`, `git -C <repo> branch -D autodev/<run>/<T>`).

These are branches the run created; deleting them is fine. Keep the worktrees and branches of PARKED tasks.

Finally, update the summary callout, post a one-line wave report in chat, and **go back to 1. Sync**.

```
autodev wave 4: mts-next landed T3 T9 · mts-api landed T7 · parked T5 (question in file) · next: T2 T11 · capacity 3
```

## Notifications

When a task is parked, send one push notification (`PushNotification`; load it with `ToolSearch` first, and skip it if it isn't available): `autodev: T5 needs your decision — <one line>`. Send it once per park, not every wave. When the loop goes idle with parked tasks still waiting, send one reminder after 4 idle hours, and none after that.

## User messages mid-run

A message from the user is an instruction, not an interruption: do it, log it as a decision quoting them, and carry on from the current stage.
- **"stop" / "pause":** stop the agents and `caffeinate`, set the status to `STOPPED`, and leave the worktrees and the state in place for a resume. Report where everything is.
- **New tasks given in chat:** add them to the file, and they get picked up at the next sync.

## Headless rules for dev-pipeline

When a task agent runs `dev-pipeline --auto autodev …`, these rules replace each point where it would ask:

| dev-pipeline asks at | autodev does instead |
|---|---|
| 0.5 conventions conflict | The more specific rule (nearest to the file) wins; log it. |
| 1.5 solution proposal | Pick the approach you'd recommend; report it in DECISIONS. |
| 2.5 task plan | Approve it as planned. |
| 2.6 run mode | Automatic. |
| 2.7.1 run config | Claude for every role (`principal-developer` / inline; `code-reviewer`), effort `high`. Per-task review is risk-scaled as in 2.7.2. **Skip dev-pipeline's whole-diff review**, because autodev's wave review replaces it. UI check: no. Commit: no. |
| A file outside the approved list | Allowed when the task needs it; list it in FILES. A path the repo rules put off limits is never touched → `NEEDS_DECISION`. |
| The 3-cycle fix limit | Fix up to 3 times inside the agent, then report the remaining failures in CHECKS. autodev counts the cycles. |
| 3.0 Codex question | Not asked; Claude implements. |
| 4 browser verification | Never, in this run. |
| 6 commit / 7 code review | Skipped; autodev lands and reviews. |
| An ambiguous requirement | The most reasonable reading backed by the code; log it. `NEEDS_DECISION` only under the parking rules above. |

## Never automated

These end the current action. The task is parked with a question, and the run continues:
- force-push, amend, rebase or any other rewrite of a pushed branch (the integration branch only ever gets new commits);
- committing to `main`/`master`/`<base>`;
- touching the user's own checkout or their uncommitted work;
- deleting the user's text in the task file;
- deleting files the run didn't create;
- editing paths the repo rules put off limits;
- pushing without `--push`;
- posting to Jira, Slack or any other external service;
- running migrations against a non-local database.

## Reporting

Post one line in chat per stage change and one wave report per wave. Don't paste agent transcripts; the file and the logs hold the details.

When the user asks for status, answer from `state.json`, not from memory: done/running/queued/parked counts, what each running task is on, and the parked questions verbatim.
