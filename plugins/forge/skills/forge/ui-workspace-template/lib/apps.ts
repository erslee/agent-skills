import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '..');

export type AppConfig = {
  name: string;
  baseURL: string;
  repo: string;
  /** null = the app is started outside this workspace (e.g. Docker); only probe it, never start it. */
  startCommand?: string | null;
  /** Data the checks may modify (e.g. { "project": "/projects/123" }). null/absent = no writable data: specs must not persist changes. */
  testData?: Record<string, string> | null;
  /** null when the app has no login. */
  signInPath: string | null;
  authCheckPath: string;
  login: {
    emailLabel: string;
    passwordLabel: string;
    submitSelector: string;
    otpSelector: string;
  } | null;
};

export function getApp(name = process.env.UI_CHECK_APP): AppConfig {
  const file = path.join(ROOT, 'apps.json');
  if (!existsSync(file)) throw new Error(`Missing ${file} — copy apps.example.json and adjust.`);
  const apps = JSON.parse(readFileSync(file, 'utf8')) as Record<string, Omit<AppConfig, 'name'>>;
  if (!name) throw new Error('UI_CHECK_APP is not set (use `node scripts/task.mjs run <KEY>`).');
  const app = apps[name];
  if (!app) throw new Error(`Unknown app "${name}". Known: ${Object.keys(apps).join(', ')}`);
  return { name, ...app, baseURL: process.env.UI_CHECK_BASE_URL ?? app.baseURL };
}

export const authFile = (appName: string) => path.join(ROOT, '.auth', `${appName}.json`);
