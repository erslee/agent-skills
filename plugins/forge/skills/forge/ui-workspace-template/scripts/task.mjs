#!/usr/bin/env node
/**
 * Task helper for the ui-check workspace. Deterministic bookkeeping so the agent doesn't improvise it.
 *
 *   node scripts/task.mjs init    <KEY> --app <app>      create tasks/<KEY>/ with meta.json
 *   node scripts/task.mjs status  <KEY>                  what changed since the last run, stale/uncovered specs (JSON)
 *   node scripts/task.mjs auth    <KEY|--app app> [--manual]  validate/refresh the login session only
 *   node scripts/task.mjs run     <KEY> [playwright args] run the task's specs, record lastRun, print summary
 *   node scripts/task.mjs summary <KEY>                  summarize the last run's results.json
 *   node scripts/task.mjs verdict <KEY>                  PASS | FAIL | INCOMPLETE with reasons (JSON); exit 0 only on PASS
 *
 * Spec files declare what they check/cover in header comments:
 *   // @criteria AC1, AC2
 *   // @covers src/modules/layout/components/HardwarePanel/**, src/modules/layout/hooks/useHardware.ts
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const [cmd, ...rest] = process.argv.slice(2);

const die = (msg) => {
  console.error(msg);
  process.exit(2);
};
const taskDir = (key) => path.join(ROOT, 'tasks', key);
const metaPath = (key) => path.join(taskDir(key), 'meta.json');
const readMeta = (key) => {
  if (!existsSync(metaPath(key))) die(`No task ${key}. Run: node scripts/task.mjs init ${key} --app <app>`);
  return JSON.parse(readFileSync(metaPath(key), 'utf8'));
};
const writeMeta = (key, meta) => writeFileSync(metaPath(key), JSON.stringify(meta, null, 2) + '\n');
const apps = () => JSON.parse(readFileSync(path.join(ROOT, 'apps.json'), 'utf8'));
const appRepo = (app) => path.resolve(ROOT, apps()[app].repo);
const flag = (name) => {
  const i = rest.indexOf(name);
  return i === -1 ? undefined : rest[i + 1];
};
const git = (repo, ...args) => {
  try {
    return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
};
const stripAnsi = (s = '') => s.replace(/\u001b\[[0-9;]*m/g, '');

/** Tree hash of the whole working state (tracked + untracked, minus ignored) without touching the real index. */
function treeHash(repo) {
  const index = path.join(os.tmpdir(), `ui-check-index-${process.pid}-${Date.now()}`);
  const run = (...args) =>
    execFileSync('git', ['-C', repo, ...args], {
      encoding: 'utf8',
      env: { ...process.env, GIT_INDEX_FILE: index },
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  try {
    run('read-tree', 'HEAD');
    run('add', '-A');
    return run('write-tree');
  } catch {
    return null;
  } finally {
    rmSync(index, { force: true });
  }
}

function repoState(repo) {
  return {
    branch: git(repo, 'rev-parse', '--abbrev-ref', 'HEAD'),
    commit: git(repo, 'rev-parse', 'HEAD'),
    dirty: Boolean(git(repo, 'status', '--porcelain')),
    tree: treeHash(repo),
  };
}

function listSpecs(key) {
  const dir = taskDir(key);
  return readdirSync(dir)
    .filter((f) => f.endsWith('.spec.ts'))
    .map((file) => {
      const src = readFileSync(path.join(dir, file), 'utf8');
      const tag = (name) =>
        (src.match(new RegExp(`^//\\s*@${name}\\s+(.+)$`, 'm'))?.[1] ?? '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
      return { file, criteria: tag('criteria'), covers: tag('covers') };
    });
}

/** Criteria lines of criteria.md. Struck-through ids (`~~AC4~~`) don't match, so removed criteria drop out. */
function criteriaList(key) {
  const p = path.join(taskDir(key), 'criteria.md');
  if (!existsSync(p)) return [];
  const seen = new Map();
  for (const m of readFileSync(p, 'utf8').matchAll(/^\s*[-*]\s*\**\s*(A[CV]\d+)\b(.*)$/gm)) {
    if (seen.has(m[1])) continue;
    seen.set(m[1], {
      id: m[1],
      verify: m[2].match(/\(verify:\s*([^)]+)\)/i)?.[1].trim() ?? null, // checked outside the browser
      unverified: m[2].match(/\(unverified:\s*([^)]+)\)/i)?.[1].trim() ?? null,
      designRefs: [...m[2].matchAll(/\b((?:design|figma)\/[\w.-]+\.png)\b/g)].map((d) => d[1]),
    });
  }
  return [...seen.values()];
}

const criteriaIds = (key) => criteriaList(key).map((c) => c.id);

const FORBIDDEN = [
  [/\bwaitForTimeout\s*\(/, 'waitForTimeout'],
  [/\b(?:test|it|describe)(?:\.describe)?\.(?:skip|fixme|only)\b/, 'skip/fixme/only'],
];

function lintSpecs(key) {
  const dir = taskDir(key);
  const hits = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.ts'))) {
    readFileSync(path.join(dir, file), 'utf8')
      .split('\n')
      .forEach((line, i) => {
        if (/^\s*\/\//.test(line)) return;
        for (const [re, rule] of FORBIDDEN) if (re.test(line)) hits.push(`${file}:${i + 1} ${rule}`);
      });
  }
  return hits;
}

function defectsState(key, lastFullRunAt) {
  const p = path.join(taskDir(key), 'defects.md');
  if (!existsSync(p)) return { exists: false };
  const sections = Object.fromEntries(
    readFileSync(p, 'utf8')
      .split(/^## /m)
      .slice(1)
      .map((part) => [part.split('\n', 1)[0].trim().toLowerCase(), part]),
  );
  const items = (name) =>
    (sections[name] ?? '')
      .split('\n')
      .filter((l) => /^\s*[-*]\s+\S/.test(l) && !/^\s*[-*]\s+none\b/i.test(l))
      .map((l) => l.trim().slice(0, 200));
  return {
    exists: true,
    olderThanLastFullRun: Boolean(lastFullRunAt) && statSync(p).mtimeMs < Date.parse(lastFullRunAt),
    open: [...(sections['open defects'] ?? '').matchAll(/^### (D\d+.*)$/gm)].map((m) => m[1].slice(0, 200)),
    blocked: items('blocked'),
    questions: items('questions'),
  };
}

/**
 * The one definition of PASS. FAIL = the product (or a spec) is failing. INCOMPLETE = nothing fails, but
 * something isn't proven: stale run, uncovered/unverified criteria, missing design, forbidden constructs.
 */
function verdict(key) {
  const meta = readMeta(key);
  const repo = appRepo(meta.app);
  const now = repoState(repo);
  const criteria = criteriaList(key);
  const summary = summarize(key);
  const tests = (summary?.tests ?? []).filter((t) => t.project !== 'setup');
  const fail = [];
  const incomplete = [];

  const full = meta.lastFullRun;
  if (!criteria.length) incomplete.push('criteria.md has no criteria');
  if (!full || !summary) incomplete.push('no full run recorded');
  else {
    if (meta.lastRun?.at !== full.at) incomplete.push('the last run was filtered — finish with one full, unfiltered run');
    const same = full.tree ? full.tree === now.tree : full.commit === now.commit && !full.dirty && !now.dirty;
    if (!same) incomplete.push('app code changed since the last full run (or the run predates tree hashes) — run again');
  }

  // The id comes from the test title or, failing that, from an enclosing describe: "AC2: …" / "AC2 …".
  const idOf = (t) =>
    t.title
      .split(' › ')
      .reverse()
      .map((part) => part.match(/^(A[CV]\d+)\b/)?.[1])
      .find(Boolean) ?? null;
  const bad = tests.filter((t) => t.status === 'unexpected');
  const flaky = tests.filter((t) => t.status === 'flaky');
  const skipped = tests.filter((t) => t.status === 'skipped');
  if (bad.length) fail.push(`${bad.length} failing test(s): ${bad.map((t) => t.title).join(' | ').slice(0, 600)}`);
  if (flaky.length) incomplete.push(`${flaky.length} flaky test(s): ${flaky.map((t) => t.title).join(' | ').slice(0, 300)}`);
  if (skipped.length) incomplete.push(`${skipped.length} skipped test(s): ${skipped.map((t) => t.title).join(' | ').slice(0, 300)}`);

  const passedIds = new Set();
  const known = new Set(criteria.map((c) => c.id));
  for (const id of new Set(tests.map(idOf).filter(Boolean))) {
    const mine = tests.filter((t) => idOf(t) === id);
    if (mine.every((t) => t.status === 'expected')) passedIds.add(id);
  }
  const unknownIds = [...new Set(tests.map(idOf).filter((id) => id && !known.has(id)))];
  if (unknownIds.length) incomplete.push(`tests for ids not in criteria.md: ${unknownIds.join(', ')}`);

  const rows = criteria.map((c) => {
    let status = 'pass';
    if (c.unverified) status = 'unverified';
    else if (c.verify) status = 'outside-browser';
    else if (!tests.some((t) => idOf(t) === c.id)) status = 'no-test';
    else if (!passedIds.has(c.id)) status = 'fail';
    return { id: c.id, status, ...(c.verify ? { verify: c.verify } : {}), ...(c.unverified ? { why: c.unverified } : {}) };
  });
  const ids = (status) => rows.filter((r) => r.status === status).map((r) => r.id);
  if (ids('unverified').length) incomplete.push(`unverified criteria: ${ids('unverified').join(', ')}`);
  const fullResults = Boolean(full) && meta.lastRun?.at === full.at; // a filtered run's results.json can't prove coverage
  if (fullResults && ids('no-test').length) incomplete.push(`criteria without a test titled "<ID>: …": ${ids('no-test').join(', ')}`);

  const designDir = ['design', 'figma'].map((d) => path.join(taskDir(key), d)).find((d) => existsSync(d));
  const pngs = designDir ? readdirSync(designDir).filter((f) => f.endsWith('.png')) : [];
  for (const c of criteria.filter((c) => c.id.startsWith('AV') && !c.unverified)) {
    const missing = c.designRefs.filter((ref) => !existsSync(path.join(taskDir(key), ref)));
    if (!pngs.length) incomplete.push(`${c.id}: no design capture in design/`);
    else if (!c.designRefs.length) incomplete.push(`${c.id}: criterion doesn't name its design/<nn>-<state>.png`);
    else if (missing.length) incomplete.push(`${c.id}: missing ${missing.join(', ')}`);
  }

  const lint = lintSpecs(key);
  if (lint.length) incomplete.push(`forbidden in specs: ${lint.join('; ')}`);

  const defects = defectsState(key, full?.at);
  if (!defects.exists) incomplete.push('defects.md not written');
  else {
    if (defects.olderThanLastFullRun) incomplete.push('defects.md is older than the last full run — triage and rewrite it');
    if (defects.open.length) fail.push(`${defects.open.length} open defect(s) in defects.md: ${defects.open.join(' | ').slice(0, 600)}`);
    if (defects.blocked.length) incomplete.push(`blocked: ${defects.blocked.join(' | ').slice(0, 400)}`);
    if (defects.questions.length) incomplete.push(`open questions: ${defects.questions.join(' | ').slice(0, 400)}`);
  }

  return {
    key,
    verdict: fail.length ? 'FAIL' : incomplete.length ? 'INCOMPLETE' : 'PASS',
    fail,
    incomplete,
    counts: {
      criteria: rows.length,
      pass: ids('pass').length,
      fail: ids('fail').length,
      noTest: ids('no-test').length,
      unverified: ids('unverified').length,
      outsideBrowser: ids('outside-browser').length,
      tests: summary ? { ...summary.stats } : null,
    },
    outsideBrowser: rows.filter((r) => r.status === 'outside-browser'), // a reviewer or unit test must confirm these
    criteria: rows,
    repoNow: now,
    lastFullRun: full ?? null,
  };
}

function changedFiles(repo, sinceCommit) {
  if (!sinceCommit) return { files: null, note: 'no previous run' };
  if (git(repo, 'cat-file', '-e', `${sinceCommit}^{commit}`) === null)
    return { files: null, note: `last-run commit ${sinceCommit.slice(0, 10)} not found (rebased?) — treat all specs as possibly stale` };
  const tracked = (git(repo, 'diff', '--name-only', sinceCommit) ?? '').split('\n');
  const untracked = (git(repo, 'ls-files', '--others', '--exclude-standard') ?? '').split('\n');
  return { files: [...new Set([...tracked, ...untracked])].filter(Boolean) };
}

function summarize(key) {
  const p = path.join(taskDir(key), '.last-run', 'results.json');
  if (!existsSync(p)) return null;
  const report = JSON.parse(readFileSync(p, 'utf8'));
  const tests = [];
  const walk = (suite, titles) => {
    for (const s of suite.suites ?? []) walk(s, s.title ? [...titles, s.title] : titles);
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests) {
        const r = t.results.at(-1) ?? {};
        tests.push({
          project: t.projectName,
          file: spec.file,
          line: spec.line,
          title: [...titles.filter((x) => !x.endsWith('.ts')), spec.title].join(' › '),
          status: t.status, // expected | unexpected | flaky | skipped
          error: r.error ? stripAnsi(r.error.message).slice(0, 1200) : undefined,
          attachments: (r.attachments ?? [])
            .filter((a) => a.path || a.name === 'diagnostics')
            .map((a) =>
              a.path
                ? { name: a.name, path: path.relative(ROOT, a.path) }
                : { name: a.name, body: Buffer.from(a.body ?? '', 'base64').toString('utf8').slice(0, 2000) },
            ),
        });
      }
    }
  };
  walk(report, []);
  const count = (s) => tests.filter((t) => t.status === s).length;
  return {
    stats: { passed: count('expected'), failed: count('unexpected'), flaky: count('flaky'), skipped: count('skipped') },
    tests,
  };
}

function playwright(args, env) {
  return spawnSync('npx', ['playwright', 'test', ...args], { cwd: ROOT, stdio: 'inherit', env: { ...process.env, ...env } }).status ?? 1;
}

switch (cmd) {
  case 'init': {
    const [key] = rest;
    const app = flag('--app');
    if (!key || !app) die('usage: init <KEY> --app <app>');
    if (!apps()[app]) die(`Unknown app ${app}. Known: ${Object.keys(apps()).join(', ')}`);
    mkdirSync(taskDir(key), { recursive: true });
    if (existsSync(metaPath(key))) die(`tasks/${key} already exists`);
    writeMeta(key, { key, app, createdAt: new Date().toISOString(), lastRun: null, lastFullRun: null });
    console.log(`created tasks/${key}`);
    break;
  }
  case 'status': {
    const [key] = rest;
    const meta = readMeta(key);
    const repo = appRepo(meta.app);
    const changes = changedFiles(repo, meta.lastFullRun?.commit);
    const specs = listSpecs(key).map((s) => ({
      ...s,
      stale:
        changes.files === null
          ? meta.lastFullRun
            ? 'unknown'
            : false
          : changes.files.filter((f) => s.covers.some((g) => path.matchesGlob(f, g))),
    }));
    const covered = new Set(specs.flatMap((s) => s.criteria));
    const ids = criteriaIds(key);
    console.log(
      JSON.stringify(
        {
          key,
          app: meta.app,
          appRepo: repo,
          repoNow: repoState(repo),
          lastRun: meta.lastRun,
          lastFullRun: meta.lastFullRun ?? null,
          changedSinceLastRun: changes,
          specs,
          criteria: ids,
          uncoveredCriteria: ids.filter((id) => !covered.has(id)),
          unknownCriteriaInSpecs: [...covered].filter((id) => !ids.includes(id)),
          hasJiraSnapshot: existsSync(path.join(taskDir(key), 'jira.md')),
          hasDefects: existsSync(path.join(taskDir(key), 'defects.md')),
        },
        null,
        2,
      ),
    );
    break;
  }
  case 'auth': {
    const app = rest[0] && !rest[0].startsWith('--') ? readMeta(rest[0]).app : flag('--app');
    if (!app) die('usage: auth <KEY> | --app <app> [--manual]');
    const manual = rest.includes('--manual');
    const code = playwright(['--project=setup', ...(manual ? ['--headed'] : [])], {
      UI_CHECK_APP: app,
      ...(manual ? { UI_CHECK_MANUAL_LOGIN: '1' } : {}),
    });
    console.log(code === 0 ? 'AUTH_OK' : 'AUTH_NOT_OK (see error above)');
    process.exit(code);
  }
  case 'run': {
    const DISPLAY_ONLY_ARGS = new Set(['--headed']);
    const [key, ...pwArgs] = rest;
    const meta = readMeta(key);
    const repo = appRepo(meta.app);
    const code = playwright(pwArgs, { UI_CHECK_APP: meta.app, UI_CHECK_TASK_DIR: `tasks/${key}` });
    const summary = summarize(key);
    meta.lastRun = {
      at: new Date().toISOString(),
      ...repoState(repo),
      filtered: pwArgs.some((arg) => !DISPLAY_ONLY_ARGS.has(arg)),
      exitCode: code,
      stats: summary?.stats ?? null,
    };
    if (!meta.lastRun.filtered) meta.lastFullRun = meta.lastRun; // staleness baseline
    writeMeta(key, meta);
    console.log('\n=== UI_CHECK_SUMMARY ===');
    console.log(JSON.stringify(summary, null, 2));
    process.exit(code);
  }
  case 'summary': {
    const [key] = rest;
    readMeta(key);
    console.log(JSON.stringify(summarize(key), null, 2));
    break;
  }
  case 'verdict': {
    const [key] = rest;
    if (!key) die('usage: verdict <KEY>');
    const result = verdict(key);
    console.log(JSON.stringify(result, null, 2));
    process.exit(result.verdict === 'PASS' ? 0 : 1);
  }
  default:
    die('commands: init | status | auth | run | summary | verdict  (see header of scripts/task.mjs)');
}
