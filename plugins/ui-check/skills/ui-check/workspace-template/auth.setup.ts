/**
 * Logs in once per app and caches the browser session in .auth/<app>.json (gitignored).
 * Credentials are NEVER written to disk — they come only from env for this process.
 *
 * Modes:
 *  - cached session still valid                → reuse it, nothing asked
 *  - UI_CHECK_EMAIL + UI_CHECK_PASSWORD set     → fill the form (UI_CHECK_OTP for 2FA if needed)
 *  - UI_CHECK_MANUAL_LOGIN=1 (run with --headed)→ user logs in in the opened window, we wait up to 5 min
 *  - none of the above                          → fails with AUTH_REQUIRED so the skill asks the user
 */
import { test as setup, type Browser } from '@playwright/test';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { authFile, getApp, type AppConfig } from './lib/apps.ts';

const app = getApp();
const file = authFile(app.name);

const isOnSignIn = (url: string) => new URL(url).pathname.startsWith(app.signInPath!);

async function sessionIsValid(browser: Browser, a: AppConfig): Promise<boolean> {
  if (!existsSync(file)) return false;
  const ctx = await browser.newContext({ storageState: file, baseURL: a.baseURL });
  try {
    const page = await ctx.newPage();
    await page.goto(a.authCheckPath);
    // Guards redirect client-side, so give them a moment before declaring the session valid.
    await page.waitForURL((u) => isOnSignIn(u.toString()), { timeout: 8_000 }).catch(() => {});
    return !isOnSignIn(page.url());
  } finally {
    await ctx.close();
  }
}

setup('authenticate', async ({ page, browser }) => {
  setup.skip(app.signInPath === null, `${app.name} has no login`);
  setup.setTimeout(6 * 60_000);

  if (await sessionIsValid(browser, app)) return;

  const email = process.env.UI_CHECK_EMAIL;
  const password = process.env.UI_CHECK_PASSWORD;
  const manual = process.env.UI_CHECK_MANUAL_LOGIN === '1';
  if (!manual && !(email && password)) {
    throw new Error(`AUTH_REQUIRED: no valid session for ${app.name}; provide credentials or use manual login.`);
  }

  await page.goto(app.signInPath!);

  if (email && password && app.login) {
    await page.getByLabel(app.login.emailLabel).fill(email);
    await page.getByLabel(app.login.passwordLabel, { exact: true }).fill(password);
    await page.locator(app.login.submitSelector).first().click();
  }

  const leftSignIn = page.waitForURL((u) => !isOnSignIn(u.toString()), { timeout: manual ? 5 * 60_000 : 20_000 });

  if (!manual) {
    // Either we leave the sign-in page, or a 2FA step (text mentioning a code) shows up first.
    const otpVisible = await Promise.race([
      leftSignIn.then(() => false, () => false),
      page.getByText(/code/i).first().waitFor({ timeout: 15_000 }).then(() => isOnSignIn(page.url()), () => false),
    ]);
    if (otpVisible) {
      const otp = process.env.UI_CHECK_OTP;
      if (!otp) throw new Error('AUTH_2FA_REQUIRED: 2FA code requested; rerun with manual login (headed).');
      await page.locator(app.login!.otpSelector).first().click();
      await page.keyboard.type(otp, { delay: 50 });
      await page.locator(app.login!.submitSelector).first().click();
    }
  }

  await leftSignIn.catch(() => {
    throw new Error(`AUTH_FAILED: still on ${app.signInPath} — wrong credentials, 2FA or login timed out.`);
  });

  mkdirSync(path.dirname(file), { recursive: true });
  await page.context().storageState({ path: file });
});
