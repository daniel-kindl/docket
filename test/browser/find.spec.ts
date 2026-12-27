// Slice 12, part A: the search page on the desktop and on the phone (R-043, R-044, AC-043).
import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { Docket, PASSWORD, type Owner } from '../support/docket.ts';

interface Fixtures {
  docket: Docket;
  owner: Owner;
  problems: string[];
}

const test = base.extend<Fixtures>({
  // eslint-disable-next-line no-empty-pattern -- Playwright reads this pattern
  docket: async ({}, use) => {
    const docket = await Docket.start();
    await use(docket);
    await docket.stop();
  },
  owner: async ({ docket }, use) => {
    const owner = await docket.login();
    await owner.project('Harbor', 'HARB');
    await use(owner);
  },
  problems: [
    async ({ page }, use) => {
      const problems: string[] = [];
      page.on('pageerror', (error) => problems.push(error.message));
      page.on('console', (message) => {
        const expected = message.text().startsWith('Failed to load resource');
        if (['warning', 'error'].includes(message.type()) && !expected) {
          problems.push(message.text());
        }
      });
      await use(problems);
      expect(problems).toEqual([]);
    },
    { auto: true },
  ],
});

async function open(page: Page, docket: Docket, path = '/'): Promise<void> {
  await page.goto(`${docket.origin}/login`);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
  await page.goto(docket.origin + path);
}

const field = (page: Page): Locator => page.getByRole('searchbox', { name: 'Search' });
const rows = (page: Page): Locator => page.getByRole('main').locator('[data-task]');
const main = (page: Page): Locator => page.getByRole('main');

test('AC-043: the owner types, and the address keeps the query', async ({
  page,
  docket,
  owner,
}) => {
  await owner.task('HARB', 'Přístavní světlo', '', { priority: 'high' });
  await owner.task('HARB', 'Pier map');
  await open(page, docket);
  await page.getByRole('navigation').getByRole('link', { name: 'Search' }).click();
  await expect(field(page)).toBeFocused();
  await expect(rows(page)).toHaveCount(0);
  await expect(main(page)).not.toContainText('No task found.');
  const length = await page.evaluate(() => history.length);
  await field(page).pressSequentially('pristavni', { delay: 30 });
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText('HARB-1');
  await expect(rows(page)).toContainText('Přístavní světlo');
  await expect(rows(page)).toContainText('High');
  await expect(main(page)).toContainText('1 task');
  await expect(page).toHaveURL(`${docket.origin}/search?q=pristavni`);
  expect(await page.evaluate(() => history.length)).toBe(length);

  // Enter does nothing without a task that the query names.
  await field(page).press('Enter');
  await expect(page).toHaveURL(`${docket.origin}/search?q=pristavni`);
  await page.reload();
  await expect(field(page)).toHaveValue('pristavni');
  await expect(rows(page)).toHaveCount(1);

  await rows(page).getByRole('link').click();
  await expect(page).toHaveURL(`${docket.origin}/tasks/HARB-1`);
  await page.goBack();
  await expect(field(page)).toHaveValue('pristavni');

  await field(page).fill('nothing here');
  await expect(main(page)).toContainText('No task found.');
  await expect(rows(page)).toHaveCount(0);
  await field(page).fill('');
  await expect(main(page)).not.toContainText('No task found.');
  await expect(page).toHaveURL(`${docket.origin}/search`);
});

test('AC-043: Enter opens the task of an ID, also at once', async ({ page, docket, owner }) => {
  await owner.task('HARB', 'First');
  await owner.task('HARB', 'Second');
  await open(page, docket, '/search');
  await field(page).fill('harb-2');
  await field(page).press('Enter');
  await expect(page).toHaveURL(`${docket.origin}/tasks/HARB-2`);
});

test('a change shows without a reload, and the list grows on request', async ({
  page,
  docket,
  owner,
}) => {
  for (let count = 1; count <= 60; count++) {
    await owner.task('HARB', `needle ${count}`);
  }
  await open(page, docket, '/search?q=needle');
  await expect(rows(page)).toHaveCount(50);
  await expect(main(page)).toContainText('60 tasks');
  await page.getByRole('button', { name: 'Show more' }).click();
  await expect(rows(page)).toHaveCount(60);
  await expect(page.getByRole('button', { name: 'Show more' })).toHaveCount(0);
  await owner.task('HARB', 'needle last');
  await expect(rows(page)).toHaveCount(61);
});

test('R-044: the key / goes to the search', async ({ page, docket, owner }) => {
  await owner.task('HARB', 'First');
  await open(page, docket);
  await page.keyboard.press('/');
  await expect(page).toHaveURL(`${docket.origin}/search`);
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue('');
  // In a field, the key writes.
  await page.keyboard.type('a/b');
  await expect(field(page)).toHaveValue('a/b');
  await field(page).blur();
  await page.keyboard.press('/');
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue('a/b');
  await page.getByRole('button', { name: 'New task' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).focus();
  await page.keyboard.press('/');
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('the page says when Docket refuses', async ({ page, docket, owner }) => {
  await owner.task('HARB', 'First');
  await page.route('**/api/find?*', async (route) => {
    await route.fulfill({
      status: 500,
      json: { error: { code: 'failed', message: 'Docket has an internal error.' } },
    });
  });
  await open(page, docket, '/search?q=first');
  await expect(main(page).getByRole('alert')).toHaveText('Docket has an internal error.');
});

test('AC-057 in part: a hostile title is text', async ({ page, docket, owner }) => {
  const title = '<img src=x onerror="document.title=\'taken\'"> needle';
  await owner.task('HARB', title);
  await open(page, docket, '/search?q=needle');
  await expect(rows(page)).toContainText(title);
  await expect(main(page).locator('img')).toHaveCount(0);
  await expect(page).toHaveTitle('Search · Docket');
});

test('R-044: the search on a phone, through More, without a sideways scroll', async ({
  page,
  docket,
  owner,
}) => {
  await owner.task('HARB', `needle ${'wide'.repeat(40)}`, '', {
    priority: 'urgent',
    due: '2027-01-08',
  });
  await page.setViewportSize({ width: 390, height: 800 });
  await open(page, docket);
  await page.getByRole('button', { name: 'More' }).click();
  await page.getByRole('dialog').getByRole('link', { name: 'Search' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(field(page)).toBeFocused();
  await field(page).fill('needle');
  await expect(rows(page)).toHaveCount(1);
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(violations.map((v) => `${scheme} ${v.id} ${v.nodes[0]?.html ?? ''}`)).toEqual([]);
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(violations.map((v) => `${scheme} ${v.id} ${v.nodes[0]?.html ?? ''}`)).toEqual([]);
  }
});
