// Slice 14, part A: the owner restores an earlier version of an item, and sees which agent wrote
// (R-067, R-071, AC-071).
import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { Agent, Docket, PASSWORD, type Owner } from '../support/docket.ts';

interface Fixtures {
  docket: Docket;
  owner: Owner;
  claude: Agent;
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
    await use(await docket.login());
  },
  claude: async ({ docket, owner }, use) => {
    await use(await Agent.connect(docket, (await owner.key('Claude')).key));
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

async function open(page: Page, docket: Docket, path: string): Promise<void> {
  await page.goto(`${docket.origin}/login`);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
  await page.goto(docket.origin + path);
  await expect(page.locator('main h1').first()).toBeVisible();
}

const main = (page: Page): Locator => page.getByRole('main');
const sheet = (page: Page): Locator => page.getByRole('region', { name: 'Idea 1' });
const restore = (page: Page, version: number): Locator =>
  main(page).getByRole('button', { name: `Restore version ${version}` });
const agent = (page: Page): Locator => sheet(page).getByRole('img', { name: 'Agent Claude' });

/** Opens an entry of the menu of an item. */
async function choose(page: Page, name: string): Promise<void> {
  await main(page).getByRole('button', { name: 'More actions' }).click();
  await main(page).getByRole('button', { name, exact: true }).click();
}

test('AC-071: the owner restores a version that an agent replaced, with the keyboard', async ({
  page,
  docket,
  owner,
  claude,
}) => {
  await claude.use('save_idea', { text: 'By the agent' });
  await owner.send('PATCH', '/api/ideas/1', { version: 1, text: 'By the owner' });
  await claude.use('save_idea', { idea: 1, version: 2, text: 'Changed by the agent' });
  await open(page, docket, '/dump');
  await expect(
    page.getByRole('list', { name: 'Ideas' }).getByRole('img', { name: 'Agent Claude' }),
  ).toBeVisible();
  await page.goto(`${docket.origin}/dump/1`);
  // At the item, who made and who changed it, and at the version that the agent wrote.
  await expect(agent(page)).toHaveCount(2);
  await choose(page, 'Earlier versions');
  await expect(agent(page)).toHaveCount(3);

  const version = main(page).locator('summary', { hasText: 'Version 2' });
  await version.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(restore(page, 2)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'By the owner' })).toBeVisible();
  await choose(page, 'Earlier versions');
  await expect(main(page).locator('summary', { hasText: 'Version 3' })).toBeVisible();
  expect((await owner.get('/api/ideas/1')).json()).toMatchObject({
    version: 4,
    text: 'By the owner',
  });
});

test('a restore of an old version shows the conflict', async ({ page, docket, owner, claude }) => {
  await claude.use('save_idea', { text: 'First' });
  await claude.use('save_idea', { idea: 1, version: 1, text: 'Second' });
  // Without live updates, the page keeps the version that it read.
  await page.route('**/api/events', (route) => route.abort());
  await open(page, docket, '/dump/1');
  await choose(page, 'Earlier versions');
  await main(page).getByText('Version 1').click();
  await owner.send('PATCH', '/api/ideas/1', { version: 2, text: 'Third' });
  await restore(page, 1).click();
  await expect(main(page).getByRole('alert')).toContainText('It has version 3 now.');
  expect((await owner.get('/api/ideas/1')).json()).toMatchObject({ version: 3, text: 'Third' });
});

test('a phone restores a version, on a clean page', async ({ browser, docket, claude }) => {
  await claude.use('save_idea', { text: 'First' });
  await claude.use('save_idea', { idea: 1, version: 1, text: 'Second' });
  const context = await browser.newContext({
    viewport: { width: 360, height: 780 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  await open(page, docket, '/dump/1');
  await choose(page, 'Earlier versions');
  await main(page).getByText('Version 1').tap();
  expect((await restore(page, 1).boundingBox())?.height).toBeGreaterThanOrEqual(44);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(violations.map((v) => `${v.id} ${v.nodes[0]?.html ?? ''}`)).toEqual([]);
  await restore(page, 1).tap();
  await choose(page, 'Earlier versions');
  await expect(main(page).locator('summary', { hasText: 'Version 2' })).toBeVisible();
  await context.close();
});
