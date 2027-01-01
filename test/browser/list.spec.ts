// Slice 12, part C: the list layout, its sort and the changes of several tasks
// (R-015, R-034, R-036, R-044, AC-036).
import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { Agent, Docket, PASSWORD, type Owner } from '../support/docket.ts';
import { approve, finish, submit } from '../support/steps.ts';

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

async function open(page: Page, docket: Docket, path: string): Promise<void> {
  await page.goto(`${docket.origin}/login`);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await page.goto(docket.origin + path);
}

const main = (page: Page): Locator => page.getByRole('main');
const rows = (page: Page): Locator => main(page).locator('[data-task]');
const box = (page: Page, id: string): Locator =>
  main(page).getByRole('checkbox', { name: `Select ${id}`, exact: true });
const all = (page: Page): Locator => main(page).getByRole('checkbox', { name: 'Select all' });
const bar = (page: Page): Locator => main(page).getByRole('group', { name: 'Selection' });
const act = (page: Page, name: string): Locator =>
  bar(page).getByRole('button', { name, exact: true });
const dialogOf = (page: Page, name: string): Locator => page.getByRole('dialog', { name });
const header = (page: Page, name: string): Locator =>
  main(page).getByRole('columnheader', { name, exact: true });
const announced = (page: Page, text: string): Locator =>
  main(page).getByRole('status').filter({ hasText: text });

interface Stored {
  priority: string;
  due: string | null;
  category: string;
  owner_reply: { text: string } | null;
}

const stored = async (owner: Owner, id: string): Promise<Stored> =>
  (await owner.get(`/api/tasks/${id}`)).json() as Stored;

async function three(owner: Owner): Promise<void> {
  await owner.task('HARB', 'Cove', '', { priority: 'low', due: '2027-02-02' });
  await owner.task('HARB', 'Anchor', '', { priority: 'urgent' });
  await owner.task('HARB', 'Bay', '', { priority: 'high', due: '2027-01-30' });
}

async function addView(owner: Owner, view: Record<string, unknown> = {}): Promise<void> {
  const answer = await owner.post('/api/views', {
    name: 'A view',
    scope: 'all',
    layout: 'list',
    ...view,
  });
  expect(answer.status, answer.text).toBe(201);
}

async function handOver(owner: Owner, docket: Docket, id: string): Promise<void> {
  const agent = await Agent.connect(docket, (await owner.key('Claude')).key);
  const claim = (await agent.use('start_task', { task: id })).data.claim_id;
  await submit(agent, claim);
  await approve(agent, id);
  expect((await finish(agent, claim)).ok).toBe(true);
  await agent.close();
}

async function expectClean(page: Page, name: string): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, name).toBe(0);
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(violations.map((v) => `${name} ${v.id} ${v.nodes[0]?.html ?? ''}`)).toEqual([]);
}

const titlesInOrder = async (page: Page, titles: string[]): Promise<void> => {
  await expect(rows(page)).toHaveText(titles.map((title) => new RegExp(title)));
};

test('a header sorts, turns around and goes back, and the address keeps it', async ({
  page,
  docket,
  owner,
}) => {
  await three(owner);
  await addView(owner);
  await open(page, docket, '/views/1');
  await titlesInOrder(page, ['Cove', 'Anchor', 'Bay']);
  const due = header(page, 'Due');
  await due.getByRole('button').click();
  await expect(page).toHaveURL(`${docket.origin}/views/1?sort=due`);
  await expect(due).toHaveAttribute('aria-sort', 'ascending');
  await titlesInOrder(page, ['Bay', 'Cove', 'Anchor']);
  await page.reload();
  await expect(header(page, 'Due')).toHaveAttribute('aria-sort', 'ascending');
  await titlesInOrder(page, ['Bay', 'Cove', 'Anchor']);
  await header(page, 'Due').getByRole('button').press('Enter');
  await expect(page).toHaveURL(`${docket.origin}/views/1?sort=due&descending=true`);
  await expect(header(page, 'Due')).toHaveAttribute('aria-sort', 'descending');
  await titlesInOrder(page, ['Cove', 'Bay', 'Anchor']);
  await header(page, 'Due').getByRole('button').click();
  await expect(page).toHaveURL(`${docket.origin}/views/1`);
  await expect(header(page, 'Due')).not.toHaveAttribute('aria-sort', /ascending|descending/);
  await titlesInOrder(page, ['Cove', 'Anchor', 'Bay']);
  await page.goBack();
  await titlesInOrder(page, ['Cove', 'Bay', 'Anchor']);
  for (const name of ['ID', 'Title', 'Priority', 'Status']) {
    await expect(header(page, name).getByRole('button')).toBeVisible();
  }
});

test('what has the focus is not under the head of the list', async ({ page, docket, owner }) => {
  for (let count = 1; count <= 40; count++) {
    await owner.task('HARB', `Task ${count}`);
  }
  await addView(owner);
  await open(page, docket, '/views/1');
  for (const [width, height] of [
    [1280, 700],
    [360, 740],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.reload();
    await expect(rows(page)).toHaveCount(40);
    const control = box(page, 'HARB-20');
    const isSeen = async (): Promise<boolean> =>
      control.evaluate((element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        const head = document.querySelector('.list-head')?.getBoundingClientRect().bottom ?? 0;
        const at = document.elementFromPoint(x + width / 2, y + height / 2);
        return y >= head && at?.closest('.list-head') === null;
      });
    // The browser scrolls only for what is outside of the area, and this is under the head.
    await control.evaluate((element) => {
      const main = document.querySelector('main');
      // Twice: the head is at its own place first, and at the top of the area after the scroll.
      for (let count = 0; count < 2; count++) {
        const head = document.querySelector('.list-head')?.getBoundingClientRect().bottom ?? 0;
        main?.scrollBy(0, element.getBoundingClientRect().bottom - head + 2);
      }
    });
    expect(await isSeen(), `${width} px`).toBe(false);
    await control.focus();
    expect(await isSeen(), `${width} px`).toBe(true);
  }
});

test('an edit of the view keeps its stored sort while the list is sorted', async ({
  page,
  docket,
  owner,
}) => {
  await three(owner);
  await addView(owner, { sort: { by: 'priority', descending: false } });
  await open(page, docket, '/views/1?sort=title');
  await page.getByRole('button', { name: 'Edit view' }).click();
  const edit = dialogOf(page, 'Edit view');
  await expect(edit.getByLabel('Sort')).toHaveValue('priority');
  await edit.getByLabel('Name').fill('Renamed');
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const view = (await owner.get('/api/views/1')).json() as { sort: unknown };
  expect(view.sort).toEqual({ by: 'priority', descending: false });
});

test('the keyboard selects one, all and a range', async ({ page, docket, owner }) => {
  for (let count = 1; count <= 5; count++) {
    await owner.task('HARB', `Task ${count}`);
  }
  await addView(owner);
  await open(page, docket, '/views/1');
  await expect(rows(page)).toHaveCount(5);
  await expect(bar(page)).toHaveCount(0);
  const place = await rows(page).first().boundingBox();
  await box(page, 'HARB-2').press('Space');
  await expect(box(page, 'HARB-2')).toBeChecked();
  await expect(bar(page)).toContainText('1 selected');
  // The bar moves no row.
  expect(await rows(page).first().boundingBox()).toEqual(place);
  await expect(all(page)).toHaveJSProperty('indeterminate', true);
  await box(page, 'HARB-4').press('Shift+Space');
  await expect(bar(page)).toContainText('3 selected');
  await expect(box(page, 'HARB-3')).toBeChecked();
  await all(page).press('Space');
  await expect(bar(page)).toContainText('5 selected');
  await expect(all(page)).toHaveJSProperty('indeterminate', false);
  await all(page).press('Space');
  await expect(bar(page)).toHaveCount(0);
  await box(page, 'HARB-5').click();
  await box(page, 'HARB-3').click({ modifiers: ['Shift'] });
  await expect(bar(page)).toContainText('3 selected');
  await act(page, 'Clear').press('Enter');
  await expect(bar(page)).toHaveCount(0);
  await expect(main(page).getByRole('checkbox', { checked: true })).toHaveCount(0);
  // A click on the row opens the task, a click on the checkbox does not.
  await rows(page).first().getByText('HARB-1').click();
  await expect(page).toHaveURL(`${docket.origin}/tasks/HARB-1`);
});

test('AC-036: priority, due date and status of the selected tasks', async ({
  page,
  docket,
  owner,
}) => {
  await three(owner);
  await addView(owner);
  await open(page, docket, '/views/1');
  await box(page, 'HARB-1').check();
  await box(page, 'HARB-3').check();

  await act(page, 'Priority').click();
  await dialogOf(page, 'Priority').getByRole('button', { name: 'Urgent' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(announced(page, '2 tasks changed')).toHaveCount(1);
  await expect(bar(page)).toContainText('2 selected');
  expect((await stored(owner, 'HARB-1')).priority).toBe('urgent');
  expect((await stored(owner, 'HARB-2')).priority).toBe('urgent');
  expect((await stored(owner, 'HARB-3')).priority).toBe('urgent');

  await act(page, 'Due').press('Enter');
  const due = dialogOf(page, 'Due');
  await due.getByLabel('Due date').fill('2027-03-05');
  await due.getByRole('button', { name: 'Set date' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await stored(owner, 'HARB-3')).due).toBe('2027-03-05');
  await act(page, 'Due').click();
  await due.getByRole('button', { name: 'No date' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await stored(owner, 'HARB-1')).due).toBeNull();
  expect((await stored(owner, 'HARB-3')).due).toBeNull();

  await act(page, 'Status').click();
  await dialogOf(page, 'Status').getByRole('button', { name: 'Backlog' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await stored(owner, 'HARB-1')).category).toBe('backlog');
  expect((await stored(owner, 'HARB-2')).category).toBe('ready');
  expect((await stored(owner, 'HARB-3')).category).toBe('backlog');
});

test('Done to Ready asks for the comment, and a refusal changes nothing', async ({
  page,
  docket,
  owner,
}) => {
  await owner.task('HARB', 'Handed over');
  await owner.task('HARB', 'Open one');
  await handOver(owner, docket, 'HARB-1');
  await addView(owner);
  await open(page, docket, '/views/1');
  await box(page, 'HARB-1').check();
  await box(page, 'HARB-2').check();
  // The request gets a task that does not exist, so the server refuses it.
  await page.route('**/api/tasks/changes', async (route) => {
    const body = route.request().postDataJSON() as { tasks: string[] };
    await route.continue({ postData: { ...body, tasks: [...body.tasks, 'HARB-99'] } });
  });
  await act(page, 'Status').click();
  const dialog = dialogOf(page, 'Status');
  await expect(dialog.getByRole('button', { name: 'Done' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Ready' }).click();
  await dialog.getByLabel('What is wrong').fill('Please fix it');
  await dialog.getByRole('button', { name: 'Send back' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('There is no task HARB-99.');
  expect((await stored(owner, 'HARB-1')).category).toBe('done');
  await page.unroute('**/api/tasks/changes');
  await dialog.getByRole('button', { name: 'Send back' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(announced(page, '1 task changed')).toHaveCount(1);
  expect(await stored(owner, 'HARB-1')).toMatchObject({
    category: 'ready',
    owner_reply: { text: 'Please fix it' },
  });
});

test('a live update keeps the comment that the owner writes', async ({ page, docket, owner }) => {
  await owner.task('HARB', 'Handed over');
  await owner.task('HARB', 'Open one', '', { priority: 'high' });
  await handOver(owner, docket, 'HARB-1');
  await addView(owner);
  await open(page, docket, '/views/1?sort=priority');
  await expect(rows(page).first()).toContainText('Open one');
  await all(page).check();
  await act(page, 'Status').click();
  const dialog = dialogOf(page, 'Status');
  await dialog.getByRole('button', { name: 'Ready' }).click();
  await dialog.getByLabel('What is wrong').fill('Please fix it');
  // The list gets another order, and with it the selection.
  const change = { tasks: ['HARB-2'], changes: { priority: 'low' } };
  expect((await owner.post('/api/tasks/changes', change)).status).toBe(200);
  await expect(rows(page).first()).toContainText('Handed over');
  await expect(dialog.getByLabel('What is wrong')).toHaveValue('Please fix it');
  await dialog.getByRole('button', { name: 'Send back' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await stored(owner, 'HARB-1')).toMatchObject({
    category: 'ready',
    owner_reply: { text: 'Please fix it' },
  });
});

test('the selection stays over live updates and Show more, and drops what leaves', async ({
  page,
  docket,
  owner,
}) => {
  for (let count = 1; count <= 55; count++) {
    await owner.task('HARB', `needle ${count}`);
  }
  await addView(owner, { filter: { categories: ['ready'] } });
  await open(page, docket, '/views/1');
  await box(page, 'HARB-1').check();
  await box(page, 'HARB-2').check();
  await page.getByRole('button', { name: 'Show more' }).click();
  await expect(rows(page)).toHaveCount(55);
  await expect(bar(page)).toContainText('2 selected');
  await owner.task('HARB', 'needle last');
  await expect(rows(page)).toHaveCount(56);
  await expect(bar(page)).toContainText('2 selected');
  expect((await owner.post('/api/tasks/HARB-2/cancel')).status).toBe(200);
  await expect(rows(page)).toHaveCount(55);
  await expect(bar(page)).toContainText('1 selected');
  // It does not come back with the task.
  expect((await owner.post('/api/tasks/HARB-2/state', { to: 'next' })).status).toBe(200);
  await expect(rows(page)).toHaveCount(56);
  await expect(bar(page)).toContainText('1 selected');
  await expect(box(page, 'HARB-2')).not.toBeChecked();
});

test('R-044: the list on the desktop in both themes', async ({ page, docket, owner }) => {
  await three(owner);
  await addView(owner);
  await open(page, docket, '/views/1');
  await box(page, 'HARB-1').check();
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await expectClean(page, `${colorScheme} list`);
    for (const name of ['Status', 'Priority', 'Due']) {
      await act(page, name).click();
      await expect(dialogOf(page, name).getByRole('button').first()).toBeVisible();
      await expectClean(page, `${colorScheme} ${name}`);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
  }
});

test('R-044: the list on a phone, with the sort above it', async ({ page, docket, owner }) => {
  await three(owner);
  await owner.task('HARB', `wide ${'wide'.repeat(40)}`);
  await addView(owner);
  await page.setViewportSize({ width: 390, height: 800 });
  await open(page, docket, '/views/1');
  await expect(main(page).getByRole('table')).toHaveCount(0);
  const sort = main(page).getByLabel('Sort');
  await sort.selectOption({ label: 'Title' });
  await expect(page).toHaveURL(`${docket.origin}/views/1?sort=title`);
  await titlesInOrder(page, ['Anchor', 'Bay', 'Cove', 'wide']);
  await main(page).getByRole('button', { name: 'Ascending' }).click();
  await expect(page).toHaveURL(`${docket.origin}/views/1?sort=title&descending=true`);
  await titlesInOrder(page, ['wide', 'Cove', 'Bay', 'Anchor']);
  await sort.selectOption({ label: 'Default' });
  await expect(page).toHaveURL(`${docket.origin}/views/1`);
  const target = await box(page, 'HARB-1').locator('xpath=..').boundingBox();
  expect(target?.width).toBeGreaterThanOrEqual(44);
  expect(target?.height).toBeGreaterThanOrEqual(44);
  await box(page, 'HARB-1').check();
  await expect(bar(page)).toContainText('1 selected');
  for (const name of ['Status', 'Priority', 'Due', 'Clear']) {
    expect((await act(page, name).boundingBox())?.height).toBeGreaterThanOrEqual(44);
  }
  // The bar is above the bar of the phone.
  const below = await page.getByRole('navigation').boundingBox();
  const above = await bar(page).boundingBox();
  expect((above?.y ?? 0) + (above?.height ?? 0)).toBeLessThanOrEqual((below?.y ?? 0) + 1);
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await expectClean(page, `${colorScheme} phone`);
  }
  await act(page, 'Priority').click();
  await dialogOf(page, 'Priority').getByRole('button', { name: 'Low' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await stored(owner, 'HARB-1')).priority).toBe('low');
});

test('a row of the table is compact, and no word breaks in it', async ({ page, docket, owner }) => {
  await owner.task(
    'HARB',
    'A title that is long enough to take all the room of its column '.repeat(3),
  );
  await addView(owner);
  await open(page, docket, '/views/1');
  await expect(rows(page).getByRole('link')).toHaveCSS('font-size', '15px');
  const lines = (locator: Locator): Promise<number> =>
    locator.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return new Set([...range.getClientRects()].map(({ top }) => Math.round(top))).size;
    });
  for (const cell of [header(page, 'Holder'), rows(page).getByRole('cell', { name: 'Ready' })]) {
    expect(await lines(cell)).toBe(1);
  }
});

test('the first click on the header of the stored sort turns it around', async ({
  page,
  docket,
  owner,
}) => {
  await three(owner);
  await addView(owner, { sort: { by: 'title', descending: false } });
  await addView(owner, { sort: { by: 'title', descending: true } });
  await open(page, docket, '/views/1');
  await titlesInOrder(page, ['Anchor', 'Bay', 'Cove']);
  await header(page, 'Title').getByRole('button').click();
  await titlesInOrder(page, ['Cove', 'Bay', 'Anchor']);
  await header(page, 'Title').getByRole('button').click();
  await expect(page).toHaveURL(`${docket.origin}/views/1`);
  await page.goto(`${docket.origin}/views/2`);
  await titlesInOrder(page, ['Cove', 'Bay', 'Anchor']);
  await header(page, 'Title').getByRole('button').click();
  await titlesInOrder(page, ['Anchor', 'Bay', 'Cove']);
});

test('a click beside a checkbox does not open the task', async ({ page, docket, owner }) => {
  await three(owner);
  await addView(owner);
  await open(page, docket, '/views/1');
  await box(page, 'HARB-1').check();
  const cell = box(page, 'HARB-2').locator('xpath=ancestor::td');
  await cell.click({ position: { x: 3, y: 3 } });
  await expect(page).toHaveURL(`${docket.origin}/views/1`);
  await expect(bar(page)).toContainText('1 selected');
});

test('the words for a task stay when it leaves the list', async ({ page, docket, owner }) => {
  await owner.task('HARB', 'Paint the pier');
  await owner.task('HARB', 'Oil the crane');
  await handOver(owner, docket, 'HARB-1');
  await open(page, docket, '/board?layout=list');
  await page.getByRole('link', { name: 'Paint the pier' }).focus();
  await page.keyboard.press('m');
  const dialog = page.getByRole('dialog', { name: 'Move HARB-1' });
  await dialog.getByRole('button', { name: 'Ready' }).click();
  await dialog.getByLabel('What is wrong').fill('The paint is wet.');
  // Another page completes it, and Completed is folded.
  expect((await owner.post('/api/tasks/HARB-1/state', { to: 'done' })).status).toBe(200);
  await expect(rows(page)).toHaveCount(1);
  await expect(dialog.getByLabel('What is wrong')).toHaveValue('The paint is wet.');
});
