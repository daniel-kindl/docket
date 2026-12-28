// Slice 22: the list layout of the boards (R-035, R-036, R-044).
import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { Agent, Docket, PASSWORD, type Owner } from '../support/docket.ts';
import { openPlaces } from '../support/frame.ts';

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
    await owner.project('Lantern', 'LANT');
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

async function open(page: Page, docket: Docket, path = '/board?layout=list'): Promise<void> {
  await page.goto(`${docket.origin}/login`);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
  await page.goto(docket.origin + path);
}

const main = (page: Page): Locator => page.getByRole('main');
const group = (page: Page, name: string): Locator =>
  main(page).getByRole('region', { name, exact: true });
const rows = (page: Page, name: string): Locator => group(page, name).getByRole('listitem');
const box = (page: Page, id: string): Locator =>
  main(page).getByRole('checkbox', { name: `Select ${id}`, exact: true });
const bar = (page: Page): Locator => main(page).getByRole('group', { name: 'Selection' });
const layout = (page: Page, name: string): Locator =>
  main(page).getByRole('group', { name: 'Layout' }).getByRole('link', { name });
const project = async (page: Page, name: string): Promise<Locator> =>
  (await openPlaces(page)).getByRole('group', { name: 'Projects' }).getByRole('link', { name });

async function ask(docket: Docket, owner: Owner, id: string): Promise<void> {
  const agent = await Agent.connect(docket, (await owner.key('Claude')).key);
  const claim = (await agent.use('start_task', { task: id })).data.claim_id;
  await agent.use('ask_owner', { claim_id: claim, question: 'Which map?' });
  await agent.close();
}

const priorityOf = async (owner: Owner, id: string): Promise<string> =>
  ((await owner.get(`/api/tasks/${id}`)).json() as { priority: string }).priority;

test('the board and the list are one page, for all projects and for one', async ({
  page,
  docket,
  owner,
}) => {
  await owner.task('HARB', 'Show tide times');
  await owner.task('LANT', 'Light the lamp');
  await open(page, docket, '/board');
  await layout(page, 'List').click();
  await expect(page).toHaveURL(`${docket.origin}/board?layout=list`);
  await expect(page.getByRole('heading', { name: 'List', exact: true })).toBeVisible();
  await expect(layout(page, 'List')).toHaveAttribute('aria-current', 'true');
  await expect(rows(page, 'Ready')).toHaveText([/Show tide times/, /Light the lamp/]);
  await (await project(page, 'Lantern')).click();
  await expect(page).toHaveURL(`${docket.origin}/projects/LANT/board?layout=list`);
  await expect(page.getByRole('heading', { name: 'Lantern' })).toBeVisible();
  await expect(await project(page, 'Lantern')).toHaveAttribute('aria-current', 'true');
  await expect(rows(page, 'Ready')).toHaveText([/Light the lamp/]);
  await page.reload();
  await expect(rows(page, 'Ready')).toHaveText([/Light the lamp/]);
  await layout(page, 'Board').click();
  await expect(page).toHaveURL(`${docket.origin}/projects/LANT/board`);
  await (await project(page, 'All')).click();
  await expect(page).toHaveURL(`${docket.origin}/board`);
  await page.goBack();
  await page.goBack();
  await group(page, 'Ready').getByRole('link', { name: 'Light the lamp' }).click();
  await expect(page).toHaveURL(`${docket.origin}/tasks/LANT-1`);
});

test('the groups are in the order of the work, and some are folded', async ({
  page,
  docket,
  owner,
}) => {
  const asked = await owner.task('HARB', 'Pick a map');
  await ask(docket, owner, asked);
  const backlog = await owner.task('HARB', 'An idea');
  await owner.post(`/api/tasks/${backlog}/move`, { to: 'backlog' });
  await open(page, docket);
  await expect(main(page).getByRole('region').getByRole('heading')).toHaveText([
    'Needs you 1',
    'Ready 0',
    'Active 0',
    'Review 0',
    'Backlog 1',
    'Completed 0',
    'Cancelled 0',
  ]);
  await expect(rows(page, 'Needs you')).toHaveText([/HARB-1.*Pick a map.*Question/]);
  await expect(rows(page, 'Backlog')).toHaveCount(0);
  const fold = group(page, 'Backlog').getByRole('button');
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  await fold.press('Enter');
  await expect(rows(page, 'Backlog')).toHaveText([/An idea/]);
  await box(page, backlog).check();
  // What is folded is not selected any more.
  await fold.click();
  await expect(bar(page)).toHaveCount(0);
  await fold.click();
  await expect(box(page, backlog)).not.toBeChecked();
  // The board has the same columns folded.
  await layout(page, 'Board').click();
  await expect(page.getByRole('button', { name: 'Fold Backlog' })).toBeVisible();
});

test('the owner changes the selected tasks, also a range over two groups', async ({
  page,
  docket,
  owner,
}) => {
  const asked = await owner.task('HARB', 'Pick a map');
  await ask(docket, owner, asked);
  const first = await owner.task('HARB', 'One');
  const second = await owner.task('HARB', 'Two');
  const other = await owner.task('LANT', 'Other');
  await open(page, docket);
  await box(page, asked).check();
  await box(page, second).click({ modifiers: ['Shift'] });
  await expect(bar(page)).toContainText('3 selected');
  await expect(box(page, first)).toBeChecked();
  await bar(page).getByRole('button', { name: 'Priority' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Low' }).click();
  await expect(main(page).getByRole('status').filter({ hasText: '3 tasks changed' })).toHaveCount(
    1,
  );
  for (const id of [asked, first, second]) {
    expect(await priorityOf(owner, id)).toBe('low');
  }
  expect(await priorityOf(owner, other)).toBe('normal');
  // The focus stays in the list when the bar leaves.
  await bar(page).getByRole('button', { name: 'Clear' }).press('Enter');
  await expect(bar(page)).toHaveCount(0);
  await expect(box(page, second)).toBeFocused();
});

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [360, 801, 1001, 1280]) {
    test(`AC-044 in part: the list is accessible at ${width} px in ${scheme}`, async ({
      page,
      docket,
      owner,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height: 740 });
      for (let number = 0; number < 8; number++) {
        await owner.project(`A project with a long name ${number}`, `LONG${number}`);
      }
      const asked = await owner.task('HARB', 'Pick a map', '', { priority: 'low' });
      await ask(docket, owner, asked);
      await owner.post('/api/projects/HARB/milestones', { name: 'm'.repeat(90), horizon: 'now' });
      const long = await owner.task('HARB', `Long ${'x'.repeat(190)}`, '', {
        priority: 'urgent',
        due: '2027-02-01',
      });
      await owner.send('PATCH', `/api/tasks/${long}`, { changes: { milestone: 1 } });
      await owner.task('HARB', 'Short');
      for (const path of ['/board?layout=list', '/projects/HARB/board?layout=list']) {
        await open(page, docket, path);
        await box(page, long).check();
        await expect(bar(page)).toBeVisible();
        const { violations } = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
          .analyze();
        expect(violations.map((v) => `${v.id} ${v.nodes[0]?.html ?? ''}`)).toEqual([]);
        const overflow = await page.evaluate(() =>
          [...document.querySelectorAll('html, main')].map(
            (element) => element.scrollWidth - element.clientWidth,
          ),
        );
        expect(overflow, path).toEqual([0, 0]);
        // The other fields leave room for the title.
        const title = main(page).getByRole('link', { name: 'Pick a map' });
        expect((await title.boundingBox())?.width).toBeGreaterThan(100);
        if (width === 360) {
          for (const control of await main(page).locator('a, button, label').all()) {
            const { width: wide = 0, height = 0 } = (await control.boundingBox()) ?? {};
            const name = await control.innerText();
            expect(height, name).toBeGreaterThanOrEqual(44);
            expect(wide, name).toBeGreaterThanOrEqual(44);
          }
        }
      }
    });
  }
}

test('a long name of a status stays in its line on the phone', async ({ page, docket, owner }) => {
  const name = 'W'.repeat(50);
  for (const category of ['backlog', 'ready']) {
    const answer = await owner.post('/api/projects/HARB/statuses', { category, name });
    expect(answer.status, answer.text).toBe(201);
  }
  await page.setViewportSize({ width: 360, height: 740 });
  for (const path of ['/projects/HARB/board?layout=list', '/projects/HARB/board']) {
    await open(page, docket, path);
    const headings = main(page).getByRole('region', { name }).getByRole('heading');
    await expect(headings).toHaveCount(2);
    for (const heading of await headings.all()) {
      const wide = await heading.evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        const section = element.closest('section')?.getBoundingClientRect();
        return range.getBoundingClientRect().right - (section?.right ?? 0);
      });
      expect(wide, path).toBeLessThanOrEqual(0);
    }
    const overflow = await main(page).evaluate(
      (element) => element.scrollWidth - element.clientWidth,
    );
    expect(overflow, path).toBe(0);
  }
  // The name does not cover the icon.
  const fold = page.getByRole('button', { name: `Unfold ${name}` });
  const icon = await fold.locator('svg').boundingBox();
  const text = await main(page)
    .getByRole('region', { name })
    .filter({ has: fold })
    .getByRole('heading')
    .evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return range.getBoundingClientRect().right;
    });
  expect(text).toBeLessThanOrEqual(icon?.x ?? 0);
});
