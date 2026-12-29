// Slice 14, part D: the found items on the search page (R-043, R-048, R-057, AC-043, AC-048).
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
      page.on('dialog', (dialog) => {
        problems.push(dialog.message());
        void dialog.dismiss();
      });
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

async function open(page: Page, docket: Docket, path: string): Promise<void> {
  await page.goto(`${docket.origin}/login`);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
  await page.goto(docket.origin + path);
}

const main = (page: Page): Locator => page.getByRole('main');
const field = (page: Page): Locator => page.getByRole('searchbox', { name: 'Search' });
const tasks = (page: Page): Locator =>
  main(page).getByRole('region', { name: 'Tasks' }).getByRole('link');
const ideas = (page: Page): Locator =>
  main(page).getByRole('region', { name: 'Ideas' }).getByRole('link');
const archived = (page: Page): Locator => page.getByRole('checkbox', { name: 'Archived ideas' });

async function add(owner: Owner, content: string): Promise<void> {
  const { status, text } = await owner.post('/api/ideas', { content });
  expect(status, text).toBeLessThan(300);
}

async function axe(page: Page): Promise<void> {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(violations.map((v) => `${v.id} ${v.nodes[0]?.html ?? ''}`)).toEqual([]);
}

test('AC-043: the found items are beside the tasks, with their state', async ({
  page,
  docket,
  owner,
}) => {
  await owner.task('HARB', 'needle task');
  await add(owner, 'needle idea');
  await open(page, docket, '/search');
  await field(page).fill('needle');
  await expect(tasks(page)).toHaveCount(1);
  await expect(ideas(page)).toHaveCount(1);
  await expect(main(page)).toContainText('1 idea');
  await expect(ideas(page)).toContainText('needle idea');
  await expect(ideas(page)).toContainText('New');
  const taskBox = await tasks(page).boundingBox();
  const ideaBox = await ideas(page).boundingBox();
  expect(ideaBox?.x).toBeGreaterThan(taskBox?.x ?? 0);
  // A change shows without a reload.
  await add(owner, 'needle later');
  await expect(ideas(page)).toHaveCount(2);
  await expect(ideas(page).first()).toContainText('needle later');
  // With the keyboard, to the item and back.
  await ideas(page).first().focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${docket.origin}/dump/2`);
  await page.goBack();
  await expect(field(page)).toHaveValue('needle');
  await expect(ideas(page)).toHaveCount(2);
});

test('AC-048: archived items show on request, and the address keeps it', async ({
  page,
  docket,
  owner,
}) => {
  await add(owner, 'needle idea');
  const { status } = await owner.post('/api/ideas/1/archive', {});
  expect(status).toBeLessThan(300);
  await open(page, docket, '/search?q=needle');
  await expect(main(page)).toContainText('Nothing found');
  await expect(ideas(page)).toHaveCount(0);
  await expect(archived(page)).not.toBeChecked();
  await archived(page).check();
  await expect(ideas(page)).toHaveCount(1);
  await expect(ideas(page)).toContainText('Archived');
  await expect(main(page)).not.toContainText('Nothing found');
  await expect(page).toHaveURL(`${docket.origin}/search?q=needle&archived=true`);
  await page.reload();
  await expect(archived(page)).toBeChecked();
  await expect(ideas(page)).toHaveCount(1);
  // The box stays while the owner types.
  await field(page).fill('needl');
  await expect(page).toHaveURL(`${docket.origin}/search?q=needl&archived=true`);
  await expect(ideas(page)).toHaveCount(1);
  await archived(page).uncheck();
  await expect(ideas(page)).toHaveCount(0);
  await expect(page).toHaveURL(`${docket.origin}/search?q=needl`);
});

test('the items show while tasks are left, more on request', async ({ page, docket, owner }) => {
  for (let count = 1; count <= 55; count++) {
    await owner.task('HARB', `needle ${count}`);
    await add(owner, `needle idea ${count}`);
  }
  await open(page, docket, '/search?q=needle');
  await expect(tasks(page)).toHaveCount(50);
  await expect(ideas(page)).toHaveCount(50);
  await expect(main(page)).toContainText('55 ideas');
  await page.getByRole('button', { name: 'Show more' }).last().click();
  await expect(ideas(page)).toHaveCount(55);
  await expect(tasks(page)).toHaveCount(55);
  await expect(page.getByRole('button', { name: 'Show more' })).toHaveCount(0);
});

test('an ID still opens its task', async ({ page, docket, owner }) => {
  await owner.task('HARB', 'First');
  await add(owner, 'About HARB-1');
  await open(page, docket, '/search');
  await field(page).fill('harb-1');
  await field(page).press('Enter');
  await expect(page).toHaveURL(`${docket.origin}/tasks/HARB-1`);
});

test('AC-057 in part: a hostile title of an item is text', async ({ page, docket, owner }) => {
  const title = '<img src=x onerror="alert(1)"> needle';
  await add(owner, title);
  await open(page, docket, '/search?q=needle');
  await expect(ideas(page)).toContainText('<img src=x');
  await expect(main(page).locator('img')).toHaveCount(0);
  await expect(page).toHaveTitle('Search · Docket');
});

test('R-044: the found items on a narrow phone', async ({ page, docket, owner }) => {
  await owner.task('HARB', 'needle task');
  await add(owner, `needle ${'wide'.repeat(40)}`);
  await page.setViewportSize({ width: 360, height: 800 });
  await open(page, docket, '/search?q=needle');
  await expect(ideas(page)).toHaveCount(1);
  const label = await main(page).locator('label', { hasText: 'Archived ideas' }).boundingBox();
  expect(label?.height).toBeGreaterThanOrEqual(44);
  expect((await ideas(page).boundingBox())?.height).toBeGreaterThanOrEqual(44);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
  await axe(page);
});

test('the found items are accessible on a desktop', async ({ page, docket, owner }) => {
  await owner.task('HARB', 'needle task');
  await add(owner, 'needle idea');
  await page.emulateMedia({ colorScheme: 'dark' });
  await open(page, docket, '/search?q=needle');
  await expect(ideas(page)).toHaveCount(1);
  await axe(page);
});
