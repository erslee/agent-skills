---
name: dev-pipeline
description: Full engineering pipeline for a coding task — research, a solution proposal approved by the user, decomposition into subtasks approved task by task, then either an interactive run (per task, the user chooses classical inline work or Codex via codex:rescue with a chosen effort) or an automatic run (all questions up front: who implements/reviews/fixes — Claude or Codex — and at what effort, optional UI check, commit; then implement→review per task, whole-diff review, fixes, optional UI check, and a final review that must pass), test + verification with a fix-loop, commit and push via the commit skill, then an optional code review on request. Invoke for any non-trivial coding task (new feature, bug fix, refactor, migration) that changes code, in any git repo. Do not invoke for pure Q&A, explanations, or read-only exploration with no code changes intended.
disable-model-invocation: false
---

# Dev pipeline

> **Called by `autodev`** (args start with `--auto autodev`): same as below, but apply the "Headless rules for dev-pipeline" table in the `autodev` skill instead of auto-mode's, don't write to `~/dev/mts/auto-mode/`, and report decisions in the final block autodev asked for.
>
> **Called by `auto-mode`** (args start with `--auto`): never ask the user. Wherever this skill says to ask, approve, or stop and ask, apply the headless rules table in the `auto-mode` skill instead, and log the decision in `~/dev/mts/auto-mode/<KEY>/decisions.md`. The approval gates count as passed by auto-mode.

Run this end-to-end pipeline for a coding task. You are the orchestrator AND the default implementer. Do the work inline in the main session unless a stage below states a concrete reason to delegate.

## When an agent is worth spawning

Every fresh agent starts cold: it re-derives context you already have (research findings, file locations, conventions), which costs a full round-trip and loses nuance at the handoff. Spawn one only when at least one of these holds:

1. **Parallelism** — two or more truly independent, file-disjoint subtasks that can run at the same time.
2. **Context isolation** — the work floods context with noisy output you don't need to keep: broad codebase sweeps, long test-suite logs, browser sessions.
3. **Fresh eyes** — code review, where NOT having the author's context is the benefit.

Rule of thumb: if writing the agent's prompt takes about as long as doing the subtask, do it yourself. When you want isolation but the work depends on conversation context, prefer `subagent_type: "fork"` — it inherits your full context, avoiding the cold start.

## Keep the Mac awake

Long runs (implementation, Codex tasks, reviews, test suites) must not be cut off by the laptop sleeping. On macOS (`command -v caffeinate` succeeds), start `caffeinate` once the pipeline begins real work — right after the run mode is chosen in 2.6 — and keep it running until the pipeline ends:

- **Start:** Bash with `run_in_background: true`, command `caffeinate -ims`. Note the background task id. Don't start a second one if it's already running.
  - `-i` blocks idle sleep, `-m` blocks disk sleep, `-s` blocks system sleep while on AC power. The display may still turn off; that's fine.
- **Stop:** when the pipeline finishes (after the commit or the final report), when the user aborts, or when the run stops to wait on the user for a long decision, stop the task with `TaskStop` (fallback: `pkill -x caffeinate` only if you started it and lost its id). Restart it when work resumes.
- Skip silently on non-macOS. Closing the lid on battery still sleeps the machine; mention this once in the run-mode status line.

## 0. Scope check

Skip this whole skill if the request has no code to write or change: pure questions, explanations, reading/searching code to answer something, or a single trivial edit (rename a variable, fix a typo, tweak a string) that doesn't warrant research/tests/review overhead. Just do those directly.

Also stop and confirm with the user before starting if:
- there is no git repository here and none was offered to init, or
- the request is ambiguous enough that research/decomposition would be guessing at requirements.

## 0.5 Repo check — detect the design principles

Before any research or design, learn how this repo wants code to be written. Every later stage (proposal, task plan, implementation, review) is measured against what you find here.

Check, in this order, and stop once the picture is clear:

1. **Written rules** — `CLAUDE.md` / `AGENTS.md` (root and nearest to the target files), `CONTRIBUTING*`, `README` architecture sections, `docs/adr/` or other decision records, style guides.
   - **`conventions.md`** — always look for one, matching the name case-insensitively: `find . -iname 'conventions.md' -not -path '*/node_modules/*' -not -path '*/.git/*'`. Read every match at the repo root, in `docs/`, or in a directory that contains the target files or one of their parents. Its rules are binding for both writing and reviewing code. When there are several, the one nearest to a file wins for that file. If it contradicts `CLAUDE.md`/`AGENTS.md`, flag the conflict to the user instead of picking one silently.
   - Pass the paths of the `conventions.md` files you found to every implementer and reviewer: `principal-developer`, `code-reviewer`, and Codex prompts. Each must read them before it writes or reviews code. Don't pass only a summary.
2. **Enforced rules** — linter/formatter/typecheck configs (`eslint`, `ruff`, `golangci`, `tsconfig` strictness, import-boundary rules), test setup, CI checks.
3. **Implicit rules** — read 2–3 existing modules closest to the change: layering (where transport, domain, data, UI live), dependency direction, error handling, naming, file/module size, how features are composed (DI, hooks, services, plain functions), how tests are structured.

Write a short **Repo principles** note for yourself (5–10 bullets): the architecture style, the boundaries that must not be crossed, the patterns to copy, and the checks that must pass. Show it to the user as part of the proposal in step 1.5, and pass the relevant bullets into every `principal-developer` and `code-reviewer` prompt.

Where the repo is silent, fall back to the baseline principles in step 3. Where the repo's own established pattern conflicts with the baseline, the repo wins — follow it and flag the tension rather than introducing a competing style.

## 1. Research

Answer narrow questions yourself with Grep/Glob/Read — a few targeted searches are faster than briefing an agent. Spawn `Explore` (or `researcher` for "how does X work end to end") only when the question is genuinely broad — sweeping many files or subsystems whose contents you don't need verbatim afterwards. Independent broad questions can go to parallel agents in one turn.

Skip this step outright if you already have enough context — don't research for its own sake. Synthesize findings yourself; don't forward raw agent output to later steps.

## 1.5 Propose the solution — wait for approval

Never go straight from research into decomposition. First describe the solution to the user and stop until they approve it. Do not create or edit any file before that approval.

Keep the proposal as simple as possible:

- plain words, no jargon dump, no code walls;
- an ASCII sketch of the flow or structure when it helps (data path, before → after, component tree);
- what will change, at a high level;
- one line on the main alternative you rejected and why.

Shape to aim for:

```
Goal: <one sentence, in the user's terms>

Repo principles: <the 3–5 bullets from step 0.5 that shape this change>

  <ascii sketch of the flow, marking the NEW / CHANGED parts>

Approach: <one or two sentences>
Rejected: <alternative> — <why not>
```

**How to ask:** if the task is simple and there's one sensible way to do it, ask in plain text. If you are unsure, or there are several viable approaches, use `AskUserQuestion` with the options laid out — one option per approach, with the trade-off in the description.

If the user asks for changes, revise the proposal and ask again. Move on only once they approve.

## 2. Decompose

Break the task into units and track them with `TaskCreate`. Do the decomposition yourself — you just did the research, so you know the real boundaries; a dispatcher agent would have to re-read the codebase to rediscover them.

A split into parallel subtasks is only valid when the pieces are file-disjoint (no shared files) and neither needs the other's output mid-flight. Dependent work is one unit — do it sequentially yourself rather than relaying context between agents, since each handoff loses information. Most tasks decompose into a sequence of steps for you, not a fan-out of agents.

## 2.5 Task plan review — wait for approval

Before writing any code, show the decomposition to the user and get it approved. Present the tasks **one at a time**, in order, and always offer to approve the rest in one go.

Each task is a small card, as simple as you can make it:

```
Task 1/4: <one plain sentence — what this task does>

  files:  src/lib/training/functions.ts   (edit)
          src/lib/training/topics.ts      (new)

  why:    <why these files and this approach, 1-2 sentences>
```

Then ask: approve this task / change it / **approve all remaining tasks**. Use plain text when the task is simple and unambiguous; use `AskUserQuestion` when you are unsure or the task could reasonably be done more than one way.

Rules:

- Every file the task will touch must be listed up front, marked `new` / `edit` / `delete`. "Some files under src/lib" is not a plan.
- If the user changes a task, re-show it before continuing; if the change affects later tasks, re-show those too.
- If implementation later turns out to need a file that wasn't in the approved list, stop and tell the user before touching it.

## 2.6 Choose the run mode

Right after the task plan is approved, ask with `AskUserQuestion`:

- **Interactive (step by step)**: the default flow below (steps 3–7). Questions come up as each task starts, and you check in between stages.
- **Automatic**: every question is asked now, up front. Then the whole loop runs end to end without check-ins: implement and review each task, review all the code, fix, optionally check the UI, fix, and finish with a final review that must pass. See step 2.7.

## 2.7 Automatic mode

### 2.7.1 Ask everything up front

Ask once, before any code is written, using as few `AskUserQuestion` calls as possible (up to 4 questions per call). Record the answers as the **run config** and show it back to the user in a compact table before starting.

1. **Who does what.** For each role, ask whether Claude or Codex does it. Offer Codex only when the plugin is installed (see 3.0); otherwise every role is Claude and you don't ask.
   - **Implementer**: one answer for all tasks, or per task when the plan has tasks of very different size or risk. When the `local-dev` skill is set up (`~/.config/local-dev/config.json` exists), also offer **local models**: each task's pieces go through `local-dev`'s `gen.py` (it self-checks and escalates tiers), routed by its rubric; judgment-heavy UI, SQL/RLS and integration stay with Claude.
   - **Per-task reviewer**.
   - **Fixer**: who fixes the findings from reviews and the UI check.
   - **Final reviewer**: the whole-diff review that must pass.
2. **Effort for each role.**
   - **Codex roles:** `medium`, `high`, `extra high`, `ultra`, mapped and checked exactly as in 3.0. If `ultra` isn't supported, say so now and get the fallback approved now.
   - **Claude roles:** `medium`, `high`, `xhigh`, `max`. These run as subagents with that `effort`: `principal-developer` implements and fixes, and `code-reviewer` reviews. The user picking the effort is what allows setting the Agent `effort` parameter. The main session only orchestrates and verifies.
3. **UI check.** Should a real-browser check run after the code review: yes or no? If yes and the task has a Jira key (argument or branch name) and the `ui-check` skill is available, offer it as the default: Playwright specs generated from the Jira criteria, kept per task and updated on re-run. Otherwise ask what to check (URLs and flows) for `ui-tester`. Confirm the app is running, and that the browser is signed in (for `ui-tester`) or that login may be asked for (for `ui-check`). This answer is the explicit, per-task approval the memory and step 4 require. If the answer is no, never open a browser in this run.
4. **Commit at the end:** yes or no. If yes, the `commit` skill still runs with its own approvals (branch and message); those are never pre-approved.
5. **Limits.** These are defaults, so state them instead of asking: at most 3 fix cycles per finding, then stop and ask. A file outside the approved list, a scope change, or an unresolvable Codex question always stops the run and asks.

### 2.7.2 Run the loop

Track progress with `TaskCreate`/`TaskUpdate`, and post a one-line status at every stage change. Don't ask questions mid-run unless a stop condition from 2.7.1 #5 is hit.

1. **For each task, in plan order** (dependent tasks run strictly one after another):
   1. **Implement** with the configured implementer and effort, using the same self-contained prompt rules as 3.0 (approved file list, exact behaviour, repo principles, verification commands, no commit).
   2. **Verify** it yourself: read the diff, check it against the plan and file list, and run typecheck, lint and format on the changed files.
   3. **Review the task** with the configured per-task reviewer, scoped to that task's files and spec.
      - **When local models implement:** the per-task review is **local only** — `local-dev`'s `review.py` with the task's spec (see that skill's "Reviews" section); act on its BLOCKING findings after checking them. No Claude per-task review.
      - **Otherwise, scale it to the risk** — reviews cost more tokens than the code they check: skip it for mechanical or pure-logic tasks whose tests pass and whose diff you've read; use **medium** effort for small UI/feature tasks, and the configured (high) effort only for security/SQL/RLS, data migrations, and tasks that changed shared interfaces. Say in the status line which tasks were skipped and why.
      - **Codex reviewer:** run `codex:codex-rescue` with a read-only review prompt (`--fresh --model <id> --effort <value>`, no write instructions). The native `codex review` command takes no effort or model flags, so don't use it when an effort was configured.
      - **Claude reviewer:** run `code-reviewer` with the configured effort.
   4. **Fix** with the configured fixer: clear-cut bugs, plus spec or convention violations. Re-verify and re-review until the review is clean, within the cycle limit. Uncertain or stylistic findings aren't auto-applied; list them for the final report.
2. **Review the whole diff** (`git diff` against the branch base) with the configured final reviewer — always Claude (`code-reviewer`) when local models implemented, then fix and re-review until it's clean. This review checks cross-task consistency, shared interfaces and the repo principles.
3. **Optional UI check**, only if configured: run the `ui-check` skill for the Jira key (send its `tasks/<KEY>/defects.md` to the fixer), or `ui-tester` on the agreed URLs and flows. After fixes, re-verify and re-run the UI check (`ui-check` in update mode, so specs covering the changed code are re-checked), within the cycle limit.
4. **Final code review gate:** if anything changed after the last clean whole-diff review (fixes from the UI check, for example), run the final reviewer again. The run only finishes when this review passes with no blocking findings.
5. **Report:** what was built, which role did what at which effort, the review rounds and their fixes, the UI-check result (or "skipped by config"), unresolved non-blocking findings, and the final check results.
6. **Commit**, if configured: invoke the `commit` skill (its approvals still apply). Don't run its background review again, since the final review already passed.

Automatic mode replaces steps 3–5 and 7. Step 6 runs only if configured. Gates 1.5 and 2.5 still come first. All the hard rules still apply: the approved file list, never committing without the commit skill, and never verifying in a browser without the explicit answer from 2.7.1 #3.

## 3. Implement

### 3.0 Choose how each task is implemented (only when the Codex plugin is installed)

First check whether the Codex plugin exists: the `codex:codex-rescue` agent type is listed as available, or `~/.claude_mts/plugins/cache/openai-codex/codex/*/scripts/codex-companion.mjs` exists. If it does NOT exist, skip this section entirely and implement the classical way, without asking.

If it exists, then **before implementing each task**, explicitly ask the user with `AskUserQuestion`, one question per task. Never assume the previous task's answer carries over.

1. **Workflow**: `Classical workflow` (you implement inline, as described below) or `Codex (codex:rescue)` (delegate the task to Codex).
2. **Effort**, asked only when Codex is chosen: `medium`, `high`, `extra high`, `ultra`. Map these to the companion's `--effort` values: medium → `medium`, high → `high`, extra high → `xhigh`, ultra → `ultra`. Before using a value, check the supported list in the companion usage line (`node <codex-companion.mjs> --help`, or grep `--effort <...>` in the script). If the chosen value isn't supported (e.g. `ultra` on plugin 1.0.6, which tops out at `xhigh`), tell the user and ask before falling back.

**Codex flow, when chosen:**

- **Model:** use the exact model id from `~/.codex/config.toml` (`model = "..."`), lowercase as written, unless the user names another one. Model ids are case-sensitive: `GPT-6.1-Sol` is rejected while `gpt-6.1-sol` works. If Codex rejects the model, report the error verbatim and ask; don't guess alternatives.
- **How to launch:** run the `codex:codex-rescue` subagent directly via `Agent` (`subagent_type: "codex:codex-rescue"`). The prompt is `--fresh --model <id> --effort <value>`, followed by the task.
  - Use `--fresh` for each new task.
  - Use `--resume` only to answer a question Codex stopped to ask, or to continue the same task.
  - Before the first launch, run the companion's `task-resume-candidate --json` check as the `codex:rescue` command instructs.
- **Write a self-contained task prompt.** Codex starts cold, so the prompt must include:
  - the ticket and branch, with a note that earlier uncommitted task changes must be kept;
  - the **exact approved file list** (`new` / `edit`), with "edit only these; if you need another file, STOP and ask";
  - the precise behaviour and the exported signatures expected;
  - the exact rules to copy (e.g. backend logic), with `file:line` pointers to the code to reuse;
  - the repo principles from step 0.5 (no comments, no `any`, layering, and so on);
  - the verification commands (`npm run ts`, `npx eslint --max-warnings=0 <files>`);
  - "do not commit; report a diff summary and signatures".
- **Run tasks one at a time** when they depend on each other: only launch the next task after the previous one is reviewed.
- **When Codex stops to ask a question:**
  - If the answer is a clear technical default inside the approved scope (e.g. "match the existing type"), answer it with `--resume`, and tell the user what you answered.
  - If it needs a file outside the approved list, or changes scope, ask the user first (the step 2.5 rule still applies).
- **After every Codex task, review it yourself before moving on:**
  - read the full diff (`git diff`, plus the new files);
  - check it against the approved spec and the file list;
  - re-run typecheck, lint and format on the changed files;
  - where feasible, exercise pure logic against real data (e.g. a node harness against dev API payloads).
  - Fix small mismatches inline and say so, or resume Codex for bigger ones.
  - Report back what Codex did, what you verified, and what you fixed.
- Codex never commits. Committing stays with step 6 and the `commit` skill.

### 3.1 Classical workflow

Default: implement inline yourself, subtask by subtask, marking tasks complete as you go. You have the research context, you see the diffs, and the user sees your progress. Stay inside the file list approved in step 2.5.

Spawn `principal-developer` workers only when step 2 produced two or more genuinely independent subtasks worth running in parallel — then spawn them concurrently in one turn, each with a self-contained prompt: what to build, the file paths it owns, acceptance criteria, constraints from research, and the relevant repo principles from step 0.5. When workers return, reconcile any shared interfaces yourself (same signatures, same shapes) — don't assume agreement because both "finished".

Always follow the repo principles from step 0.5 first. On top of them, hold every change — inline or delegated — to the same baseline as the `principal-developer` agent and the `code-reviewer`:

- **DRY** — one home per rule or literal; reuse before you add.
- **KISS** — the simplest construct that solves it.
- **YAGNI** — nothing without a present caller.
- **SOLID** — one reason to change per unit, narrowest interface that works.
- **Separation of concerns** — logic out of transport/UI, in testable units.
- **Low coupling** — units talk through small, explicit interfaces; no reaching into another module's internals, no hidden shared state, no new cross-layer or circular dependencies.
- **High cohesion** — code that changes together lives together; each module does one coherent job, and new code goes where its closest relatives already live.

Where a principle conflicts with the surrounding module's established pattern, follow the pattern and flag the tension — and don't trade KISS/YAGNI away to satisfy DRY.

Write or update tests as part of each subtask where the change has verifiable runtime behavior — matching the project's existing framework and conventions. If the project has no test framework, don't introduce one unasked; verify via typecheck/lint/build instead.

## 4. Test and verify

Run the narrowest check that covers the change, then the project's standard checks (typecheck, lint, tests if a suite exists). Run these inline; if a full suite is long and noisy, run it via a background Bash task instead of spawning an agent to watch it.

Spawn `test-writer` only when tests ARE the deliverable (backfilling coverage on code you didn't just write) — not as a routine stage after every implementation.

Ask the user before doing any real-browser verification (e.g. the `ui-check` skill when the task has a Jira key, spawning `ui-tester`, or invoking the `verify` skill) — don't launch it unprompted. If they decline or don't respond, skip and say so explicitly rather than silently proceeding.

## 5. Fix loop

If checks or verification fail, fix inline — you have the full implementation context, which is exactly what a freshly spawned fixer would lack. If a parallel worker from step 3 is still addressable and the failure is inside its boundary, resume it via `SendMessage`; never spawn a fresh agent just to fix.

After 3 failed fix cycles on the same failure, stop looping — summarize what's failing and ask the user how to proceed rather than continuing to churn.

Do not proceed to commit until checks pass (or the user has explicitly told you to proceed anyway).

## 6. Commit and push

Invoke the `commit` skill to branch/commit/push per the team git flow. Let that skill own its own approval steps (branch name, commit message) — don't shortcut them.

## 7. Code review (optional, on request)

After the commit is pushed, ask the user whether they want a code review of the change — don't run it unprompted.

If they say yes, spawn the `code-reviewer` agent on the diff, passing it the repo principles from step 0.5. A fresh agent is the right tool here: it hasn't seen your reasoning, so it reads the code as a stranger would. (Do not invoke `/code-review` via the `Skill` tool — that command is user-triggered only and will fail if called programmatically.)

If it reports findings, use judgment: clear-cut bugs go through the fix loop and land as a follow-up commit (via the `commit` skill again); stylistic/uncertain findings can be surfaced to the user instead of auto-applied.

## Notes

- This pipeline is orchestration guidance, not a script — the stages are mandatory to consider, not mandatory to delegate. A typical 1–3 file change runs entirely inline with zero spawns; the code reviewer only appears if the user asks for it after commit.
- The run-mode question in 2.6 is mandatory after the task plan is approved. In automatic mode, every question in 2.7.1 is asked up front and the loop then runs without check-ins, except at the stop conditions.
- When the Codex plugin is installed, the per-task workflow/effort question in 3.0 is also mandatory in interactive mode — ask it before each task, never silently pick one.
- The two approval gates (1.5 and 2.5) are the exception: they are mandatory. No code is written before the solution and the task plan have been approved.
- Explanations at both gates are for a reader who hasn't seen the code. Prefer a small ASCII diagram over a paragraph, and a paragraph over a code dump.
- On macOS, `caffeinate` runs from the run-mode choice in 2.6 until the pipeline ends (see "Keep the Mac awake"). Never leave it running after the pipeline ends.
- Keep the user informed at each stage transition with a one-line status update, not a full transcript of agent output.
