# Spec and UI check

Criteria, design capture and the Playwright UI check. Who does what:

- **task and auto modes:** the main session does § Workspace, § App and login (preflight item 7), § Criteria and § Design capture (step 1). The **engine** runs the `ui-checker` agent: in **author** mode in parallel with the implementation (`ui.author: true`), and in **update** mode as the `ui` lane of every verify round. The step 6 gate runs § Verdict itself; it never trusts the lane's summary.
- **Non-UI tasks:** only § Criteria applies; the criteria live in the run directory.
- **Standalone (`/forge ui <KEY>`):** the main session runs everything here itself and spawns the `ui-checker` directly (last section).

Only the main session can ask the user. Agents return questions; they never ask.

## Workspace

`$WS` = `~/dev/mts/ui-checks`, or `--ui-workspace <dir>`. A standalone Playwright project with its own local git history. App repos are never modified by the UI check.

```
$WS/
  apps.json          app registry: baseURL, repo, startCommand, testData, sign-in path, login labels
  auth.setup.ts      logs in once, caches the session in .auth/<app>.json (gitignored)
  lib/fixtures.ts    test / expect / evidence() every spec imports; records console and network errors
  scripts/task.mjs   init | status | auth | run | summary | verdict   (deterministic bookkeeping)
  VERSION            template version the workspace was last synced to
  tasks/<KEY>/
    meta.json        app, lastRun, lastFullRun (app commit the specs were last fully run against)
    jira.md          normalized task snapshot (diffed on re-run)
    criteria.md      AC1…ACn, AV1…AVn, clarifications, out of scope, test data
    design/          <nn>-<state>.png per screen/state + notes.md (older tasks may have figma/)
    *.spec.ts        specs; headers `// @criteria AC1, AC2` and `// @covers <globs>`
    defects.md       the report for a fixing agent
    .last-run/       results.json, html report, traces, screenshots (gitignored)
```

- **Bootstrap** when `$WS` doesn't exist: copy `${CLAUDE_SKILL_DIR}/ui-workspace-template/` to `$WS`, copy `apps.example.json` to `apps.json`, run `npm install` and `npx playwright install chromium`, and `git init` (local history only: never add a remote, never push).
- **Template sync:** when `$WS/VERSION` is missing or differs from the template's `VERSION`, copy `scripts/`, `lib/`, `auth.setup.ts`, `playwright.config.ts`, `tsconfig.json` and `VERSION` from the template over the workspace (never `apps.json` or `tasks/`), run `npx tsc --noEmit -p .`, and commit the workspace (§ Verdict, workspace commit rules).
- **Fix shared scripts in the template, never only in `$WS`**, or a fresh workspace loses the fix.
- **Keys:** a Jira key (`KAN-1234`) or a task slug (`T-add-csv-export`). `task.mjs` accepts any key.

## App and login

1. **Which app:** `--app`, else the task's component or labels, else the repo where the feature's code lives (match `repo` in `apps.json`). task mode: ask only if it's still unclear. auto: pick by where the code lives and log it.
2. **Probe:** `curl -s -o /dev/null -w '%{http_code}' <baseURL>` (with `--base-url URL`, export `UI_CHECK_BASE_URL` for every `task.mjs` call).
3. **Not up:**
   - `"startCommand": null` means the app runs outside this workspace (Docker, for example): only probe it, **never start, restart or rebuild it**. task mode: ask the user to start it. auto: stop with `STOPPED (app not running)`.
   - Otherwise, task mode: ask the user to start it, or offer to run `startCommand` in the background in the app repo. auto: run `startCommand` in the background and wait for HTTP 200, up to 3 minutes; still down: `STOPPED (app not running)`.
4. **Login:** before `tasks/<KEY>/` exists, run `node scripts/task.mjs auth --app <app>` (`auth <KEY>` fails without the folder). After `init`, run `node scripts/task.mjs auth <KEY>`.
   - `AUTH_OK`: the cached session is valid. Ask nothing.
   - `AUTH_REQUIRED`, `AUTH_FAILED` or `AUTH_2FA_REQUIRED`: ask the user before the check. In auto mode this is the only question allowed, and only in preflight. Options:
     - **Log in yourself (recommended):** `node scripts/task.mjs auth <KEY|--app app> --manual` opens a browser window; the user signs in there, including 2FA. Nothing is typed into the chat.
     - **Give email/password here:** pass them only as env vars on that one command (`UI_CHECK_EMAIL=… UI_CHECK_PASSWORD=… [UI_CHECK_OTP=…] node scripts/task.mjs auth …`). Never write them to a file, memory, a log or a report, and never pass them to an agent.
   - Only the browser session (`.auth/<app>.json`) is cached; the user is asked again only when it expires.
   - The session expires mid-run: task mode asks again; auto stops with `STOPPED (auth expired)`.
5. Note the app's `testData` entry in `apps.json` (or its absence) for § Criteria.

## Criteria

**1. Read the task.**
- **Jira key:** load the Atlassian tools with one `ToolSearch` call. `getAccessibleAtlassianResources` once per session for the cloud id, then `getJiraIssue` and `getJiraIssueRemoteIssueLinks`. Read the summary, description, acceptance-criteria fields, comments (later comments can override the description; note which), attachments and issue links. Design links (Figma, or a prototype URL such as `materialspace-ui-ochre.vercel.app/view/...`, often under "Design:") live in the description or the remote links. Also collect the design links of dependency tickets whose UI the task reuses. Missing or inaccessible issue: stop.
- **Snapshot:** summary, description as markdown, AC fields, comments as `author · date: text`, design URLs. Leave out volatile fields (status, assignee, timestamps). Save it as `$FORGE_HOME/<KEY>/jira.md` (the engine's reviewers read it; they have no Jira access) and, for UI tasks, as `$WS/tasks/<KEY>/jira.md`.
- **New UI task:** `node scripts/task.mjs init <KEY> --app <app>` first.
- **Re-run:** `diff -u tasks/<KEY>/jira.md <new snapshot>`. If it changed, summarize the change (task mode: to the user) and carry the changed parts into the criteria. Overwrite `jira.md` only after the criteria are updated.
- **No Jira:** the criteria come from the task text; there is no `jira.md`.

**2. Where criteria live.** UI tasks: `$WS/tasks/<KEY>/criteria.md`. Non-UI tasks: `$FORGE_HOME/<KEY>/criteria.md`, with every criterion tagged `(verify: unit test)` or `(verify: review)`. The path goes into the engine's `spec.criteria`; each task card lists the criterion ids it satisfies (`verify`).

**3. Format.**

```markdown
# KAN-1234 — <summary>
App: mts-next · Entry: /projects/:id/layout (as user with role X)

## Acceptance criteria
- **AC1** <one observable, checkable behavior> _(source: description §2)_
- **AC2** ... _(source: comment by <name> 2026-11-03 — overrides description)_
- **AC3** ... _(source: clarification)_
- **AC4** <behavior no browser can observe, e.g. a server-side rule> _(source: description §3)_ (verify: unit test)
- **AV1** <screen/state "Manage hardware list" per design/02-list.png: header "Manage hardware · All items in the project"; then description text; then "Exclude unit types (optional)" select; then collapsible Type rows "(n sub types · m items)"; footer: summary left, Cancel + Apply right> _(source: design)_

## Clarifications
- Q: <question> → A: <answer> (2026-11-09)
- Q: <question> → A: <guess> (auto-assumed)

## Out of scope
- <things the task itself excludes, and why>

## Test data / preconditions
- <project/layout that must exist, role, feature flag...>
- Writable: <apps.json testData entry the specs may modify | "none — specs create and delete their own data" | "none">
```

**4. Rules.**
- **Every requirement of the task becomes a criterion**, also the ones a browser can't show. Those are tagged `(verify: unit test)` or `(verify: review)` at the end of the line: no Playwright spec, `verdict` lists them under `outsideBrowser`, and a developer's test (named with the id) or the task-fit reviewer must confirm them. Nothing goes to "Out of scope" because it's hard to test; that section is only for what the task itself excludes.
- Every other criterion is **observable in the browser**: a visible element, text, state, navigation, validation message, persisted value after reload, or the request the UI sends. Split compound requirements. **Ids are stable:** never renumber; mark a removed one `~~AC4~~ (removed: <reason>)`.
- **Ask the code before the user:** grep the app repo for routes, component names, labels, i18n strings and permission names. A question is legitimate only when the code and the task together don't settle it.
- **When to ask:** expected values are missing ("show an error": which text?), the route or role is unclear, a criterion can't be observed, description and comments contradict each other, test data is needed and unknown, or a requirement has two reasonable readings.
  - task mode: `AskUserQuestion`, at most 4 questions per call, batched; name the criterion and offer your best guess as the first option. Record every answer under Clarifications. A skipped question makes the criterion `(unverified: <why>)`, left out of the specs.
  - auto: take the best guess, record it as `A: <guess> (auto-assumed)`, and log it in `decisions.md`.
- **Visual criteria (`AV*`) are concrete, one per screen or state in the design:** verbatim texts, element order, placement (header/body/footer, left/right), and the control type of each element (select, tabs, toggle group, button). "Matches the design" alone is not a criterion. Every captured screen/state gets an AV, and every AV names its screenshot `design/<nn>-<state>.png` in its text (`verdict` checks the file exists).
- **Design fidelity rule:** the design is the source of truth for **layout, wording, structure, element order and states**. **Controls** (inputs, selects, autocompletes, buttons, chips, tabs) use the app's existing styles and variants, not the design's look. A layout, wording or missing-element difference is a defect; a control that differs only because it is the app's standard variant is not. A user request mid-run to "follow app styling" applies to controls only.
- **Writable test data:** a persistence criterion ("saved after reload") needs data the specs may change: the app's `testData` in `apps.json`, or data the spec creates and deletes itself. Never write to shared fixtures. Neither possible: task mode asks for a writable project (and adds it to `apps.json`); auto tags the criterion `(unverified: no writable test data)`, which makes the verdict `INCOMPLETE` and the run `STOPPED`. Intercepting the save request proves the payload, not persistence.
- **Never mock backend reads the feature depends on.** Specs hit the real backend for reads; only writes to shared fixtures and deliberate failure injection may be intercepted. A fully mocked backend once let a feature pass 24/24 specs while it was unreachable in the real app. No real data for a criterion: mark it unverified / ask for data instead of mocking.
- **Approval:** task mode shows the criteria list (ids + one line each) and gets it approved on the first run and whenever criteria changed. auto approves automatically.

## Design capture

Any design link counts: a Figma URL or a live prototype. Include the dependency tickets' designs when the task reuses their UI. **Never start implementing UI without having seen the design.**

- **Figma:** load the Figma tools with one `ToolSearch` query `+figma`. If only `authenticate` is available, the user must authenticate (task mode: ask; auto: a preflight question). Export each linked frame/node to `tasks/<KEY>/design/<nn>-<slug>.png`.
- **Live prototype:** open it in a real browser: the chrome-devtools MCP (`new_page`) when it's available, otherwise a short Playwright script run from `$WS` (`node -e` with `chromium.launch()`; `@playwright/test` is installed there). Never use the user's signed-in Chrome profile. **Click through the whole flow the task describes**, not just the landing page: every menu, modal, nested view, tab and dropdown, and the before/after states ("Not set yet" → "Set" + Edit, empty → filled, disabled → enabled Apply). Save one screenshot per state straight into `tasks/<KEY>/design/<nn>-<state>.png`, and take the a11y text snapshot of each state for the exact strings.
- **`design/notes.md`:** per screenshot, the screen/state name, verbatim texts, element order and placement, the control type of each element, and the `AV<n>` it maps to. Note what the design shows that the task doesn't mention: it's in scope unless the task contradicts it.
- **Coverage check:** every screen and state the task's flow mentions has a screenshot and an AV before step 2 starts.
- **Unreachable design** (fetch fails, no browser, auth needed): task mode asks the user to fix the access or send screenshots. auto: a preflight question; unanswered → `STOPPED (design unavailable)`. Never continue with the AVs marked unverified.
- **Re-capture** on a re-run when the design links in `jira.md` changed or the prototype's version label changed.
- The engine's `spec.design` points at the `design/` folder, and each UI task card lists the screenshots it implements; developers Read them before writing code.

## Verdict

`node scripts/task.mjs verdict <KEY>` (run it yourself in `$WS`). **Its `verdict` field is the result of the check; nobody words their own** — not the ui-checker, not the `Result:` line of `defects.md`, not you.

- `PASS`: every browser criterion has a test that ran and passed in a full run against the app's current code; no test failed, was flaky or was skipped; no criterion is unverified; every `AV*` has its design screenshot; the specs contain no `waitForTimeout`/`skip`/`fixme`/`only`; `defects.md` has no open defects, blockers or questions.
- `FAIL`: a test fails, or `defects.md` lists an open defect.
- `INCOMPLETE`: nothing fails, but something isn't proven; the `incomplete` array says what. **Not a pass.** Spec problems (a criterion without a test, a forbidden construct, a filtered last run, a stale `defects.md`) go back to the ui-checker; unverified criteria, missing design capture, no writable test data or a blocked environment can't be fixed by it.

**Print** a short result: the verdict, the counts from the JSON (criteria passed, open defects, fixed since last run, blocked, unverified, outside the browser), the `incomplete` reasons, one line per open defect (`D3 [major] AC4 — <title> → <suspected file:line>`), the `outsideBrowser` criteria still needing a unit test or a reviewer, and the absolute path of `defects.md`. Quote the verdict exactly; never summarize it more kindly than the JSON.

**Workspace commit** after every check (also after a template sync): `git -C $WS add -A && git -C $WS commit -m "[<KEY>] ui-check: <n> criteria, <m> open defects"`. A single `-m`, no trailers, local only: never add a remote, never push.

## Standalone (`/forge ui <KEY>`)

Flags: `--app mts-next|user-manager`, `--base-url URL`, `--ui-workspace <dir>`, `--run-only` (skip to step 6 and run the existing specs unchanged — only when the user asks, or right after the same check made the specs; by default re-runs update the specs), `--criteria-only` (stop after step 3).

0. **Key:** from the argument, else from the app repo's branch name (`feature/KAN-1234-...`), else ask. **Mode:** `new` when `tasks/<KEY>/` doesn't exist, else `update`.
1. **Workspace:** § Workspace (bootstrap, template sync).
2. **Criteria:** § Criteria, with task-mode questions and approval.
3. **Design capture:** § Design capture.
4. **App and login:** § App and login.
5. **Work list** (update mode): `node scripts/task.mjs status <KEY>`, and build the list from it:
   - task or criteria changed → new, changed or removed AC ids;
   - code changed → `specs[].stale` lists the changed files each spec covers (when `changedSinceLastRun.files` is null with a note, treat every spec as possibly stale);
   - `uncoveredCriteria` → specs to write; `unknownCriteriaInSpecs` → specs to remove or retag;
   - open defects in `defects.md` → re-verify them.
   Even when nothing is stale the agent runs the whole suite: UI changes outside the `@covers` globs can still break flows.
6. **Spawn the `ui-checker`** with the Agent tool (`subagent_type: "ui-checker"`, or `forge:ui-checker` for a marketplace install) and **without the `name` parameter** — named agents hang as teammate panes; keep the returned agent id for `SendMessage`. The prompt is self-contained and starts with `MODE: UPDATE · UI check for <KEY>` (or `AUTHOR` / `RUN-ONLY`), then:
   - the workspace path, `<KEY>`, the app, the absolute app-repo path, and its rule docs from `find_rules.sh` (for selectors and structure; never edited);
   - the work list with the reason for each item;
   - the paths of `criteria.md`, `design/notes.md` and every `design/*.png`, and the design fidelity rule quoted from § Criteria;
   - the app repo's current branch and commit;
   - "Don't ask the user. Return questions in your report."
   
   When it returns:
   - **Questions:** ask the user (batched), record the answers in `criteria.md`, then `SendMessage` the same agent id so it doesn't start cold.
   - **Blocked** (app down, auth expired, missing test data): fix it with the user, then `SendMessage` the agent to continue.
   - **No report** within 20 minutes of its last sign of progress: `SendMessage` it once for its state. Still silent 5 minutes later: stop it and spawn a fresh `ui-checker` in update mode (specs and `.last-run/` are on disk). Don't take over its job inline unless the second one stalls too.
   - Otherwise read `tasks/<KEY>/defects.md` and check it: every open defect has a criterion, repro steps, expected vs actual, evidence paths and a repro command.
7. **Verdict:** § Verdict (run it, print the result, commit the workspace).
8. **Defects open:** offer to fix them with `/forge` — an engine run with `stages: ["checks", "verify"]`, the open defects as `findings` (id, `file:line`, problem) and the UI lane on, so it loops until the verdict is `PASS`. Or the user fixes them; a later `/forge ui <KEY>` in update mode re-checks the specs that cover the changed code.
