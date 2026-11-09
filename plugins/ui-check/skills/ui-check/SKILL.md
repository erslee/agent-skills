---
name: ui-check
description: Check a UI feature against its Jira task — reads the task (description, acceptance criteria, comments, linked Figma), turns it into numbered testable criteria, asks the user about anything ambiguous, generates or updates Playwright specs in a per-task folder (~/dev/mts/ui-checks/tasks/<KEY>/), runs them against the local dev app, and writes a defects.md that a fixing agent can act on. Re-running on the same task updates the specs when the Jira task or the code changed. Use when asked to "check the UI for KAN-1234", "ui-check", "verify the task in the browser with Playwright", or from dev-pipeline's UI-check step when the task has a Jira key.
argument-hint: "<JIRA-KEY> [--app mts-next|user-manager] [--run-only | --criteria-only] [--base-url URL] [--auto]"
---

# UI check (Jira → criteria → Playwright → defects)

> **Called by `auto-mode`** (args contain `--auto`): never ask the user. Take your best-guess answer for every question and record it as `(auto-assumed)` in `criteria.md`; also return every auto-answer so auto-mode can log it in `~/dev/mts/auto-mode/<KEY>/decisions.md`. Approve criteria automatically. Login was handled in auto-mode's preflight; if it is needed again, return `BLOCKED: auth` instead of asking.

You orchestrate in the main session: Jira, clarifications, Figma, login and the user's decisions happen here, because only the main session can ask the user. Writing, running and triaging specs is delegated to the `ui-checker` agent, which keeps Playwright output, traces and screenshots out of this context.

**Workspace:** `~/dev/mts/ui-checks` (`$WS` below). It is a standalone Playwright project; app repos are never modified by this skill.

```
$WS/
  apps.json                 app registry: baseURL, repo path, sign-in path, login labels
  auth.setup.ts             login once, cache session in .auth/<app>.json (gitignored)
  lib/fixtures.ts           `test`/`expect`/`evidence()` every spec imports; records console/network errors
  scripts/task.mjs          init | status | auth | run | summary  (deterministic bookkeeping)
  tasks/<KEY>/
    meta.json               app, lastRun, lastFullRun (git commit the specs were last fully run against)
    jira.md                 normalized snapshot of the Jira task (diffed on re-run)
    criteria.md             numbered acceptance criteria AC1..ACn + clarifications + out of scope
    figma/                  exported Figma frames + notes.md (when the task links Figma)
    *.spec.ts               Playwright specs; header tags `// @criteria AC1, AC2` and `// @covers <globs>`
    defects.md              the final report — input for a fixing agent
    .last-run/              results.json, html report, traces, screenshots (gitignored)
```

## 0. Inputs and bootstrap

1. **Jira key.** From the argument. If missing, take it from the current app repo's branch name (`feature/KAN-1234-...`). If still unknown, ask.
2. **Workspace.** If `$WS` doesn't exist, create it: copy `workspace-template/` from this skill's directory to `$WS`, copy `apps.example.json` to `apps.json`, then `npm install` and `npx playwright install chromium`, and `git init` (local history of the specs; never add a remote or push).
3. **Mode.**
   - `--run-only`: skip to step 6 and run the existing specs unchanged. Use this only when the user asks for it or right after the same check made the specs. **Note: by default, re-runs still update specs (step 2).**
   - `--criteria-only`: run steps 0–3 (Jira snapshot, criteria, Figma), then stop. Used by `auto-mode` before any code exists. It then spawns `ui-checker` itself in **author** mode (see step 6).
   - Otherwise: **new** if `tasks/<KEY>/` doesn't exist, else **update**.

## 1. Read the Jira task

- Get the cloud id with `getAccessibleAtlassianResources` (once per session), then `getJiraIssue` for the key. Read the summary, description, acceptance-criteria custom fields, comments (later comments can override the description; note which ones), attachments, issue links and `getJiraIssueRemoteIssueLinks` (Figma links often live there). Load these Atlassian tools with one `ToolSearch` call.
- Write a normalized snapshot to the scratchpad: the summary, the description as markdown, the AC field, comments as `author · date: text`, and the Figma URLs. Leave out volatile fields (status, assignee, updated timestamps).
- **New task:** `node scripts/task.mjs init <KEY> --app <app>`. Choose the app from `--app`, from the task's component or labels, or from where the feature's code lives. Ask only if it's still unclear. Save the snapshot as `tasks/<KEY>/jira.md`.
- **Update:** `diff -u tasks/<KEY>/jira.md <new snapshot>`. If it changed, show the user a short summary of the changes and carry the changed parts into step 2. Overwrite `jira.md` only after the criteria have been updated.

## 2. Criteria — and ask when unsure

Write or update `tasks/<KEY>/criteria.md` in this format:

```markdown
# KAN-1234 — <summary>
App: mts-next · Entry: /projects/:id/layout (as user with role X)

## Acceptance criteria
- **AC1** <one observable, checkable behavior> _(source: description §2)_
- **AC2** ... _(source: comment by <name> 2026-11-03 — overrides description)_
- **AC3** ... _(source: clarification)_
- **AV1** <visual: matches Figma frame "Hardware panel" — spacing/typography/colors> _(source: figma)_

## Clarifications
- Q: <question> → A: <answer> (2026-11-09)

## Out of scope
- <things the task mentions but that aren't checked here, and why>

## Test data / preconditions
- <project/layout that must exist, role, feature flag...>
```

Rules:
- Each criterion must be **observable in the browser**: a visible element, text, state, navigation, validation message, persisted value after reload, or the request the UI sends. Split compound requirements into separate criteria. Keep IDs stable across updates: never renumber; mark removed ones `~~AC4~~ (removed: <reason>)`.
- **Find out from the code before asking the user:** grep the app repo for routes, component names, labels, i18n strings and permission names. A question is legitimate only when the code and the task together don't settle it.
- **Ask the user (AskUserQuestion, at most 4 questions per call, batched) when:** expected values are missing ("show an error": which text?), the route or role to test with is unclear, a criterion can't be observed in the UI, the description and comments contradict each other, test data is needed and you don't know which data to use, or a requirement could reasonably mean two different things. For each question, name the AC and offer your best guess as the first option. Record every answer under Clarifications.
- Don't guess silently. If the user skips a question, mark the criterion `(unverified: <why>)` and leave it out of the specs.
- **First run, or when criteria changed:** show the criteria list (IDs plus one line each) and get approval before generating specs.

## 3. Figma (when the task links Figma)

- Load the Figma tools with one `ToolSearch` query `+figma`. If only `authenticate` is available, ask the user to authenticate (or to skip the visual check).
- For each linked frame or node: save a screenshot to `tasks/<KEY>/figma/<slug>.png`, and record the key specs in `figma/notes.md` (texts, font size and weight, colors as hex, spacing, sizes, component states), each mapped to an `AV<n>` criterion and the UI region it corresponds to.
- On update, re-export only when the Figma links in `jira.md` changed.

## 4. Preflight: app and login

1. **App running:** `curl -s -o /dev/null -w '%{http_code}' <baseURL>` (with `--base-url`, pass `UI_CHECK_BASE_URL`). If it isn't up, ask the user to start it, or offer to start `startCommand` from `apps.json` in the background in the app repo.
2. **Login:** `node scripts/task.mjs auth <KEY>`.
   - `AUTH_OK`: the cached session is valid; ask nothing.
   - `AUTH_REQUIRED`, `AUTH_FAILED` or `AUTH_2FA_REQUIRED`: **ask the user for credentials before the check**, with these options:
     - **Log in yourself (recommended):** run `node scripts/task.mjs auth <KEY> --manual`. A browser window opens and the user signs in, including 2FA. Nothing is typed into the chat.
     - **Give email/password here:** pass them only as env vars on that one command (`UI_CHECK_EMAIL=… UI_CHECK_PASSWORD=… [UI_CHECK_OTP=…] node scripts/task.mjs auth <KEY>`). Never write them to a file, memory or the report, and never pass them to the agent.
   - Only the browser session (`.auth/<app>.json`) is cached. The user is asked again only when it expires.

## 5. Decide what to update (update mode)

Run `node scripts/task.mjs status <KEY>` and build the agent's work list from:
- **Jira or criteria changed** → new, changed or removed AC IDs.
- **Code changed** → `specs[].stale` lists the changed files each spec covers. When `changedSinceLastRun.files` is null with a note, treat every spec as possibly stale.
- **`uncoveredCriteria`** → specs to write. **`unknownCriteriaInSpecs`** → specs to remove or retag.
- **Open defects** in `defects.md` → re-verify them.
- Even when nothing is stale, the agent runs the whole suite. UI changes outside the `@covers` globs can still break flows.

## 6. Delegate to `ui-checker`

Spawn the `ui-checker` agent with a self-contained prompt:
- the workspace path, `<KEY>`, the app name, the absolute path of the app repo, and the paths of `conventions.md` / `CLAUDE.md` in the app repo (for reading selectors and structure; never edited)
- the mode (new, update, run-only or **author**), plus the work list from step 5 with the reason for each item
  - **author** mode: the feature is being implemented in parallel and doesn't exist yet. Write and typecheck the specs; don't run them; don't write `defects.md`. The caller may `SendMessage` the planned file list and component names later.
  - The first **update** run after author mode reconciles the drafts with the real code: locator mismatches are spec bugs, not defects.
- the paths of `criteria.md` and `figma/notes.md`, and the `figma/*.png` files
- the current branch and commit of the app repo
- "Don't ask the user. Return questions in your report."

When it returns:
- **Questions:** ask the user (batched), record the answers in `criteria.md`, and continue the same agent with `SendMessage` so it doesn't start cold.
- **Blocked** (app down, auth expired mid-run, missing test data): fix it with the user, then continue the agent.
- Otherwise read `tasks/<KEY>/defects.md` and check it. Every open defect must have a criterion, repro steps, expected vs actual, evidence paths and a repro command.

## 7. Report

Print a short result: PASS or FAIL, counts (criteria passed, defects open, fixed since last run, blocked, unverified), then one line per open defect (`D3 [major] AC4 — <title> → <suspected file:line>`), and the absolute path of `defects.md`.

- **Called from `dev-pipeline`:** hand the `defects.md` path to the configured fixer. After the fixes, re-run this skill in update mode (not `--run-only`), within the pipeline's fix-cycle limit. Fixes change the code, so the specs that cover it are re-checked.
- Then commit the workspace changes locally (`git -C $WS add -A && git -C $WS commit -m "[<KEY>] ui-check: <n> criteria, <m> open defects"`). This is the workspace's own local repo. Never push it.
