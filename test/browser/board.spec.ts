// Slice 11: the board on the desktop and on the phone (R-035, R-044, AC-035).
import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { Agent, Docket, PASSWORD, type Owner } from '../support/docket.ts';
import { approve, finish, submit } from '../support/steps.ts';
import { expectInPage, holdOn, openPlaces, openProjects } from '../support/frame.ts';

interface Fixtures {
  docket: Docket;
  owner: Owner;
  agent: Agent;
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
  agent: async ({ docket, owner }, use) => {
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

async function open(page: Page, docket: Docket, path = '/board'): Promise<void> {
  await page.goto(`${docket.origin}/login`);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await page.goto(docket.origin + path);
}

const column = (page: Page, name: string): Locator =>
  page.getByRole('region', { name, exact: true });
const card = (page: Page, name: string, title: string): Locator =>
  column(page, name).getByRole('listitem').filter({ hasText: title });
/** What Docket says once: the offer to take a move back, or else the board. */
const announced = (page: Page, text: string): Locator =>
  page.getByRole('status').filter({ hasText: text });

/**
 * `dragTo` scrolls the target into view before the drag has begun, so on a board that scrolls it
 * would drag whatever is then under the pointer. Also, the columns get higher when a drag begins.
 * This starts the drag first.
 */
async function dragFar(page: Page, from: Locator, to: Locator): Promise<void> {
  await from.hover();
  await page.mouse.down();
  const box = await from.boundingBox();
  await page.mouse.move((box?.x ?? 0) + 12, (box?.y ?? 0) + 12, { steps: 4 });
  await to.hover();
  await to.hover();
  await page.mouse.up();
}

async function handOver(owner: Owner, agent: Agent, title: string): Promise<string> {
  const id = await owner.task('HARB', title);
  const claim = (await agent.use('start_task', { task: id })).data.claim_id;
  await submit(agent, claim);
  await approve(agent, id);
  expect((await finish(agent, claim)).ok).toBe(true);
  return id;
}

test('AC-035: a drag moves a card, and it survives a reload', async ({ page, docket, owner }) => {
  const id = await owner.task('HARB', 'Show tide times');
  await open(page, docket);
  await expect(page.getByRole('heading', { name: 'Nothing needs you' })).toBeVisible();
  await card(page, 'Ready', 'Show tide times').dragTo(column(page, 'Review'));
  await expect(card(page, 'Review', 'Show tide times')).toBeVisible();
  await expect(announced(page, `${id} moved to Review`)).toBeVisible();
  await page.reload();
  await expect(card(page, 'Review', 'Show tide times')).toBeVisible();

  // A folded column takes a card too.
  await dragFar(page, card(page, 'Review', 'Show tide times'), column(page, 'Backlog'));
  await expect(column(page, 'Backlog')).toContainText('1');
  await column(page, 'Backlog').getByRole('button', { name: 'Unfold Backlog' }).click();
  await expect(card(page, 'Backlog', 'Show tide times')).toBeVisible();
});

test('a drag on the board of a project puts a card into a status', async ({
  page,
  docket,
  owner,
}) => {
  await owner.post('/api/projects/HARB/statuses', { category: 'review', name: 'Playtest' });
  await owner.task('HARB', 'Show tide times');
  await open(page, docket, '/projects/HARB/board');
  await dragFar(page, card(page, 'Ready', 'Show tide times'), column(page, 'Playtest'));
  await expect(card(page, 'Playtest', 'Show tide times')).toBeVisible();
  await page.reload();
  await expect(card(page, 'Playtest', 'Show tide times')).toBeVisible();
});

test('the card is in the new column while the request runs', async ({ page, docket, owner }) => {
  await owner.task('HARB', 'Show tide times');
  await open(page, docket);
  const gate = Promise.withResolvers<undefined>();
  await page.route('**/column', async (route) => {
    await gate.promise;
    await route.continue();
  });
  await card(page, 'Ready', 'Show tide times').dragTo(column(page, 'Active'));
  await expect(card(page, 'Active', 'Show tide times')).toBeVisible();
  await expect(card(page, 'Ready', 'Show tide times')).toHaveCount(0);
  expect((await owner.get('/api/tasks/HARB-1')).json()).toMatchObject({ category: 'ready' });
  gate.resolve(undefined);
  await expect(announced(page, 'HARB-1 moved to Active')).toBeVisible();
  await expect(card(page, 'Active', 'Show tide times')).toBeVisible();
});

test('a refused drop on Needs you puts the card back and says why', async ({
  page,
  docket,
  owner,
}) => {
  await owner.task('HARB', 'Show tide times');
  await open(page, docket);
  await card(page, 'Ready', 'Show tide times').dragTo(column(page, 'Needs you'));
  await expect(page.getByRole('alert')).toContainText('Done');
  await expect(card(page, 'Ready', 'Show tide times')).toBeVisible();
  await expect(card(page, 'Needs you', 'Show tide times')).toHaveCount(0);
});

test('a drag from Done to Ready asks for the comment first', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const id = await handOver(owner, agent, 'Show tide times');
  await open(page, docket);
  await card(page, 'Needs you', 'Show tide times').dragTo(column(page, 'Ready'));
  const dialog = page.getByRole('dialog', { name: `Move ${id}` });
  await expect(dialog.getByLabel('What is wrong')).toBeFocused();
  await dialog.getByLabel('What is wrong').fill('Not yet');
  // Escape leaves the text, and Cancel removes it.
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await card(page, 'Needs you', 'Show tide times').dragTo(column(page, 'Ready'));
  await expect(dialog.getByLabel('What is wrong')).toHaveValue('Not yet');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(card(page, 'Needs you', 'Show tide times')).toBeVisible();

  await card(page, 'Needs you', 'Show tide times').dragTo(column(page, 'Ready'));
  await expect(dialog.getByLabel('What is wrong')).toHaveValue('');
  await dialog.getByLabel('What is wrong').fill('The button is missing');
  await dialog.getByRole('button', { name: 'Send back' }).click();
  await expect(card(page, 'Ready', 'Show tide times')).toBeVisible();
  await expect(dialog).toBeHidden();
  expect((await owner.get(`/api/tasks/${id}`)).json()).toMatchObject({
    owner_reply: { kind: 'send_back', text: 'The button is missing' },
  });
});

test('AC-035: the same moves work with the keyboard only', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const id = await handOver(owner, agent, 'Show tide times');
  await open(page, docket);
  const button = page.getByRole('button', { name: `Move ${id}` });
  await button.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: `Move ${id}` });
  await expect(dialog.getByRole('button', { name: /Done|Needs you/ })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Ready' }).focus();
  await page.keyboard.press('Enter');
  await expect(dialog.getByLabel('What is wrong')).toBeFocused();
  await page.keyboard.type('Add the times of tomorrow');
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Send back' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(announced(page, `${id} moved to Ready`)).toBeVisible();
  await expect(card(page, 'Ready', 'Show tide times')).toBeVisible();
  await expect(button).toBeFocused();

  // Into a folded column, the focus goes to the button that unfolds it.
  await page.keyboard.press('Enter');
  await dialog.getByRole('button', { name: 'Cancelled' }).focus();
  await page.keyboard.press('Enter');
  await expect(announced(page, `${id} cancelled`)).toBeVisible();
  const unfold = page.getByRole('button', { name: 'Unfold Cancelled' });
  await expect(unfold).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(card(page, 'Cancelled', 'Show tide times')).toBeVisible();
  await page.reload();
  await expect(card(page, 'Cancelled', 'Show tide times')).toBeVisible();
});

test('AC-080: M moves the card or the row that has the focus', async ({ page, docket, owner }) => {
  await owner.task('HARB', 'Paint the pier');
  await owner.task('HARB', 'Oil the crane');
  await open(page, docket);
  const dialog = page.getByRole('dialog', { name: 'Move HARB-1' });
  const link = page.getByRole('link', { name: 'Paint the pier' });
  await expect(link).toBeVisible();
  // Nothing has the focus.
  await page.keyboard.press('m');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await link.focus();
  await page.keyboard.press('m');
  const names = ['Backlog', 'Active', 'Review', 'Completed', 'Cancelled', 'Cancel'];
  await expect(dialog.getByRole('button')).toHaveText(names);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).press('Enter');
  await expect(link).toBeFocused();
  await page.keyboard.press('m');
  await dialog.getByRole('button', { name: 'Active' }).press('Enter');
  await expect(announced(page, 'HARB-1 moved to Active')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Move HARB-1' })).toBeFocused();

  await page.getByRole('link', { name: 'List', exact: true }).click();
  await link.focus();
  await page.keyboard.press('m');
  await dialog.getByRole('button', { name: 'Ready' }).press('Enter');
  await expect(announced(page, 'HARB-1 moved to Ready')).toHaveCount(1);
  await expect(dialog).toHaveCount(0);
  await expect(link).toBeFocused();
  await page.keyboard.press('m');
  await dialog.getByRole('button', { name: 'Completed' }).press('Enter');
  await expect(announced(page, 'HARB-1 completed')).toHaveCount(1);
  // The row left the list, and the focus stays in it.
  await expect(link).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: 'Select HARB-2' })).toBeFocused();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(link).toBeVisible();

  await owner.send('PATCH', '/api/settings', { single_keys: false });
  await page.reload();
  await link.focus();
  await page.keyboard.press('m');
  await page.keyboard.press('Alt+n');
  await expect(page.getByRole('dialog', { name: 'New task' })).toBeVisible();
  await expect(dialog).toHaveCount(0);
});

test('AC-035: a drag to each folded column works, and the card takes its place', async ({
  page,
  docket,
  owner,
}) => {
  await owner.task('HARB', 'High one', '', { priority: 'high' });
  await owner.task('HARB', 'Low one', '', { priority: 'low' });
  await owner.task('HARB', 'Moves', '', { due: '2027-01-08' });
  await open(page, docket);
  const cards = column(page, 'Active').getByRole('listitem');
  for (const title of ['Low one', 'High one', 'Moves']) {
    await card(page, 'Ready', title).dragTo(column(page, 'Active'));
    await expect(card(page, 'Active', title)).toBeVisible();
  }
  await expect(cards).toHaveText([/High one/, /Moves/, /Low one/]);
  for (const [title, name] of [
    ['High one', 'Backlog'],
    ['Low one', 'Completed'],
    ['Moves', 'Cancelled'],
  ] as const) {
    await dragFar(page, card(page, 'Active', title), column(page, name));
    await expect(
      column(page, name).getByRole('button', { name: `Unfold ${name} 1` }),
    ).toBeVisible();
  }
});

test('the owner folds and unfolds columns, and the browser remembers it', async ({
  page,
  docket,
  owner,
}) => {
  await owner.post('/api/projects/HARB/statuses', { category: 'backlog', name: 'Someday' });
  const id = await owner.task('HARB', 'An idea');
  await owner.post(`/api/tasks/${id}/move`, { to: 'backlog' });
  await open(page, docket);
  for (const name of ['Backlog', 'Completed', 'Cancelled']) {
    await expect(page.getByRole('button', { name: `Unfold ${name}` })).toBeVisible();
  }
  for (const name of ['Ready', 'Active', 'Review', 'Needs you']) {
    await expect(page.getByRole('button', { name: `Fold ${name}` })).toHaveCount(0);
  }
  await expect(page.getByRole('link', { name: /An idea/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Unfold Backlog' }).focus();
  await page.keyboard.press('Enter');
  await expect(card(page, 'Backlog', 'An idea')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Fold Backlog' })).toBeFocused();
  await page.reload();
  await expect(card(page, 'Backlog', 'An idea')).toBeVisible();
  await page.getByRole('button', { name: 'Fold Backlog' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Unfold Backlog' })).toBeFocused();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Unfold Backlog' })).toBeVisible();
  await expect(page.getByRole('link', { name: /An idea/ })).toHaveCount(0);

  // On the board of a project, each status of these categories folds by itself.
  await page.goto(`${docket.origin}/projects/HARB/board`);
  await page.getByRole('button', { name: 'Unfold Backlog' }).click();
  await expect(card(page, 'Backlog', 'An idea')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Unfold Someday' })).toBeVisible();
});

test('R-042: a change shows on an open board, also after a drag that it met', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const id = await owner.task('HARB', 'Show tide times');
  await open(page, docket);
  await expect(card(page, 'Ready', 'Show tide times')).toBeVisible();
  await agent.use('start_task', { task: id });
  await expect(card(page, 'Active', 'Show tide times')).toBeVisible({ timeout: 2_000 });

  await card(page, 'Active', 'Show tide times').hover();
  await page.mouse.down();
  await column(page, 'Ready').hover();
  await column(page, 'Review').hover();
  await owner.task('HARB', 'Arrives during the drag');
  await page.waitForTimeout(500);
  await column(page, 'Review').hover();
  await page.mouse.up();
  await expect(card(page, 'Review', 'Show tide times')).toBeVisible();
  await expect(card(page, 'Ready', 'Arrives during the drag')).toBeVisible();
});

test('the board of a project takes new tasks and links to the project', async ({
  page,
  docket,
  owner,
}) => {
  await owner.project('Lantern', 'LANT');
  await owner.task('LANT', 'Elsewhere');
  await open(page, docket, '/projects/HARB');
  await page.getByRole('main').getByRole('link', { name: 'Board' }).click();
  await expect(page).toHaveURL(/\/projects\/HARB\/board$/);
  await page.getByRole('main').getByRole('button', { name: 'New task', exact: true }).click();
  const title = 'Zed <img src=x onerror=alert(1)> **bold**';
  await page.getByRole('dialog').getByLabel('Title').fill(title);
  await page.keyboard.press('Enter');
  await expect(card(page, 'Ready', title)).toBeVisible();
  await expect(page.getByRole('main').locator('img')).toHaveCount(0);
  await expect(card(page, 'Ready', 'Elsewhere')).toHaveCount(0);
  await card(page, 'Ready', title).getByRole('link').click();
  await expect(page).toHaveURL(/\/tasks\/HARB-1$/);
  await page.goto(`${docket.origin}/projects/HARB/board`);
  await page.getByRole('main').getByRole('link', { name: 'Project' }).click();
  await expect(page).toHaveURL(/\/projects\/HARB$/);
});

test('the form of a project keeps its text apart from another project', async ({
  page,
  docket,
  owner,
}) => {
  await owner.project('Lantern', 'LANT');
  await owner.post('/api/projects/HARB/milestones', { name: 'Spring', horizon: 'now' });
  await open(page, docket, '/projects');
  const main = page.getByRole('main');
  const dialog = page.getByRole('dialog', { name: 'New task' });
  const openForm = async (project: string): Promise<void> => {
    await openProjects(page);
    await main.getByRole('link', { name: project }).first().click();
    await main.getByRole('button', { name: 'New task' }).first().click();
  };
  await openForm('Harbor');
  await dialog.getByLabel('Title').fill('Show tide times');
  await dialog.getByLabel('Milestone').selectOption({ label: 'Spring' });
  await page.keyboard.press('Escape');
  await openForm('Lantern');
  await expect(dialog.getByLabel('Title')).toHaveValue('');
  await page.keyboard.press('Escape');
  await openForm('Harbor');
  await expect(dialog.getByLabel('Title')).toHaveValue('Show tide times');
  await expect(dialog.getByLabel('Milestone').locator('option:checked')).toHaveText('Spring');
});

test('the sidebar leads to each board', async ({ page, docket, owner }) => {
  await owner.project('Lantern', 'LANT');
  await owner.send('PATCH', '/api/projects/LANT', { archived: true });
  await open(page, docket, '/');
  const nav = page.getByRole('navigation');
  await nav.getByRole('link', { name: 'Board', exact: true }).click();
  await expect(page).toHaveURL(/\/board$/);
  await expect(nav.getByRole('link', { name: 'Board', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  let places = await openPlaces(page);
  await expect(places.getByRole('link', { name: 'All projects' })).toHaveAttribute(
    'aria-current',
    'true',
  );
  await expect(places.getByRole('link', { name: 'Lantern' })).toHaveCount(0);
  await places.getByRole('link', { name: 'Harbor' }).click();
  await expect(page).toHaveURL(/\/projects\/HARB\/board$/);
  await expect(places).toHaveCount(0);
  places = await openPlaces(page);
  const harbor = places.getByRole('link', { name: 'Harbor' });
  await expect(harbor).toHaveAttribute('aria-current', 'true');
  await expect(harbor).toHaveAccessibleDescription('0 open');
  await page.keyboard.press('Escape');
  await expect(places).toHaveCount(0);
  await expect(page.getByRole('main').getByRole('button', { name: 'Harbor' })).toBeFocused();
  for (const name of ['Plan', 'Inbox', 'Roadmap', 'Dump', 'Time', 'Settings']) {
    await expect(nav.getByRole('link', { name, exact: true })).toBeVisible();
  }
  await expect(nav.getByRole('button', { name: 'New' })).toBeVisible();
  await openProjects(page);
});

test('the menu of the projects is inside the page of a phone, also with a long name', async ({
  page,
  docket,
  owner,
}) => {
  const name = 'The harbor of the northern islands and all of its lighthouses';
  await owner.send('PATCH', '/api/projects/HARB', { name });
  await page.setViewportSize({ width: 360, height: 780 });
  await open(page, docket);
  await expectInPage(page, await openPlaces(page));
  await page.goto(`${docket.origin}/projects/HARB/board`);
  await expectInPage(page, page.getByRole('main').getByRole('button', { name }));
  await expectInPage(page, await openPlaces(page));
});

test('a card that is held at the edge scrolls the board', async ({ page, docket, owner }) => {
  await owner.task('HARB', 'Show tide times');
  await page.setViewportSize({ width: 360, height: 780 });
  await open(page, docket);
  // The columns are one below the other, so the page scrolls.
  await card(page, 'Ready', 'Show tide times').hover();
  await page.mouse.down();
  await page.mouse.move(200, 500, { steps: 4 });
  const { y = 0, height = 0 } = (await page.getByRole('main').boundingBox()) ?? {};
  await page.mouse.move(200, y + height - 10, { steps: 4 });
  // The browser needs no more movement for this.
  await expect(column(page, 'Cancelled')).toBeInViewport({ ratio: 0.9 });
  await page.mouse.move(200, 10, { steps: 4 });
  await expect(column(page, 'Needs you')).toBeInViewport({ ratio: 0.9 });
  await column(page, 'Active').hover();
  await page.mouse.up();
  await expect(card(page, 'Active', 'Show tide times')).toBeVisible();
});

test('a finger that holds a card opens Move, and one that scrolls or taps does not', async ({
  browser,
  docket,
  owner,
}) => {
  for (let count = 1; count <= 12; count++) {
    await owner.task('HARB', `Task ${count}`);
  }
  const context = await browser.newContext({
    viewport: { width: 360, height: 780 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  await open(page, docket);
  const item = card(page, 'Ready', 'Task 2');
  await expect(item).not.toHaveAttribute('draggable', 'true');
  const box = await item.boundingBox();
  const x = (box?.x ?? 0) + 40;
  const y = (box?.y ?? 0) + 20;
  const session = await context.newCDPSession(page);
  const touch = async (
    type: 'touchStart' | 'touchMove' | 'touchEnd',
    to?: number,
  ): Promise<void> => {
    const touchPoints = to === undefined ? [] : [{ x, y: to }];
    await session.send('Input.dispatchTouchEvent', { type, touchPoints });
  };
  await touch('touchStart', y);
  for (const way of [20, 40, 80]) {
    await touch('touchMove', y - way);
  }
  await page.waitForTimeout(600);
  await touch('touchEnd');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await holdOn(page, item);
  const dialog = page.getByRole('dialog', { name: 'Move HARB-2' });
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).tap();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(`${docket.origin}/board`);
  // Only the finger that left was no tap.
  await item.getByRole('link').press('Enter');
  await expect(page).toHaveURL(/\/tasks\/HARB-2$/);
  await page.goBack();
  await item.tap();
  await expect(page).toHaveURL(/\/tasks\/HARB-2$/);
  await context.close();
});

test('AC-035: a phone moves a card with taps', async ({ browser, docket, owner }) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 800 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  const id = await owner.task('HARB', 'Show tide times');
  await open(page, docket, '/');
  const nav = page.getByRole('navigation');
  await expect(nav.getByRole('link', { name: 'Plan', exact: true })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Settings' })).toHaveCount(0);
  await nav.getByRole('link', { name: 'Board', exact: true }).tap();
  await holdOn(page, card(page, 'Ready', 'Show tide times'));
  const dialog = page.getByRole('dialog', { name: `Move ${id}` });
  await dialog.getByRole('button', { name: 'Active' }).tap();
  await expect(card(page, 'Active', 'Show tide times')).toBeVisible();
  await card(page, 'Active', 'Show tide times').tap();
  await expect(page).toHaveURL(new RegExp(`/tasks/${id}$`));

  await nav.getByRole('link', { name: 'More' }).tap();
  const main = page.getByRole('main');
  for (const name of ['Projects', 'Settings']) {
    await expect(main.getByRole('link', { name, exact: true })).toBeVisible();
  }
  await main.getByRole('link', { name: 'Projects' }).tap();
  await expect(page).toHaveURL(/\/projects$/);
  await expect(nav.locator('[aria-current]')).toHaveText('More');
  await (await openPlaces(page)).getByRole('link', { name: 'Harbor' }).tap();
  await expect(page).toHaveURL(/\/projects\/HARB\/board$/);
  await expect(nav.locator('[aria-current]')).toHaveText('Board');
  await context.close();
});

for (const way of ['tap', 'press'] as const) {
  test(`a ${way} in Move ${way === 'tap' ? 'keeps the place of the board' : 'leads to its column'}`, async ({
    browser,
    docket,
    owner,
  }) => {
    for (let count = 1; count <= 12; count++) {
      await owner.task('HARB', `Task ${count}`);
    }
    const context = await browser.newContext({
      viewport: { width: 390, height: 800 },
      hasTouch: true,
      isMobile: true,
    });
    const page = await context.newPage();
    await open(page, docket);
    const item = card(page, 'Ready', 'Task 2');
    // The column is folded, below all cards of Ready.
    const moved = page.getByRole('button', { name: 'Unfold Backlog' });
    await expect(moved).toBeVisible();
    await expect(moved).not.toBeInViewport();
    const place = async (): Promise<number> =>
      page.getByRole('main').evaluate((element) => element.scrollTop);
    // Not at the start, so that a jump to the start shows too.
    await page.getByRole('main').evaluate((element) => {
      element.scrollTo(0, 60);
    });
    const before = await place();
    expect(before).toBe(60);
    if (way === 'tap') {
      await holdOn(page, item);
    } else {
      await item.getByRole('link').focus();
      await page.keyboard.press('m');
    }
    const dialog = page.getByRole('dialog', { name: 'Move HARB-2' });
    const target = dialog.getByRole('button', { name: 'Backlog' });
    await (way === 'tap' ? target.tap() : target.press('Enter'));
    await expect(dialog).toHaveCount(0);
    await expect(moved).toBeFocused();
    if (way === 'tap') {
      expect(await place()).toBe(before);
    } else {
      await expect(moved).toBeInViewport();
    }
    await context.close();
  });
}

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [360, 1280]) {
    test(`AC-044 in part: the boards are accessible at ${width} px in ${scheme}`, async ({
      page,
      docket,
      owner,
      agent,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height: 740 });
      await owner.post('/api/projects/HARB/statuses', {
        category: 'review',
        name: 'A status with a rather long name',
      });
      await owner.task('HARB', `Long ${'x'.repeat(190)}`, '', {
        priority: 'urgent',
        due: '2027-02-01',
      });
      const done = await handOver(owner, agent, 'Done');
      await open(page, docket);
      const check = async (name: string): Promise<void> => {
        const { violations } = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
          .analyze();
        expect(
          violations.map((v) => `${v.id} ${v.nodes[0]?.html ?? ''}`),
          name,
        ).toEqual([]);
        const overflow = await page.evaluate(() =>
          [...document.querySelectorAll('html, main')].map(
            (element) => element.scrollWidth - element.clientWidth,
          ),
        );
        expect(overflow, name).toEqual([0, 0]);
      };
      const targets = async (scope: Locator, name: string): Promise<void> => {
        if (width !== 360) {
          return;
        }
        for (const control of await scope.locator('a, button, input, textarea').all()) {
          if (await control.isVisible()) {
            const box = await control.boundingBox();
            expect(box?.height, name).toBeGreaterThanOrEqual(44);
            expect(box?.width, name).toBeGreaterThanOrEqual(44);
          }
        }
      };
      for (const path of ['/board', '/projects/HARB/board']) {
        await page.goto(docket.origin + path);
        await expect(column(page, 'Needs you').getByRole('listitem')).toHaveCount(1);
        await check(path);
        await page.getByRole('button', { name: 'Unfold Backlog' }).click();
        await check(`${path} unfolded`);
        await targets(page.getByRole('main'), path);
        await page.getByRole('button', { name: 'Fold Backlog' }).click();
        await page.getByRole('button', { name: `Move ${done}` }).click();
        const dialog = page.getByRole('dialog');
        await check(`${path} dialog`);
        await targets(dialog, 'dialog');
        await dialog.getByRole('button', { name: 'Ready' }).click();
        await check(`${path} comment`);
        await targets(dialog, 'comment');
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await dragFar(page, card(page, 'Ready', 'Long'), column(page, 'Needs you'));
        await expect(page.getByRole('alert')).toBeVisible();
        await check(`${path} refused`);
        await targets(page.getByRole('main'), `${path} refused`);
      }
      if (width === 360) {
        await targets(page.getByRole('navigation'), 'bar');
        await targets(await openPlaces(page), 'menu');
        await check('menu');
        await page.getByRole('navigation').getByRole('link', { name: 'More' }).click();
        await expect(page.getByRole('heading', { name: 'More' })).toBeVisible();
        await check('More');
        await targets(page.getByRole('main'), 'More');
      }
    });
  }
}

test('a task that the owner moves to Active has its time, also without an agent', async ({
  page,
  docket,
  owner,
}) => {
  const id = await owner.task('HARB', 'Paint the pier');
  await owner.post(`/api/tasks/${id}/move`, { to: 'active' });
  docket.advance(42);
  await open(page, docket);
  await expect(card(page, 'Active', 'Paint the pier')).toContainText('42 min');
});

test('on a phone, the lines of a card are below each other', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  await agent.use('start_task', { task: await owner.task('HARB', 'Show tide times') });
  await page.setViewportSize({ width: 390, height: 800 });
  await open(page, docket);
  const lines = card(page, 'Active', 'Show tide times').locator('.card-title, .meta');
  await expect(lines).toHaveText(['Show tide times', 'Harbor', /Claude/]);
  const [title, facts, agentLine] = await Promise.all(
    [0, 1, 2].map(async (index) => lines.nth(index).boundingBox()),
  );
  // The title goes over the space around it, but not over the text of the facts.
  expect(facts?.y).toBeGreaterThan((title?.y ?? 0) + (title?.height ?? 0) - 13);
  expect(agentLine?.y).toBeGreaterThanOrEqual((facts?.y ?? 0) + (facts?.height ?? 0));
});

for (const width of [360, 1280]) {
  test(`"Move" does not cover the title of a card at ${width} px`, async ({
    page,
    docket,
    owner,
  }) => {
    const title = 'Show the tide times of all of the harbors on the islands for a whole week';
    await owner.task('HARB', title);
    await page.setViewportSize({ width, height: 800 });
    await open(page, docket, '/projects/HARB/board');
    const found = card(page, 'Ready', title);
    await found.hover();
    const move = await found.getByRole('button', { name: /^Move/ }).boundingBox();
    const right = await found.locator('.card-title').evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return Math.max(...[...range.getClientRects()].map((line) => line.right));
    });
    expect(move).not.toBeNull();
    expect(right).toBeLessThanOrEqual(move?.x ?? 0);
  });
}

test('the column Needs you has the questions and the Done tasks', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const asked = await owner.task('HARB', 'Pick a map');
  const claim = (await agent.use('start_task', { task: asked })).data.claim_id;
  await agent.use('ask_owner', { claim_id: claim, question: 'Which map?' });
  await handOver(owner, agent, 'Show tide times');
  await owner.task('HARB', 'Paint the pier');
  await open(page, docket);
  await expect(column(page, 'Needs you').getByRole('heading')).toHaveText('Needs you 2');
  const cards = column(page, 'Needs you').getByRole('listitem');
  await expect(cards).toHaveText([/Pick a map.*Question/, /Show tide times.*Done/]);
  await expect(cards.nth(1)).not.toContainText('Question');
  await expect(column(page, 'Done')).toHaveCount(0);

  await card(page, 'Ready', 'Paint the pier').dragTo(column(page, 'Needs you'));
  await expect(page.getByRole('alert')).toContainText('Only an agent');
  await expect(card(page, 'Ready', 'Paint the pier')).toBeVisible();

  // Its question holds the task, also when its category is Ready.
  await card(page, 'Needs you', 'Pick a map').dragTo(column(page, 'Ready'));
  await expect(page.getByRole('alert')).toContainText('answer its question');
  await expect(card(page, 'Needs you', 'Pick a map')).toBeVisible();

  await owner.post(`/api/tasks/${asked}/answer`, { question: 1, text: 'The new one' });
  await expect(card(page, 'Ready', 'Pick a map')).toBeVisible();
  await expect(column(page, 'Needs you').getByRole('heading')).toHaveText('Needs you 1');
});

test('AC-084: the headline of the board says who waits for the owner and what is late', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const headline = page.getByRole('heading', { level: 1 });
  await open(page, docket);
  await expect(headline).toHaveText('No tasks yet');
  await owner.task('HARB', 'Paint the pier', '', { due: '2027-01-04' });
  await expect(headline).toHaveText('Nothing needs you');
  await handOver(owner, agent, 'Show tide times');
  await expect(headline).toHaveText('1 needs you');
  docket.advance(4 * 24 * 60);
  await page.reload();
  await expect(headline).toHaveText('1 needs you, 1 task is late');
  await owner.task('HARB', 'Oil the crane', '', { due: '2027-01-05', priority: 'high' });
  await handOver(owner, agent, 'Count the boats');
  await expect(headline).toHaveText('2 need you, 2 tasks are late');
  await page.goto(`${docket.origin}/board?priorities=high`);
  await expect(headline).toHaveText('1 of 4 tasks');
  await page.goto(`${docket.origin}/board?priorities=urgent`);
  await expect(headline).toHaveText('No task matches');
});

test('AC-035: a late task and a silent agent say so on the board and in the list', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  await owner.task('HARB', 'Paint the pier', '', { due: '2027-01-04' });
  docket.advance(4 * 24 * 60);
  await agent.use('start_task', { task: await owner.task('HARB', 'Oil the crane') });
  docket.advance(180);
  await open(page, docket);
  await expect(card(page, 'Ready', 'Paint the pier')).toContainText('4 days late');
  await expect(card(page, 'Active', 'Oil the crane')).toContainText('Stale, silent for 3 h');
  await page.getByRole('link', { name: 'List', exact: true }).click();
  const row = (title: string): Locator => page.getByRole('row').filter({ hasText: title });
  await expect(row('Paint the pier')).toContainText('4 days late');
  await expect(row('Oil the crane')).toContainText('Stale, 3 h');
});

test('AC-035: the Inbox says which task is late, and one that is due today is not', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  await handOver(owner, agent, 'Paint the pier');
  await handOver(owner, agent, 'Count the boats');
  await owner.send('PATCH', '/api/tasks/HARB-1', { changes: { due: '2027-01-02' } });
  await owner.send('PATCH', '/api/tasks/HARB-2', { changes: { due: '2027-01-04' } });
  await open(page, docket);
  await expect(card(page, 'Needs you', 'Paint the pier')).toContainText('2 days late');
  await expect(card(page, 'Needs you', 'Count the boats')).toContainText('4 Jan 2027');
  await page.goto(`${docket.origin}/inbox`);
  const entry = (title: string): Locator =>
    page.getByRole('main').getByRole('listitem').filter({ hasText: title });
  await expect(entry('Paint the pier')).toContainText('2 days late');
  await expect(entry('Count the boats')).toContainText('Due 4 Jan 2027');
});

test('the path to a project does not lie under the controls of its board', async ({
  page,
  docket,
  owner,
}) => {
  await owner.project('Lighthouse of the north', 'LGHT');
  await page.setViewportSize({ width: 360, height: 780 });
  await open(page, docket, '/projects/LGHT/board');
  const name = page.locator('.way li').last();
  await expect(name).toHaveText('Lighthouse of the north');
  const path = await name.boundingBox();
  const layout = await page.getByRole('group', { name: 'Layout' }).boundingBox();
  expect((path?.y ?? 0) + (path?.height ?? 0)).toBeLessThanOrEqual(layout?.y ?? 0);
});

test('the counts of a board come from the server, also while a move is on its way', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  await handOver(owner, agent, 'Paint the pier');
  await open(page, docket);
  const { promise, resolve } = Promise.withResolvers<undefined>();
  await page.route('**/api/tasks/HARB-1/column', async (route) => {
    await promise;
    await route.continue();
  });
  await page.getByRole('button', { name: 'Unfold Completed 0' }).click();
  await card(page, 'Needs you', 'Paint the pier').dragTo(column(page, 'Completed'));
  await expect(card(page, 'Completed', 'Paint the pier')).toBeVisible();
  await expect(page.getByRole('heading', { name: '1 needs you' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Needs you 1' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Show more/ })).toHaveCount(0);
  resolve(undefined);
  await expect(page.getByRole('heading', { name: 'Nothing needs you' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Needs you 0' })).toBeVisible();
});

test('a card shows how much of its checklist is done', async ({ page, docket, owner }) => {
  const id = await owner.task('HARB', 'Show tide times');
  const checklist = [{ text: 'Read' }, { text: 'Draw', done: true }, { text: 'Test' }];
  await owner.send('PATCH', `/api/tasks/${id}`, { version: 1, changes: { checklist } });
  await open(page, docket);
  await expect(card(page, 'Ready', 'Show tide times')).toContainText('1 of 3');
});

test('a new task starts below the cards of Ready', async ({ page, docket, owner }) => {
  await owner.project('Lantern', 'LANT');
  await open(page, docket);
  const add = column(page, 'Ready').getByRole('button', { name: 'New task', exact: true });
  await expect(column(page, 'Active').getByRole('button')).toHaveCount(0);
  await add.click();
  const dialog = page.getByRole('dialog', { name: 'New task' });
  await dialog.getByLabel('Title').fill('Paint the pier');
  await dialog.getByLabel('Project').selectOption('Lantern');
  await dialog.getByRole('button', { name: 'Create task' }).click();
  await expect(card(page, 'Ready', 'Paint the pier')).toContainText('Lantern');
});

test('Back opens a board where the owner left it, and a link opens it at its start', async ({
  page,
  docket,
  owner,
}) => {
  for (let count = 1; count <= 25; count++) {
    await owner.task('HARB', `Task ${count}`);
  }
  await page.setViewportSize({ width: 900, height: 700 });
  await open(page, docket);
  const cards = column(page, 'Ready').getByRole('list');
  const board = page.locator('.board');
  await expect(cards.getByRole('listitem')).toHaveCount(25);
  const places = async (): Promise<number[]> => [
    await cards.evaluate((area) => area.scrollTop),
    await board.evaluate((area) => area.scrollLeft),
  ];
  await cards.evaluate((area) => {
    area.scrollTo({ top: 600 });
  });
  await board.evaluate((area) => {
    area.scrollTo({ left: 60 });
  });
  expect(await places()).toEqual([600, 60]);

  // A click by Playwright could scroll first.
  await card(page, 'Ready', 'Task 12')
    .getByRole('link')
    .evaluate((link: HTMLElement) => {
      link.click();
    });
  await expect(page.getByRole('heading', { name: 'Task 12', exact: true })).toBeVisible();
  await page.goBack();
  await expect(cards.getByRole('listitem')).toHaveCount(25);
  expect(await places()).toEqual([600, 60]);

  const sidebar = page.getByRole('navigation');
  await sidebar.getByRole('link', { name: 'Inbox' }).click();
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
  await sidebar.getByRole('link', { name: 'Board', exact: true }).click();
  await expect(cards.getByRole('listitem')).toHaveCount(25);
  expect(await places()).toEqual([0, 0]);
});

test('Back finds the place of a board with groups, also after another filter', async ({
  page,
  docket,
  owner,
}) => {
  for (let count = 1; count <= 25; count++) {
    await owner.task('HARB', `Task ${count}`);
  }
  for (const label of ['ash', 'birch', 'cedar', 'elm']) {
    const id = await owner.task('HARB', `Plant the ${label}`);
    await owner.send('PATCH', `/api/tasks/${id}`, { changes: { labels: [label] } });
  }
  await page.setViewportSize({ width: 900, height: 700 });
  await open(page, docket, '/board?group=label');
  const board = page.locator('.board');
  const list = (name: string): Locator => column(page, name).getByRole('list');
  const placeOf = async (area: Locator): Promise<[number, number]> =>
    area.evaluate((element) => [element.scrollTop, element.scrollLeft]);
  const loose = list('No label');
  await expect(loose.getByRole('listitem')).toHaveCount(25);
  await loose.evaluate((area) => {
    area.scrollTo({ top: 500 });
  });
  await board.evaluate((area) => {
    area.scrollTo({ left: 80 });
  });

  await page.getByRole('link', { name: 'Clear' }).click();
  const ready = list('Ready');
  await expect(ready.getByRole('listitem')).toHaveCount(29);
  expect(await placeOf(ready)).toEqual([0, 0]);
  expect(await placeOf(board)).toEqual([0, 0]);
  await ready.evaluate((area) => {
    area.scrollTo({ top: 400 });
  });

  await page.goBack();
  await expect(loose.getByRole('listitem')).toHaveCount(25);
  expect(await placeOf(loose)).toEqual([500, 0]);
  expect(await placeOf(board)).toEqual([0, 80]);
  await page.goForward();
  await expect(ready.getByRole('listitem')).toHaveCount(29);
  expect(await placeOf(ready)).toEqual([400, 0]);
});

test('the owner can scroll a board that Back still loads', async ({ page, docket, owner }) => {
  for (let count = 1; count <= 25; count++) {
    await owner.task('HARB', `Task ${count}`, '', { priority: 'low' });
  }
  await owner.task('HARB', 'Close the gate', '', { priority: 'urgent' });
  await page.setViewportSize({ width: 900, height: 700 });
  await open(page, docket, '/board?priorities=low');
  const cards = column(page, 'Ready').getByRole('list');
  await expect(cards.getByRole('listitem')).toHaveCount(25);
  await page.getByRole('link', { name: 'Clear' }).click();
  await expect(cards.getByRole('listitem')).toHaveCount(26);
  // The page forgets the first board.
  await page.reload();
  await expect(cards.getByRole('listitem')).toHaveCount(26);

  const answer = Promise.withResolvers<undefined>();
  await page.route('**/api/board?*', async (route) => {
    await answer.promise;
    await route.continue();
  });
  await page.goBack();
  await expect(page).toHaveURL(/priorities=low/);
  await cards.hover();
  await page.mouse.wheel(0, 300);
  await expect.poll(async () => cards.evaluate((area) => area.scrollTop)).toBe(300);
  answer.resolve(undefined);
  await expect(cards.getByRole('listitem')).toHaveCount(25);
  expect(await cards.evaluate((area) => area.scrollTop)).toBeGreaterThan(100);
});

test('Forward finds the place of a board before Back has loaded another', async ({
  page,
  docket,
  owner,
}) => {
  for (let count = 1; count <= 25; count++) {
    await owner.task('HARB', `Task ${count}`, '', { priority: 'low' });
  }
  await owner.task('HARB', 'Close the gate', '', { priority: 'urgent' });
  await page.setViewportSize({ width: 900, height: 700 });
  await open(page, docket, '/board?priorities=low');
  const cards = column(page, 'Ready').getByRole('list');
  await expect(cards.getByRole('listitem')).toHaveCount(25);
  await page.getByRole('link', { name: 'Clear' }).click();
  await expect(cards.getByRole('listitem')).toHaveCount(26);
  // The page forgets the first board.
  await page.reload();
  await expect(cards.getByRole('listitem')).toHaveCount(26);
  await cards.evaluate((area) => {
    area.scrollTo({ top: 600 });
  });

  const answer = Promise.withResolvers<undefined>();
  await page.route('**/api/board?*', async (route) => {
    await answer.promise;
    await route.continue();
  });
  await page.goBack();
  await expect(page).toHaveURL(/priorities=low/);
  await cards.hover();
  await page.mouse.wheel(0, -300);
  await expect.poll(async () => cards.evaluate((area) => area.scrollTop)).toBe(300);
  await page.goForward();
  await expect(page).toHaveURL(/board$/);
  await expect.poll(async () => cards.evaluate((area) => area.scrollTop)).toBe(600);
  answer.resolve(undefined);
});

test('on a phone, the columns are one below the other with Needs you first', async ({
  page,
  docket,
  owner,
}) => {
  await owner.task('HARB', 'Show tide times');
  await page.setViewportSize({ width: 390, height: 800 });
  await open(page, docket);
  const columns = page.getByRole('main').getByRole('region');
  await expect(columns.getByRole('heading')).toHaveText([
    'Needs you 0',
    'Ready 1',
    'Active 0',
    'Review 0',
    'Backlog 0',
    'Completed 0',
    'Cancelled 0',
  ]);
  const tops: number[] = [];
  for (const region of await columns.all()) {
    tops.push((await region.boundingBox())?.y ?? 0);
  }
  expect(tops).toEqual(tops.toSorted((a, b) => a - b));
  // What is folded is one line of words.
  expect(new Set(tops).size).toBe(5);
});

test('Completed shows the newest 100 tasks, and more on request', async ({
  page,
  docket,
  owner,
}) => {
  for (let count = 1; count <= 102; count++) {
    const id = await owner.task('HARB', `Task ${count}`);
    expect((await owner.post(`/api/tasks/${id}/complete`)).status).toBe(200);
    docket.advance(1);
  }
  await open(page, docket, '/board');
  await page.getByRole('button', { name: 'Unfold Completed 102' }).click();
  const cards = column(page, 'Completed').getByRole('listitem');
  await expect(cards).toHaveCount(100);
  await expect(cards.last()).toContainText('Task 3');
  await page.getByRole('button', { name: 'Show more of Completed' }).click();
  await expect(cards).toHaveCount(102);
  await expect(page.getByRole('button', { name: 'Show more of Completed' })).toHaveCount(0);

  await page.getByRole('link', { name: 'List', exact: true }).click();
  const rows = page.locator('[data-task]');
  await expect(rows).toHaveCount(102);
  await page.reload();
  await expect(rows).toHaveCount(102);
  await page.goto(`${docket.origin}/projects/HARB/board?layout=list`);
  await page.getByRole('button', { name: 'Unfold Completed 102' }).click();
  await expect(rows).toHaveCount(100);
  await page.getByRole('button', { name: 'Show more' }).click();
  await expect(rows).toHaveCount(102);
});
