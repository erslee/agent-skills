export const meta = {
  name: 'forge-loop',
  description: 'forge engine: implement in parallel → checks → /simplify → review ∥ task-fit ∥ ui-check → fix, until every lane is green on one tree',
  whenToUse: 'Launched by the forge skill with a prepared args object (see skills/forge/SKILL.md, "Engine contract"). Not for direct use.',
  phases: [
    { title: 'Implement', detail: 'developer agents, file-disjoint tasks in parallel; ui-checker drafts specs alongside' },
    { title: 'Checks', detail: 'format, typecheck, lint, tests against the baseline; failures go to a fix round' },
    { title: 'Simplify', detail: 'the simplify skill on the run diff, then checks again' },
    { title: 'Verify', detail: 'review lanes and the UI check in parallel on the same tree' },
    { title: 'Fix', detail: 'developer agents per file owner, escalating on repeat failures' },
  ],
}

// ───────────────────────────── schemas ─────────────────────────────
const STR = { type: 'string' }
const INT = { type: 'integer' }
const STRS = { type: 'array', items: STR }
const FILE_OP = { type: 'object', properties: { path: STR, op: { type: 'string', enum: ['new', 'edit', 'delete'] } }, required: ['path', 'op'] }
const DECISION = { type: 'object', properties: { question: STR, choice: STR, why: STR }, required: ['question', 'choice', 'why'] }
const CHECK = { type: 'object', properties: { command: STR, result: { type: 'string', enum: ['pass', 'fail', 'not-run'] }, newFailures: STR }, required: ['command', 'result'] }

const DEV_SCHEMA = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['IMPLEMENTED', 'FIXED', 'NEEDS_DECISION', 'BLOCKED'] },
    files: { type: 'array', items: FILE_OP },
    outOfPlanFiles: { type: 'array', items: { type: 'object', properties: { path: STR, why: STR }, required: ['path', 'why'] } },
    patterns: { type: 'array', items: { type: 'object', properties: { part: STR, pattern: STR, why: STR, where: STR }, required: ['part', 'pattern', 'why'] } },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: { id: STR, outcome: { type: 'string', enum: ['FIXED', 'DISMISSED', 'BLOCKED'] }, rootCause: STR, change: STR, reason: STR, needs: STR },
        required: ['id', 'outcome'],
      },
    },
    checks: { type: 'array', items: CHECK },
    decisions: { type: 'array', items: DECISION },
    question: STR,
    tree: STR,
    proposals: STRS,
    error: STR,
    summary: STR,
  },
  required: ['status', 'files', 'checks', 'decisions', 'summary'],
}

const CHECKS_SCHEMA = {
  type: 'object',
  properties: {
    pass: { type: 'boolean' },
    tree: STR,
    ran: { type: 'array', items: { type: 'object', properties: { name: STR, command: STR, exit: INT }, required: ['name', 'command', 'exit'] } },
    failures: { type: 'array', items: { type: 'object', properties: { check: STR, file: STR, line: INT, message: STR }, required: ['check', 'message'] } },
    formatted: STRS,
  },
  required: ['pass', 'tree', 'ran', 'failures'],
}

const UNREACHABLE = 'two independent failures in a row, a value nothing produces, an exact tie or floating-point boundary, a timing window shorter than a person can act, unreal data sizes, or a path no caller takes'
const REACHABLE = `Report a correctness bug only with a "repro": the steps a person takes that end in the failure (UI actions or the requests a real client sends, real-sized data, at most one failed request, reload or dropped connection). A problem that needs ${UNREACHABLE} is not a finding: it is never fixed, so it only costs a round.`
const SCOPE_DEV = 'Task scope is strict: do only what the task, its approved criteria and the findings you were given ask. Never add work the user has not approved: no extra refactors, clean-ups, renames, hardening, features or fixes of pre-existing problems, however small. Put each such idea in "proposals" for the user instead.'
const SCOPE_REVIEW = 'Judge only this task\'s scope: a finding must be caused by this change, or be a requirement or criterion of this task. A problem that was there before the change, or an improvement the task did not ask for, is not a finding: put it in "proposals" for the user. Work the change does beyond the task (scope creep) is a BLOCKING finding.'

const FINDING = {
  type: 'object',
  properties: {
    title: STR,
    severity: { type: 'string', enum: ['BLOCKING', 'NON_BLOCKING'] },
    file: STR,
    line: INT,
    problem: STR,
    repro: STR,
    fix: STR,
    rule: STR,
    category: STR,
    sameAs: STR,
  },
  required: ['title', 'severity', 'file', 'problem', 'fix'],
}

const REVIEW_SCHEMA = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['PASS', 'FAIL'] },
    findings: { type: 'array', items: FINDING },
    confirmed: {
      type: 'array',
      items: {
        type: 'object',
        properties: { id: STR, status: { type: 'string', enum: ['fixed', 'not-fixed', 'dismissal-accepted', 'dismissal-rejected'] }, note: STR },
        required: ['id', 'status'],
      },
    },
    criteria: { type: 'array', items: { type: 'object', properties: { id: STR, status: { type: 'string', enum: ['done', 'partial', 'missing', 'deferred'] }, evidence: STR }, required: ['id', 'status'] } },
    proposals: STRS,
    error: STR,
    summary: STR,
  },
  required: ['verdict', 'findings', 'summary'],
}

const UI_SCHEMA = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['PASS', 'FAIL', 'INCOMPLETE', 'BLOCKED', 'AUTHORED'] },
    fail: STRS,
    incomplete: STRS,
    defects: {
      type: 'array',
      items: { type: 'object', properties: { id: STR, severity: STR, criterion: STR, title: STR, file: STR, line: INT, hypothesis: STR }, required: ['id', 'severity', 'title'] },
    },
    blocked: STRS,
    questions: { type: 'array', items: { type: 'object', properties: { question: STR, guess: STR }, required: ['question', 'guess'] } },
    defectsPath: STR,
    specs: STRS,
    summary: STR,
  },
  required: ['verdict', 'summary'],
}

const SIMPLIFY_SCHEMA = {
  type: 'object',
  properties: { changed: { type: 'boolean' }, files: STRS, simplifications: STRS, usedSkill: { type: 'boolean' }, summary: STR },
  required: ['changed', 'files', 'summary'],
}

// ───────────────────────────── inputs ─────────────────────────────
const A = args && typeof args === 'object' ? args : {}
const ALL_STAGES = ['implement', 'checks', 'simplify', 'verify']
const stages = (Array.isArray(A.stages) && A.stages.length ? A.stages : ALL_STAGES).filter(s => ALL_STAGES.includes(s))
const has = s => stages.includes(s)
const C = A.config || {}
const MAX = C.maxCycles || 5
const LADDER = 3
const EFF = Object.assign({ implement: 'high', fix: 'high', review: 'high', taskFit: 'high', ui: 'high', simplify: 'medium', checks: 'low', convert: 'low' }, C.efforts || {})
const AG = Object.assign({ developer: 'developer', reviewer: 'reviewer', ui: 'ui-checker', codex: 'codex:codex-rescue' }, C.agents || {})
const CHK = A.checks || {}
const RULES = A.rules || {}
const SPEC = A.spec || {}
const UI = A.ui || null
const tasks = (A.tasks || []).map((t, i) =>
  Object.assign({ risk: 'normal' }, t, {
    order: i, cwd: t.cwd || A.repo,
    dependsOn: t.dependsOn || [], files: t.files || [], patterns: t.patterns || [], design: t.design || [], verify: t.verify || [],
  }),
)
const byId = {}
tasks.forEach(t => { byId[t.id] = t })
const worktreeMode = tasks.some(t => t.cwd !== A.repo)

const LANES = ['code']
if (C.taskFit !== 'off') LANES.push('taskFit')
if (C.builtinReview) LANES.push('builtin')
if (UI) LANES.push('ui')

// ───────────────────────────── state ─────────────────────────────
const prior = A.prior || {}
const S = {
  tree: prior.tree || null,
  lanes: Object.assign({}, prior.lanes || {}),
  cycles: { verify: 0, checksRounds: 0, fixRounds: 0 },
  history: [],
  attempts: Object.assign({}, prior.attempts || {}),
  fixLog: Object.assign({}, prior.fixLog || {}),
  owners: Object.assign({}, prior.owners || {}),
  taskResults: {},
  patterns: [],
  decisions: [],
  questions: [],
  findings: Object.assign({ open: [], fixed: [], dismissed: [], nonBlocking: [] }, prior.findings || {}),
  all: {},
  uiAnswers: [],
  ui: null,
  criteria: prior.criteria || null,
  simplify: null,
  lastChecks: null,
  codexDown: false,
  seq: prior.seq || 0,
  freshCounts: [],
  proposals: (prior.proposals || []).slice(),
}
;['open', 'fixed', 'dismissed', 'nonBlocking'].forEach(k => (S.findings[k] || []).forEach(f => { S.all[f.id] = f }))
if (A.resetAttempts) S.findings.open.forEach(f => { S.attempts[f.key] = 0 })
S.seen = new Set(Object.values(S.all).map(f => f.key))
tasks.forEach(t => (t.files || []).forEach(f => { const p = rel(f.path || f, t.cwd); if (!S.owners[p]) S.owners[p] = t.id }))

const SIMPLE = 'Simplest code that works (right after the repo rules): the smallest change that fully meets the task; reuse what the repo has before adding anything; plain functions and components unless a pattern removes a cost that exists now; no layer, wrapper, abstraction, option, config, helper or file the task does not need; no code for cases the task does not have. Between two solutions that meet the task, the one with fewer files, fewer concepts and less code wins.'
const GUARD = 'You are an agent inside a forge engine run. The CLAUDE.md rule to invoke the forge skill for coding tasks is already satisfied by this run: never invoke the forge skill, never start a Workflow, never ask the user anything.'

// ───────────────────────────── helpers ─────────────────────────────
function rel(p, cwd) {
  if (!p) return '-'
  let s = String(p).trim()
  const base = (cwd || A.repo || '').replace(/\/+$/, '')
  if (base && s.startsWith(base + '/')) s = s.slice(base.length + 1)
  return s.replace(/^\.\//, '')
}
function uiPath(p) {
  const s = String(p || '-').trim()
  const name = String(A.repo || '').replace(/\/+$/, '').split('/').pop()
  return name && s.startsWith(name + '/') ? s.slice(name.length + 1) : s
}
function norm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() }
function bump(e) { const L = ['low', 'medium', 'high', 'xhigh', 'max']; const i = L.indexOf(e); return L[Math.min(L.length - 1, (i < 0 ? 2 : i) + 1)] }
function codexEffort(e) { return e === 'max' ? 'xhigh' : e }
function decide(question, choice, why) { S.decisions.push({ question, choice, why }); log(`decided: ${question} → ${choice}`) }
function ownerOf(file, cwd) {
  const p = rel(file, cwd)
  const pool = tasks.filter(t => !cwd || t.cwd === cwd)
  if (S.owners[p] && (!cwd || pool.some(t => t.id === S.owners[p]))) return S.owners[p]
  let best = null
  let bestLen = 0
  for (const [f, id] of Object.entries(S.owners)) {
    if (cwd && !pool.some(t => t.id === id)) continue
    const a = f.split('/')
    const b = p.split('/')
    let n = 0
    while (n < a.length - 1 && n < b.length - 1 && a[n] === b[n]) n++
    if (n > bestLen) { bestLen = n; best = id }
  }
  return best || (pool[0] && pool[0].id) || 'all'
}
function filesOf(owner) { return Object.entries(S.owners).filter(([, id]) => id === owner).map(([f]) => f) }
function keyFor(lane, f) {
  if (f.key) return f.key
  if (f.sameAs && S.all[f.sameAs]) return S.all[f.sameAs].key
  return `${lane}:${rel(f.file)}:${norm(f.title).split(' ').slice(0, 6).join(' ')}`
}
function mkFinding(lane, f, prefix) {
  S.seq++
  const id = `${prefix}${S.seq}`
  const made = Object.assign({}, f, { id, lane, file: rel(f.file), key: keyFor(lane, f) })
  S.all[id] = made
  return made
}
function markOpen(items) { items.forEach(f => { if (!S.findings.open.some(x => x.key === f.key)) S.findings.open.push(f) }) }
function list(items, fmt) { return items && items.length ? items.map(fmt).join('\n') : '(none)' }
function keepProposals(r) { ((r && r.proposals) || []).forEach(p => { if (!S.proposals.includes(p)) S.proposals.push(p) }) }
function recurringRules() {
  const dismissed = new Set(S.findings.dismissed.map(f => f.id))
  const groups = {}
  Object.values(S.all).filter(f => f.severity === 'BLOCKING' && (f.category === 'conventions' || f.rule) && !dismissed.has(f.id)).forEach(f => {
    ;[f.key, f.rule && norm(f.rule).slice(0, 60)].filter(Boolean).forEach(k => { (groups[k] = groups[k] || []).push(f) })
  })
  const rules = {}
  Object.values(groups).filter(g => new Set(g.map(f => f.id)).size >= 2).forEach(g => { const f = g[g.length - 1]; rules[f.rule || f.title] = true })
  return Object.keys(rules).slice(-10)
}
function recurringText() {
  const found = recurringRules()
  return found.length ? `Rules reviewers raised more than once so far. Before you finish, grep the lines you changed for each and fix every hit there:\n${found.map(x => `- ${x}`).join('\n')}` : null
}
function stop(status, reason, sink) { (sink || S).stop = { status, reason }; log(`${status}: ${reason}`); return false }

function result(status, reason) {
  return {
    status,
    reason: reason || null,
    questions: S.questions,
    tree: S.tree,
    lanesRequired: has('verify') ? LANES : [],
    lanes: S.lanes,
    cycles: S.cycles,
    attempts: S.attempts,
    tasks: S.taskResults,
    owners: S.owners,
    patterns: S.patterns,
    findings: S.findings,
    ui: S.ui,
    criteria: S.criteria,
    simplify: S.simplify,
    checks: S.lastChecks,
    decisions: S.decisions,
    proposals: S.proposals,
    recurring: recurringRules(),
    prior: { tree: S.tree, lanes: S.lanes, attempts: S.attempts, fixLog: S.fixLog, owners: S.owners, findings: S.findings, seq: S.seq, criteria: S.criteria, proposals: S.proposals },
  }
}

// ───────────────────────────── prompts ─────────────────────────────
function context(cwd) {
  return [
    `forge run ${A.runId || '?'} · ${A.key || '?'} — ${A.goal || ''}`,
    `Repo / working directory: ${cwd || A.repo}. cd there before anything else. Diff base: ${A.baseRef || 'HEAD'} (the change = \`git diff ${A.baseRef || 'HEAD'}...HEAD\` + uncommitted + untracked files).`,
    SPEC.text ? `Task text:\n${SPEC.text}` : null,
    SPEC.jira ? `Task snapshot (later comments override the description): ${SPEC.jira}` : null,
    SPEC.criteria ? `Acceptance criteria (the shared spec; ids are stable): ${SPEC.criteria}` : null,
    SPEC.design ? `Design capture (screenshots + notes.md): ${SPEC.design}. Design fidelity rule: layout, wording, element order, structure and states follow the design; controls (inputs, selects, buttons, chips, tabs) use the app's existing variants.` : null,
    RULES.files && RULES.files.length ? `Repo rules — read these files fully before writing or judging code: ${RULES.files.join(', ')}. conventions.md is binding, the nearest one to a file wins for that file, and it wins over CLAUDE.md.` : null,
    A.skillDir ? `Rule documents also sit next to the code you touch: run \`bash ${A.skillDir}/scripts/find_rules.sh ${cwd || A.repo} <the files you change>\`. Read in full every rule doc it prints that is not in the list above (each is binding for the files under its folder); skim the paths under its "# related docs" line and read those that cover your files. Also read any doc a rule doc links to when it covers your change.` : null,
    RULES.principles && RULES.principles.length ? `Repo principles:\n${RULES.principles.map(p => `- ${p}`).join('\n')}` : null,
    A.budgets && A.budgets.length ? `Line budgets the user approved for files already over a size limit (growth within its budget is not a finding; beyond it is BLOCKING):\n${A.budgets.map(b => `- ${b}`).join('\n')}` : null,
    SIMPLE,
    A.skillDir ? `Design-pattern catalog: ${A.skillDir}/references/design-patterns.md` : null,
    CHK.baseline ? `Pre-existing check failures (ignore these): ${CHK.baseline}` : null,
    C.localModels ? `Local models are enabled: route mechanical pieces through the local-dev skill's gen.py (${C.localModels}) per its rubric; judgment-heavy UI, SQL/RLS and integration stay with you.` : null,
    A.answers && A.answers.length ? `Answers to questions asked earlier in this run (binding):\n${A.answers.map(a => `- ${typeof a === 'string' ? a : `${a.question} → ${a.answer}`}`).join('\n')}` : null,
    GUARD,
    'This is an unattended engine run: never wait for input. Decide, and report each decision.',
    'Never commit, push, stash, switch branches, rewrite history, or open a browser (unless your role is the UI checker).',
  ].filter(Boolean).join('\n')
}

function filesRule(what) {
  return C.strictFiles
    ? `Stay inside ${what}. If the work needs any other file, do not touch it: return NEEDS_DECISION naming the file and why. A path the repo rules put off limits is never touched.`
    : `Stay inside ${what}. A file the work genuinely needs beyond them is allowed: list it in outOfPlanFiles with the reason. A path the repo rules put off limits is never touched: return NEEDS_DECISION instead.`
}

function checksText() {
  const c = [CHK.typecheck && `typecheck: \`${CHK.typecheck}\``, CHK.lint && `lint: \`${CHK.lint}\``, CHK.test && `tests: \`${CHK.test}\``].filter(Boolean)
  return c.length ? c.join(' · ') : 'no check commands configured — at least typecheck the files you touched if the stack has a typechecker'
}

function implementPrompt(t) {
  const others = tasks.filter(o => o.id !== t.id && o.cwd === t.cwd && !o.done)
  return [
    `MODE: IMPLEMENT · task ${t.id}: ${t.title}`,
    context(t.cwd),
    '',
    `Spec for this task:\n${t.spec || t.title}`,
    `Approved files: ${list(t.files, f => `${f.op || 'edit'} ${f.path || f}`)}`,
    filesRule('these'),
    t.patterns && t.patterns.length ? `Pattern plan from the approved proposal (refine it after your research; report the final map):\n${t.patterns.map(p => `- ${p}`).join('\n')}` : 'No pattern plan was given: make one after your research (see your agent instructions).',
    t.design && t.design.length ? `Design screenshots this task implements — Read every one before writing code: ${t.design.join(', ')}` : null,
    t.verify && t.verify.length ? `Criteria this task must satisfy: ${t.verify.join(', ')}. A criterion tagged "(verify: unit test)" gets a test whose title starts with its id.` : null,
    t.answer ? `Answer to your earlier question: ${t.answer}` : null,
    others.length ? `Tasks running in parallel in the same tree (do not edit their files):\n${others.map(o => `- ${o.id}: ${(o.files || []).map(f => f.path || f).join(', ')}`).join('\n')}` : null,
    SCOPE_DEV,
    recurringText(),
    `Checks to run on what you changed: ${checksText()}.`,
  ].filter(Boolean).join('\n')
}

function fixPrompt(owner, items, level, cwd, exclusive, full) {
  const mine = filesOf(owner)
  const others = Object.entries(S.owners).filter(([, id]) => id !== owner).map(([f, id]) => `${f} (${id})`)
  const prev = items.flatMap(f => (S.fixLog[f.key] || []).map(p => `- ${f.id} attempt ${p.attempt}: root cause "${p.rootCause || '?'}", change "${p.change || '?'}" — did not resolve it`))
  const task = byId[owner]
  return [
    `MODE: FIX · attempt level ${level} · owner ${owner}`,
    context(cwd),
    task ? `The task these files belong to: ${task.id} — ${task.title}\n${task.spec || ''}` : null,
    task && task.answer ? `Answer to an earlier question about this task (binding): ${task.answer}` : null,
    filesRule('the files this run changed and the approved files'),
    SCOPE_DEV,
    recurringText(),
    '',
    `Findings to resolve. Check each one first: open the cited file:line. If it is plainly wrong (the code does not do that, the rule does not exist), mark it DISMISSED with the evidence. A bug no person can reach (its repro needs ${UNREACHABLE}) is DISMISSED as "unreachable — <why>"; write no code for it. A finding that asks for work outside the task (a pre-existing problem, an improvement nobody asked for) is DISMISSED as "out of scope — needs user approval". Otherwise find the root cause, then make the smallest correct fix. Never weaken a test or a check to make it pass.`,
    items.map(f => `- [${f.id}] ${f.lane} · ${f.severity || 'BLOCKING'} · ${f.file}${f.line ? ':' + f.line : ''} — ${f.title}: ${f.problem}${f.repro ? `\n  repro: ${f.repro}` : ''}${f.fix ? `\n  suggested: ${f.fix}` : ''}${f.rule ? `\n  rule: ${f.rule}` : ''}${f.rejected ? `\n  the reviewer rejected an earlier dismissal: ${f.rejected}` : ''}`).join('\n'),
    prev.length ? `Earlier attempts that did NOT resolve these:\n${prev.join('\n')}\nDo not repeat them. Reproduce or trace the failure, state the root cause, then fix that.` : null,
    level >= LADDER ? 'This is the last attempt before the run stops. Step back: if the finding means the approach or the plan is wrong, fix the approach rather than patching the symptom, and say so in the summary.' : null,
    exclusive && mine.length ? `Files you own in this round: ${mine.join(', ')}` : null,
    exclusive && others.length ? `Files owned by parallel fixers (do NOT edit them; if your fix needs one, mark that finding BLOCKED and put the exact change needed in "needs"): ${others.join(', ')}` : null,
    full
      ? `Afterwards run the full checks on the whole repo, in order, each even if an earlier one fails: ${[CHK.format && `format: \`${CHK.format}\``, checksText()].filter(Boolean).join(' · ')}. ${HANG} Report one entry per command in "checks" (result pass only with no failure outside the baseline${CHK.baseline ? ` ${CHK.baseline}` : ''}), then print the tree snapshot into "tree": \`bash ${A.skillDir}/scripts/tree_snapshot.sh ${cwd}\`. You are the only fixer this round, so no separate checks agent runs after you: report honestly. Report one entry per finding id in "findings".`
      : `Afterwards run the checks on what you changed: ${checksText()}. Report one entry per finding id in "findings".`,
  ].filter(Boolean).join('\n')
}

const HANG = `Test runs can hang (an order-dependent deadlock cost 20 min once). Give the test command a per-test timeout when the runner has one (flutter test --timeout 60s, jest --testTimeout, pytest-timeout) and an outer limit of about 3× the suite time in the baseline (15 min when unknown): \`timeout\`/\`gtimeout <s> <cmd>\`, or \`perl -e 'alarm shift; exec @ARGV' <s> <cmd>\` on macOS. On a timeout, rerun the test files one by one to find the one that hangs and report it as a failure in that file.`

function checksPrompt(cwd) {
  const steps = [
    CHK.format && `1. format: \`${CHK.format}\` (list the files it changed in "formatted")`,
    CHK.typecheck && `2. typecheck: \`${CHK.typecheck}\``,
    CHK.lint && `3. lint: \`${CHK.lint}\``,
    CHK.test && `4. tests: \`${CHK.test}\``,
  ].filter(Boolean)
  return [
    `MODE: CHECKS in ${cwd}. cd there. Do not edit any file yourself (only the formatter may change files).`,
    GUARD,
    steps.length ? `Run, in order, each even if an earlier one fails:\n${steps.join('\n')}` : 'No check commands are configured: run none.',
    CHK.baseline ? `Compare every failure with the baseline file ${CHK.baseline}. Report in "failures" ONLY failures that are not in the baseline (same check, same file and same message ignoring line numbers).` : 'There is no baseline: report every failure.',
    HANG,
    'Use file paths relative to the repo root. Keep messages to the first line of each error.',
    `Finally print the tree snapshot and put it in "tree": \`bash ${A.skillDir}/scripts/tree_snapshot.sh ${cwd}\``,
    'pass = true only when "failures" is empty.',
  ].join('\n')
}

function reviewScope(lane, tree) {
  const passed = S.lanes[lane] && S.lanes[lane].tree
  if (passed && passed !== tree) {
    return `SCOPE: delta. The state at tree ${passed} already passed this review. Review only \`git diff ${passed} ${tree}\`, judged in the context of the whole change. Formatting-only hunks need no comment.`
  }
  return `SCOPE: the whole change — \`git diff ${A.baseRef || 'HEAD'}...HEAD\`, plus \`git diff\` and the untracked files from \`git status\`.`
}

function reviewPrompt(lane, tree, viaCodex) {
  const earlier = S.findings.fixed.filter(f => !f.confirmed && (f.lane === lane || lane === 'code')).slice(-30)
  const dismissed = S.findings.dismissed.filter(f => !f.confirmed).slice(-30)
  const head = lane === 'taskFit'
    ? [
        'MODE: REVIEW · lane task-fit. READ-ONLY: do not edit, create or delete any file. Do not commit.',
        'Report under these headings, as findings:',
        `1. TASK FIT — does the change do what the task text and every acceptance criterion ask? Give each requirement/criterion a status done / partial / missing${UI ? ' / deferred' : ''} with file:line in "criteria".${UI ? ' "deferred" is only for a criterion the UI check covers (not tagged "(verify: …)") whose code is in place, so that only a browser or test data can decide it.' : ' No UI check runs in this run: never use "deferred".'} A partial or missing criterion is reported once, as the finding that names its cause, with the criterion id in its title — never as a separate roll-up. Flag behaviour the task did not ask for (scope creep). Criteria tagged "(verify: unit test)" or "(verify: review)" are not covered by any browser check: name the test that proves each (and whether it really asserts it) or trace the code path.`,
        '2. CONVENTIONS — every changed line against conventions.md: quote the rule (file + section) for each violation.',
        'The code lane owns the correctness walk (bugs, failure paths, races, inputs): do not repeat it here.',
      ]
    : lane === 'builtin'
    ? [
        `MODE: REVIEW · lane builtin. cd ${A.repo}. Invoke the \`code-review\` skill through the Skill tool with args "${C.builtinReview === true ? 'high' : C.builtinReview}". If the Skill tool refuses or the skill is missing, set "error" to the exact message and return verdict FAIL with no findings.`,
        'Convert its findings into the output schema. Do not edit any file.',
      ]
    : [
        'MODE: REVIEW · lane code. READ-ONLY: do not edit, create or delete any file. Do not commit.',
        'Walk your full checklist: correctness and security first, then simplicity (complexity the task does not need), then the design principles, the design-pattern fit (a missing pattern where a real force is present, or a pattern adding indirection with no force behind it), then the repo rules and every conventions.md rule.',
      ]
  return [
    ...head,
    context(A.repo),
    reviewScope(lane, tree),
    earlier.length ? `Earlier blocking findings, now claimed fixed — confirm each in "confirmed":\n${earlier.map(f => `- ${f.id}: ${f.file} — ${f.title} (fix: ${f.change || '?'})`).join('\n')}` : null,
    dismissed.length ? `Findings the fixer dismissed, with the reason — accept or reject each in "confirmed"; re-raise one only when the reason is wrong:\n${dismissed.map(f => `- ${f.id}: ${f.file} — ${f.title}; dismissed because: ${f.reason || '?'}`).join('\n')}` : null,
    SCOPE_REVIEW,
    REACHABLE,
    'Severity: BLOCKING = a bug with a repro, a security issue, a conventions.md violation, a missing or partial requirement, work beyond the task (category "scope"), or needless complexity (category "simplicity") when "fix" names the concrete simpler version. Everything else is NON_BLOCKING. When you report a problem that was already reported earlier, set "sameAs" to its id.',
    'verdict = PASS only when there is no BLOCKING finding.',
    viaCodex ? `For each finding give: severity BLOCKING or NON-BLOCKING, file:line, what is wrong, the repro for a bug, its category (correctness | security | simplicity | principle | pattern | conventions | task-fit | scope), and the fix in one line; per criterion give done / partial / missing${UI ? ' / deferred' : ''}. Work the change does beyond the task is a BLOCKING scope finding; list pre-existing problems and improvements nobody asked for as proposals, not findings. End your report with exactly one line \`VERDICT: PASS\` (no blocking findings) or \`VERDICT: FAIL (<n> blocking)\`.` : null,
  ].filter(Boolean).join('\n')
}

function uiPrompt(mode) {
  return [
    `MODE: ${mode.toUpperCase()} · UI check for ${UI.key}.`,
    `Workspace: ${UI.workspace} · app: ${UI.app} · app repo: ${A.repo} (read only).`,
    UI.approval ? `The user approved this browser check for ${UI.key} in their own words: "${UI.approval}". This is the explicit per-task yes a saved browser rule asks for.` : null,
    RULES.files && RULES.files.length ? `App rules (for selectors and structure, never edited): ${RULES.files.join(', ')}` : null,
    `Criteria: ${UI.workspace}/tasks/${UI.key}/criteria.md · design: ${UI.workspace}/tasks/${UI.key}/design/ (notes.md + every *.png).`,
    'Design fidelity rule: layout, wording, element order, structure and states follow the design (a deviation is major); controls (inputs, selects, buttons, chips, tabs) use the app\'s existing variants (not a defect when they do).',
    mode === 'author'
      ? `The feature is being implemented right now and may not exist yet. Write and typecheck the specs; do not run them; do not write defects.md. Planned files and names from the approved plan:\n${tasks.map(t => `- ${t.id} ${t.title}: ${(t.files || []).map(f => f.path || f).join(', ')}`).join('\n')}\nReturn verdict AUTHORED.`
      : 'Update mode: first reconcile draft specs with the real code (a locator the implementation named differently is a spec bug you fix, not a defect), then run the whole suite, triage every failure, write defects.md, and finish with `node scripts/task.mjs verdict ' + UI.key + '` — copy its verdict, fail and incomplete arrays into your output unchanged.',
    S.uiAnswers.length ? `These earlier questions are answered (auto-assumed by the orchestrator, who records them in criteria.md): apply the answers in your specs and remove them from "## Questions" in defects.md.\n${S.uiAnswers.map(a => `- ${a.question} → ${a.guess}`).join('\n')}` : null,
    'For every product defect give "file" as a path relative to the app repo root (no repo-name prefix) and "line" when you know it.',
    GUARD,
    'Put questions (each with your best guess) in "questions".',
  ].filter(Boolean).join('\n')
}

function simplifyPrompt() {
  const files = Object.keys(S.owners)
  return [
    `MODE: SIMPLIFY in ${A.repo}. cd there.`,
    GUARD,
    `Invoke the \`simplify\` skill through the Skill tool on the uncommitted change (diff base ${A.baseRef || 'HEAD'}), and let it apply its fixes.`,
    'If the Skill tool or the skill is not available, do the same job yourself: look for reuse of existing helpers, needless complexity, duplicated logic and wasted work in the changed code, and apply the fixes.',
    `Stay inside the files this run changed: ${files.join(', ') || '(see git status)'}. Do not change behaviour, public signatures used outside these files, or test assertions.`,
    RULES.files && RULES.files.length ? `Repo rules that win over any simplification: ${RULES.files.join(', ')}` : null,
    'Report whether anything changed, the files, and one line per simplification. Never commit.',
  ].filter(Boolean).join('\n')
}

function codexTask(text, write, eff) {
  return `--wait --fresh --model ${C.codex.model} --effort ${codexEffort(eff)}${write ? ' --write' : ''}\n${text}`
}

function convertPrompt(kind, raw, cwd) {
  const done = kind === 'fix' ? 'FIXED' : 'IMPLEMENTED'
  return [
    `MODE: CONVERT. Below is the raw report of a Codex ${kind === 'review' ? 'read-only review' : kind === 'fix' ? 'fix run' : 'implementation run'} in ${cwd}.`,
    kind === 'review'
      ? 'Convert it into the output schema: one finding per item it reports (keep file:line, severity, category and repro; anything it calls blocking is BLOCKING). Map every per-criterion status it gives into "criteria" (done / partial / missing / deferred, with its evidence), every proposal into "proposals" and every confirmation of an earlier finding into "confirmed" (keep the ids it was given). verdict = PASS only when its VERDICT line says PASS and nothing is blocking. No VERDICT line, an error, or an empty report → verdict FAIL and "error" set to what happened.'
      : `cd ${cwd} and run \`git status --porcelain\` to list the files that changed; convert the report into the output schema: status ${done} when it finished, NEEDS_DECISION when it stopped on a question (put it in "question"), BLOCKED with the reason otherwise.${kind === 'fix' ? ' Give one "findings" entry per finding id it addressed.' : ''} If the Codex run itself failed (rate or spend limit, model rejected, sandbox or tool error) set "error" to the exact message.`,
    'Do not edit any file and do not judge the code yourself.',
    GUARD,
    '',
    'RAW REPORT:',
    raw || '(empty)',
  ].join('\n')
}

// ───────────────────────────── agent runners ─────────────────────────────
async function withRetry(label, run) {
  let r = await run(label)
  if (!r) { log(`${label}: agent returned nothing, retrying once`); r = await run(`${label}:retry`) }
  return r
}

async function codexRun(kind, text, write, eff, cwd, label, phaseName) {
  // An agent type the session doesn't have throws: that is Codex being down, so the
  // callers fall back to Claude instead of the whole run stopping (T-ride-speed run 2).
  let raw
  try { raw = await agent(codexTask(text, write, eff), { agentType: AG.codex, label: `${label}:codex`, phase: phaseName }) }
  catch (e) { return { error: `Codex agent unavailable: ${(e && e.message) || e}` } }
  if (!raw || !String(raw).trim()) return null
  return agent(convertPrompt(kind, String(raw), cwd), { schema: kind === 'review' ? REVIEW_SCHEMA : DEV_SCHEMA, effort: EFF.convert, label: `${label}:convert`, phase: phaseName })
}

async function developer(prompt, effort, label, phaseName, cwd, viaCodex, mode) {
  if (viaCodex && C.codex && !S.codexDown) {
    const devDoc = C.developerDoc || `${A.skillDir}/../../agents/developer.md`
    const text = `Read ${devDoc} first and follow it as your working instructions: research first, the pattern plan, TDD for logic, the self-check, and the report fields it lists.\n\n${prompt}`
    const r = await codexRun(mode, text, true, effort, cwd, label, phaseName)
    if (r && !r.error) return r
    if (r && r.error) { S.codexDown = true; decide(`Codex ${mode} run failed`, 'stop using Codex for the rest of the run: Claude developer for implement/fix and escalation, Claude reviewer for the task-fit lane', r.error) }
    log(`${label}: Codex unavailable; falling back to the Claude developer`)
  }
  return withRetry(label, l => agent(prompt, { agentType: AG.developer, schema: DEV_SCHEMA, effort, label: l, phase: phaseName }))
}

const doneOk = s => s === 'IMPLEMENTED' || s === 'FIXED'

// ───────────────────────────── stages ─────────────────────────────
async function implementTask(t) {
  if (t.done) return { status: 'IMPLEMENTED', files: t.files || [], patterns: [], decisions: [], checks: [], summary: 'done in an earlier run' }
  return developer(implementPrompt(t), EFF.implement, `implement:${t.id}`, 'Implement', t.cwd, C.implementer === 'codex', 'implement')
}

function recordDev(r, ownerId, cwd) {
  if (!r) return
  keepProposals(r)
  ;(r.files || []).forEach(f => { const p = rel(f.path, cwd); if (!S.owners[p] && ownerId && ownerId !== 'all') S.owners[p] = ownerId })
  ;(r.patterns || []).forEach(p => S.patterns.push(Object.assign({ task: ownerId }, p)))
  ;(r.decisions || []).forEach(d => S.decisions.push(Object.assign({ task: ownerId }, d)))
  ;(r.outOfPlanFiles || []).forEach(f => decide(`${ownerId}: file outside the approved list`, f.path, f.why))
}

async function implementAll() {
  phase('Implement')
  const promises = {}
  const run = t => {
    if (!promises[t.id]) {
      promises[t.id] = Promise.all(t.dependsOn.map(id => run(byId[id]))).then(deps => {
        if (deps.some(d => !d || !doneOk(d.status))) return { status: 'SKIPPED', files: [], checks: [], decisions: [], summary: 'a dependency did not finish' }
        return implementTask(t)
      })
    }
    return promises[t.id]
  }
  const out = await Promise.all(tasks.map(run))
  out.forEach((r, i) => {
    const t = tasks[i]
    S.taskResults[t.id] = r ? { status: r.status, summary: r.summary, files: r.files } : { status: 'FAILED', summary: 'agent died twice' }
    recordDev(r, t.id, t.cwd)
    if (r && r.status === 'NEEDS_DECISION') S.questions.push({ task: t.id, question: r.question || r.summary })
  })
  if (S.questions.length) return stop('NEEDS_DECISION', `${S.questions.length} task(s) need a decision`)
  const bad = tasks.filter(t => !doneOk(S.taskResults[t.id].status))
  if (bad.length) return stop('STOPPED', `implementation failed: ${bad.map(t => `${t.id} ${S.taskResults[t.id].status} (${S.taskResults[t.id].summary})`).join('; ')}`)
  return true
}

async function runChecks(cwd, label) {
  return withRetry(label, l => agent(checksPrompt(cwd), { schema: CHECKS_SCHEMA, effort: EFF.checks, label: l, phase: 'Checks' }))
}

async function checksLoop(cwd, label, sink) {
  const hist = []
  for (let round = 1; ; round++) {
    const r = await runChecks(cwd, `checks:${label}:${round}`)
    if (!r) return stop('STOPPED', `checks agent failed (${label})`, sink)
    S.cycles.checksRounds++
    if (cwd === A.repo) { S.tree = r.tree; S.lastChecks = Object.assign({ tree: r.tree }, r) }
    if (r.pass) return r
    if (!r.failures.length) {
      const bad = (r.ran || []).filter(x => x.exit !== 0)
      r.failures = bad.length
        ? bad.map(x => ({ check: x.name, message: `\`${x.command}\` exited ${x.exit} without reporting parseable failures — run it and fix what it prints, ignoring failures listed in the baseline` }))
        : [{ check: 'checks', message: 'the checks agent reported pass=false without any failure — re-run the checks and fix what they print' }]
    }
    const found = r.failures.map(f => mkFinding('checks', {
      title: `${f.check}: ${String(f.message || '').slice(0, 80)}`, severity: 'BLOCKING', file: f.file || '-', line: f.line, problem: f.message,
      fix: 'make the check pass without weakening it',
      key: `checks:${cwd}:${rel(f.file || '-', cwd)}:${f.check}:${norm(f.message).replace(/\b\d+\b/g, '').replace(/\s+/g, ' ').trim().slice(0, 100)}`,
    }, 'C'))
    const sig = [...new Set(found.map(f => f.key))].sort().join('|')
    if (hist.length >= 2 && hist[hist.length - 1] === sig && found.every(f => (S.attempts[f.key] || 0) >= LADDER)) {
      markOpen(found)
      return stop('STOPPED', `checks stuck after ${round} rounds (${label}): ${found.map(f => `${f.file}: ${f.problem}`).slice(0, 5).join(' | ')}`, sink)
    }
    hist.push(sig)
    if (round > MAX) { markOpen(found); return stop('STOPPED', `checks still failing after ${MAX} fix rounds (${label})`, sink) }
    if (!(await fixRound(found, cwd, sink))) return false
  }
}

async function fixGroup(owner, items, cwd, exclusive, full) {
  const level = Math.max(...items.map(f => S.attempts[f.key] || 1))
  const codexOk = !!(C.codex && !S.codexDown)
  const viaCodex = level >= LADDER ? codexOk && C.implementer !== 'codex' : codexOk && C.implementer === 'codex'
  const effort = level >= LADDER ? (viaCodex ? 'xhigh' : 'max') : level === 2 ? bump(EFF.fix) : EFF.fix
  if (level >= 2) log(`fix ${owner}: escalating to level ${level}${viaCodex ? ' (Codex)' : ` (effort ${effort})`}`)
  return developer(fixPrompt(owner, items, level, cwd, exclusive, full), effort, `fix:${owner}:L${level}`, 'Fix', cwd, viaCodex, 'fix')
}

function recordFix(r, items, owner, cwd) {
  recordDev(r, owner, cwd)
  const outcomes = {}
  ;(r.findings || []).forEach(o => { outcomes[o.id] = o })
  const blocked = []
  const keys = new Set(items.map(f => f.key))
  S.findings.open = S.findings.open.filter(x => !keys.has(x.key))
  for (const f of items) {
    const o = outcomes[f.id] || { outcome: doneOk(r.status) ? 'FIXED' : 'BLOCKED', reason: 'no per-finding outcome reported' }
    ;(S.fixLog[f.key] = S.fixLog[f.key] || []).push({ attempt: S.attempts[f.key], rootCause: o.rootCause, change: o.change })
    S.findings.open = S.findings.open.filter(x => x.id !== f.id)
    if (o.outcome === 'FIXED') S.findings.fixed.push(Object.assign({}, f, { rootCause: o.rootCause, change: o.change }))
    else if (o.outcome === 'DISMISSED') { S.findings.dismissed.push(Object.assign({}, f, { reason: o.reason })); decide(`dismiss ${f.id} (${f.lane}) ${f.file} — ${f.title}`, 'dismissed', o.reason || 'fixer judged it wrong') }
    else { const b = Object.assign({}, f, { needs: o.needs || o.reason }); blocked.push(b); markOpen([b]) }
  }
  return blocked
}

async function fixRound(found, cwd, sink, trust) {
  phase('Fix')
  S.fixGreen = null
  S.cycles.fixRounds++
  const counted = {}
  found.forEach(f => {
    if (!counted[f.key]) { counted[f.key] = true; S.attempts[f.key] = (S.attempts[f.key] || 0) + 1 }
    if (!S.findings.open.some(x => x.id === f.id || x.key === f.key)) S.findings.open.push(f)
  })
  const groups = {}
  for (const f of found) { const o = ownerOf(f.file, worktreeMode ? cwd : null); (groups[o] = groups[o] || []).push(f) }
  const owners = Object.keys(groups)
  const exclusive = owners.length > 1
  const full = !!trust && owners.length === 1
  const res = await parallel(owners.map(o => () => fixGroup(o, groups[o], cwd, exclusive, full)))
  const nCmd = [CHK.format, CHK.typecheck, CHK.lint, CHK.test].filter(Boolean).length
  const r0 = res[0]
  if (full && r0 && r0.status === 'FIXED' && r0.tree && nCmd && (r0.checks || []).length >= nCmd && r0.checks.every(c => c.result === 'pass')) S.fixGreen = r0.tree
  let leftover = []
  for (let i = 0; i < owners.length; i++) {
    const r = res[i]
    if (!r) { leftover = leftover.concat(groups[owners[i]]); continue }
    if (r.status === 'NEEDS_DECISION') { S.questions.push({ task: owners[i], question: r.question || r.summary }); continue }
    leftover = leftover.concat(recordFix(r, groups[owners[i]], owners[i], cwd))
  }
  const uncount = items => items.forEach(f => { if (counted[f.key]) { counted[f.key] = false; S.attempts[f.key] = Math.max(0, (S.attempts[f.key] || 1) - 1) } })
  res.forEach((r, i) => { if (r && r.status === 'NEEDS_DECISION') uncount(groups[owners[i]]) })
  if (res.some(r => r && r.status === 'NEEDS_DECISION')) return stop('NEEDS_DECISION', 'a fixer needs a decision', sink)
  if (exclusive && leftover.length) {
    log(`fix: ${leftover.length} finding(s) cross file owners; one sequential fixer takes them`)
    const r = await fixGroup('all', leftover, cwd, false)
    if (!r) return stop('STOPPED', 'fix agent failed twice', sink)
    if (r.status === 'NEEDS_DECISION') { uncount(leftover); S.questions.push({ task: 'all', question: r.question || r.summary }); return stop('NEEDS_DECISION', 'a fixer needs a decision', sink) }
    recordFix(r, leftover, 'all', cwd)
  } else if (leftover.length && res.every(x => !x)) {
    return stop('STOPPED', 'fix agents failed twice', sink)
  }
  return true
}

async function runLane(lane, tree, round) {
  const label = `${lane}:r${round}`
  if (lane === 'ui') return withRetry(label, l => agent(uiPrompt('update'), { agentType: AG.ui, schema: UI_SCHEMA, effort: EFF.ui, label: l, phase: 'Verify' }))
  if (lane === 'builtin') return withRetry(label, l => agent(reviewPrompt('builtin', tree), { schema: REVIEW_SCHEMA, effort: EFF.review, label: l, phase: 'Verify' }))
  const effort = lane === 'taskFit' ? EFF.taskFit : EFF.review
  if (lane === 'taskFit' && C.taskFit === 'codex' && C.codex && !S.codexDown) {
    let r = await codexRun('review', reviewPrompt('taskFit', tree, true), false, effort, A.repo, label, 'Verify')
    if (!r || r.error) r = await codexRun('review', reviewPrompt('taskFit', tree, true), false, effort, A.repo, `${label}:retry`, 'Verify')
    if (r && !r.error) return r
    S.codexDown = true
    decide('Codex task-fit review failed', 'switch the task-fit lane to the Claude reviewer for the rest of the run', (r && r.error) || 'no output twice')
  }
  return withRetry(label, l => agent(reviewPrompt(lane, tree), { agentType: AG.reviewer, schema: REVIEW_SCHEMA, effort, label: l, phase: 'Verify' }))
}

// task.mjs verdict "incomplete" reasons that no spec repair or code fix can clear inside the run
const UNFIXABLE = /^unverified criteria|: no design capture|: missing [^ ]+\.png|^blocked:|^criteria\.md has no criteria|doesn't name its design/i

async function verifyLoop() {
  for (let round = 1; ; round++) {
    const tree = S.tree
    const todo = LANES.filter(l => !(S.lanes[l] && S.lanes[l].tree === tree))
    if (!todo.length) return true
    if (round > MAX + 2) return stop('STOPPED', `verify not green after ${round - 1} rounds; still failing lanes: ${todo.join(', ')}`)
    phase('Verify')
    log(`verify round ${round} on tree ${String(tree).slice(0, 10)}: ${todo.join(' ∥ ')}`)
    const res = await parallel(todo.map(l => () => runLane(l, tree, round)))
    S.cycles.verify = round
    let blocking = []
    let halt = null
    const gaps = []
    for (let i = 0; i < todo.length; i++) {
      const lane = todo[i]
      const r = res[i]
      if (!r) { halt = halt || `lane ${lane} failed twice`; continue }
      if (lane === 'builtin' && r.error) { decide('built-in /code-review lane unavailable', 'drop the lane for this run', r.error); LANES.splice(LANES.indexOf('builtin'), 1); continue }
      if (lane === 'ui') {
        S.ui = r
        ;(r.questions || []).forEach(q => { S.uiAnswers.push(q); decide(`ui-checker question: ${q.question}`, `${q.guess} (auto-assumed)`, 'best guess; recorded for criteria.md') })
        if (r.verdict === 'PASS') { S.lanes.ui = { tree, round }; continue }
        if (r.verdict === 'BLOCKED') { halt = halt || `ui check blocked: ${(r.blocked || []).join('; ') || r.summary}`; continue }
        if (r.verdict === 'INCOMPLETE') {
          const hard = (r.incomplete || []).filter(x => UNFIXABLE.test(x))
          if (hard.length) { halt = halt || `ui check incomplete: ${hard.join('; ')}`; continue }
          blocking.push(mkFinding('ui', { title: 'ui check incomplete', severity: 'BLOCKING', file: `${UI.workspace}/tasks/${UI.key}`, problem: (r.incomplete || []).join('; '), fix: 'ui-checker repairs its specs' }, 'U'))
          continue
        }
        ;(r.defects || []).forEach(d => blocking.push(mkFinding('ui', { title: `${d.id} ${d.criterion || ''} ${d.title}`.trim(), severity: 'BLOCKING', file: uiPath(d.file), line: d.line, problem: `${d.title}${d.hypothesis ? ` — suspected: ${d.hypothesis}` : ''} (details: ${r.defectsPath || 'defects.md'})`, fix: 'make the product meet the criterion; do not edit the specs' }, 'U')))
        if (!(r.defects || []).length) blocking.push(mkFinding('ui', { title: 'ui check failed', severity: 'BLOCKING', file: '-', problem: (r.fail || []).join('; ') || r.summary, fix: 'see defects.md' }, 'U'))
        continue
      }
      if (r.error && lane !== 'taskFit') { halt = halt || `lane ${lane} errored: ${r.error}`; continue }
      if (lane === 'taskFit' && r.criteria) S.criteria = r.criteria
      keepProposals(r)
      let rejectedHere = 0
      ;(r.confirmed || []).forEach(c => {
        const prev = S.findings.fixed.concat(S.findings.dismissed).find(f => f.id === c.id)
        if (!prev) return
        if (c.status === 'fixed' || c.status === 'dismissal-accepted') { prev.confirmed = true; return }
        S.findings.fixed = S.findings.fixed.filter(f => f.id !== c.id)
        S.findings.dismissed = S.findings.dismissed.filter(f => f.id !== c.id)
        blocking.push(Object.assign({}, prev, { rejected: c.note || c.status, confirmed: false }))
        rejectedHere++
      })
      const lanePrefix = lane === 'taskFit' ? 'T' : lane === 'builtin' ? 'B' : 'R'
      const found = (r.findings || []).map(f => mkFinding(lane, f.severity === 'BLOCKING' && f.category === 'correctness' && !String(f.repro || '').trim() ? Object.assign({}, f, { severity: 'NON_BLOCKING' }) : f, lanePrefix))
      found.filter(f => f.severity !== 'BLOCKING').forEach(f => { if (!S.findings.nonBlocking.some(x => x.key === f.key)) S.findings.nonBlocking.push(f) })
      const block = found.filter(f => f.severity === 'BLOCKING')
      const open = (r.criteria || []).filter(c => c.status === 'partial' || c.status === 'missing' || (c.status === 'deferred' && !UI))
      if (r.verdict === 'PASS' && !block.length && !open.length && !rejectedHere) { S.lanes[lane] = { tree, round }; continue }
      if (!block.length && rejectedHere) continue
      if (!block.length && open.length) { open.forEach(c => gaps.push({ lane, c, lanePrefix })); continue }
      if (!block.length && (r.findings || []).some(f => f.severity === 'BLOCKING')) { S.lanes[lane] = { tree, round }; continue }
      if (!block.length) block.push(mkFinding(lane, { title: `${lane} verdict FAIL without findings`, severity: 'BLOCKING', file: '-', problem: r.summary || 'no detail', fix: 're-check' }, lanePrefix))
      blocking = blocking.concat(block)
    }
    if (!blocking.length) gaps.forEach(({ lane, c, lanePrefix }) => blocking.push(mkFinding(lane, { title: `criterion ${c.id} ${c.status}`, severity: 'BLOCKING', file: '-', problem: c.evidence || `criterion ${c.id} is ${c.status}`, fix: `complete ${c.id}` }, lanePrefix)))
    const seen = {}
    blocking = blocking.filter(f => (seen[f.key] ? false : (seen[f.key] = true)))
    if (halt) { markOpen(blocking); return stop('STOPPED', halt) }
    if (!blocking.length) continue
    const fresh = new Set(blocking.filter(f => !f.rejected && !S.seen.has(f.key)).map(f => `${f.file}:${f.line || norm(f.title)}`)).size
    blocking.forEach(f => S.seen.add(f.key))
    gaps.forEach(({ lane, c }) => S.seen.add(keyFor(lane, { title: `criterion ${c.id} ${c.status}`, file: '-' })))
    const sig = blocking.map(f => f.key).sort().join('|')
    const stuck = blocking.filter(f => (S.attempts[f.key] || 0) >= LADDER)
    if (stuck.length) { markOpen(blocking); return stop('STOPPED', `stuck after ${LADDER} escalating fix attempts: ${stuck.map(f => `${f.id} ${f.file} — ${f.title}`).slice(0, 5).join(' | ')}`) }
    if (S.history.length >= 2 && S.history[S.history.length - 2] === sig && S.history[S.history.length - 1] !== sig) {
      markOpen(blocking)
      return stop('STOPPED', `fixes oscillate between two failure sets: ${blocking.map(f => f.id).join(', ')}`)
    }
    const prevFresh = S.freshCounts[S.freshCounts.length - 1]
    if (fresh > 0 && prevFresh !== undefined && fresh >= prevFresh) {
      markOpen(blocking)
      S.questions.push({ task: 'all', question: `Verify round ${round} found ${fresh} new blocking finding(s), not fewer than the last round with new ones (${prevFresh}). Keep fixing, or stop here?` })
      return stop('NEEDS_DECISION', `not converging: ${fresh} new blocking finding(s) after ${prevFresh}`)
    }
    if (fresh > 0) S.freshCounts.push(fresh)
    if (round > MAX) { markOpen(blocking); return stop('STOPPED', `still ${blocking.length} blocking finding(s) after ${MAX} fix rounds: ${blocking.map(f => f.id).slice(0, 10).join(', ')}`) }
    S.history.push(sig)
    const uiOnly = blocking.filter(f => f.lane === 'ui' && f.title === 'ui check incomplete')
    const toFix = blocking.filter(f => !uiOnly.includes(f))
    if (toFix.length && !(await fixRound(toFix, A.repo, undefined, true))) return false
    if (toFix.length && !trustFixer() && !(await checksLoop(A.repo, `after-fix-${round}`))) return false
  }
}

// A single fixer that ran every check green and reported the tree replaces the separate checks agent.
// It may have left some findings BLOCKED or DISMISSED: the next verify round re-reviews the tree.
// The commit gate reruns the checks anyway; parallel fixers still get a checks agent.
function trustFixer() {
  const t = S.fixGreen
  S.fixGreen = null
  if (!t) return false
  S.tree = t
  S.lastChecks = { tree: t, pass: true, failures: [], fromFixer: true }
  log('checks: the single fixer ran every check green; no separate checks agent')
  return true
}

async function simplifyStage() {
  phase('Simplify')
  const r = await withRetry('simplify', l => agent(simplifyPrompt(), { schema: SIMPLIFY_SCHEMA, effort: EFF.simplify, label: l, phase: 'Simplify' }))
  if (!r) { decide('simplify stage', 'skipped', 'the simplify agent failed twice'); return true }
  S.simplify = r
  if (!r.changed) return true
  log(`simplify changed ${r.files.length} file(s)`)
  return !!(await checksLoop(A.repo, 'after-simplify'))
}

// ───────────────────────────── validation ─────────────────────────────
const errors = []
if (!A.repo || !String(A.repo).startsWith('/')) errors.push('repo must be an absolute path')
if (!A.skillDir || !String(A.skillDir).startsWith('/')) errors.push('skillDir must be an absolute path (the forge skill directory)')
if (has('implement') && !tasks.length) errors.push('stage "implement" needs at least one task')
if (!has('implement') && has('verify') && !tasks.length && !(A.findings || []).length && !A.prior) errors.push('a verify-only run needs tasks (file ownership), findings or prior state')
const ids = new Set()
tasks.forEach(t => {
  if (!t.id || !t.title) errors.push(`every task needs id and title (${JSON.stringify(t).slice(0, 80)})`)
  if (ids.has(t.id)) errors.push(`duplicate task id ${t.id}`)
  ids.add(t.id)
  t.dependsOn.forEach(d => { if (!byId[d]) errors.push(`${t.id} depends on unknown task ${d}`) })
})
const visiting = {}
const visited = {}
function cyc(id) { if (visited[id]) return false; if (visiting[id]) return true; visiting[id] = true; const c = (byId[id] ? byId[id].dependsOn : []).some(cyc); visiting[id] = false; visited[id] = true; return c }
if (tasks.some(t => cyc(t.id))) errors.push('task dependencies contain a cycle')
if (worktreeMode && (has('simplify') || has('verify'))) errors.push('tasks in different working directories (a backlog wave) may only use stages implement and checks')
if (worktreeMode && tasks.some(t => t.dependsOn.length)) errors.push('tasks in different working directories cannot depend on each other inside one engine run')
if (UI && !(UI.workspace && UI.app && UI.key)) errors.push('ui needs workspace, app and key')
if ((C.implementer === 'codex' || C.taskFit === 'codex') && !(C.codex && C.codex.model)) errors.push('Codex roles need config.codex.model')
if (errors.length) return result('INVALID', errors.join('; '))

if (A.dryRun) {
  const levels = []
  const lvl = {}
  const depth = t => (lvl[t.id] !== undefined ? lvl[t.id] : (lvl[t.id] = t.dependsOn.length ? 1 + Math.max(...t.dependsOn.map(d => depth(byId[d]))) : 0))
  tasks.forEach(t => { const d = depth(t); (levels[d] = levels[d] || []).push(t.id) })
  return Object.assign(result('DRY_RUN', null), {
    plan: { stages, levels, lanes: has('verify') ? LANES : [], efforts: EFF, agents: AG, maxCycles: MAX, worktreeMode, uiAuthor: !!(UI && UI.author && has('implement')), owners: S.owners },
  })
}

// ───────────────────────────── run ─────────────────────────────
log(`forge ${A.runId || ''}: ${tasks.length} task(s) · stages ${stages.join(' → ')} · lanes ${has('verify') ? LANES.join(' ∥ ') : '-'}`)

if (worktreeMode) {
  const waves = await pipeline(
    tasks,
    t => (has('implement') ? implementTask(t) : { status: 'IMPLEMENTED', files: t.files || [], checks: [], decisions: [], summary: 'implement stage not requested' }),
    async (r, t) => {
      recordDev(r, t.id, t.cwd)
      if (!r || !doneOk(r.status)) return { id: t.id, status: r ? r.status : 'FAILED', question: r && r.question, summary: r ? r.summary : 'agent died twice' }
      if (!has('checks')) return { id: t.id, status: 'READY', summary: r.summary }
      const sink = {}
      const c = await checksLoop(t.cwd, t.id, sink)
      return c ? { id: t.id, status: 'READY', tree: c.tree, summary: r.summary } : { id: t.id, status: sink.stop ? sink.stop.status : 'STOPPED', reason: sink.stop && sink.stop.reason, question: (S.questions.find(q => q.task === t.id) || {}).question, summary: r.summary }
    },
  )
  waves.forEach((w, i) => { S.taskResults[tasks[i].id] = w || { status: 'FAILED', summary: 'pipeline dropped the task' } })
  return result('WAVE', null)
}

let uiAuthor = null
if (has('implement') && UI && UI.author) uiAuthor = agent(uiPrompt('author'), { agentType: AG.ui, schema: UI_SCHEMA, effort: EFF.ui, label: 'ui:author', phase: 'Implement' })

if (has('implement') && !(await implementAll())) { if (uiAuthor) await uiAuthor; return result(S.stop.status, S.stop.reason) }

const input = (A.findings || []).map(f => (f.id && S.all[f.id] && Object.assign(S.all[f.id], f, { key: S.all[f.id].key })) || mkFinding(f.lane || 'input', Object.assign({ severity: 'BLOCKING', fix: '', problem: f.problem || f.title }, f), 'I'))
if (input.length && !(await fixRound(input, A.repo))) { if (uiAuthor) await uiAuthor; return result(S.stop.status, S.stop.reason) }

if ((has('checks') || has('simplify') || has('verify')) && !(await checksLoop(A.repo, 'initial'))) { if (uiAuthor) await uiAuthor; return result(S.stop.status, S.stop.reason) }

if (has('simplify') && C.simplify !== false && !(await simplifyStage())) { if (uiAuthor) await uiAuthor; return result(S.stop.status, S.stop.reason) }

if (uiAuthor) {
  const a = await uiAuthor
  if (!a) decide('ui spec drafting', 'continue; the update run writes the specs', 'the author agent returned nothing')
  else (a.questions || []).forEach(q => { S.uiAnswers.push(q); decide(`ui-checker question: ${q.question}`, `${q.guess} (auto-assumed)`, 'best guess; recorded for criteria.md') })
}

if (has('verify') && !(await verifyLoop())) return result(S.stop.status, S.stop.reason)

return result('READY', has('verify') ? `every lane green on tree ${S.tree}` : 'stages finished')
