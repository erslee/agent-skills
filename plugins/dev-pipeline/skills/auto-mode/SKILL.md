---
name: auto-mode
description: Run a Jira task fully unattended, end to end — criteria from Jira, then dev-pipeline (automatic mode, defaults instead of questions) with Playwright specs authored in parallel → ui-check loop until it passes → Codex final-review loop (task fit + conventions.md + correctness) until it passes → /simplify → final ui-check (failure restarts the whole cycle) → commit via the commit skill with an auto-chosen branch and a ≤5-word message. Every decision it makes on its own is logged to ~/dev/mts/auto-mode/<KEY>/. Use when asked to "auto-mode KAN-1234", "run this task automatically", "do the Jira task end to end without asking". Not for tasks without a Jira key or for exploratory work.
argument-hint: "<JIRA-KEY> [--push] [--max-cycles N]"
disable-model-invocation: false
---

# Auto mode (Jira task → committed change, no questions)

You orchestrate in the main session. The user has handed the whole task over: **never ask the user anything** after preflight (step 0). Wherever a sub-skill would ask, apply the **headless rules** below, record the decision in `decisions.md` (see "Decision log"), and keep going.

```
 0 preflight ──► 1 criteria (from Jira)
                     │
          ┌──────────┴───────────┐  parallel
          ▼                      ▼
   A dev-pipeline        A∥ ui-checker drafts specs (background)
          └──────────┬───────────┘
                     ▼  both done
   ┌──────► B ui-check ──fail──► dev-pipeline fix ──┐
   │            ▲                                   │
   │            └───────────────────────────────────┘
   │          pass
   │            ▼
   │        C Codex review ──fail──► dev-pipeline fix ──┐
   │            ▲                                 │
   │            └─────────────────────────────────┘
   │          pass
   │            ▼
   │        D /simplify ──► verify
   │            ▼
   └──fail── E final ui-check
                │ pass
                ▼
            F commit (+push if --push) ──► G report
   (an E failure restarts at A with the new defects)
```

## Arguments and defaults

- `<JIRA-KEY>`: required. If missing, take it from the branch name (`feature/KAN-1234-...`). If there is still no key, stop. This is the one preflight failure that can't be guessed.
- `--push`: push after the commit. **Default: no push.** The user confirms pushes per run, so pushing needs this flag.
- `--max-cycles N`: the loop cap (default **5**). The caps exist so a loop that can't converge stops instead of burning tokens forever:
  - inner loops (B and C): at most N fix cycles each, per outer cycle;
  - outer restarts (E → A): at most 3.
  - **Stall rule:** if a fix cycle finishes with the same failing criteria/findings as the one before *and* no new diff, the loop has stalled. Stop it at once instead of waiting for the cap.
  - When a cap or stall hits: stop, **do not commit**, and go to step G with status `STOPPED`.

## Decision log — `~/dev/mts/auto-mode/<KEY>/`

Every choice that a normal run would have put to the user is written here, so the user can review it afterwards. The folder sits outside every app repo, so the commit never picks it up. On a repeat run for the same key, append a new `## Run <n> — <date>` section to each file; never overwrite an earlier run.

```
~/dev/mts/auto-mode/<KEY>/
  jira.md        Jira snapshot (from preflight); the Codex reviewer reads it
  decisions.md   every decision you made on your own (format below)
  timeline.md    one line per stage change: time · stage · result
  report.md      the final report from step G
  links.md       absolute paths to criteria.md, defects.md, the spec folder, the branch and the commit
```

`decisions.md` entries are numbered `DEC-1`, `DEC-2`, … across the whole run:

```markdown
### DEC-4 · A dev-pipeline 1.5 · solution approach
- **Question:** store custom sizes on the layout or on the hardware item?
- **Chosen:** on the hardware item
- **Alternatives:** on the layout — rejected: would duplicate the size per layout
- **Why:** matches how `HardwareItem.dimensions` already works (src/…/hardware.ts:42)
- **Impact / how to undo:** files X, Y; reverting the commit undoes it
```

**What counts as a decision:**
- the chosen proposal and the rejected alternatives;
- the approved task plan;
- the run config;
- every Jira ambiguity and how you resolved it;
- every ui-check clarification you auto-answered (also kept as `(auto-assumed)` in `criteria.md`);
- every ui-checker or Codex question you answered;
- every out-of-plan file, and why it was needed;
- every review finding you judged non-blocking or dismissed, and why;
- every defect you classed as a broken spec or an environment problem;
- every simplification you reverted;
- the branch name and the commit message.

If you're unsure whether something counts, log it. Write each entry **when you make the decision**, not at the end, so the log survives a crash. Also post a one-line status in chat at every stage change.

## Headless rules

These override the asking steps in `dev-pipeline`, `ui-check` and `commit` for this run. Pass `--auto` in the args whenever you invoke one of them. Every row below produces a `decisions.md` entry.

| Where the sub-skill asks | What auto-mode does instead |
|---|---|
| dev-pipeline 1.5 solution proposal | Pick the approach you'd recommend. |
| dev-pipeline 2.5 task plan | Approve every task as planned. |
| dev-pipeline 2.6 run mode | **Automatic.** |
| dev-pipeline 2.7.1 run config | Implementer: **Claude** `principal-developer` (or inline for small tasks). Per-task reviewer: **Claude**, risk-scaled per 2.7.2. Fixer: **Claude** `principal-developer`. **Final reviewer: Codex**, with the prompt from step C. Effort **high** for every role. UI check **no** and commit **no**: auto-mode owns both. |
| dev-pipeline 3.0 Codex question / Codex asks something | Not asked (Claude implements). If Codex asks something during a review, answer with the technical default inside scope (`--resume`). |
| dev-pipeline "file outside the approved list" / scope change | Allowed when the task needs it. A change that would contradict the Jira task is not allowed: pick the reading closest to the task. |
| dev-pipeline 3-cycle fix limit | Replaced by `--max-cycles` and the stall rule above. |
| dev-pipeline 7 optional code review | Skipped (step C is the review). |
| Ambiguous Jira requirement | Choose the most reasonable reading, backed by the code, comments and Figma. |
| ui-check 2 clarification questions | Take your best-guess option (the one you'd list first) and record it in `criteria.md` as `A: <guess> (auto-assumed)`. |
| ui-check 2 criteria approval | Approve automatically. |
| ui-check 4 app not running | Start `startCommand` from `apps.json` in the background and wait for HTTP 200, up to 3 minutes. |
| ui-check 4 login | Done in preflight (step 0). If the session expires mid-run, that is a blocker: stop with `STOPPED (auth expired)`. |
| ui-checker returns questions | Answer them yourself under the same best-guess rule, then `SendMessage` the agent to continue. |
| commit: task name | The Jira key. |
| commit: branch name | `feature/<KEY>-<kebab, 2–5 words from the Jira summary>`, e.g. `feature/KAN-5143-custom-hardware-sizes`. Already on `feature/<KEY>-…`: commit there. On another feature branch: go back to `dev` first (see step 0). |
| commit: message | `[<KEY>] <imperative, at most 5 words>`, e.g. `[KAN-5143] Add custom hardware sizes`. The key prefix doesn't count toward the 5 words. |
| commit: push | Only with `--push`. |
| commit: background review | Skipped. |

Things that are **never** automated, even here: force-push, amend or history rewrite, committing on `main`/`master`, resolving a `git stash pop` conflict, posting to Jira, or deleting files the task didn't create. If one of these comes up, stop with `STOPPED`.

## 0. Preflight (the only point where the run may stop before starting)

Do everything that could need a human **now**, so the rest of the run is unattended.

1. **Jira:** load the Atlassian tools with one `ToolSearch` call. Fetch the issue (summary, description, AC fields, comments, links, Figma). Missing or inaccessible: stop.
   - Save a snapshot to `~/dev/mts/auto-mode/<KEY>/jira.md`: the summary, the description as markdown, the AC fields, and the comments (later comments can override the description).
   - The Codex reviewer reads this file. It starts cold and has no Jira access.
2. **Codex:** check that the Codex plugin is installed. Either the `codex:codex-rescue` agent type is available, or `~/.claude_mts/plugins/cache/openai-codex/codex/*/scripts/codex-companion.mjs` exists.
   - Read the model id from `~/.codex/config.toml`. Run the companion's `task-resume-candidate --json` check, as `codex:rescue` instructs.
   - If Codex is missing, or the model is rejected: use `code-reviewer` for the final review instead, and log that as a decision. Don't stop.
3. **Repo:** find the app repo the task belongs to (from the task's component or labels, or where the code lives; under `~/dev/mts`). `cd` there.
4. **Git state:**
   - The working tree must be clean (`git status --porcelain` is empty). Otherwise stop: unrelated changes would end up in the commit.
   - On `main`/`master`, or on a feature branch for a different key: `git checkout dev && git pull`.
   - On `dev`: `git pull`.
   - On `feature/<KEY>-…`: stay there.
5. **UI or not:** if the task has nothing observable in a browser (backend-only, a migration or tooling), mark the UI stages (1, A∥, B, E) as `N/A`, log that as a decision, and skip the next item.
6. **App and login:** check that the app answers (start it if not, as in the headless table). Bootstrap `~/dev/mts/ui-checks` per ui-check step 0 if it's missing. Then run `node scripts/task.mjs auth <KEY>` there.
   - `AUTH_OK`: continue.
   - Otherwise this is the **only** question auto-mode may ask: run `auth <KEY> --manual` and tell the user to sign in in the browser window. If they don't, stop.
7. **Keep the Mac awake:** start `caffeinate -ims` in the background (as dev-pipeline describes) and stop it when the run ends, however it ends.
8. **Set up:**
   - Create `~/dev/mts/auto-mode/<KEY>/` with `decisions.md`, `timeline.md` and `links.md`.
   - `TaskCreate` the stages.
   - Post `auto-mode KAN-1234: starting — <summary>`.

## 1. Criteria first

Criteria come from Jira only, not from the code, so they can be written before any code exists. They are the shared spec that both the implementer and the test writer work from.

Invoke `ui-check --auto --criteria-only <KEY>`. This runs ui-check steps 0–3: Jira snapshot, `criteria.md` (questions auto-answered), and the Figma export. It stops before spawning the agent. Log every auto-answer in `decisions.md`, and put the path of `criteria.md` in `links.md`.

## A ∥ A∥ — implement and draft specs in parallel

Start both in the **same turn**:

- **A∥ — spec drafting (background).** Spawn the `ui-checker` agent (name it `ui-specs-<KEY>` so you can `SendMessage` it) in **author mode**, using the self-contained prompt from ui-check step 6 with mode `author`. It writes the `*.spec.ts` files from `criteria.md`, the Figma notes, and the current app code, then typechecks them. It does **not** run them and does **not** write `defects.md`, because the feature doesn't exist yet. It writes only inside `ui-checks/tasks/<KEY>/` and only reads the app repo, so it never collides with A.
- **A — dev-pipeline (main session).** Invoke the `dev-pipeline` skill with args `--auto <KEY>: <summary>`. Give it the Jira content plus the path to `criteria.md` as the acceptance spec, and follow it under the headless rules. It runs repo check → research → proposal → plan → automatic loop, which includes per-task reviews and its whole-diff review. It ends **without** a UI check and **without** a commit.
  - **Once the task plan is approved (dev-pipeline 2.5),** `SendMessage` `ui-specs-<KEY>` with the planned file list and any new component names, labels, routes and `data-testid`s from the proposal. The agent uses them for its locators and `@covers` globs.

On an outer **restart** (from E), A narrows to "fix these failing criteria/defects: <defects.md path>", plus the original task for context. Skip research when the context is already in this session. A∥ is not repeated; the specs already exist.

Leave A only when typecheck, lint and tests pass **and** the A∥ agent has reported back. If it is still running, wait for its notification; don't poll. Answer any questions it returned (log them) and `SendMessage` it if it needs to finish.

## B. UI loop

1. Invoke `ui-check --auto <KEY>` in **update** mode (never `--run-only`). It reconciles the draft specs with the real code first: locators that the implementation named differently are spec bugs and get fixed by the ui-checker, not reported as defects. Then it runs them.
2. **PASS:** go to C.
3. **FAIL:** run a **dev-pipeline fix pass**: invoke `dev-pipeline` with `--auto fix <KEY>`. The task is the open defects in `tasks/<KEY>/defects.md`, each with its suspected `file:line`. Skip the proposal and plan for one-file fixes, and treat each defect as one task otherwise. Then go back to B1.
4. Defects the ui-checker triaged as **broken spec** or **environment** are not product bugs; log the triage. The ui-checker fixes broken specs itself. Environment problems (app crashed, data missing) get one restart attempt of the app; then stop with `STOPPED`.

## C. Review loop — Codex final review

1. Run the final review with **Codex**: spawn the `codex:codex-rescue` agent (`subagent_type: "codex:codex-rescue"`). Its prompt starts with `--fresh --model <id from ~/.codex/config.toml> --effort high`, followed by the review prompt below.
   - Use the agent, not the native `codex review` command (it takes no effort or model flags) and not `/code-review` (user-triggered only).
   - If preflight fell back to `code-reviewer`, give it the same prompt.
2. The review prompt has to be self-contained, because Codex starts cold. Fill in the paths:

   ```
   READ-ONLY CODE REVIEW. Do not edit, create or delete any file. Do not commit.

   Repo: <abs app repo path>, branch <branch>. Review the whole change:
   `git diff dev...HEAD` plus uncommitted changes (`git diff`, `git status` for new files).

   Read these first, fully:
   - Task description: <abs path>/auto-mode/<KEY>/jira.md (later comments override the description)
   - Acceptance criteria: <abs path>/ui-checks/tasks/<KEY>/criteria.md (if present)
   - Conventions: <every conventions.md path found by dev-pipeline 0.5> — binding rules;
     the nearest one to a file wins for that file; conventions.md wins over CLAUDE.md.
   - Also: <CLAUDE.md / AGENTS.md paths>

   Check, and report under these three headings:
   1. TASK FIT — does the implementation do what the task description and every
      acceptance criterion ask? List each requirement/AC as done / partial / missing,
      with file:line. Flag behaviour the task did not ask for (scope creep).
   2. CONVENTIONS — does every changed file follow conventions.md? For each violation,
      quote the rule (file + section) and give the offending file:line.
   3. CORRECTNESS — bugs, broken edge cases, security issues, type holes.

   For each finding: severity BLOCKING or NON-BLOCKING, file:line, what is wrong,
   and the fix in one line. BLOCKING = a missing/partial requirement, a conventions.md
   violation, a bug, or a security issue. End with a line `VERDICT: PASS` (no blocking
   findings) or `VERDICT: FAIL (<n> blocking)`.
   <on rounds 2+: "Earlier blocking findings, now claimed fixed — confirm each: …">
   ```

3. Check the findings before you act on them: open each cited `file:line`.
   - A finding that is plainly wrong (the code doesn't say that, or the rule doesn't exist in `conventions.md`) is dismissed and logged as a decision, with the reason.
   - If Codex stops to ask a question, answer it with the technical default via `--resume`, and log it.
4. **`VERDICT: PASS`**, or no blocking findings left after checking: go to D. Log each non-blocking finding left unfixed as a decision.
5. **Blocking findings:** run a dev-pipeline fix pass (`--auto fix <KEY>`) with the findings as its task, then go back to C1. Each round starts with a **fresh** Codex review (`--fresh`) and lists the earlier findings, so Codex confirms they're fixed.

## D. Simplify

1. Invoke the `simplify` skill (via the Skill tool) on the current diff.
2. Re-run typecheck, lint and tests. If simplify broke something, fix it inline. If you can't, undo just that simplification by editing the code back, log it, and continue.

## E. Final UI check

1. Run `ui-check --auto <KEY>` in update mode.
2. **PASS:** go to F.
3. **FAIL:** **restart from A** with the new defects (outer restart, cap 3). The whole cycle runs again, A → B → C → D → E, because code changed after the review.

## F. Commit

Invoke the `commit` skill with `--auto`, following the headless commit rows: task name = key, branch auto-named, message of at most 5 words, `fm:fix` if present, no background review, and a push only with `--push`. Log the branch and the message. Then commit the ui-checks workspace locally, as ui-check step 7 says.

## G. Report

Stop `caffeinate` first. Then write `report.md`, finish `links.md`, and print:

```
auto-mode KAN-1234: DONE | STOPPED (<reason>)
branch  feature/KAN-1234-…   commit <hash> "[KAN-1234] …"   pushed: no
cycles  outer 1 · ui 3 · review 2
ui      14/14 criteria pass  (defects.md: <abs path>)
review  clean · 2 non-blocking left: …
decided 11 on my own — review: ~/dev/mts/auto-mode/KAN-1234/decisions.md
```

List the decisions most worth checking first: scope interpretations, auto-assumed criteria, and dismissed findings.

For `STOPPED`, add what failed last, what was tried, and the state of the working tree. Code is left uncommitted on purpose so the user can decide what to do with it.
