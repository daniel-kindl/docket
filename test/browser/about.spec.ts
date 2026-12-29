// The page About, with the report to copy (R-081).
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { Docket, PASSWORD, type Owner } from '../support/docket.ts';

let docket: Docket;
let owner: Owner;

test.beforeEach(async () => {
  docket = await Docket.start();
  owner = await docket.login();
  await owner.project('Harbor', 'HARB');
  await owner.task('HARB', 'Show tide times');
});

test.afterEach(async () => {
  await docket.stop();
});

async function login(page: Page): Promise<void> {
  await page.goto(docket.origin);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
}

test('AC-081 in part: the owner copies the facts for a report', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await login(page);
  await page.getByRole('navigation').getByRole('link', { name: 'About' }).click();
  await expect(page.getByRole('region', { name: 'This Docket' })).toContainText('Tasks1');
  await expect(page.getByRole('region', { name: 'Goes online for' })).toContainText('GitHubOff');
  await page.getByRole('button', { name: 'Copy for a report' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Copied' })).toBeVisible();
  const report = await page.evaluate(async () => navigator.clipboard.readText());
  expect(report).toContain('\nTasks: 1\n');
  expect(report).not.toContain('Harbor');
  await expect(page.getByRole('textbox', { name: 'Report' })).toHaveCount(0);
  // The copy does not have what is new.
  await owner.task('HARB', 'Draw the map');
  await expect(page.getByRole('region', { name: 'This Docket' })).toContainText('Tasks2');
  await expect(page.getByText('Copied')).toHaveCount(0);
});

test('AC-081 in part: without a clipboard, the report can be selected', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async () => Promise.reject(new Error('refused')) },
    });
  });
  await login(page);
  await page.goto(`${docket.origin}/about`);
  await page.getByRole('button', { name: 'Copy for a report' }).click();
  const report = page.getByRole('textbox', { name: 'Report' });
  await expect(report).toHaveValue(/^Docket .*\nRunning since: /);
  await report.focus();
  expect(await page.evaluate(() => getSelection()?.toString())).toContain('Tasks: 1');
  await expect(page.getByText('Copied')).toHaveCount(0);
});

for (const [colorScheme, width] of [
  ['light', 1440],
  ['dark', 390],
] as const) {
  test(`About is accessible in ${colorScheme} at ${width} px`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width, height: 900 });
    await login(page);
    await page.goto(`${docket.origin}/about`);
    const main = page.getByRole('main');
    await expect(main.getByRole('link', { name: 'Report a problem' })).toBeVisible();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    expect(await main.evaluate((one) => one.scrollWidth - one.clientWidth)).toBe(0);
    if (width === 390) {
      for (const control of await main.locator('a, button').all()) {
        expect((await control.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      }
    }
  });
}
