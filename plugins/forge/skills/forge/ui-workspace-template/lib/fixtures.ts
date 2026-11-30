/**
 * Every spec imports `test`/`expect` from here instead of '@playwright/test'.
 * Adds an auto fixture that records console errors, uncaught page errors and failed (>=400) requests
 * and attaches them to the test result as `diagnostics` — the ui-checker agent reads them when triaging.
 * It never fails a test by itself; the agent decides whether a diagnostic is a defect.
 */
import { test as base, expect } from '@playwright/test';

type Diagnostics = { consoleErrors: string[]; pageErrors: string[]; failedRequests: string[] };

export const test = base.extend<{ diagnostics: Diagnostics }>({
  diagnostics: [
    async ({ page }, use, testInfo) => {
      const d: Diagnostics = { consoleErrors: [], pageErrors: [], failedRequests: [] };
      page.on('console', (m) => m.type() === 'error' && d.consoleErrors.push(m.text().slice(0, 500)));
      page.on('pageerror', (e) => d.pageErrors.push(`${e.name}: ${e.message}`.slice(0, 500)));
      page.on('response', (r) => {
        if (r.status() >= 400) d.failedRequests.push(`${r.status()} ${r.request().method()} ${r.url()}`);
      });
      await use(d);
      if (d.consoleErrors.length || d.pageErrors.length || d.failedRequests.length) {
        await testInfo.attach('diagnostics', { body: JSON.stringify(d, null, 2), contentType: 'application/json' });
      }
    },
    { auto: true },
  ],
});

/** Attach a named screenshot as evidence (used for design comparison and defect reports). */
export async function evidence(page: import('@playwright/test').Page, name: string, target?: import('@playwright/test').Locator) {
  // Written to disk (not an in-memory body) so the run summary can list the path for triage and defects.md.
  const file = test.info().outputPath(`evidence-${name.replace(/[^\w.-]+/g, '_')}.png`);
  await (target ? target.screenshot({ path: file }) : page.screenshot({ path: file }));
  await test.info().attach(`evidence:${name}`, { path: file, contentType: 'image/png' });
}

export { expect };
