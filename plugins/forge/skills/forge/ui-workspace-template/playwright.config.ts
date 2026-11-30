import { defineConfig, devices } from '@playwright/test';
import { authFile, getApp } from './lib/apps.ts';

const app = getApp();
const taskDir = process.env.UI_CHECK_TASK_DIR; // set by scripts/task.mjs, e.g. tasks/KAN-5143
const runDir = taskDir ? `${taskDir}/.last-run` : 'test-results';
const useAuth = app.signInPath !== null;

export default defineConfig({
  testDir: '.',
  outputDir: `${runDir}/artifacts`,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [
    ['list'],
    ['json', { outputFile: `${runDir}/results.json` }],
    ['html', { outputFolder: `${runDir}/html`, open: 'never' }],
  ],
  use: {
    baseURL: app.baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    viewport: { width: 1600, height: 1000 },
  },
  projects: [
    {
      name: 'setup',
      testMatch: /auth\.setup\.ts/,
      use: { trace: 'off', screenshot: 'off', video: 'off' },
    },
    {
      name: 'checks',
      testMatch: taskDir ? new RegExp(`${taskDir.replace(/[\\/]/g, '[\\\\/]')}[\\\\/].*\\.spec\\.ts$`) : /tasks[\\/].*\.spec\.ts$/,
      dependencies: useAuth ? ['setup'] : [],
      use: { ...devices['Desktop Chrome'], ...(useAuth ? { storageState: authFile(app.name) } : {}) },
    },
  ],
});
