// A new version of Docket in the browser (SPEC.md, R-073, R-044).
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { Docket, PASSWORD } from '../support/docket.ts';
import { FakeGitHub, releaseOf } from '../support/github.ts';
import { FakeNtfy } from '../support/ntfy.ts';

const NOTES = 'https://github.com/daniel-kindl/docket/releases/tag/v99.1.0';

let github: FakeGitHub;
let ntfy: FakeNtfy;
let docket: Docket;

test.beforeEach(async () => {
  github = await FakeGitHub.start();
  ntfy = await FakeNtfy.start();
  docket = await Docket.start({ env: { ...github.env, ...ntfy.env, DOCKET_UPDATE_CHECK: 'on' } });
});

test.afterEach(async () => {
  await docket.stop();
  await github.stop();
  await ntfy.stop();
});

async function login(page: Page): Promise<void> {
  await page.goto(docket.origin);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
}

async function failNotifications(): Promise<void> {
  ntfy.answers = [500];
  await (await docket.login()).post('/api/notifications/test');
}

async function checkPage(page: Page, name: string): Promise<void> {
  expect((await new AxeBuilder({ page }).analyze()).violations, name).toEqual([]);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(wide, name).toBeLessThanOrEqual(0);
}

test('a new version appears in the menu and in the settings', async ({ page }) => {
  await login(page);
  await expect(page.getByRole('link', { name: 'Settings', exact: true })).toBeVisible();

  // The open page shows it without a reload.
  github.latest = releaseOf('99.1.0');
  docket.advance(24 * 60);
  await page.getByRole('link', { name: 'Settings Update' }).click();
  await expect(page).toHaveURL(`${docket.origin}/settings#version`);
  const version = page.getByRole('region', { name: 'Version' });
  await expect(version).toBeFocused();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('99.1.0 is ready');
  await expect(version.getByRole('listitem')).toHaveCount(2);
  await expect(version.getByRole('listitem').first()).toContainText('Running since');
  await expect(version.getByRole('heading', { name: '99.1.0' })).toBeVisible();
  await expect(version.getByText('Released 12 Jan 2026')).toBeVisible();
  const notes = version.getByRole('link', { name: 'Release notes' });
  await expect(notes).toHaveAttribute('href', NOTES);
  await expect(notes).toHaveCSS('text-decoration-line', 'underline');
  await expect(version.getByRole('button')).toHaveCount(0);

  await page.setViewportSize({ width: 360, height: 800 });
  await page.getByRole('link', { name: 'More Update' }).click();
  await checkPage(page, 'more');
  await page.getByRole('link', { name: 'Settings Update' }).click();
  await expect(version).toBeInViewport();
});

for (const colorScheme of ['light', 'dark'] as const) {
  for (const width of [360, 1280]) {
    test(`a new version is accessible in ${colorScheme} at ${width} px`, async ({ page }) => {
      github.latest = releaseOf('99.1.0');
      docket.advance(24 * 60);
      await login(page);
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width, height: 800 });
      await page.goto(`${docket.origin}/settings#version`);
      await expect(page.getByRole('heading', { name: '99.1.0', exact: true })).toBeVisible();
      await checkPage(page, 'settings');
    });
  }
}

test('AC-082, AC-084: two problems come before the new version', async ({ page }) => {
  github.latest = releaseOf('99.1.0');
  github.writeToken('wrong');
  await failNotifications();
  docket.advance(24 * 60);
  await login(page);
  await page.getByRole('link', { name: 'Settings 2 problems' }).click();
  await expect(page).toHaveURL(`${docket.origin}/settings#connections`);
  await expect(page.getByRole('heading', { name: '99.1.0', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'GitHub and Notifications need you',
  );
  await checkPage(page, 'both');
});

test('on the phone, a problem comes before the new version', async ({ page }) => {
  github.latest = releaseOf('99.1.0');
  github.writeToken('wrong');
  docket.advance(24 * 60);
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page);
  await page.getByRole('link', { name: 'More 1 problem' }).click();
  await page.getByRole('link', { name: 'Settings 1 problem' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('GitHub needs you');
  await checkPage(page, 'both');
});

test('a failed check shows the time of the last good one', async ({ page }) => {
  await login(page);
  await page.getByRole('link', { name: 'Settings' }).click();
  const check = page.getByRole('status', { name: 'Check for a new version' });
  await expect(check).toHaveText('');
  github.latest = { status: 502, body: {} };
  docket.advance(24 * 60);
  await expect(check).toContainText('The check for a new version failed. Last good check ');
  await expect(page.getByRole('link', { name: 'Settings', exact: true })).toBeVisible();
  await checkPage(page, 'failed');

  github.latest = releaseOf('0.0.1');
  docket.advance(24 * 60);
  await expect(check).toHaveText('');
});
