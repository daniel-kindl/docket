// The owner updates Docket in the browser (SPEC.md, R-074, R-077), with a fake helper.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { Failure } from '../../src/shared/update.ts';
import { Docket, PASSWORD } from '../support/docket.ts';
import { FakeGitHub, releaseOf } from '../support/github.ts';
import { FakeHelper } from '../support/helper.ts';

const OLD = '99.0.0';
const NEW = '99.1.0';

let github: FakeGitHub;
let helper: FakeHelper;
let docket: Docket;

test.beforeEach(async () => {
  github = await FakeGitHub.start();
  github.latest = releaseOf(NEW);
  helper = new FakeHelper();
  docket = await Docket.start({
    env: {
      ...github.env,
      ...helper.env,
      DOCKET_UPDATE_CHECK: 'on',
      DOCKET_TEST_VERSION: OLD,
    },
  });
  helper.write(docket);
});

test.afterEach(async () => {
  await docket.stop();
  await github.stop();
  helper.stop();
});

async function openSettings(page: Page): Promise<Locator> {
  await page.goto(docket.origin);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.keyboard.press('Enter');
  await page.getByRole('link', { name: 'Settings Update' }).click();
  return page.getByRole('region', { name: 'Version' });
}

async function update(page: Page, version: Locator, button = 'Update'): Promise<void> {
  await version.getByRole('button', { name: button }).click();
  const dialog = page.getByRole('dialog', { name: `Update to ${NEW}?` });
  // The page can show the update before the helper has the file.
  const answer = page.waitForResponse('**/api/update');
  await dialog.getByRole('button', { name: 'Update' }).click();
  await answer;
  await expect(page.getByRole('heading', { name: `Updating to ${NEW}` })).toBeVisible();
}

for (const colorScheme of ['light', 'dark'] as const) {
  for (const width of [360, 1280]) {
    test(`AC-077: the pages are accessible in ${colorScheme} at ${width} px`, async ({ page }) => {
      const check = async (name: string): Promise<void> => {
        const { violations } = await new AxeBuilder({ page }).analyze();
        expect(violations, name).toEqual([]);
        const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        expect(wide, name).toBeLessThanOrEqual(0);
      };
      const version = await openSettings(page);
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width, height: 800 });
      await version.getByRole('button', { name: 'Update' }).click();
      await check('dialog');
      await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
      await update(page, version);
      await check('updating');
      helper.report(docket, { state: 'failed', reason: 'not_started' });
      await expect(version.getByRole('button', { name: 'Try again' })).toBeVisible();
      await check('failed');
    });
  }
}

test('AC-077: the open page goes through an update to the new version', async ({ page }) => {
  const version = await openSettings(page);
  await update(page, version);
  // As large as the title of each page.
  await expect(page.getByRole('heading', { level: 1 })).toHaveCSS('font-size', '30px');
  helper.report(docket);
  await expect(page.getByRole('navigation')).toHaveCount(0);

  await docket.crash();
  await page.waitForTimeout(3_000);
  await expect(page.getByRole('heading', { name: `Updating to ${NEW}` })).toBeVisible();
  await docket.becomes(NEW);
  await expect(page.getByRole('heading', { name: `Updating to ${NEW}` })).toBeVisible();
  helper.report(docket, { state: 'done' });

  await expect(version.getByRole('heading', { name: NEW })).toBeVisible();
  await expect(version.getByRole('listitem')).toHaveCount(1);
  await expect(version.getByRole('button')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Settings', exact: true })).toBeVisible();
});

test('AC-077: the open page comes back with the reason of a failure', async ({ page }) => {
  const version = await openSettings(page);
  await update(page, version);
  helper.report(docket);
  await docket.restart();
  helper.report(docket, { state: 'failed', reason: 'not_started' });

  const entry = version.getByRole('listitem').filter({ hasText: NEW });
  await expect(entry).toContainText(/Failed .+\. The new version did not start/);
  await expect(version.getByRole('heading', { name: OLD })).toBeVisible();
  await page.reload();
  await expect(entry).toContainText('The new version did not start');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`${NEW} was not installed`);
  const mark = page.getByRole('link', { name: 'Settings Update failed' }).locator('.mark');
  await expect(mark).toBeVisible();
  // The color of what failed, as the reason in the settings has it
  const colorOf = async (one: Locator): Promise<string> =>
    one.evaluate((element) => getComputedStyle(element).color);
  expect(await colorOf(mark)).toBe(await colorOf(page.locator('main .danger').first()));

  await update(page, version, 'Try again');
  helper.report(docket);
  helper.report(docket, { state: 'failed', reason: 'disk_full' });
  await expect(entry).toContainText('The disk is full');
  await expect(entry).not.toContainText('did not start');
});

const REASONS: Record<Failure, string> = {
  no_helper: 'The helper did not answer',
  no_github: 'GitHub did not answer',
  refused: 'This version cannot be installed',
  download: 'The download failed',
  disk_full: 'The disk is full',
  copy: 'The data could not be copied',
  not_started: 'The new version did not start',
  interrupted: 'The update was interrupted',
};

test('AC-077: each reason of Table 5 has its text', async ({ page }) => {
  const version = await openSettings(page);
  const entry = version.getByRole('listitem').filter({ hasText: NEW });
  for (const [index, [reason, text]] of (
    Object.entries(REASONS) as [Failure, string][]
  ).entries()) {
    await update(page, version, index === 0 ? 'Update' : 'Try again');
    helper.report(docket, { state: 'failed', reason });
    await expect(entry).toContainText(text);
    for (const other of Object.values(REASONS).filter((one) => one !== text)) {
      await expect(entry).not.toContainText(other);
    }
  }
});

test('AC-074: a higher version since the last check comes first', async ({ page }) => {
  const version = await openSettings(page);
  github.latest = releaseOf('99.2.0');
  await version.getByRole('button', { name: 'Update' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Update' }).click();
  await expect(version.getByRole('heading', { name: '99.2.0', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await version.getByRole('button', { name: 'Update' }).click();
  await expect(page.getByRole('dialog', { name: 'Update to 99.2.0?' })).toBeVisible();
});

test('AC-074: without the helper, there is no button', async ({ page }) => {
  const version = await openSettings(page);
  await expect(version.getByRole('button', { name: 'Update' })).toBeVisible();
  docket.advance(2);
  await expect(version.getByRole('button')).toHaveCount(0);
  await expect(version.getByRole('link', { name: 'Release notes' })).toBeVisible();
});
