# Backlog mode — work through a task file, forever

`forge backlog <tasks file>` (or a `.md` task list as the argument). The user has handed over a pool of tasks and wants them done without being asked. You make the decisions (`autonomy.md`), write them down, and **keep the loop running**. A task that can't be finished is parked with a question in the file, and the run goes on. The run ends only when the user says stop.

Independent tasks (the wave loop):

```
 preflight ─► sync task file ◄─────────────────────────────────────────┐
                 │                                                     │
          pick wave (priority, file-disjoint, ≤ capacity)              │
                 │ empty? ─► wait_for_change.sh (background) ──────────┤
                 ▼                                                     │
   per repo: worktree per task ─► engine [implement, checks] (WAVE)    │
                 ▼                                                     │
   assemble ready tasks into the repo's wave worktree (uncommitted)    │
                 ▼                                                     │
   engine [simplify, verify] on the wave ─ stuck findings ─► park owner│
                 ▼ READY                                               │
   gate ─► one commit per task on the integration branch ──────────────┘
```

Why: **state lives in files**, not in the conversation (a run this long gets compacted); **parallel work happens in worktrees**, so agents never edit each other's files; **verification is batched per wave** and only counts when a script confirms it.

## Ordered groups in one repo — the usual case

Most real backlogs are a plan with ordered groups in **one repo**, where each group builds on the one before or shares files with it (strings, one big screen). Waves and worktrees buy nothing there. Run each group in order, in the repo itself, on the feature branch:

```
developer (the whole group) ─► checks ─► reviewer ─FAIL─► fix ─► fresh delta re-review ─► gate ─► commit/merge ─► next group
```

- One `developer` per group (not one per task), with the hang guard on its test runs. Don't sit idle on background work the next step doesn't need: once group N is committed, start group N+1's developer while N's simulator install or a data reload still runs. Before N is committed, the next group may only research (read-only); it never edits the tree that N is reviewed and committed from.
- One `reviewer` per group, code and task-fit together (every criterion listed done/partial/missing). After fixes, a **fresh** reviewer on the delta, with the earlier findings listed: it still finds real bugs (3 in 17 re-reviews, retro 2026-12-11).
- The gate and commit rules below (§ 6) still apply; the project's own git policy (feature branch, merge, push) wins.
- Use the wave machinery below only when tasks are **independent** (different areas, file-disjoint) or span several repos.

## Arguments

- `<tasks file>`: required. Any Markdown: an Obsidian note, a backlog.md, a checklist.
- `--root <dir>`: where candidate repos live. Default `~/dev/mts` when it exists, else the parent of the current repo.
- `--repo <dir>`: pin every task to this repo; skip repo resolution.
- `--base <branch>`: start branch in every repo. Default per repo: `dev`, or `main` when there is no `dev`.
- `--push`: push each repo's integration branch after a landed wave. **Default: no push.**
- `--max-parallel N`: hard ceiling on the adaptive capacity. Default 4.
- `--review-level <level>`: turns on the engine's built-in `/code-review` lane at that level. Default `high`. `max`/`ultra` only when the user passed it.

## Files

```
<tasks file>                         the user's file: status, decisions and questions are written back here
$FORGE_HOME/backlog/<run-id>/        run-id = <tasks-file-stem>-<YYYYMMDD-HHMM>
  state.json          repos, tasks, statuses, cycles, worktrees, failing sets, trees, engine run ids
  decisions.md        full decision log (autonomy.md); the task file only gets one-liners
  timeline.md         time · wave · repo · stage · result
  baseline/<repo>.md  per repo: typecheck/lint/test results on its base branch
  patches/<repo>/<T>.patch
  wt/<repo>/wave/     the repo's integration worktree (where a wave is assembled and verified)
  wt/<repo>/<T>/      a task's worktree in that repo
```

Worktrees live in the run folder, outside every repo, so they never show up in anyone's `git status`. Rewrite `state.json` at every stage change, **before** the next action:

```json
{
  "runId": "sprint-20261127-0930", "tasksFile": "/abs/tasks.md", "root": "/abs/dev/mts", "push": false,
  "capacity": 3, "wave": 4, "stage": "verify", "status": "RUNNING", "lastSelfScan": "2026-11-27T10:40", "rejectedSelfFound": [],
  "repos": { "mts-next": { "path": "/abs/mts-next", "base": "dev", "integration": "feature/forge-20261127",
             "wave": "/abs/…/wt/mts-next/wave", "checks": { "typecheck": "npm run ts", "lint": "…", "test": "…", "format": "…" },
             "rules": ["/abs/mts-next/conventions.md", "…"], "reviewedTree": null, "engineRuns": [] } },
  "tasks": { "T3": { "title": "…", "fingerprint": "first 80 chars", "priority": 1, "source": "user|self",
             "status": "QUEUED|RUNNING|VERIFYING|DONE|PARKED|BLOCKED|CANCELLED", "repos": ["mts-next"], "repoWhy": "…",
             "footprint": { "mts-next": ["src/orders/**"] }, "dependsOn": [], "branch": "forge/<run>/T3",
             "worktrees": { "mts-next": "/abs/…/wt/mts-next/T3" }, "files": { "mts-next": [] },
             "cycles": 2, "failing": [["F1", "F4"], ["F4"]], "commits": {}, "question": null } }
}
```

**After a context compaction** or whenever unsure: re-read SKILL.md, this file, `autonomy.md`, `state.json` and the last entries of `decisions.md` before the next action. **Resume:** a `state.json` for the same tasks file whose status isn't `STOPPED` → continue from it; keep worktrees, reset nothing, re-sync the file first.

## Repos

Each task resolves to **one or more** repos; the first rule that settles it wins:
1. `--repo` was given.
2. The task names a repo or path explicitly (`mts-api:`, `[mts-next]`, a path under `--root`, a repo link).
3. A heading it sits under names a repo, or the frontmatter maps sections to repos (`repos: {Backend: mts-api}`).
4. Inference: candidates are the repos under `--root` (directories with `.git`, skipping archived/vendored ones). Grep them for the task's identifiers (routes, components, tables, error messages, file names). Where they live wins. A task that clearly needs both sides gets both.
5. Still unclear: park it with a question listing the candidates and your pick.

Record `repos` and `repoWhy`, and show the repo in the task's callout. A wrong guess is cheap: the user edits the task, the next sync re-resolves it. Each repo is set up lazily, verified and landed **independently**; only cross-repo tasks tie repos together.

## The task file

**Reading.** Each heading, checkbox or top-level list item that describes work is a task; its nested text belongs to it. Ignore prose that isn't a task (notes, links, a "Done" archive). **Priority**, first match wins: an explicit marker (`P0`–`P3`, `[high|medium|low]`, `priority:: 1`, the Obsidian Tasks emojis 🔺 ⏫ 🔼 🔽 ⏬, `!!!`/`!!`/`!`); the section it's under ("Urgent", "Next", "Later"); its position (earlier = higher). Ids `T1`, `T2`, … live in `state.json`, matched to the text by `fingerprint`; the user edits the file during the run, so re-match by fingerprint and similarity, and treat a task that disappeared, was struck through or marked cancelled as `CANCELLED`. **Dependencies:** "after T3", "depends on …", "needs X first", or an obvious one (it uses something another task creates). A task never starts before its dependencies are `DONE`.

**Writing — you are the only writer, the user edits concurrently.**
- Never rewrite the whole file and never touch the user's text. Use exact-string `Edit` calls, re-reading the file right before every write (Obsidian may have saved a second ago).
- One forge callout under each task, created once and updated in place. Type follows status: `info` QUEUED/RUNNING/VERIFYING, `success` DONE (with the commit hash per repo), `question` PARKED, `warning` BLOCKED, `failure` CANCELLED by an error.

  ```markdown
  > [!info] forge · T3 · mts-next · RUNNING · P1 · wave 4 · cycle 2/5
  > - Decided: store sizes on the hardware item, not the layout (matches `HardwareItem.dimensions`) — DEC-12
  ```
- For a checkbox task, tick `- [x]` when DONE; don't change it for any other status.
- **Parked question** — the user answers inside the file:

  ```markdown
  > [!question] forge · T5 · PARKED · P2 · needs your decision
  > **Question:** "archive old orders" — delete them, or move them to `orders_archive`? Deleting can't be undone.
  > **Options:** (a) move to orders_archive — my pick, reversible · (b) hard delete after 90 days
  > **Tried:** 5 cycles; the last failure was … (only when parked for failing)
  > **Answer:** 
  ```
  Text after `**Answer:**`, an edit to the task text, or a note right under it counts as the answer: status QUEUED, cycles reset to 0, answer logged as a decision quoting the user.
- A run summary callout at the **top**, updated after every wave:

  ```markdown
  > [!abstract] forge backlog sprint-20261127-0930 · wave 4 · RUNNING
  > done 7 · running 3 · queued 4 · parked 1 (T5 needs an answer) · log $FORGE_HOME/backlog/sprint-20261127-0930/
  > branches: mts-next feature/forge-20261127 · mts-api feature/forge-20261127
  ```
- Self-found tasks go in `## forge — found tasks` at the end: `- [ ] [P2] <title> (self-found: <why>)`. From then on they're ordinary tasks.

## Preflight (once per run; the only place the run may stop before starting)

1. **Task file:** parse it, resolve repos, print the queue (id · priority · repo(s) · title · dependencies). Don't ask for approval; the user can correct the file at any time.
2. **Each repo with tasks** (repos added later get the same setup when first needed; independent repos in parallel as background Bash):
   1. `git fetch`; find the base branch. **Never touch the user's checkout**: no checkout, stash or commit there.
   2. Integration branch and wave worktree: `git -C <repo> worktree add <run>/wt/<repo>/wave -b feature/forge-<YYYYMMDD> origin/<base>` (local `<base>` when there's no remote; suffix the branch if it exists).
   3. Install dependencies in the wave worktree with the lockfile command, run typecheck/lint/tests there, save `baseline/<repo>.md`. "Checks pass" later means **no failure outside that repo's baseline**. Baseline failures are good self-found work.
   4. Rule docs: `bash ${CLAUDE_SKILL_DIR}/scripts/find_rules.sh <repo>`, read them, and write the repo's Repo principles (SKILL.md step 0.3). Every engine call and agent for that repo gets the paths.
3. **Capacity:** start at `min(--max-parallel, max(1, floor(cores / 3)))` (`sysctl -n hw.ncpu`); −1 when the 1-minute load average exceeds the core count or `memory_pressure` reports warn/critical; cap at 2 when tasks need heavy per-worktree setup (large `node_modules`, Docker builds). Re-check every wave; log it in `timeline.md`.
4. **Keep the Mac awake:** `caffeinate -ims` in the background; restart it if it dies; stop it only when the run stops.
5. Create the run folder and `state.json`, write the summary callout, post `forge backlog <run-id>: starting — N tasks in K repos, capacity C`.
6. Self-found scan, then the loop.

## Self-found work

Scan at preflight and when the loop goes idle — at most once every 2 hours, only after something landed, only in repos the run already works in. Look for, cheapest first: baseline failures; type holes (`any`, `@ts-ignore`, unchecked casts) in recently changed code; `TODO`/`FIXME` with a clear local fix; missing tests for code the run just landed. Skip anything vague, stylistic, or that would change product behaviour on its own. **Priority:** failing tests, type errors and anything security-related sit level with the user's top open priority; lint/type debt in code the user's tasks touch one level below; TODO/cleanup lowest. At most 5 open self-found tasks, deduplicated against the file. A self-found task the user deletes goes into `rejectedSelfFound` and is never proposed again.

## The loop (never ends on its own)

### 1. Sync
Re-read the file: new tasks, edited tasks (a running task's edit joins its next fix pass as an extra requirement), cancelled tasks (`TaskStop` their work, drop them from the wave), answers to parked questions, reordered priorities. Update `state.json`.

### 2. Pick a wave
- **Footprint:** for each runnable task (QUEUED, dependencies DONE) estimate the files it will touch per repo, as globs. A grep or two yourself; one `Explore` agent for all tasks only when there are many. Footprints in different repos never overlap.
- **Selection:** walk runnable tasks in priority order and take each one whose footprint overlaps no task already taken, up to capacity. The top-priority runnable task is always taken. An overlapping task waits for the next wave.
- **Empty wave** (everything DONE, PARKED or BLOCKED): update the summary callout, run the self-found scan if due, and if still nothing, start `bash ${CLAUDE_SKILL_DIR}/scripts/wait_for_change.sh <tasks file> 1200` as a **background** Bash task and end your turn. Its exit (file changed, or 20 minutes) re-invokes you → go to 1. Never poll in a foreground loop; a user message also wakes you.

### 3. Implement — one engine call per repo
1. For each task and each of its repos: `git -C <repo> worktree add <run>/wt/<repo>/<T> -b forge/<run>/<T> <integration branch>`, then install dependencies there.
2. **Single-repo tasks:** one engine call per repo with `stages: ["implement", "checks"]`, `repo` = the repo's wave worktree path, `tasks` = that repo's wave tasks, each with `cwd` = its worktree, its text as `spec`, its footprint as `files`, **no `dependsOn`** (the wave only holds runnable tasks), `ui: null`, `checks` and `baseline` of that repo, `rules` of that repo, and on a retry the earlier failure in the task's `answer`. Run the repos' engine calls concurrently. The result has `status: "WAVE"` and per task in `tasks`: `READY` (implemented, checks clean, with its `tree`), `NEEDS_DECISION` (with the question), or a failure status with `reason`. This holds for a single task too: any task whose `cwd` differs from `repo` puts the engine in worktree mode.
3. **Cross-repo tasks:** spawn one `developer` agent directly (no `name`) with every worktree path, telling it to build the side others depend on first (usually the API), to run each repo's checks in that repo, and to report in the developer's output format. One agent keeps both sides of the contract in agreement.
4. **Route each task:**
   - `READY` → ready for assembly. Copy its decisions to `decisions.md` and its callout.
   - `NEEDS_DECISION` → decide it yourself unless a park rule applies (`autonomy.md`), then re-run it in the next wave with the answer; otherwise park it.
   - Failed / `STOPPED` → +1 cycle; re-queue it with the reason in `answer` for the next wave, or park it when it hits 5 cycles or the same failure set repeats (stall rule below).
5. Don't hold finished tasks hostage: the engine returns when every task in the call is done, so keep slow tasks in their own call when one task is far larger than the rest.

### 4. Assemble the wave (uncommitted, per repo)
The wave worktree is on the integration branch with a clean tree. Apply each ready task's changes, in priority order:

```bash
P=<run>/patches/<repo>/<T>.patch; mkdir -p "$(dirname "$P")"
git -C <task worktree> add -A && git -C <task worktree> diff --cached --binary <integration branch> > "$P"
git -C <repo wave worktree> apply --3way "$P"
```

A conflict that is mechanical (lockfile, imports, an index/barrel file) is resolved and logged. Any other conflict: undo that task's part (`git checkout -- <its files>`, remove files it created), send it back to QUEUED with its worktree rebased on the integration branch after landing (+1 cycle), continue without it. Record which files belong to which task: every changed file maps to exactly one task, or to `wave-glue`.

### 5. Verify the wave — one engine call per repo
`stages: ["simplify", "verify"]` (the engine runs checks before and after on its own), `repo` = the wave worktree, `tasks` = the wave's tasks **without `cwd`** and with their assembled files as `files` (so every finding is routed to the task that owns the file), `ui: null`, `config.taskFit` per run config, `config.builtinReview` = `--review-level` (that lane runs `/code-review` and drops itself if the Skill tool refuses), `rules`, `checks` and `baseline` of that repo. Run repos in parallel.
- `READY` → the gate (6).
- `STOPPED` with stuck or oscillating findings, or `NEEDS_DECISION` with reason `not converging` (never relaunched, autonomy.md) → map them to tasks via `result.owners` and `result.findings.open`, **park those tasks**: remove their files from the wave (`git checkout -- <files>`, delete files they created — they're still on their task branches; for a cross-repo task, in every repo), write the question callout with what failed last and what was tried, then re-run this verify call on what's left (removing code changes the tree; the review has to see it).
- Any other `NEEDS_DECISION` → decide or park the owning task, then re-run with `prior: result.prior`, the answer in `answers`, and `findings: result.findings.open`.

**Cycle limit: 5 per task**, counted across implementation retries, conflicts, and fix rounds that touched it. **Stall rule:** keep each task's failing set (finding titles, failing tests) per cycle in `state.json`; the same set as the cycle before, or a set seen two cycles earlier, parks the task now.

### 6. Gate, then land
Each item is a fresh command result in the wave worktree:
1. `bash ${CLAUDE_SKILL_DIR}/scripts/tree_snapshot.sh <wave worktree>` equals `result.tree` (store it as the repo's `reviewedTree`).
2. Typecheck, lint and tests ran on this exact tree with no failure outside that repo's baseline.
3. Every file in the diff maps to a task still in the wave, or to `wave-glue`.
4. Every cross-repo task in the wave passed in **all** its repos; if one side can't, pull the task out of every repo (as when parking) and re-verify before landing the rest.

A gate that can't pass → back to 5 within the cycle limits. **Land**, per repo:
1. One commit per task, in priority order: `git add <that task's files>` then `git commit -m "[<id>] <imperative, ≤5 words>"` — `<id>` is the Jira key in the task text, else its `T` id. One line, no trailers.
2. `wave-glue` files as `[forge] wave <n> glue`.
3. Push only with `--push` (a normal push, never forced).

Then for each landed task: DONE in `state.json` and in its callout (commit hash per repo), tick its checkbox, remove its worktree and branch in each repo (`git -C <repo> worktree remove …`, `git -C <repo> branch -D forge/<run>/<T>` — branches the run created). Keep the worktrees and branches of PARKED tasks. Update the summary callout, post the wave line, **go back to 1**:

```
forge wave 4: mts-next landed T3 T9 · mts-api landed T7 · parked T5 (question in file) · next: T2 T11 · capacity 3
```

## Notifications

When a task is parked, send one push notification (`PushNotification`, loaded via `ToolSearch`; skip if unavailable): `forge: T5 needs your decision — <one line>`. Once per park, not every wave. When the loop goes idle with parked tasks still waiting, one reminder after 4 idle hours, none after that.

## User messages mid-run

An instruction, not an interruption: do it, log it quoting the user, carry on from the current stage.
- **"stop" / "pause":** stop the engine runs and agents (`TaskStop`) and `caffeinate`, set status `STOPPED`, leave worktrees and state in place for a resume, report where everything is.
- **New tasks in chat:** add them to the file; the next sync picks them up.
- **"status":** answer from `state.json`, not memory: done/running/queued/parked counts, what each running task is on, parked questions verbatim.

Never-automated actions are listed in `autonomy.md`; in backlog mode they park the task and the run continues. Post one line per stage change and one wave report per wave; don't paste agent transcripts.
