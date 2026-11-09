# ui-check

Jira-driven UI checks for Claude Code.

`/ui-check KAN-1234`:
1. reads the Jira task (description, acceptance criteria, comments, Figma links) and writes numbered criteria to `criteria.md`, **asking you about anything ambiguous**
2. exports the linked Figma frames for visual comparison
3. checks that the local app is up, and asks for login when the cached session has expired (you log in in a browser window, or pass credentials for that one login)
4. the `ui-checker` agent writes or updates the Playwright specs in `~/dev/mts/ui-checks/tasks/<KEY>/`, runs them, sorts out each failure, and writes `defects.md` for a fixing agent

Re-running the command updates the specs when the Jira task changed (snapshot diff) or the code a spec covers changed (`// @covers` globs vs git diff since the last full run).
`dev-pipeline` uses it for its UI-check step when the task has a Jira key.

Contents: `skills/ui-check/SKILL.md` (orchestration), `agents/ui-checker.md` (spec writer, runner, triage), `skills/ui-check/workspace-template/` (Playwright project scaffold).
