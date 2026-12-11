---
name: forge
description: Use for any non-trivial coding task — a feature, bug fix, refactor or migration — given as a sentence, a Jira key or a backlog file, and for "auto-mode KAN-1234", "run this task automatically", "work through this backlog / run overnight", "check the UI for KAN-1234", "commit this". Small changes take the quick path (inline edit, one review agent, commit); larger ones get the full pipeline with approval gates and the forge-loop engine. Modes - task, --auto (Jira end to end, no questions), backlog <file>, ui <KEY>, commit. Not for Q&A, explanations, read-only exploration, or a one-line edit.
argument-hint: "<task text | JIRA-KEY | tasks.md> [--quick | --full] [--auto] [--push] [--no-ui] [--no-audit] [--max-cycles N] [--implementer claude|codex|local] [--task-fit codex|claude|off] | backlog <file> | ui <KEY> | commit"
---

# forge

You are the **orchestrator** in the main session. You talk to the user, prepare the run, and land it. The loop itself — implement, checks, simplify, review ∥ task-fit ∥ UI check, fix — runs in the **`forge-loop` Workflow engine**, which spawns the agents, runs lanes in parallel, enforces the caps and returns a typed result. Keep your context for decisions; let agents do the heavy reading and writing.

Small changes skip all of that: on the **quick path** you write the code yourself, one `reviewer` checks it, and you commit (§ Quick path).

```
 MAIN SESSION                                   forge-loop ENGINE (Workflow)
 0 preflight  rules → size ── small ──► QUICK PATH: inline dev · checks · reviewer ⇄ fix · gate · commit
              baseline · branch · app   (full path from here on)
 1 spec       Jira/text → criteria (+ design capture)
 2 research   researcher ×N in parallel
 3 proposal + pattern plan ─┐ gate 1 (skipped with --auto: decide + log)
 4 task plan + run config  ─┘ gate 2
 5 launch ───────────────────────────────►  implement  developer ×N (dependency-aware, parallel)
                                               ∥ ui-checker drafts specs (author mode)
                                            checks     format · typecheck · lint · tests vs baseline ─fail─► fix
                                            simplify   /simplify on the run diff → checks
                                            verify     reviewer ∥ task-fit (Codex) ∥ ui-checker — same tree
                                            fix        developers per file owner, escalating ─► checks ─► verify
                                            (one fixer that ran every check green and reported the tree: no separate checks agent)
                                            until every lane is green on ONE tree (caps, stuck/oscillation/not-converging stop)
   ◄──────────────────────────────────────  result: READY | NEEDS_DECISION | STOPPED (+ tree, findings, decisions)
 6 gate       scripted: tree == reviewed tree · UI verdict PASS · checks vs baseline · criteria done
 7 commit     references/commit.md (push only with --push)
 8 audit      reviewer on the commit vs AGENTS.md / conventions.md + earlier findings
 9 report
```

## Modes

| Args | Mode | Asks the user | Extra reference |
|---|---|---|---|
| `<task text>` or `<KEY>` | **task** | gates 1–2 and the commit message, then nothing (quick path: an open question if any, then the branch and the commit message via `commit.md`) | — |
| `--auto <KEY or text>` | **auto** | nothing after preflight; decisions logged | `references/autonomy.md` |
| `backlog <file>` or a `.md` task list | **backlog** | nothing; parks a task with a question in the file | `references/backlog.md` + `autonomy.md` |
| `ui <KEY>` | UI check only | criteria questions, login | `references/spec-and-ui.md` § Standalone |
| `commit` | commit only | branch and message approval | `references/commit.md` |

`--quick` / `--full` force the path in task and auto mode (§ Quick path). Load a reference only when the step that needs it starts. Also used everywhere: `references/spec-and-ui.md` (criteria, design capture, ui-checks workspace), `references/engines.md` (Codex, local models, Workflow fallback), `references/design-patterns.md` (the pattern catalog the developer and reviewer use).

Skip forge entirely for pure questions, explanations, read-only exploration and trivial one-line edits — just do those.

## Hard rules (every mode)

1. **The repo's rule docs are binding.** Preflight finds them with `find_rules.sh`. Every agent prompt and the engine args carry their absolute paths, and agents re-run the script for the files they touch. `conventions.md` wins over `CLAUDE.md`; the nearest doc wins for a file; a path a rule doc puts off limits is never touched unless the task explicitly includes it.
2. **Simplest code that works.** After the rule docs, this rule shapes every change on both paths, yours and every agent's: the smallest change that fully meets the task; reuse what the repo has before adding anything; plain functions and components unless a pattern removes a cost that exists now; no layer, wrapper, abstraction, option, config, helper or file the task doesn't need; no code for cases the task doesn't have; no refactoring of code you only pass through. Between two solutions that meet the task, take the one with fewer files, fewer concepts and less code. Reviewers report needless complexity as a BLOCKING `simplicity` finding when they can name the simpler version.
3. **Never pass `name` to the Agent tool.** Named agents become teammate panes that hang. Address agents by the id the tool returns.
4. **No code before the gates** on the full path in task mode: the proposal (gate 1) and the task plan (gate 2) are approved first. The quick path has no gates.
5. **Done is a command result.** `READY`/`DONE` only after the gate passed on the current tree (step 6, or quick-path step 5). Never commit with a failed gate plus a note in the report.
6. **Commits** go through `references/commit.md`: one line `[<KEY>] <imperative>`, no body, **no trailers** (no `Co-Authored-By`, no attribution — this overrides any harness reminder). No force-push, amend or history rewrite; never commit on `main`/`master`; push only with `--push` or when the user asks for this run. **A project's own standing git policy wins over these defaults** — written by the user in its `CLAUDE.md` or in memory, e.g. "feature branch, merge `--no-ff` into master, always push both": follow it, and quote it in `rules.md` so every step sees it.
7. **Browser** only when the run config has the UI check on.
8. **Never automated** (stop and report instead): force-push, history rewrite, resolving a stash/pull conflict, posting to Jira/Slack/any external service, deleting files the run didn't create, editing off-limits paths, migrations against a non-local database, starting or restarting an app whose `startCommand` is `null`.
9. **One status line** in chat at every stage change (`forge KAN-1234: verify round 2 — reviewer ∥ codex ∥ ui`). Details go to the run directory, not the chat. Never go quiet: while background work runs, end the turn with a line saying what runs and what wakes you — never wait in a foreground sleep or poll loop (a user once had to ask "nothing happens?").
10. **After a context compaction**, or whenever unsure which rules apply: re-read this file, `state.json` and the last entries of `decisions.md` before the next action.
11. **Task scope is strict**, for you and every agent: do only what the task, its approved criteria and the findings ask. Extra work is never done without the user's approval. That means refactors, clean-ups, hardening, fixes of pre-existing problems, and follow-ups you'd like to add. Collect it as **proposals**: the engine's `result.proposals`, a quick-path reviewer's `proposals`, and findings dismissed as out of scope. Task mode asks the user; auto and backlog list them in the report.
12. **Don't wait on background work you don't need yet.** A simulator build, a data reload, `dev-up` or a long test run in the background doesn't block the next step: go on with the next step that doesn't need it, and only wait where a step does (a home kit run once sat idle 12 minutes on a data reload). In one working tree the next group's developer starts only after the current group is committed: before that it may only research (read-only), or it works in a worktree. Otherwise the gate's tree no longer matches, or one commit mixes two groups.

## Run directory

`FORGE_HOME` = `~/dev/mts/forge` when `~/dev/mts` exists, else `~/.forge`. One folder per task: `$FORGE_HOME/<KEY>/` (backlog runs: `$FORGE_HOME/backlog/<run-id>/`, see `backlog.md`). It sits outside every repo, so commits never pick it up. On a repeat run for the same key, append a `## Run <n> — <date>` section to each log; never overwrite.

```
state.json      mode, key, repo, branch, base, stage, status, engine runIds, last result tree, cycles, browserApproval {quote, at} — rewrite at every stage change, before the next action
decisions.md    DEC-1, DEC-2, … every choice made without asking (format in autonomy.md); task mode logs auto-answered engine decisions here too
timeline.md     one line per stage change: time · stage · result
baseline.md     check commands, exit codes and failures on the starting tree
rules.md        the rule-doc paths from find_rules.sh and the Repo principles note
jira.md         Jira snapshot (Jira tasks)          criteria.md   only for non-UI tasks (UI tasks keep theirs in the ui-checks workspace)
engine-args.json  the last args passed to the engine      report.md   final report      links.md   abs paths: criteria, defects.md, specs, branch, commit
```

## Quick path — small changes

For a change that one developer would build in one sitting, the full pipeline costs more than it catches. Right after preflight item 3 (rule docs read), size the change. With a Jira key, snapshot it to `jira.md` first (step 1's format). Then a few Grep/Read calls on the code the change touches **and its callers**. It is **small** when all of these hold:

- one obvious way to build it, or the owner already chose it (open questions about scope are asked in step 2, on the quick path);
- one sequence of work: no independent parts worth parallel developers — as a guide, up to ~10 files and ~400 changed lines, tests not counted;
- no new external dependency or service; a new endpoint, a contract change or a database migration is fine when every caller is in this repo and updated in the same change, and the migration is tested against the local database only;
- no design to match and nothing that only a browser can show;
- one repo.

Why these limits (retro 2026-12-05): most recent runs went "inline + one reviewer" anyway — a 4-file API, a backpack feature with a migration, a 10-file flower feature with a migration — and that one reviewer caught every real defect. The engine pays off for parallel tasks and browser-checked UI, not for size alone. No Workflow tool in the session: the quick path for everything that fits, the manual loop (`engines.md`) otherwise.

Small → quick path. Anything else → full path (steps 0–9). `--quick` or `--full` overrides the call; backlog mode always runs its waves. Create the run directory, then post the call (`forge KAN-1234: quick — <what>, <files>` or `forge KAN-1234: full — <why>`); auto logs it as a decision.

The quick path runs in the main session: no research agents, no approval gates, no engine, no UI check, no audit, no `caffeinate`. Its only run files are `state.json` (`path: "quick"`), `rules.md`, `decisions.md` and, with a key, `jira.md`.

1. **Git state:** preflight item 4. In task mode on the base branch, the branch comes from `commit.md`'s interactive flow at commit time.
2. **Implement inline**, under hard rule 2 and the rule docs. Logic with runtime behaviour gets a test first when the repo has a test runner (`${CLAUDE_SKILL_DIR}/../../agents/developer.md` § 3). A question the task leaves open (for example, whether a fix to shared code should reach every caller) stays on the quick path: one `AskUserQuestion` in task mode, a logged best guess in auto.
3. **Checks:** format, typecheck, lint, and the tests that cover the changed files (the whole suite when the runner can't target files), with the hang guard from `developer.md` § 4 item 6 (per-test timeout, outer limit of about 3× the baseline suite time, rerun file by file on a timeout). A failure in a file you didn't change, which your change can't cause, is pre-existing: note it and move on. Fix every other failure. Then the **pre-review self-check** (`developer.md` § 4, item 1b) — it is what the first review round usually catches.
4. **Review.** Record `bash ${CLAUDE_SKILL_DIR}/scripts/tree_snapshot.sh <repo>`, then spawn one `reviewer` (no `name`) and wait for its result:
   ```
   MODE: REVIEW · lanes code + task-fit · scope: the uncommitted change (`git diff HEAD` + the untracked files from `git status`)
   Repo: <abs repo>   Task: <task text>   Jira snapshot: <abs jira.md, if any>
   Rule docs: <abs paths>   Pattern catalog: <realpath of ${CLAUDE_SKILL_DIR}>/references/design-patterns.md
   [Earlier findings claimed fixed — confirm each: …]   [Dismissed, with the evidence — accept or reject each: …]
   ```
   `FAIL` → take each BLOCKING finding yourself: open the cited line; dismiss it with evidence when it's wrong or when no person can reach it (no `repro` a user could follow — reviewer.md § Only what a person can reach), otherwise fix the root cause. Re-run step 3, then a fresh `reviewer` with the earlier findings listed. At most 2 fix rounds; still `FAIL` → task mode: show the open findings and offer guidance, the full path, or a stop; auto: `STOPPED (review not green)`. NON_BLOCKING findings go to the report.
5. **Gate**, right before the commit: a fresh tree snapshot equals the tree the last `PASS` was given on (so step 3's last run covers it).
6. **Commit** per `references/commit.md` (task mode: § Interactive; auto: § Auto). Set `status: "DONE"` once the commit exists, then print the short report:
   ```
   forge KAN-1234: DONE (quick) | STOPPED (<reason>)
   branch   feature/KAN-1234-…   commit <hash> "[KAN-1234] …"   pushed: no
   review   PASS after <n> round(s) · <m> fixed · <k> dismissed     checks   ts ✓ lint ✓ tests ✓
   open     non-blocking: <n> — <top ones>
   proposals <n> out-of-scope ideas from the reviewer's `proposals` and yours — task mode asks which to take on; none is done without a yes
   ```

**Outgrown?** Only a broken size limit sends a quick run to the full path: a second approach worth comparing, independent parts that want parallel developers, a new external dependency, a design to match. Then post `forge <KEY>: quick → full — <why>`, set `state.json` `path: "full"`, and continue at preflight item 5 with your edits kept. They are this task's own changes: `baseline.md` notes that the tree already held them (a failure in a file they touch is not pre-existing), and the proposal lists them as done, so the task plan covers only the rest. With nothing left to implement, the engine runs `stages: ["checks", "simplify", "verify"]`.

The rest of this file, steps 0–9, is the **full path**.

## 0. Preflight

Everything that could need a human happens **now**, so the rest can run unattended.

1. **Parse args.** Mode (table above). Key: a Jira key (`[A-Z][A-Z0-9]+-\d+`) from the args, else from the branch name (`feature/KAN-1234-…`), else a slug `T-<2–5 kebab words>` from the task text. `--auto` without any key or task text: stop.
2. **Repo.** The repo the task belongs to (args, current directory, or — under `~/dev/mts` — the task's component/labels or where its code lives). `cd` there.
3. **Rule docs — find them and follow them.**
   - Run `bash ${CLAUDE_SKILL_DIR}/scripts/find_rules.sh <repo>` and read **every rule doc** it prints for the root, `docs/`, and the folders the task will touch, in full (re-run it with those paths once research names them). Skim the paths under its `# related docs` line and read those that cover the change, plus any doc a rule doc links to. Also skim the root `README` for setup, architecture and contribution sections.
   - Then the enforced rules: lint/format/typecheck configs, import-boundary rules, test setup, CI. Then 2–3 modules closest to the change, for the implicit rules (layering, dependency direction, error handling, naming, how features are composed).
   - Write `rules.md`: every rule-doc path, and a **Repo principles** note of 5–10 bullets — architecture style, boundaries not to cross, patterns to copy (with `file:line` exemplars), checks that must pass. Where the repo is silent, the developer agent's baseline principles apply; where the repo's established pattern conflicts with them, the repo wins.
   - Conflicts between docs: `conventions.md` beats `CLAUDE.md` (standing user rule — don't ask); otherwise the more specific, nearer doc wins. In task mode ask only when two docs at the same level contradict each other on something the task touches.
   - **Size the change** now (§ Quick path). Small → continue there. Full → item 4.
4. **Git state.**
   - `state.json` for this key with a status other than `DONE`: resume (see "Resume").
   - **auto:** the tree must be clean, else stop. On a branch containing the key: stay. Otherwise `git checkout <base> && git pull` (base = `dev`, or `main` when there's no `dev`) and create `feature/<KEY>-<2–5 kebab words>` now; log it.
   - **task:** a dirty tree is allowed only if the user confirms those changes belong to this task. On the base branch, propose the branch name in the run config (step 4) and create it right after approval. On a feature branch, confirm committing there in the run config.
5. **Checks and baseline.** Find the typecheck, lint, test and format commands (`package.json` scripts, rule docs, CI). Run typecheck/lint/tests on the starting tree as background Bash tasks and write `baseline.md` (command, exit code, failures, and how long the test suite took: the hang guard's outer limit is about 3× that). A failure listed there is pre-existing and never blocks the run. No test runner: write that down; criteria tagged `(verify: unit test)` become `(verify: review)` (log it).
6. **Engines.** Check the Workflow tool, Codex and local models as `references/engines.md` says. Codex missing or its model rejected: the task-fit lane uses the Claude reviewer (log it, don't stop).
7. **UI or not.** A task with nothing observable in a browser (backend-only, migration, tooling) has no UI stage — log it. Otherwise follow `spec-and-ui.md` § Workspace and § App and login: sync the ui-checks workspace, probe the app, `node scripts/task.mjs auth --app <app>`. A login is the one question auto mode may ask.
8. **Keep the Mac awake:** `caffeinate -ims` as a background Bash task (macOS only); stop it with `TaskStop` when the run ends, however it ends. Note once that closing the lid on battery still sleeps the machine.
9. **Set up** the run directory and `state.json` (`stage: "1"`, `status: "RUNNING"`), `TaskCreate` the stages, post `forge <KEY>: starting — <summary>`.

## 1. Spec

Criteria come from the task, not from the code, so they exist before any code does. They are the shared spec of the developers, the reviewers and the UI checker. Follow `spec-and-ui.md` § Criteria and § Design capture:
- Jira: snapshot to `jira.md` (later comments override the description), every design link captured (Figma or prototype), one screenshot per screen and state into `design/`, `notes.md`, concrete `AV*` criteria. A UI task whose design can't be opened is a preflight question; unanswered, it stops. Never build UI without having seen the design.
- No Jira: write the criteria from the task text in the same format.
- **Every requirement gets a criterion**, also those a browser can't show (`(verify: unit test)` / `(verify: review)`).
- task mode: ask about real ambiguities (batched `AskUserQuestion`, best guess first) and get the criteria list approved. auto: best guess, recorded as `(auto-assumed)` and in `decisions.md`.

## 2. Research — in parallel

Answer narrow questions yourself (a few Grep/Read calls). Broad, independent questions go to `researcher` agents **in one turn**, one question each: how the feature area works end to end, where the data flows, which patterns the repo already uses for this kind of problem (with exemplars), what the API contract is. Give each the rule-doc paths. Synthesize the answers yourself; never forward raw agent output. Skip research you don't need.

## 3. Proposal and pattern plan — gate 1

Describe the solution in plain words before any file changes:

```
Goal: <one sentence, in the user's terms>
Repo principles: <the 3–5 bullets from rules.md that shape this change>

  <ascii sketch of the flow or structure, marking NEW / CHANGED parts>

Approach: <one or two sentences>
Pattern plan: plain code — plus, only for a part whose force has a cost today:
  <part> → <pattern> — <the cost it removes now> (exemplar: <file:line>)
Rejected: <alternative> — <why not>
```

Plain code is the default (hard rule 2). A part gets a pattern only when its force (what varies, what crosses a boundary, what state transitions exist…) has a cost you can name today — the fit test in `references/design-patterns.md`; then take the repo's exemplar first and the catalog form second. UI tasks also map every design screen to the components that render it and name every element the design shows that the reused components lack.

task mode: plain-text approval when there's one sensible approach; `AskUserQuestion` with one option per approach when there are several. Revise until approved. auto: pick the approach you'd recommend and log it (`DEC-n`).

## 4. Task plan and run config — gate 2

**Tasks** (`TaskCreate` each). Card per task:

```
T2: <one plain sentence>
  files:    src/…/x.ts (edit) · src/…/y.ts (new)        ← every file, marked new/edit/delete
  patterns: Strategy for the export formats (exemplar src/…/importers.ts:12)
  needs:    T1            criteria: AC3, AV2           design: design/02-list.png
  budget:   CanvasEditor/index.tsx +0 lines — new state goes to a new hook   ← only for a file already over a size limit
  why:      <1–2 sentences>
```

- **Line budgets.** Every file the plan touches that is already over a repo size limit gets a budget the user approves here. The budgets go to the engine as `budgets`, so every agent sees them, and growth within a budget is not a finding.
- **Decide now.** These are asked before the run config (task mode: batched `AskUserQuestion`; auto: decide and log). Undo, file ownership and PDF scope each stopped a KAN-5707 engine run midway (retro 2026-12-09).
  - For a UI feature, how it behaves:
    - with undo and redo;
    - on read-only designs or without permission;
    - when a save fails;
    - in exports and PDFs;
    - with touch input.
  - File ownership: grep every symbol the plan changes, and put every file the change needs, callers included, on a card.

- Tasks without a dependency between them must be **file-disjoint**; the engine runs them in parallel. Dependent work is one task or a `needs` edge, never two tasks sharing a file.
- **A chain is one task.** When no two tasks could run in parallel (each needs the one before, or they all share files such as the string/l10n files or one big screen), make the group **one task for one developer**, then checks → simplify → verify. A chain of separate tasks only adds a developer start-up (3–5 min of reading) per link; both Christmas engine runs were pure chains and logged 22 "file outside the plan" decisions (retro 2026-12-11). Alternatively, give the shared files to one task so the rest really are file-disjoint.
- task mode: show the cards one at a time and always offer "approve all remaining". Re-show a card the user changed, and the later cards it affects. auto: approve as planned.

**Run config** (task mode: one `AskUserQuestion` call, up to 4 questions, then show the config as a table; auto/backlog: the defaults below, logged):

| Setting | Default | Options |
|---|---|---|
| Implementer | Claude `developer` | Codex (when installed) · local models (when `local-dev` is set up) |
| Task-fit lane | Codex when installed, else Claude `reviewer` | Claude · off |
| Effort | `high` for implement, fix, review, task-fit, UI; `medium` simplify; `low` checks | `medium` · `high` · `xhigh` · `max` (`max` only when the user asks) |
| UI check | on for UI tasks with a workspace app | off. The user's yes is recorded word for word in `state.json` `browserApproval` {quote, at} and passed as `ui.approval`, so a saved "browser only with a per-task yes" rule is met without stopping the run. |
| Commit / push | commit yes (message approved in task mode) · push no | `--push` |
| Caps | 5 fix rounds per loop, 3 escalation levels per finding | `--max-cycles N` |
| Extra lanes | built-in `/code-review` lane off | on |
| File list | task mode: strict (`config.strictFiles: true` — a file outside the approved list comes back as `NEEDS_DECISION` and you ask) · auto/backlog: allowed and logged | — |

The user choosing the effort here is what allows setting agent effort in the engine. Show the branch name here too (task mode, when one is still to be created).

## 5. Run the engine

1. Build the args (see "Engine contract"), write them to `engine-args.json`, set `state.stage = "engine"`.
2. Launch: `Workflow({ name: "forge-loop", args })`. If that name isn't registered, use `Workflow({ scriptPath: "<realpath of ${CLAUDE_SKILL_DIR}/../../workflows/forge-loop.js>", args })`. Pass `args` as a JSON object, not a string. The forge skill calling Workflow is the user's opt-in; a full loop typically uses 15–40 agents, which this skill explicitly calls for.
3. **Watchdog.** Start `bash ${CLAUDE_SKILL_DIR}/scripts/watch_idle.sh <transcript dir from the launch result> 1500` as a background Bash task. Record the workflow task id, run id, script file path and watchdog task id in `state.json`, post one status line, **end your turn**. The completion notification wakes you; don't poll. The user can watch it live with `/workflows`.
   - Workflow finished → `TaskStop` the watchdog, then handle the result.
   - Watchdog exited with `NO_DIR` (exit 2): the transcript path was wrong — fix it and start the watchdog again; this is not a stall.
   - Watchdog exited (`IDLE`, 25 min without any agent writing) while the workflow still runs → `TaskStop` the workflow and relaunch it with `Workflow({ scriptPath: <script file>, resumeFromRunId: <run id>, args })` (finished agents replay from cache; the stalled one runs again), plus a new watchdog. A second stall at the same stage ends the run `STOPPED (agent stalled: <stage>)`.
4. No Workflow tool at all: see `engines.md` § Without the Workflow tool.

**Handle the result** — append its `decisions` to `decisions.md`, its `patterns` to the report notes, and every UI `(auto-assumed)` answer to the Clarifications in `criteria.md`:

| `status` | What you do |
|---|---|
| `READY` | Step 6. |
| `NEEDS_DECISION` | `questions` says who asked (`task` = a task id, or `all`). task mode: ask the user (batched). auto: decide under `autonomy.md` rules; a parking-level question ends the run `STOPPED (needs decision)`. Relaunch with `prior: result.prior` and every answer in `answers` (also in the asking task's `answer`). An implementer's question: same stages, finished tasks marked `"done": true`. A fixer's question: `stages: ["checks", "verify"]` and `findings: result.findings.open`. Log each answer as a decision. **Exception — `not converging`** (a verify round found at least as many new blocking findings as the last round with new ones): task mode asks "keep fixing or stop" — keep fixing is a fixer's-question relaunch, stop ends the run `STOPPED (not converging)`; auto and backlog never relaunch it: `STOPPED (not converging)`. |
| `STOPPED` | The reason says which loop, which findings and how many attempts; `findings.open` holds the findings still failing. Code stays uncommitted. task mode: offer to raise the cap, give guidance, or hand over. A guided relaunch passes `prior: result.prior`, the guidance in `answers`, `findings: result.findings.open`, `stages: ["checks", "verify"]` and `resetAttempts: true` (otherwise the stuck findings stop it again at once). auto: report `STOPPED (<reason>)`. |
| `INVALID` | Your args are wrong: fix them and relaunch. |
| Workflow error / crash | Relaunch once with `resumeFromRunId` (finished agents replay from cache). A second failure: report it, state left on disk. |

A user message while the engine runs is an instruction: when it changes code or criteria, let the engine finish (or `TaskStop` it if it's moot), then relaunch with the change in the spec. Log it as a decision quoting the user.

## 6. Gate — scripted, right before the commit

Every item is a fresh command result in the repo, not a recollection:

1. **Reviewed tree:** `bash ${CLAUDE_SKILL_DIR}/scripts/tree_snapshot.sh <repo>` equals `result.tree`, and every lane in `result.lanesRequired` has `lanes[lane].tree == result.tree`.
2. **UI** (UI tasks): `node scripts/task.mjs verdict <KEY>` in the workspace prints `"verdict": "PASS"`.
3. **Checks:** typecheck, lint and tests run now, on this tree, show no failure outside `baseline.md`.
4. **Outside-browser criteria:** every `(verify: …)` criterion is `done` in `result.criteria`.

A failed item sends you back to the engine with `stages: ["checks", "verify"]`, `prior: result.prior` and, for 2–4, the failure as `findings`. The run ends `STOPPED` when the caps can't produce a passing gate. Never commit past a failed gate.

## 7. Commit

Follow `references/commit.md` (task mode approves the message; auto writes `[<KEY>] <≤5 words>` itself). Run the formatter first so it changes nothing afterwards; formatting-only changes at this point are fine, anything else means the gate was skipped. Then commit the ui-checks workspace locally (`spec-and-ui.md` § Verdict). Set `status: "DONE"` only once the commit exists.

## 8. Post-commit audit

Unless `--no-audit`: spawn one `reviewer` (no `name`) in **audit** mode on `git show <hash>` with the rule-doc paths and the findings ledger from the result (`findings.fixed`, `findings.dismissed`, `findings.nonBlocking`). It confirms each earlier finding was fixed or knowingly dismissed and checks the commit against `AGENTS.md` and every `conventions.md`. Blocking findings → engine run with `stages: ["checks", "verify"]` and those `findings` → gate → a follow-up commit `[<KEY>] Fix review findings`. Report each check as PASSED / FAILED / NOT RUN.

## 9. Report

Stop `caffeinate` first. Write `report.md`, finish `links.md`, set the final status in `state.json`, then print:

```
forge KAN-1234: DONE | STOPPED (<reason>)
branch   feature/KAN-1234-…   commit <hash> "[KAN-1234] …"   pushed: no
engine   <n> rounds · fix rounds <n> · escalations <n> · lanes: code ✓ task-fit ✓ (Codex) ui ✓
patterns <part → pattern, one line each, most important first>
ui       verdict PASS · 14/14 browser criteria · 2 outside browser (done)   defects.md: <abs path>
checks   ts ✓ lint ✓ tests ✓ (pre-existing from baseline: none)
audit    PASSED (earlier findings: 6 fixed · 1 dismissed with reason)
open     non-blocking findings left: <n> — <top ones>
proposals <n> out-of-scope ideas waiting for approval — <top ones> (`result.proposals`, findings dismissed as out of scope, and a lint rule for each `result.recurring` rule a linter could enforce)
decided  <n> on my own — <abs path>/decisions.md (worth checking first: …)
```

Task mode then asks which proposals to take on. Each accepted one is new work for a new run; none is done without that answer. `DONE` only after the gate passed and the commit exists. Quote the UI verdict exactly as the JSON says. For `STOPPED`: what failed last, what was tried, the state of the working tree.

## Resume

`state.json` with a status other than `DONE`: the repo must be on `state.branch` (a dirty tree is expected there; a dirty tree with no matching state or branch is someone else's work — stop). Start a new `## Run <n>` section in each log, keep `baseline.md`, redo preflight items 3, 6 and 7, and continue at `state.stage`. An interrupted engine run is resumed with `resumeFromRunId` when the args are unchanged, otherwise relaunched with `prior: <last result>.prior`. The gate still decides whether earlier reviews count.

## Engine contract

`args` for `forge-loop` (absolute paths everywhere; the engine validates and returns `INVALID` with the reasons):

```jsonc
{
  "runId": "KAN-1234-r1", "key": "KAN-1234", "goal": "<one sentence>",
  "stages": ["implement", "checks", "simplify", "verify"],   // any subset, fixed order
  "repo": "/abs/app/repo", "baseRef": "dev", "skillDir": "<realpath of ${CLAUDE_SKILL_DIR}>",
  "spec":  { "text": "<task text>", "jira": "/abs/jira.md", "criteria": "/abs/criteria.md", "design": "/abs/design" },
  "rules": { "files": ["/abs/repo/conventions.md", "/abs/repo/AGENTS.md", "…"], "principles": ["<bullet>", "…"] },
  "checks": { "format": "npm run fm:fix", "typecheck": "npm run ts", "lint": "npm run lint:check", "test": "npm test", "baseline": "/abs/baseline.md" },
  "tasks": [{ "id": "T1", "title": "…", "spec": "…", "files": [{ "path": "src/x.ts", "op": "edit" }],
              "patterns": ["Strategy for export formats (exemplar src/importers.ts:12)"], "dependsOn": [],
              "design": ["/abs/design/02-list.png"], "verify": ["AC3"], "cwd": "/abs (backlog worktrees only)",
              "done": false, "answer": null }],
  "ui": { "workspace": "/abs/ui-checks", "app": "mts-next", "key": "KAN-1234", "author": true, "approval": "<the user's yes, word for word, with date>" },   // or null
  "budgets": ["src/…/CanvasEditor/index.tsx: +0 lines — new state goes to a new hook"],             // optional: approved at gate 2
  "findings": [{ "title": "…", "file": "src/x.ts", "line": 12, "problem": "…", "fix": "…" }],     // optional: fix these first
  "answers": [{ "question": "…", "answer": "…" }],                                                 // optional: binding answers to earlier questions
  "prior": "<result.prior of the previous engine run>",                                            // optional: tree, lanes, attempts, fixLog, owners, findings ledger, seq, criteria, proposals
  "resetAttempts": false,                                                                          // true on a guided relaunch after a stuck STOPPED
  "config": {
    "maxCycles": 5, "implementer": "claude", "taskFit": "codex", "builtinReview": false, "simplify": true, "strictFiles": true,
    "efforts": { "implement": "high", "fix": "high", "review": "high", "taskFit": "high", "ui": "high", "simplify": "medium", "checks": "low", "convert": "low" },
    "developerDoc": "/abs/…/agents/developer.md",                                            // optional; Codex implementers read it (default: <skillDir>/../../agents/developer.md)
    "codex": { "model": "<id from ~/.codex/config.toml>" },                                   // or null
    "localModels": "/abs/local-dev skill dir",                                               // optional
    "agents": { "developer": "developer", "reviewer": "reviewer", "ui": "ui-checker", "codex": "codex:codex-rescue" }
  },
  "dryRun": false
}
```

- `agents`: the names the agent registry shows. When forge is installed as a marketplace plugin they are namespaced (`forge:developer`, `forge:reviewer`, `forge:ui-checker`).
- `ui.author`: draft the specs in parallel with the implementation (new tasks); `false` when the specs exist.
- Typical calls: a task → all four stages; a fix after the gate or the audit → `["checks", "verify"]` + `findings` + `prior`; a backlog wave → see `backlog.md`.
- `dryRun: true` validates the args and returns the plan (levels, lanes, efforts) without spawning anything.
- Result fields: `status, reason, questions, tree, lanesRequired, lanes, cycles, attempts, tasks, owners, patterns, findings{open,fixed,dismissed,nonBlocking}, ui, criteria (done | partial | missing | deferred: a browser criterion left to the UI lane), simplify, checks, decisions, proposals (out-of-scope ideas from agents), recurring (rules raised in 2+ findings), prior` (backlog waves: `status: "WAVE"` with per-task `tasks`).
- `config.strictFiles`: `true` in task mode (the user approved an exact file list), `false` in auto and backlog.
