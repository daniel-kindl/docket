// A new version of Docket in the browser (SPEC.md, R-073, R-044).
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { Docket, PASSWORD } from '../support/docket.ts';
import { FakeGitHub, releaseOf } from '../support/github.ts';

const NOTES = 'https://github.com/daniel-kindl/docket/releases/tag/v99.1.0';

let github: FakeGitHub;
let docket: Docket;

test.beforeEach(async () => {
  github = await FakeGitHub.start();
  docket = await Docket.start({ env: { ...github.env, DOCKET_UPDATE_CHECK: 'on' } });
});

test.afterEach(async () => {
  await docket.stop();
  await github.stop();
});

async function login(page: Page): Promise<void> {
  await page.goto(docket.origin);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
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
  await expect(version.getByRole('listitem')).toHaveCount(2);
  await expect(version.getByRole('listitem').first()).toContainText('Running since');
  await expect(version.getByRole('heading', { name: '99.1.0' })).toBeVisible();
  await expect(version.getByText('Released 12 Jan 2026')).toBeVisible();
  const notes = version.getByRole('link', { name: 'Release notes' });
  await expect(notes).toHaveAttribute('href', NOTES);
  await expect(notes).toHaveCSS('text-decoration-line', 'underline');
  await expect(version.getByRole('button')).toHaveCount(0);

  await page.setViewportSize({ width: 360, height: 800 });
  await page.getByRole('link', { name: 'More A new version is there' }).click();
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
      await expect(page.getByRole('heading', { name: '99.1.0' })).toBeVisible();
      await checkPage(page, 'settings');
    });
  }
}

test('a problem of a connection does not hide the new version', async ({ page }) => {
  github.latest = releaseOf('99.1.0');
  github.writeToken('wrong');
  docket.advance(24 * 60);
  await login(page);
  await page.getByRole('link', { name: 'Settings Update A connection has a problem' }).click();
  await expect(page).toHaveURL(`${docket.origin}/settings#connections`);
  await page.setViewportSize({ width: 360, height: 800 });
  const more = 'More A new version is there A connection has a problem';
  await page.getByRole('link', { name: more }).click();
  await expect(
    page.getByRole('link', { name: 'Settings Update A connection has a problem' }),
  ).toBeVisible();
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
