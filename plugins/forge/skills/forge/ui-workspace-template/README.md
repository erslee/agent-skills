# ui-checks

Per-Jira-task Playwright checks, generated and maintained by the `ui-check` Claude skill.
Specs live in `tasks/<KEY>/`. The final report for each task is `tasks/<KEY>/defects.md`.

```bash
node scripts/task.mjs run KAN-1234            # run all specs of a task (records the baseline)
node scripts/task.mjs run KAN-1234 -g "AC3"   # one criterion
node scripts/task.mjs status KAN-1234         # what changed since the last full run / stale specs
node scripts/task.mjs verdict KAN-1234        # PASS | FAIL | INCOMPLETE with reasons; the only definition of a pass
node scripts/task.mjs auth KAN-1234 --manual  # log in yourself in a browser window; caches .auth/<app>.json
npx playwright show-report tasks/KAN-1234/.last-run/html
```

Apps (base URL, repo path, login form labels) are configured in `apps.json`.
Credentials are never stored. Only the browser session in `.auth/` is cached (gitignored).
