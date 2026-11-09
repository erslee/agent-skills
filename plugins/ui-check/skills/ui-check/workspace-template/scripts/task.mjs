#!/usr/bin/env node
/**
 * Task helper for the ui-check workspace. Deterministic bookkeeping so the agent doesn't improvise it.
 *
 *   node scripts/task.mjs init    <KEY> --app <app>      create tasks/<KEY>/ with meta.json
 *   node scripts/task.mjs status  <KEY>                  what changed since the last run, stale/uncovered specs (JSON)
 *   node scripts/task.mjs auth    <KEY|--app app> [--manual]  validate/refresh the login session only
 *   node scripts/task.mjs run     <KEY> [playwright args] run the task's specs, record lastRun, print summary
 *   node scripts/task.mjs summary <KEY>                  summarize the last run's results.json
 *
 * Spec files declare what they check/cover in header comments:
 *   // @criteria AC1, AC2
 *   // @covers src/modules/layout/components/HardwarePanel/**, src/modules/layout/hooks/useHardware.ts
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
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

function repoState(repo) {
  return {
    branch: git(repo, 'rev-parse', '--abbrev-ref', 'HEAD'),
    commit: git(repo, 'rev-parse', 'HEAD'),
    dirty: Boolean(git(repo, 'status', '--porcelain')),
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

function criteriaIds(key) {
  const p = path.join(taskDir(key), 'criteria.md');
  if (!existsSync(p)) return [];
  return [...new Set([...readFileSync(p, 'utf8').matchAll(/^\s*[-*]\s*\**\s*(AC\d+)\b/gm)].map((m) => m[1]))];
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
    const [key, ...pwArgs] = rest;
    const meta = readMeta(key);
    const repo = appRepo(meta.app);
    const code = playwright(pwArgs, { UI_CHECK_APP: meta.app, UI_CHECK_TASK_DIR: `tasks/${key}` });
    const summary = summarize(key);
    meta.lastRun = {
      at: new Date().toISOString(),
      ...repoState(repo),
      filtered: pwArgs.length > 0,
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
  default:
    die('commands: init | status | auth | run | summary  (see header of scripts/task.mjs)');
}
