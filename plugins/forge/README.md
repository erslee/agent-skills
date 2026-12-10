# forge

One orchestrator for the whole development loop. It replaces the earlier `dev-pipeline`, `auto-mode`, `autodev`, `commit` and `ui-check` skills and their seven agents.

```
/forge <task text | JIRA-KEY>         small change: quick path; otherwise approve proposal + task plan, then it runs to a verified commit
/forge --quick | --full <task>         force the path
/forge --auto KAN-1234 [--push]        Jira task end to end, no questions, every decision logged
/forge backlog ~/notes/sprint.md       never-stopping parallel waves over a task file, in git worktrees
/forge ui KAN-1234                     Playwright UI check against the Jira criteria and design only
/forge commit                          the team git flow only
```

## How it works

**Quick path** — a change one developer builds in one sitting (one obvious approach, no parallel parts — roughly ≤ 10 files / 400 lines — no new external dependency, no design to match; migrations and contract changes are fine when every caller is in the repo and tested locally): the main session writes it, runs the checks and a pre-review self-check (callers, requirements, failure paths, docs, UI text), one `reviewer` checks it (code + task fit), blocking findings are fixed inline (≤ 2 rounds), and it commits. No research agents, gates, engine, UI check or audit.

**Full path** — everything else:

```
main session (skill)                        forge-loop engine (Workflow)
 preflight: rule docs · baseline · branch
 spec: Jira/text → criteria + design capture
 research: researcher ×N in parallel
 proposal + pattern plan    (gate 1)
 task plan + run config     (gate 2)
 launch ─────────────────────────────────►  implement   developer ×N in parallel  ∥  ui-checker drafts specs
                                            checks      format · typecheck · lint · tests vs baseline
                                            simplify    /simplify on the run diff
                                            verify      reviewer ∥ Codex task-fit ∥ ui-checker on one tree
                                            fix         developers per file owner, escalating
 gate (scripted) ◄────────────────────────  READY | NEEDS_DECISION | STOPPED
 commit → post-commit audit → report
```

- **Rule docs first.** `scripts/find_rules.sh` finds `conventions.md` (any case), `AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING`, `ARCHITECTURE`, style guides, ADRs and rule folders (`.cursor/rules`, `.claude/rules`, …), from the repo root down to the files a task touches. Every agent reads them and follows them. `conventions.md` wins over `CLAUDE.md`, and the nearest doc wins for a file.
- **Simplest code that works.** Every agent writes the smallest change that meets the task and plain code by default. A pattern from `references/design-patterns.md` goes in only where it removes a cost that exists now. The `reviewer` reports needless complexity as a blocking `simplicity` finding when it can name the simpler version, and checks pattern fit both ways.
- **Loops that converge or stop.** Fix rounds escalate: the same developer, then a fresh one that has to find the root cause first, then Codex or maximum effort with a mandate to question the approach. A finding that survives all three, failures that oscillate, a verify round with no fewer new findings than the one before, or a hit cap stops the run with the code uncommitted. In backlog mode the task is parked with a question instead.
- **Evidence, not claims.** A scripted gate runs right before the commit. It checks that the tree hash equals the reviewed tree, that `task.mjs verdict` is PASS, that checks show nothing outside the baseline, and that every criterion checked outside the browser is done.

## Layout

```
.claude-plugin/plugin.json
agents/            developer · reviewer · researcher · ui-checker
workflows/         forge-loop.js — the loop engine (Workflow script)
skills/forge/
  SKILL.md         the orchestrator
  references/      spec-and-ui · autonomy · backlog · commit · engines · design-patterns
  scripts/         find_rules.sh · tree_snapshot.sh · wait_for_change.sh · watch_idle.sh
  ui-workspace-template/   the Playwright workspace (~/dev/mts/ui-checks) is bootstrapped and synced from here
```

## Install

On any machine:

```
/plugin marketplace add erslee/agent-skills
/plugin install forge@erslee-agent-skills
```

A marketplace install namespaces the agents (`forge:developer`, …). The skill passes the right names to the engine through `config.agents`.

**Authoring machine (live edits):** don't install the plugin. Link the pieces instead, so edits take effect in the next session:

```bash
F=~/dev/agent-skills/plugins/forge
ln -sfn "$F/skills/forge" ~/.claude/skills/forge
for a in developer reviewer researcher ui-checker; do ln -sfn "$F/agents/$a.md" ~/.claude/agents/$a.md; done
mkdir -p ~/.claude/workflows && ln -sfn "$F/workflows/forge-loop.js" ~/.claude/workflows/forge-loop.js
# a second profile (CLAUDE_CONFIG_DIR) links the same folders:  ln -s ~/.claude/workflows ~/.claude_mts/workflows
```

Don't do both on one machine, or every skill and agent shows up twice.

To make it the default for coding tasks, put this in `~/.claude/CLAUDE.md` (a plugin can't ship one):

```markdown
## Coding task pipeline
For any non-trivial coding task (new feature, bug fix, refactor, migration), invoke the `forge` skill before starting work.
Do not invoke it for pure Q&A, explanations, read-only exploration, or a trivial one-line edit.
```

## Requirements and assumptions

- **Workflow tool.** The engine runs as a Workflow. A full loop uses 15–40 agents, so you may want to raise "Dynamic workflow size" in `/config`. Without the Workflow tool, the skill runs the same loop by hand (`references/engines.md`).
- **Optional:**
  - the Codex plugin (`openai/codex-plugin-cc`), for the cross-model task-fit review and as an escalation implementer;
  - the `local-dev` skill, for local-model implementers;
  - the chrome-devtools MCP or Playwright, for capturing prototype designs.
- **Git flow** (`references/commit.md`):
  - branches `feature/<KEY>-<words>` off `dev` (or `main` when there's no `dev`);
  - commit messages exactly `[<KEY>] <imperative>`, one line, no trailers;
  - no force-push, amend or rewrite; push only when asked.
- **Paths:**
  - run logs go in `~/dev/mts/forge/<KEY>/` (or `~/.forge/` when `~/dev/mts` doesn't exist);
  - the UI workspace is `~/dev/mts/ui-checks` (override with `--ui-workspace`).
