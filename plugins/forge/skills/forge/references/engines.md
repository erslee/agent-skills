# Engines — Workflow, Codex, local models, agent types

## Workflow engine

- **Where it lives:** `plugins/forge/workflows/forge-loop.js`. On the authoring machine it is linked as `~/.claude/workflows/forge-loop.js`; every profile whose config dir links that `workflows/` folder sees it (e.g. `~/.claude_mts/workflows → ~/.claude/workflows`). A marketplace install of the plugin exposes it as `/forge:forge-loop`.
- **Launch:** `Workflow({ name: "forge-loop", args })`. If that name isn't registered, `Workflow({ scriptPath: "<realpath of ${CLAUDE_SKILL_DIR}/../../workflows/forge-loop.js>", args })`. Pass `args` as a JSON **object**, never a JSON-encoded string.
- **Check first:** `args.dryRun: true` validates the args and returns the plan (stages, dependency levels, lanes, efforts, agent types, file owners) without spawning anything. Use it after editing the script or when an `INVALID` result needs debugging.
- **Resume:** after a crash, a kill or a script edit, relaunch with `resumeFromRunId` and the same args; finished agents replay from cache. Changed args re-run from the first changed agent call — for a relaunch with new answers or findings, pass `prior` instead (SKILL.md step 5).
- **Scale:** at most ~min(16, CPUs − 2) agents run at once; the rest queue. A full task run uses 15–40 agents. forge explicitly calls for that scale; if the user's "Dynamic workflow size" setting in `/config` is lower, mention it once.
- **What the script can't do:** touch files or run shells. Agents do all I/O: checks, tree snapshots, Codex calls, the UI verdict. That's why the main session re-runs the gate itself (SKILL.md step 6).
- **Progress:** the user watches with `/workflows`; you get a notification when it finishes. Don't poll.

## Without the Workflow tool

If the Workflow tool is missing in this session, run the same loop by hand, with `forge-loop.js` as the spec: read it, then follow its stages in order with the Agent tool.
- Same stages, same prompts (copy the prompt builders' text), and the same output fields, used as the report format you ask each agent for.
- Parallel work as parallel `Agent` calls **in one turn**: file-disjoint implement tasks, then the verify lanes (`reviewer` ∥ task-fit ∥ `ui-checker`) on the same tree.
- Same caps, escalation ladder, stuck, oscillation and not-converging rules, and per-lane tree tracking (a lane that passed on the current tree is skipped; one that passed on an older tree gets a delta review).
- Never pass `name`; address agents by the returned id.
- Rewrite `state.json` after every round (tree, lanes, attempts, open findings), so a compaction loses nothing.

## Codex

- **Detect:** the `codex:codex-rescue` agent type is **listed in this session's agent types**. The companion script existing on disk is not enough: the agent type is per profile, and passing a missing one stopped a run. Not listed → `config.taskFit: "claude"`, `config.codex: null`, one line in `rules.md` (not a decision each run).
- **Model:** the exact id from `~/.codex/config.toml` (`model = "..."`), lowercase as written. Ids are case-sensitive (`GPT-6.1-Sol` is rejected, `gpt-6.1-sol` works). Never guess alternatives: a rejected model means the lane falls back to Claude, logged.
- **Effort:** the companion accepts `none|minimal|low|medium|high|xhigh`. forge's `max` maps to `xhigh`. Check the companion's usage line (`node <companion> --help`) before relying on a value.
- **Preflight:** run the companion's `task-resume-candidate --json` check once, as the `codex:rescue` command instructs.
- **How the engine uses it:** it calls `codex:codex-rescue` with `--wait --fresh --model <id> --effort <e>` (plus `--write` for implementation and fixes) and a self-contained prompt. A cheap converter agent then turns Codex's raw report into the engine's output schema. Review prompts are read-only and ask Codex to end with a `VERDICT: PASS` / `VERDICT: FAIL (<n> blocking)` line; no verdict line counts as a failure, never a pass. Codex runs from the session's working directory and its write sandbox is rooted there, so repos and backlog worktrees must sit inside it (they do under `~/dev/mts`). As implementer it is told to read `agents/developer.md` and follow it.
- **Roles:** the task-fit review lane by default (a model that didn't write the code), optionally the implementer, and the third escalation level of a fix (when Codex isn't already the implementer).
- **Failure:** the engine retries once, then moves the task-fit lane to the Claude `reviewer` for the rest of the run and reports that as a decision. A failed Codex fix falls back to the Claude developer. Log both.
- Codex never commits; commits stay with SKILL.md step 7.

## Local models

When `~/.config/local-dev/config.json` exists and the `local-dev` skill is installed, offer **local models** as the implementer in the run config:
- set `config.localModels` to the `local-dev` skill directory;
- developers route mechanical pieces (boilerplate, types, simple helpers, fixtures, tests for given code) through its `gen.py` per its routing rubric, and review each such part with its `review.py` against the part's spec;
- judgment-heavy UI, SQL/RLS, security and integration stay with Claude;
- the engine's review lanes still review the whole change.

## Agent types

| Role | Symlink install | Marketplace install | Used by |
|---|---|---|---|
| developer | `developer` | `forge:developer` | engine implement and fix; backlog cross-repo tasks |
| reviewer | `reviewer` | `forge:reviewer` | engine code and task-fit lanes; post-commit audit |
| researcher | `researcher` | `forge:researcher` | step 2 research |
| ui-checker | `ui-checker` | `forge:ui-checker` | engine UI lane and spec drafting; standalone `ui <KEY>` |
| Codex | `codex:codex-rescue` | same | task-fit lane, optional implementer, escalation |

`config.agents` maps roles to the names the agent registry shows. Use the names listed as available in the session.

## Built-in skills

- **`/simplify`** runs inside the engine's simplify stage: an agent invokes the `simplify` skill through the Skill tool on the run's diff. If the Skill tool or the skill isn't available, the agent does the same review itself (reuse, simplification, efficiency) and applies the fixes.
- **`/code-review`** runs only as the optional builtin lane (`config.builtinReview` = a level such as `"high"`). If the Skill tool refuses it, the lane drops itself for the run and logs it; the `reviewer` lane already covers correctness.
- Use the `max` or `ultra` review levels only when the user asks for them.
