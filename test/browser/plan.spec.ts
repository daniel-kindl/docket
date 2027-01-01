// Slice 45: the Plan, with what is next in all projects in the order of the owner (SPEC.md, R-040).
import { AxeBuilder } from '@axe-core/playwright';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { Agent, Docket, Owner } from '../support/docket.ts';

interface Fixtures {
  docket: Docket;
  owner: Owner;
  agent: Agent;
}

const test = base.extend<Fixtures>({
  // eslint-disable-next-line no-empty-pattern -- Playwright reads this pattern
  docket: async ({}, use) => {
    const docket = await Docket.start({ password: false, env: { DOCKET_LOGIN: 'off' } });
    await use(docket);
    await docket.stop();
  },
  owner: async ({ docket }, use) => {
    await use(new Owner(docket, docket.origin));
  },
  agent: async ({ docket, owner }, use) => {
    const agent = await Agent.connect(docket, (await owner.key('Claude')).key);
    await use(agent);
    await agent.close();
  },
});

const PHONE = { width: 390, height: 844 };
const SIZES = { desktop: { width: 1280, height: 900 }, phone: PHONE };

const headline = (page: Page): Locator => page.getByRole('heading', { level: 1 });
const project = (page: Page, name: string): Locator => page.getByRole('region', { name });
const rows = (page: Page, list: string): Locator =>
  page.getByRole('list', { name: list, exact: true }).getByRole('listitem');
const names = (page: Page): Locator => page.getByRole('main').getByRole('heading', { level: 2 });

/** Four projects: one with each mark, one with six tasks in Next, two with nothing next. */
async function prepare(docket: Docket, owner: Owner, agent: Agent): Promise<void> {
  await owner.project('Harbor', 'HARB');
  await owner.project('Ferry', 'FERR');
  await owner.project('Beacon', 'BEAC');
  await owner.project('Lagoon', 'LAGO');
  const saved = await agent.use('save_milestone', {
    project: 'HARB',
    name: 'First crossing',
    horizon: 'now',
  });
  const { milestone } = saved.data as unknown as { milestone: number };
  await owner.task('HARB', 'Read the sensor');
  await owner.task('HARB', 'Paint the pier', '', { priority: 'high' });
  await owner.task('HARB', 'Show tide times', '', { due: '2027-01-10' });
  await owner.task('HARB', 'Count the boats');
  for (const task of ['HARB-1', 'HARB-2']) {
    await agent.use('update_task', { task, changes: { milestone } });
  }
  await agent.use('update_task', { task: 'HARB-4', changes: { blocked_by: ['HARB-3'] } });
  await agent.use('start_task', { task: 'HARB-1' });
  for (let count = 1; count <= 6; count += 1) {
    await owner.task('FERR', `Ferry task ${count}`);
  }
  await owner.post('/api/tasks', { project: 'FERR', title: 'A later one', state: 'later' });
  await owner.post('/api/tasks', { project: 'BEAC', title: 'Light the lamp', state: 'later' });
  await docket.call('/health');
}

for (const [size, viewport] of Object.entries(SIZES)) {
  test(`AC-040 in part: the Plan shows each project with its work on the ${size}`, async ({
    page,
    docket,
    owner,
    agent,
  }) => {
    await prepare(docket, owner, agent);
    await page.setViewportSize(viewport);
    await page.goto(docket.origin);
    await expect(headline(page)).toHaveText('1 in progress, 9 next');
    await expect(names(page)).toHaveText(['Harbor', 'Ferry', 'Nothing next']);
    const harbor = project(page, 'Harbor');
    await expect(harbor).toContainText('First crossing');
    await expect(harbor).toContainText('0 of 2');
    await expect(rows(page, 'Doing in Harbor')).toHaveText(/Read the sensor.*Claude/s);
    await expect(rows(page, 'Next in Harbor')).toHaveText([
      /Paint the pier.*High/s,
      /Show tide times.*10 Jan 2027/s,
      /Count the boats.*After HARB-3/s,
    ]);
    await expect(rows(page, 'Next in Ferry')).toHaveCount(5);
    const ferry = project(page, 'Ferry');
    await expect(ferry.getByRole('link', { name: '1 more' })).toBeVisible();
    await expect(ferry.getByText('Ferry task 6')).toHaveCount(0);
    await expect(ferry.getByRole('link', { name: '1 later' })).toBeVisible();
    await expect(project(page, 'Nothing next').getByRole('listitem')).toHaveText([
      'Beacon 1 later',
      'Lagoon',
    ]);
    const main = page.getByRole('main');
    expect(await main.evaluate((one) => one.scrollWidth - one.clientWidth)).toBe(0);
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      const { violations } = await new AxeBuilder({ page }).analyze();
      expect(violations).toEqual([]);
    }
    await ferry.getByRole('link', { name: '1 later' }).click();
    await expect(page).toHaveURL(`${docket.origin}/projects/FERR`);
  });

  test(`AC-040 in part: the menu changes the order with the keyboard only on the ${size}`, async ({
    page,
    docket,
    owner,
    agent,
  }) => {
    await prepare(docket, owner, agent);
    await page.setViewportSize(viewport);
    await page.goto(docket.origin);
    await page.getByRole('button', { name: 'Move HARB-3' }).focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    if (size === 'phone') {
      await expect(page.getByRole('button', { name: 'Copy for T3' })).toBeFocused();
      await page.keyboard.press('Tab');
    }
    await expect(page.getByRole('button', { name: 'Move up' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(rows(page, 'Next in Harbor')).toHaveText([
      /Show tide times/,
      /Paint the pier/,
      /Count the boats/,
    ]);
    await expect(page.getByRole('button', { name: 'Move HARB-3' })).toBeFocused();

    // The one that goes down keeps the focus too.
    await page.getByRole('button', { name: 'Move Harbor' }).focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Move down' })).toBeFocused();
    // The page shows the new order before Docket has it, and a reload would stop the request.
    const saved = page.waitForResponse('**/api/projects/HARB/place');
    await page.keyboard.press('Enter');
    expect((await saved).status()).toBe(200);
    await expect(names(page)).toHaveText(['Ferry', 'Harbor', 'Nothing next']);
    await expect(page.getByRole('button', { name: 'Move Harbor' })).toBeFocused();
    await expect(page.getByRole('status').filter({ hasText: 'Harbor is after Ferry' })).toHaveCount(
      1,
    );
    await page.reload();
    await expect(names(page)).toHaveText(['Ferry', 'Harbor', 'Nothing next']);
    await expect(rows(page, 'Next in Harbor').first()).toContainText('Show tide times');
  });
}

test('AC-080: M opens the menu of the task with the focus, and nothing without one', async ({
  page,
  docket,
  owner,
}) => {
  await owner.project('Harbor', 'HARB');
  const id = await owner.task('HARB', 'Paint the pier');
  await page.goto(docket.origin);
  const task = page.getByRole('link', { name: 'Paint the pier' });
  const button = page.getByRole('button', { name: `Move ${id}` });
  await expect(task).toBeVisible();
  // The keys work from the first answer of the server.
  await expect(page.getByRole('button', { name: 'Search' })).toHaveAttribute(
    'aria-keyshortcuts',
    'Control+K /',
  );
  await page.getByRole('link', { name: 'Harbor' }).last().focus();
  await page.keyboard.press('m');
  await expect(page.locator('.popup')).toHaveCount(0);
  await task.focus();
  await page.keyboard.press('m');
  await expect(button).toBeFocused();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Doing', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(rows(page, 'Doing in Harbor')).toHaveText(/Paint the pier/);
  await expect(headline(page)).toHaveText('1 in progress, nothing next');
});

test('AC-084: the headline of the Plan counts what is in progress and what is next', async ({
  page,
  docket,
  owner,
}) => {
  await owner.project('Harbor', 'HARB');
  await page.goto(docket.origin);
  await expect(headline(page)).toHaveText('Nothing planned');
  const ids = [];
  for (const title of ['Paint the pier', 'Count the boats', 'Light the lamp']) {
    ids.push(await owner.task('HARB', title, '', { state: 'later' }));
  }
  await expect(page.getByText('3 later')).toBeVisible();
  await expect(headline(page)).toHaveText('Nothing planned');
  await owner.post(`/api/tasks/${ids[0]}/state`, { to: 'doing' });
  for (const id of ids.slice(1)) {
    await owner.post(`/api/tasks/${id}/state`, { to: 'next' });
  }
  await expect(headline(page)).toHaveText('1 in progress, 2 next');
});

test('a moved task stays at its new place while another change arrives', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  await prepare(docket, owner, agent);
  await page.goto(docket.origin);
  const first = rows(page, 'Next in Harbor').first();
  await expect(first).toContainText('Paint the pier');
  const { promise: isRead, resolve: read } = Promise.withResolvers<undefined>();
  let asked = 0;
  await page.route('**/api/plan', async (route) => {
    asked += 1;
    await isRead;
    await route.continue().catch(() => undefined);
  });
  await page.getByRole('button', { name: 'Move HARB-3' }).click();
  await page.getByRole('button', { name: 'Move up' }).click();
  await expect.poll(() => asked).toBeGreaterThan(0);
  await expect(first).toContainText('Show tide times');
  // The event of another change cancels the first answer.
  const before = asked;
  await owner.task('HARB', 'Another task');
  await expect.poll(() => asked).toBeGreaterThan(before);
  await page.evaluate(async () => new Promise((resolve) => requestAnimationFrame(resolve)));
  expect(await first.textContent()).toContain('Show tide times');
  read(undefined);
  await expect(rows(page, 'Next in Harbor')).toHaveCount(4);
  await expect(first).toContainText('Show tide times');
});

test('AC-040 in part: a drag of a task and one of a project change what next_task returns', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  await prepare(docket, owner, agent);
  await page.goto(docket.origin);
  const ferry = rows(page, 'Next in Ferry');
  await ferry.nth(3).dragTo(ferry.nth(0), { targetPosition: { x: 200, y: 4 } });
  await expect(ferry.first()).toContainText('Ferry task 4');
  // To the lower half of the last one.
  await ferry.nth(1).dragTo(ferry.nth(4), { targetPosition: { x: 200, y: 32 } });
  await expect(ferry).toHaveText([
    /Ferry task 4/,
    /Ferry task 2/,
    /Ferry task 3/,
    /Ferry task 5/,
    /Ferry task 1/,
  ]);
  await names(page)
    .filter({ hasText: 'Ferry' })
    .dragTo(project(page, 'Harbor'), { targetPosition: { x: 20, y: 6 } });
  await expect(names(page)).toHaveText(['Ferry', 'Harbor', 'Nothing next']);

  // A task of another project is no place for a task.
  const before = await rows(page, 'Next in Harbor').allTextContents();
  await ferry.first().dragTo(rows(page, 'Next in Harbor').first());
  await expect(rows(page, 'Next in Harbor')).toHaveText(before);
  await page.reload();
  await expect(names(page)).toHaveText(['Ferry', 'Harbor', 'Nothing next']);
  await expect(ferry.first()).toContainText('Ferry task 4');
  expect((await agent.use('next_task')).data.task?.id).toBe('FERR-4');
  await expect(rows(page, 'Doing in Ferry')).toContainText('Ferry task 4');
  await expect(headline(page)).toHaveText('2 in progress, 8 next');
});

test('a move that the server refuses goes back and says why', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  await prepare(docket, owner, agent);
  await page.goto(docket.origin);
  await page.route('**/place', async (route) =>
    route.fulfill({ status: 400, json: { error: { code: 'invalid_input', message: 'Not now.' } } }),
  );
  await page.getByRole('button', { name: 'Move HARB-4' }).click();
  await page.getByRole('button', { name: 'Move to the top' }).click();
  await expect(page.getByRole('alert')).toHaveText('Not now.');
  await expect(rows(page, 'Next in Harbor').first()).toContainText('Paint the pier');
});

test('AC-040 in part: an empty Docket leads to the first task, and the Plan then has it', async ({
  page,
  docket,
}) => {
  await page.goto(docket.origin);
  await expect(headline(page)).toHaveText('Nothing planned');
  const main = page.getByRole('main');
  await main.getByLabel('Name').fill('Harbor');
  await main.getByLabel('Key').fill('HARB');
  await main.getByRole('button', { name: 'Create project' }).click();
  await main.getByLabel('Title').fill('Show tide times');
  await page.keyboard.press('Enter');
  await expect(headline(page)).toHaveText('1 next');
  await expect(rows(page, 'Next in Harbor')).toContainText(['Show tide times']);
});

test('the Plan says why it cannot open when only its counts fail', async ({
  page,
  docket,
  owner,
}) => {
  await owner.project('Harbor', 'HARB');
  await owner.task('HARB', 'Show tide times');
  await page.route('**/api/home', async (route) =>
    route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Not now.' } } }),
  );
  await page.goto(docket.origin);
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Not now.');
  await page.unroute('**/api/home');
  await page.reload();
  await expect(rows(page, 'Next in Harbor')).toContainText(['Show tide times']);
});

test('R-040: a late task and a silent agent say so on the Plan and on the project', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  await owner.project('Harbor', 'HARB');
  await owner.task('HARB', 'Paint the pier', '', { due: '2027-01-04' });
  await owner.task('HARB', 'Count the boats', '', { due: '2027-01-08' });
  docket.advance(4 * 24 * 60);
  await agent.use('start_task', { task: await owner.task('HARB', 'Oil the crane') });
  docket.advance(180);
  for (const path of ['/', '/projects/HARB']) {
    await page.goto(docket.origin + path);
    const row = (title: string): Locator =>
      page.locator('main [data-task]').filter({ hasText: title });
    await expect(row('Paint the pier')).toContainText('4 days late');
    await expect(row('Count the boats')).toContainText('8 Jan 2027');
    await expect(row('Oil the crane')).toContainText('Stale, 3 h');
  }
});
