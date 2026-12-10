# Autonomy — deciding without asking

Used by `--auto` and by backlog runs. The user has handed the whole task over: after preflight, **never ask the user anything**. Wherever task mode would ask, apply the headless rules below, log the decision, and keep going. Task mode uses the decision log too, for the decisions the engine makes on its own.

## Decision log

Every choice a normal run would have put to the user goes into `decisions.md` in the run directory, numbered `DEC-1`, `DEC-2`, … across the whole run:

```markdown
### DEC-4 · 3 proposal · solution approach
- **Question:** store custom sizes on the layout or on the hardware item?
- **Chosen:** on the hardware item
- **Alternatives:** on the layout — rejected: would duplicate the size per layout
- **Why:** matches how `HardwareItem.dimensions` already works (src/…/hardware.ts:42)
- **Impact / how to undo:** files X, Y; reverting the commit undoes it
```

**What counts as a decision** (unsure → log it):
- the chosen proposal, the pattern plan and the rejected alternatives;
- the approved task plan and the run config;
- every Jira ambiguity and how you resolved it;
- every criteria clarification you auto-answered (also kept as `(auto-assumed)` in `criteria.md`);
- every question from an agent or from Codex that you answered, and every `decisions` entry the engine returns;
- every out-of-plan file, and why it was needed;
- every review finding judged non-blocking or dismissed, with the reason;
- every UI defect classed as a broken spec or an environment problem;
- every simplification that was reverted;
- every rule-doc conflict and which doc won;
- the branch name and the commit message.

Write each entry **when you make the decision**, not at the end, so the log survives a crash. Append the engine's `decisions` as soon as its result arrives. Post a one-line status in chat at every stage change; `timeline.md` gets one line per stage change (`time · stage · result`).

## Headless rules

These replace every point where task mode would ask. Each row produces a `DEC-n` entry.

| Where task mode asks | What auto does instead |
|---|---|
| Gate 1 — proposal and pattern plan | Pick the approach you'd recommend; log the rejected alternatives. |
| Gate 2 — task plan | Approve every task as planned. |
| Run config | Implementer: Claude `developer`. Task-fit lane: Codex when installed and its model is accepted, else the Claude `reviewer`. Effort `high` for implement, fix, review, task-fit and UI (`medium` simplify, `low` checks). UI check on for UI tasks with a workspace app, off otherwise. Commit yes. Push only with `--push`. Caps: 5 fix rounds per loop, 3 escalation levels. |
| Criteria clarifications | Take your best-guess option (the one you'd list first) and record it in `criteria.md` as `A: <guess> (auto-assumed)`. |
| Criteria approval | Approve automatically. |
| Design vs existing app UI | **Design fidelity rule:** the design wins for layout, wording, element order, structure and states; controls (inputs, selects, buttons, chips, tabs) use the app's existing variants. Something the design shows but Jira doesn't mention is in scope. A shared component (e.g. from a dependency ticket) that lacks something the design shows is extended, not skipped. Log each case. |
| User asks mid-run for a style change ("follow app styling") | Apply it to **controls only**; keep the design's layout and wording. If the request clearly asks to depart from the design's layout, log it as a decision quoting the user. |
| Any other user message mid-run | It's an instruction, not an interruption: do it, log it quoting the user, carry on from the current stage. Don't re-run stages by hand: changed code makes the gate fail until review and UI check have seen it. If it changes a criterion, update `criteria.md` and put the change into the next engine run's spec. |
| A file outside the approved list | Allowed when the task needs it (the developer reports it in `outOfPlanFiles`). A change that would contradict the task is not: pick the reading closest to the task. **Repo scope rules always win:** a path that `AGENTS.md`/`CLAUDE.md`/`conventions.md` puts off limits, and the task doesn't explicitly include, is never touched → `STOPPED (needs out-of-scope path: <path>)`. |
| Ambiguous Jira requirement | The most reasonable reading, backed by the code, the comments and the design (`design/notes.md`). |
| Rule-doc conflict | `conventions.md` beats `CLAUDE.md`; otherwise the nearer, more specific doc wins. |
| App not running | Start `startCommand` from `apps.json` in the background and wait for HTTP 200, up to 3 minutes. `startCommand: null` means the user runs the app (Docker): never start, restart or rebuild it → `STOPPED (app not running)`. |
| Login | Done in preflight (the only question auto may ask). A session that expires mid-run → `STOPPED (auth expired)`. |
| Persistence criterion without writable test data | Use the app's `testData` from `apps.json`, or data the spec creates and deletes itself. Otherwise the criterion is `(unverified: no writable test data)` → verdict `INCOMPLETE` → `STOPPED`. Never write to a shared fixture. |
| Engine returns `NEEDS_DECISION` | Decide it yourself and relaunch with the `answer`, unless it meets a rule under "When to park or stop" — then `STOPPED (needs decision: …)` (backlog: park the task). **Exception:** reason `not converging` is never relaunched → `STOPPED (not converging)` (backlog: park the task). |
| Codex fails mid-run | The engine retries once, then switches the task-fit lane to the Claude reviewer for the rest of the run and returns that as a decision: log it. A review that didn't finish is never a pass. |
| Commit: task name | The Jira key (or the `T-` slug). |
| Commit: branch | Created in preflight: `feature/<KEY>-<2–5 kebab words from the summary>`. Already on a branch containing the key: stay on it. The commit happens there, so no stash/pull/branch steps run at commit time. |
| Commit: message | `[<KEY>] <imperative, at most 5 words>` — the key doesn't count toward the 5. One line, no trailers. |
| Commit: push | Only with `--push`. |

## Caps, stall and escalation

The engine enforces these; you read them back from its result.

- **Caps:** at most `maxCycles` (default 5) fix rounds per loop — the checks loop and the verify loop each.
- **Escalation ladder,** per finding (keyed by lane, file and title, or by the reviewer's `sameAs`):
  1. the configured developer at the configured effort;
  2. a fresh developer at bumped effort, given the earlier attempts, told to reproduce and find the root cause before changing code;
  3. Codex (when installed and not already the implementer), else effort `max`, told to step back and question the approach rather than patch the symptom.
- **Stuck:** a blocking finding that is still there after level 3 ends the run `STOPPED` with the finding ids and attempts.
- **Oscillation:** a round whose failure set equals the set of two rounds earlier (A → B → A) ends the run at once.
- **Not converging:** a verify round with at least as many new blocking findings as the last round that had new ones ends the run `NEEDS_DECISION (not converging)`; auto and backlog stop there (above).
- **The gate** after the engine (SKILL.md step 6) still decides; a passing engine result is not a commit permit by itself.
- **A stalled engine agent:** the watchdog started at launch (`scripts/watch_idle.sh` on the run's transcript dir, SKILL.md step 5) exits after 25 minutes in which no engine agent wrote anything. Then `TaskStop` the workflow and relaunch it with `resumeFromRunId` (finished agents replay from cache). A second stall at the same stage → `STOPPED (agent stalled: <stage>)`.
- **Agents you spawn in the main session** (researchers, the standalone ui-checker, the audit reviewer, backlog cross-repo developers): 20 minutes without a report or visible progress → `SendMessage` it once (by its agent id) asking for its state. 5 more minutes of silence → stop it and spawn a fresh one with the same prompt (its files are on disk). A second stall → `STOPPED (agent stalled: <role>)`. Never quietly do a reviewer's or checker's job yourself: the independent look is the point.

## When to park or stop

Decide yourself unless one of these holds — then stop the run (`--auto`) or park the task with a question (backlog):
- the possible readings lead to clearly different user-visible results, and nothing in the repo, the task or the design favours one;
- the step is irreversible or destructive: deleting data or features, a migration on real data, anything involving money or security policy;
- it needs something only the user has: credentials, access, an external account, a product decision the task names as theirs;
- the task contradicts another task or the repo rules (a rule doc putting a needed path off limits).

## Never automated

These end the current action — `STOPPED` in `--auto`, a parked task in backlog:
- force-push, amend, rebase or any other history rewrite of a pushed branch;
- committing on `main`/`master` or directly on the base branch;
- resolving a `git stash pop` or `git pull` conflict;
- touching the user's own checkout or uncommitted work (backlog runs work only in worktrees);
- deleting files the run didn't create, or the user's own text in a task file;
- editing paths the repo's rule docs put off limits;
- pushing without `--push`;
- posting to Jira, Slack or any other external service;
- running migrations against a non-local database;
- starting, restarting or rebuilding an app whose `startCommand` is `null`.

## state.json

Task and `--auto` runs keep machine state in `$FORGE_HOME/<KEY>/state.json`. Rewrite it at every stage change and every engine result, **before** the next action:

```json
{
  "key": "KAN-1234", "run": 2, "mode": "auto",
  "repo": "/abs/app/repo", "app": "mts-next", "branch": "feature/KAN-1234-…", "base": "dev",
  "ui": true, "push": false, "maxCycles": 5,
  "stage": "engine",
  "engine": { "runIds": ["wf_…"], "lastStatus": "STOPPED", "lastReason": "…" },
  "prior": "<the last engine result's prior: tree, lanes, attempts, fixLog, owners, findings, seq>",
  "watch": { "workflowTask": "…", "runId": "wf_…", "scriptFile": "/abs/…/forge-loop-wf_….js", "watchdogTask": "…", "stalls": 0 },
  "status": "RUNNING"
}
```

`status` is `RUNNING`, `STOPPED` or `DONE`. `prior` is the last engine result's `prior` field, passed back unchanged so a relaunch keeps finding ids, attempts and the ledger and reviews only what changed. After a context compaction, re-read SKILL.md, this file, `state.json` and the last entries of `decisions.md` before the next action — a summary doesn't carry these rules.
