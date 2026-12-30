// Slice 17: the calendar (R-037, R-034, R-044, AC-037, AC-034, AC-008).
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import Database from 'better-sqlite3';
import { Agent, Docket, PASSWORD, type Owner } from '../support/docket.ts';
import { openPlaces } from '../support/frame.ts';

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
    await owner.project('Anchor', 'ANCH');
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

// The dates are days: the zone of the browser must not move them.
test.use({ timezoneId: 'America/Los_Angeles', viewport: { width: 1280, height: 800 } });

async function open(page: Page, docket: Docket, path = '/plan/calendar'): Promise<void> {
  await page.goto(`${docket.origin}/login`);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
  await page.goto(docket.origin + path);
}

const due = async (owner: Owner, title: string, date: string, project = 'HARB'): Promise<string> =>
  owner.task(project, title, '', { due: date });

async function target(agent: Agent, name: string, date: string): Promise<number> {
  const saved = await agent.use('save_milestone', { project: 'HARB', name, target: date });
  expect(saved.ok, JSON.stringify(saved.data)).toBe(true);
  return (saved.data as unknown as { milestone: number }).milestone;
}

const calendar = (page: Page): Locator => page.getByRole('region', { name: 'Calendar' });
/** The entries of a day, such as "6 Jan 2027". */
const day = (page: Page, date: string): Locator =>
  calendar(page).getByRole('list', { name: date, exact: true });
const time = (page: Page, date: string): Locator =>
  calendar(page).getByRole('list', { name: `Time on ${date}`, exact: true });
/** Shows the projects of the time of a day. */
async function openTime(page: Page, date: string): Promise<void> {
  await calendar(page).getByLabel(`Time on ${date}:`).click();
}
const entry = (page: Page, link: string): Locator =>
  calendar(page)
    .getByRole('listitem')
    .filter({ has: page.getByRole('link', { name: link, exact: true }) });
const announced = (page: Page, text: string): Locator =>
  page.getByRole('status').filter({ hasText: text });
const title = (page: Page): Locator => page.getByRole('main').getByRole('heading', { level: 1 });

/** Holds an entry and moves it to the middle of a day. The caller releases it. */
async function hold(page: Page, link: string, to: Locator): Promise<void> {
  const from = entry(page, link);
  await from.scrollIntoViewIfNeeded();
  const start = await from.boundingBox();
  const end = await to.boundingBox();
  const [x, y] = [(start?.x ?? 0) + 10, (start?.y ?? 0) + 8];
  const point = { x: (end?.x ?? 0) + (end?.width ?? 0) / 2, y: (end?.y ?? 0) + 12 };
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 12, y + 12, { steps: 4 });
  await page.mouse.move(point.x, point.y, { steps: 8 });
  await page.mouse.move(point.x, point.y);
}

async function drag(page: Page, link: string, to: Locator): Promise<void> {
  await hold(page, link, to);
  await page.mouse.up();
}

/** The requests of the page that change something. */
function changes(page: Page): string[] {
  const urls: string[] = [];
  page.on('request', (request) => {
    if (request.method() !== 'GET') {
      urls.push(request.url());
    }
  });
  return urls;
}

async function overflow(page: Page): Promise<number[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll('html, main')].map(
      (element) => element.scrollWidth - element.clientWidth,
    ),
  );
}

test('AC-037: each entry is on its day in the month and in the week', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  await due(owner, 'Open', '2027-01-06');
  const finished = await due(owner, 'Finished', '2027-01-20');
  await owner.post(`/api/tasks/${finished}/complete`);
  await target(agent, 'Pier', '2027-01-13');
  await owner.post('/api/tasks/HARB-1/start-timer');
  docket.advance(15);
  await owner.post('/api/tasks/HARB-1/stop-timer');
  await open(page, docket, '/board');
  await page.getByRole('navigation').getByRole('link', { name: 'Plan' }).click();
  await page.getByRole('main').getByRole('link', { name: 'Calendar' }).click();
  await expect(page).toHaveURL(`${docket.origin}/plan/calendar`);
  await expect(title(page)).toHaveText('January 2027');
  await expect(day(page, '6 Jan 2027').getByRole('listitem')).toContainText(['HARB-1 Open']);
  await expect(day(page, '6 Jan 2027')).toContainText('Due');
  await expect(day(page, '13 Jan 2027')).toContainText('Target');
  await expect(day(page, '13 Jan 2027').getByRole('link', { name: 'Pier' })).toBeVisible();
  await expect(day(page, '4 Jan 2027')).toContainText('Completed');
  await expect(day(page, '4 Jan 2027')).toContainText('HARB-2 Finished');
  await expect(day(page, '20 Jan 2027').getByRole('listitem')).toHaveCount(0);
  await expect(calendar(page).getByLabel('Time on 4 Jan 2027:')).toHaveText('15\u00a0min');
  await openTime(page, '4 Jan 2027');
  await expect(time(page, '4 Jan 2027')).toContainText('Harbor');
  await expect(time(page, '4 Jan 2027')).toContainText('Your timer 15 min');

  await page.getByRole('link', { name: 'Week', exact: true }).click();
  await expect(page).toHaveURL(`${docket.origin}/plan/calendar?span=week`);
  await expect(day(page, '10 Jan 2027')).toBeAttached();
  await expect(day(page, '13 Jan 2027')).toHaveCount(0);
  await openTime(page, '4 Jan 2027');
  await expect(time(page, '4 Jan 2027')).toContainText('Your timer 15 min');
  await page.getByRole('link', { name: 'Next', exact: true }).click();
  await expect(page).toHaveURL(`${docket.origin}/plan/calendar?span=week&date=2027-01-11`);
  await page.reload();
  await expect(day(page, '13 Jan 2027').getByRole('link', { name: 'Pier' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Week', exact: true })).toHaveAttribute(
    'aria-current',
    'true',
  );
  await page.getByRole('link', { name: 'Previous', exact: true }).click();
  await expect(day(page, '6 Jan 2027').getByRole('listitem')).toHaveCount(1);
  await page.getByRole('link', { name: 'Today', exact: true }).click();
  await expect(page).toHaveURL(`${docket.origin}/plan/calendar?span=week`);
  await page.getByRole('link', { name: 'Month', exact: true }).click();
  await expect(page).toHaveURL(`${docket.origin}/plan/calendar`);

  await day(page, '6 Jan 2027').getByRole('link', { name: 'HARB-1 Open' }).click();
  await expect(page).toHaveURL(`${docket.origin}/tasks/HARB-1`);
});

test('AC-008: a task completed at 23:30 UTC on 1 July is on 2 July', async ({
  page,
  docket,
  owner,
}) => {
  const id = await owner.task('HARB', 'Late');
  docket.advance((Date.parse('2027-07-01T23:30:00Z') - docket.now.getTime()) / 60_000);
  await (await docket.login()).post(`/api/tasks/${id}/complete`);
  await open(page, docket);
  await expect(title(page)).toHaveText('July 2027');
  await expect(day(page, '2 Jul 2027').getByRole('listitem')).toContainText(['HARB-1 Late']);
  await expect(day(page, '1 Jul 2027').getByRole('listitem')).toHaveCount(0);
});

test('AC-037: a drag of a due date and of a target survives a reload', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  await due(owner, 'Open', '2027-01-06');
  await target(agent, 'Pier', '2027-01-07');
  await open(page, docket);
  await drag(page, 'HARB-1 Open', day(page, '14 Jan 2027'));
  await expect(day(page, '14 Jan 2027').getByRole('listitem')).toContainText(['HARB-1 Open']);
  await expect(announced(page, 'HARB-1 moved to 14 Jan 2027')).toBeAttached();
  await drag(page, 'Pier', day(page, '22 Jan 2027'));
  await expect(announced(page, 'Pier moved to 22 Jan 2027')).toBeAttached();
  await page.reload();
  await expect(day(page, '14 Jan 2027').getByRole('listitem')).toContainText(['HARB-1 Open']);
  await expect(day(page, '22 Jan 2027').getByRole('listitem')).toContainText(['Pier']);
  await expect(day(page, '6 Jan 2027').getByRole('listitem')).toHaveCount(0);
});

test('AC-037: the keyboard moves both, and the moves survive a reload', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  await due(owner, 'Open', '2027-01-06');
  await target(agent, 'Pier', '2027-01-07');
  await open(page, docket);
  for (const [name, from, to, shown] of [
    ['HARB-1', '2027-01-06', '2027-01-15', '15 Jan 2027'],
    ['Pier', '2027-01-07', '2027-01-21', '21 Jan 2027'],
  ] as const) {
    const button = page.getByRole('button', { name: `Move ${name}`, exact: true });
    await button.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: `Move ${name}` });
    await expect(dialog.getByLabel('Date')).toHaveValue(from);
    await dialog.getByLabel('Date').fill(to);
    await dialog.getByLabel('Date').press('Enter');
    await expect(dialog).toHaveCount(0);
    await expect(day(page, shown).getByRole('listitem')).toHaveCount(1);
    await expect(button).toBeFocused();
  }
  await page.reload();
  await expect(day(page, '15 Jan 2027').getByRole('listitem')).toContainText(['HARB-1 Open']);
  await expect(day(page, '21 Jan 2027').getByRole('listitem')).toContainText(['Pier']);
});

test('AC-037: a phone moves both with taps, and nothing scrolls sideways', async ({
  browser,
  docket,
  owner,
  agent,
}) => {
  await due(owner, 'Open', '2027-01-06');
  await target(agent, 'Pier', '2027-01-07');
  const context = await browser.newContext({
    viewport: { width: 390, height: 800 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  await open(page, docket, '/');
  await page.getByRole('navigation').getByRole('link', { name: 'More' }).tap();
  await page.getByRole('main').getByRole('link', { name: 'Plan' }).tap();
  await page.getByRole('main').getByRole('link', { name: 'Calendar' }).tap();
  for (const [name, to] of [
    ['HARB-1', '2027-01-15'],
    ['Pier', '2027-01-21'],
  ] as const) {
    await page.getByRole('button', { name: `Move ${name}`, exact: true }).tap();
    const dialog = page.getByRole('dialog', { name: `Move ${name}` });
    await dialog.getByLabel('Date').fill(to);
    await dialog.getByRole('button', { name: 'Save' }).tap();
    await expect(dialog).toHaveCount(0);
  }
  await page.reload();
  await expect(day(page, '15 Jan 2027').getByRole('listitem')).toContainText(['HARB-1 Open']);
  await expect(day(page, '21 Jan 2027').getByRole('listitem')).toContainText(['Pier']);
  expect(await overflow(page)).toEqual([0, 0]);
  const hidden = await calendar(page).evaluate((area) => area.scrollWidth - area.clientWidth);
  expect(hidden).toBe(0);
  // Only today and the days with something are there.
  await expect(calendar(page).locator('[data-date="2027-01-04"]')).toBeVisible();
  await expect(calendar(page).locator('[data-date="2027-01-06"]')).toBeHidden();
  // In a week, a day is as high as what it has too.
  await page.getByRole('link', { name: 'Week', exact: true }).tap();
  await expect(calendar(page).locator('[data-date="2027-01-15"]')).toHaveCount(0);
  const today = await calendar(page).locator('[data-date="2027-01-04"]').boundingBox();
  expect(today?.height).toBeLessThan(100);
  await context.close();
});

test('AC-037: a completed entry and tracked time cannot be dragged', async ({
  page,
  docket,
  owner,
}) => {
  const id = await due(owner, 'Finished', '2027-01-20');
  await owner.post(`/api/tasks/${id}/start-timer`);
  docket.advance(15);
  await owner.post(`/api/tasks/${id}/stop-timer`);
  await owner.post(`/api/tasks/${id}/complete`);
  await open(page, docket);
  const sent = changes(page);
  await expect(entry(page, 'HARB-1 Finished')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Move HARB-1' })).toHaveCount(0);
  await drag(page, 'HARB-1 Finished', day(page, '14 Jan 2027'));
  await expect(day(page, '4 Jan 2027').getByRole('listitem')).toHaveCount(1);
  await expect(day(page, '14 Jan 2027').getByRole('listitem')).toHaveCount(0);
  await openTime(page, '4 Jan 2027');
  const row = time(page, '4 Jan 2027').getByRole('listitem');
  await expect(row).toHaveCount(1);
  expect(await row.evaluate((item) => item.closest('[draggable="true"]'))).toBeNull();
  expect(sent).toEqual([]);
});

test('a refused move puts the entry back and says why', async ({ page, docket, owner }) => {
  await due(owner, 'Open', '2027-01-06');
  await open(page, docket);
  await page.route('**/api/calendar/move', async (route) => {
    await route.fulfill({
      status: 403,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'not_allowed', message: 'The tide is out.' } }),
    });
  });
  await drag(page, 'HARB-1 Open', day(page, '14 Jan 2027'));
  await expect(page.getByRole('alert')).toContainText('The tide is out.');
  await expect(day(page, '6 Jan 2027').getByRole('listitem')).toHaveCount(1);
  await expect(day(page, '14 Jan 2027').getByRole('listitem')).toHaveCount(0);

  await page.getByRole('button', { name: 'Move HARB-1' }).click();
  const dialog = page.getByRole('dialog', { name: 'Move HARB-1' });
  await dialog.getByLabel('Date').fill('2027-01-15');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByRole('alert')).toContainText('The tide is out.');
});

test('a change of an agent appears, also after a move of the owner', async ({
  page,
  docket,
  agent,
}) => {
  await open(page, docket);
  await expect(page.getByRole('main')).toContainText('No entries');
  const number = await target(agent, 'Pier', '2027-01-06');
  await expect(day(page, '6 Jan 2027').getByRole('listitem')).toContainText(['Pier']);
  await expect(page.getByRole('main')).not.toContainText('No entries');
  await drag(page, 'Pier', day(page, '14 Jan 2027'));
  await expect(announced(page, 'Pier moved to 14 Jan 2027')).toBeAttached();
  await agent.use('save_milestone', { milestone: number, target: '2027-01-27' });
  await expect(day(page, '27 Jan 2027').getByRole('listitem')).toContainText(['Pier']);
});

const MOVE = '**/api/calendar/move';

test('an agent that moves an entry back at once counts', async ({ page, docket, agent }) => {
  const number = await target(agent, 'Pier', '2027-01-06');
  await open(page, docket);
  await page.route(MOVE, async (route) => {
    const response = await route.fetch();
    await agent.use('save_milestone', { milestone: number, target: '2027-01-06' });
    await route.fulfill({ response });
  });
  await drag(page, 'Pier', day(page, '14 Jan 2027'));
  await expect(announced(page, 'Pier moved to 14 Jan 2027')).toBeAttached();
  await expect(day(page, '6 Jan 2027').getByRole('listitem')).toContainText(['Pier']);
  await expect(day(page, '14 Jan 2027').getByRole('listitem')).toHaveCount(0);
});

for (const [name, link] of [
  // Never asked for, and asked for before the move.
  ['a new', 'Week'],
  ['an old', 'Today'],
] as const) {
  test(`a finished move does not come back when ${name} answer is waited for`, async ({
    page,
    docket,
    agent,
  }) => {
    const number = await target(agent, 'Pier', '2027-01-06');
    // The first answer for today stays in the memory of the page, with the old date.
    await open(page, docket);
    await expect(day(page, '6 Jan 2027').getByRole('listitem')).toContainText(['Pier']);
    await page.getByRole('link', { name: 'Next', exact: true }).click();
    await expect(title(page)).toHaveText('February 2027');
    await page.getByRole('link', { name: 'Previous', exact: true }).click();
    await expect(title(page)).toHaveText('January 2027');
    await drag(page, 'Pier', day(page, '14 Jan 2027'));
    await expect(announced(page, 'Pier moved to 14 Jan 2027')).toBeAttached();
    await agent.use('save_milestone', { milestone: number, target: '2027-01-06' });
    await expect(day(page, '6 Jan 2027').getByRole('listitem')).toContainText(['Pier']);

    const answer = Promise.withResolvers<undefined>();
    await page.route('**/api/calendar*', async (route) => {
      await answer.promise;
      await route.continue();
    });
    const asked = page.waitForRequest('**/api/calendar*');
    await page.getByRole('link', { name: link, exact: true }).click();
    await asked;
    await expect(day(page, '14 Jan 2027').getByRole('listitem')).toHaveCount(0);
    await expect(day(page, '6 Jan 2027').getByRole('listitem')).toContainText(['Pier']);
    answer.resolve(undefined);
  });
}

test('a second move counts while the first one waits for its answer', async ({
  page,
  docket,
  owner,
}) => {
  await due(owner, 'Open', '2027-01-06');
  await open(page, docket);
  const { promise: held, resolve: release } = Promise.withResolvers<undefined>();
  const sent: unknown[] = [];
  await page.route(MOVE, async (route) => {
    sent.push((route.request().postDataJSON() as { date: unknown }).date);
    const isFirst = sent.length === 1;
    const response = await route.fetch();
    if (isFirst) {
      await held;
    }
    await route.fulfill({ response });
  });
  await expect(entry(page, 'HARB-1 Open')).toBeVisible();
  // No answer of the server comes between the moves.
  await page.route('**/api/calendar', async (route) => {
    await held;
    await route.continue();
  });
  await drag(page, 'HARB-1 Open', day(page, '14 Jan 2027'));
  await expect(day(page, '14 Jan 2027').getByRole('listitem')).toHaveCount(1);
  await drag(page, 'HARB-1 Open', day(page, '6 Jan 2027'));
  release(undefined);
  await expect.poll(() => sent).toEqual(['2027-01-14', '2027-01-06']);
  await expect(announced(page, 'HARB-1 moved to')).toBeAttached();
  await expect(day(page, '6 Jan 2027').getByRole('listitem')).toHaveCount(1);
  await expect(day(page, '14 Jan 2027').getByRole('listitem')).toHaveCount(0);
});

test('the server gets the moves of one entry in their order', async ({ page, docket, owner }) => {
  await due(owner, 'Open', '2027-01-06');
  await open(page, docket);
  const { promise: held, resolve: release } = Promise.withResolvers<undefined>();
  const sent: unknown[] = [];
  const done: unknown[] = [];
  await page.route(MOVE, async (route) => {
    const { date } = route.request().postDataJSON() as { date: unknown };
    sent.push(date);
    if (sent.length === 1) {
      await held;
    }
    const response = await route.fetch();
    done.push(date);
    await route.fulfill({ response });
  });
  await expect(entry(page, 'HARB-1 Open')).toBeVisible();
  // No answer of the server comes between the moves.
  await page.route('**/api/calendar', async (route) => {
    await held;
    await route.continue();
  });
  await drag(page, 'HARB-1 Open', day(page, '14 Jan 2027'));
  await expect(day(page, '14 Jan 2027').getByRole('listitem')).toHaveCount(1);
  await drag(page, 'HARB-1 Open', day(page, '21 Jan 2027'));
  await expect(day(page, '21 Jan 2027').getByRole('listitem')).toHaveCount(1);
  release(undefined);
  await expect.poll(() => done).toEqual(['2027-01-14', '2027-01-21']);
  await expect(announced(page, 'HARB-1 moved to 21 Jan 2027')).toBeAttached();
  await page.reload();
  await expect(day(page, '21 Jan 2027').getByRole('listitem')).toHaveCount(1);
  await expect(day(page, '14 Jan 2027').getByRole('listitem')).toHaveCount(0);
});

test('a move waits for an earlier one, also after the page was left', async ({
  page,
  docket,
  owner,
}) => {
  await due(owner, 'Open', '2027-01-06');
  await open(page, docket);
  const { promise: held, resolve: release } = Promise.withResolvers<undefined>();
  const sent: unknown[] = [];
  const done: unknown[] = [];
  await page.route(MOVE, async (route) => {
    const { date } = route.request().postDataJSON() as { date: unknown };
    sent.push(date);
    if (sent.length === 1) {
      await held;
    }
    const response = await route.fetch();
    done.push(date);
    await route.fulfill({ response });
  });
  await drag(page, 'HARB-1 Open', day(page, '14 Jan 2027'));
  await expect.poll(() => sent).toHaveLength(1);
  await page.getByRole('link', { name: 'Roadmap', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Roadmap' })).toBeVisible();
  await page.getByRole('link', { name: 'Calendar', exact: true }).click();
  await page.getByRole('button', { name: 'Move HARB-1' }).click();
  const dialog = page.getByRole('dialog', { name: 'Move HARB-1' });
  await dialog.getByLabel('Date').fill('2027-01-21');
  await dialog.getByRole('button', { name: 'Save' }).click();
  release(undefined);
  await expect.poll(() => done).toEqual(['2027-01-14', '2027-01-21']);
  await expect(dialog).toHaveCount(0);
  await expect(day(page, '21 Jan 2027').getByRole('listitem')).toHaveCount(1);
});

test('a refusal of a move that a later one replaced says nothing', async ({
  page,
  docket,
  owner,
}) => {
  await due(owner, 'Open', '2027-01-06');
  await open(page, docket);
  const first = Promise.withResolvers<undefined>();
  let sent = 0;
  await page.route(MOVE, async (route) => {
    sent += 1;
    if (sent > 1) {
      await route.continue();
      return;
    }
    await first.promise;
    await route.fulfill({
      status: 403,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'not_allowed', message: 'The tide is out.' } }),
    });
  });
  await drag(page, 'HARB-1 Open', day(page, '14 Jan 2027'));
  await drag(page, 'HARB-1 Open', day(page, '21 Jan 2027'));
  const refused = page.waitForResponse((response) => response.status() === 403);
  first.resolve(undefined);
  await refused;
  await expect(announced(page, 'HARB-1 moved to 21 Jan 2027')).toBeAttached();
  await owner.task('HARB', 'Later', '', { due: '2027-01-22' });
  await expect(day(page, '22 Jan 2027').getByRole('listitem')).toHaveCount(1);
  await expect(day(page, '21 Jan 2027').getByRole('listitem')).toHaveCount(1);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('an error of the server is shown', async ({ page, docket, owner }) => {
  await owner.task('HARB', 'A task');
  await page.route('**/api/calendar', async (route) => {
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'failed', message: 'Docket has an internal error.' } }),
    });
  });
  await open(page, docket);
  await expect(page.getByRole('alert')).toContainText('Docket has an internal error.');
});

test('an error of a later load is beside the days of before', async ({ page, docket, owner }) => {
  await due(owner, 'Rope', '2027-01-06');
  await open(page, docket);
  await expect(day(page, '6 Jan 2027')).toContainText('Rope');
  await page.route('**/api/calendar', async (route) => {
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'failed', message: 'Docket has an internal error.' } }),
    });
  });
  await owner.task('HARB', 'Another task');
  await expect(page.getByRole('alert')).toContainText('Docket has an internal error.');
  await expect(day(page, '6 Jan 2027')).toContainText('Rope');
});

test('the keyboard goes to the title when its link leaves', async ({ page, docket }) => {
  await open(page, docket, '/plan/calendar?date=0001-02-01');
  const previous = page.getByRole('link', { name: 'Previous', exact: true });
  await previous.press('Enter');
  await expect(page).toHaveURL(/date=0001-01/);
  while (await previous.isVisible()) {
    const address = page.url();
    await previous.press('Enter');
    await expect(page).not.toHaveURL(address);
    await page.waitForLoadState('networkidle');
  }
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
});

test('the open time of a narrow day does not cover its number', async ({ page, docket, owner }) => {
  await page.setViewportSize({ width: 860, height: 800 });
  const id = await owner.task('HARB', 'Timed');
  await owner.post(`/api/tasks/${id}/start-timer`);
  docket.advance(90);
  await owner.post(`/api/tasks/${id}/stop-timer`);
  await open(page, docket);
  const total = calendar(page).getByLabel('Time on 4 Jan 2027:');
  await total.click();
  await expect(time(page, '4 Jan 2027')).toBeVisible();
  const of = await total.boundingBox();
  const number = await page.locator('.today .cal-number').boundingBox();
  const isBeside = (of?.x ?? 0) >= (number?.x ?? 0) + (number?.width ?? 0);
  const isBelow = (of?.y ?? 0) >= (number?.y ?? 0) + (number?.height ?? 0);
  expect(isBeside || isBelow).toBe(true);
});

test('the focus stays in the calendar when an entry leaves its days', async ({
  page,
  docket,
  owner,
}) => {
  await due(owner, 'Open', '2027-01-06');
  await open(page, docket);
  await page.getByRole('button', { name: 'Move HARB-1', exact: true }).press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Move HARB-1' });
  await dialog.getByLabel('Date').fill('2027-05-06');
  await dialog.getByLabel('Date').press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(entry(page, 'HARB-1 Open')).toHaveCount(0);
  await expect(calendar(page)).toBeFocused();
  // The entry does not take the focus when the owner comes to it later.
  const next = page.getByRole('link', { name: 'Next', exact: true });
  for (const month of ['February', 'March', 'April', 'May']) {
    await next.press('Enter');
    await expect(title(page)).toHaveText(`${month} 2027`);
  }
  await expect(entry(page, 'HARB-1 Open')).toBeVisible();
  await expect(next).toBeFocused();
});

test('on a phone, a move to a hidden day keeps the focus, and an empty month says so', async ({
  page,
  docket,
  owner,
}) => {
  await due(owner, 'Open', '2027-01-06');
  await due(owner, 'Far', '2027-04-02');
  await page.setViewportSize({ width: 360, height: 800 });
  await open(page, docket);
  await page.getByRole('button', { name: 'Move HARB-1', exact: true }).press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Move HARB-1' });
  // The month shows this day, but not on a phone.
  await dialog.getByLabel('Date').fill('2026-12-31');
  await dialog.getByLabel('Date').press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(calendar(page)).toBeFocused();
  await expect(page.getByRole('main')).toContainText('No entries');
  await page.goto(`${docket.origin}/plan/calendar?date=2027-03-15`);
  await expect(title(page)).toHaveText('March 2027');
  await expect(page.getByRole('main')).toContainText('No entries');
});

test('what has the focus is not under the weekdays', async ({ page, docket, owner }) => {
  await page.setViewportSize({ width: 1280, height: 480 });
  await due(owner, 'Paint', '2027-01-05');
  await open(page, docket);
  const link = entry(page, 'HARB-1 Paint').getByRole('link');
  for (const control of [link, page.getByRole('button', { name: 'Move HARB-1', exact: true })]) {
    // The browser scrolls only for what is outside of the area, and this is under the weekdays.
    const isUnder = await control.evaluate((element) => {
      const area = element.closest('.calendar');
      const top = element.getBoundingClientRect().top - (area?.getBoundingClientRect().top ?? 0);
      area?.scrollBy(0, top - 2);
      const box = element.getBoundingClientRect();
      const at = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return !element.contains(at);
    });
    expect(isUnder).toBe(true);
    await control.focus();
    const isSeen = await control.evaluate((element) => {
      const box = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + 2));
    });
    expect(isSeen).toBe(true);
  }
});

test('on a phone, an entry that is held at the edge scrolls the page', async ({
  browser,
  docket,
  owner,
}) => {
  for (let count = 1; count <= 14; count++) {
    await due(owner, 'Open', `2027-01-${String(count).padStart(2, '0')}`);
  }
  const context = await browser.newContext({
    viewport: { width: 360, height: 780 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  await open(page, docket);
  const main = page.getByRole('main');
  const scrolled = async (): Promise<number> => main.evaluate(({ scrollTop }) => scrollTop);
  const { y = 0, height = 0 } = (await main.boundingBox()) ?? {};
  // With a mouse, the browser scrolls by itself. With a finger, it does not.
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
  const held = entry(page, 'HARB-1 Open');
  const send = async (type: string, clientY: number): Promise<void> =>
    held.dispatchEvent(type, { dataTransfer, clientX: 180, clientY });
  await send('dragstart', 300);
  await send('dragenter', 300);
  await send('dragover', y + height - 10);
  await expect.poll(scrolled).toBeGreaterThan(200);
  await send('dragover', y + 10);
  await expect.poll(scrolled).toBe(0);
  await send('dragend', y + 10);
  await context.close();
});

test('today goes on while the page is open', async ({ page, docket, owner }) => {
  await due(owner, 'Open', '2027-01-06');
  await page.clock.install();
  await open(page, docket);
  await expect(day(page, '4 Jan 2027')).toHaveAttribute('aria-current', 'date');
  docket.advance(24 * 60);
  await page.clock.fastForward(61_000);
  await expect(day(page, '5 Jan 2027')).toHaveAttribute('aria-current', 'date');
});

test('the old address of the calendar leads to the plan, with what it shows', async ({
  page,
  docket,
}) => {
  await open(page, docket, '/calendar?span=week&date=2027-02-15');
  await expect(page).toHaveURL(`${docket.origin}/plan/calendar?span=week&date=2027-02-15`);
  await expect(title(page)).toHaveText('15 – 21 Feb 2027');
});

test('the time of agents and of the owner stay apart in a day, without the waiting', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const id = await owner.task('HARB', 'Ask first');
  const other = await owner.task('HARB', 'Timed');
  const { data } = await agent.use('start_task', { task: id });
  docket.advance(70);
  await agent.use('ask_owner', { claim_id: data.claim_id, question: 'Which one?' });
  await open(page, docket);
  const total = calendar(page).getByLabel('Time on 4 Jan 2027:');
  await expect(total).toHaveText('1\u00a0h\u00a010');
  await owner.post(`/api/tasks/${other}/start-timer`);
  docket.advance(20);
  await owner.post(`/api/tasks/${other}/stop-timer`);
  await expect(total).toHaveText('1\u00a0h\u00a030');
  await expect(total).toHaveAccessibleName(
    'Time on 4 Jan 2027: 1\u00a0h\u00a030, Agents 1\u00a0h\u00a010, You 20\u00a0min',
  );
  await total.press('Enter');
  await expect(time(page, '4 Jan 2027')).toContainText('Working 1\u00a0h\u00a010');
  await expect(time(page, '4 Jan 2027')).toContainText('Your timer 20\u00a0min');
  await expect(calendar(page)).not.toContainText('Waiting');
});

test('AC-037: a day that has only waiting shows no time', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const id = await owner.task('HARB', 'Ask first');
  const { data } = await agent.use('start_task', { task: id });
  docket.advance(10);
  await agent.use('ask_owner', { claim_id: data.claim_id, question: 'Which one?' });
  docket.advance(26 * 60);
  await open(page, docket);
  await expect(calendar(page).getByLabel('Time on 4 Jan 2027:')).toHaveText('10\u00a0min');
  await expect(day(page, '5 Jan 2027')).toHaveAttribute('aria-current', 'date');
  await expect(calendar(page).getByLabel('Time on 5 Jan 2027:')).toHaveCount(0);
});

test('a late entry says how late, and not on its new day', async ({ page, docket, owner }) => {
  await due(owner, 'Open', '2027-01-02');
  await open(page, docket);
  await expect(entry(page, 'HARB-1 Open')).toContainText('2 days late');
  const answer = Promise.withResolvers<undefined>();
  await page.route(MOVE, async (route) => {
    await answer.promise;
    await route.continue();
  });
  await drag(page, 'HARB-1 Open', day(page, '14 Jan 2027'));
  await expect(day(page, '14 Jan 2027').getByRole('listitem')).toContainText(['HARB-1 Open']);
  await expect(entry(page, 'HARB-1 Open')).not.toContainText('late');
  answer.resolve(undefined);
  await expect(announced(page, 'HARB-1 moved to 14 Jan 2027')).toBeAttached();
});

test('a date in the address that does not exist says so, and leads to today', async ({
  page,
  docket,
  owner,
}) => {
  await owner.task('HARB', 'A task');
  await open(page, docket, '/plan/calendar?date=2027-02-30');
  await expect(page.getByRole('alert')).toContainText('date');
  await page.getByRole('main').getByRole('link', { name: 'Today' }).click();
  await expect(title(page)).toHaveText('January 2027');
});

test('a view leads to today only after a wrong date', async ({ page, docket, owner }) => {
  for (const layout of ['calendar', 'list']) {
    const made = await owner.post('/api/views', { name: layout, scope: 'all', layout });
    expect(made.status, made.text).toBe(201);
  }
  await open(page, docket, '/views/1?date=2027-02-30');
  const today = page.getByRole('main').getByRole('link', { name: 'Today' });
  await expect(today).toBeVisible();
  await page.goto(`${docket.origin}/views/2?sort=harbor`);
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(today).toHaveCount(0);
});

test('each of 300 entries of one day is in reach', async ({ page, docket, owner }) => {
  await owner.task('HARB', 'First', '', { due: '2027-01-06' });
  await docket.crash();
  const db = new Database(join(docket.data, 'docket.db'));
  db.exec(`
    WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 298)
    INSERT INTO tasks (id, project, title, description, category, since, created_at, actor, due,
      status)
    SELECT 'HARB-' || (1000 + i), 'HARB', 'Task ' || i, '', category, since, created_at, actor,
      due, status FROM n, tasks WHERE tasks.id = 'HARB-1';`);
  db.close();
  await docket.resume();
  await open(page, docket);
  const list = day(page, '6 Jan 2027');
  const items = list.getByRole('listitem');
  await expect(items).toHaveCount(300);
  // The day scrolls by itself, so that the other days stay near.
  expect((await list.boundingBox())?.height).toBeLessThan(600);
  await items.last().scrollIntoViewIfNeeded();
  await expect(items.last()).toBeInViewport();
  await items.last().getByRole('link').click();
  await expect(page).toHaveURL(/\/tasks\/HARB-\d+$/);
});

test('AC-034: the form saves a view as a calendar', async ({ page, docket, owner }) => {
  await due(owner, 'Open', '2027-01-06');
  await due(owner, 'Other', '2027-01-06', 'ANCH');
  await open(page, docket, '/board');
  await (await openPlaces(page)).getByRole('button', { name: 'New view' }).click();
  const dialog = page.getByRole('dialog', { name: 'New view' });
  await dialog.getByLabel('Name').fill('Harbor days');
  await dialog.getByLabel('Layout').selectOption({ label: 'Calendar' });
  await expect(dialog.getByLabel('Group by')).toHaveCount(0);
  await dialog.getByLabel('Scope').selectOption({ label: 'Projects' });
  await dialog.getByRole('checkbox', { name: 'Harbor' }).check();
  await dialog.getByRole('button', { name: 'Create view' }).click();
  await expect(page).toHaveURL(/\/views\/1$/);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Harbor days' })).toBeVisible();
  await expect(day(page, '6 Jan 2027').getByRole('listitem')).toContainText(['HARB-1 Open']);
  await expect(entry(page, 'ANCH-1 Other')).toHaveCount(0);
  await page.getByRole('link', { name: 'Week', exact: true }).click();
  await expect(page).toHaveURL(`${docket.origin}/views/1?span=week`);
  await expect(day(page, '13 Jan 2027')).toHaveCount(0);
  await drag(page, 'HARB-1 Open', day(page, '8 Jan 2027'));
  await expect(announced(page, 'HARB-1 moved to 8 Jan 2027')).toBeAttached();
});

test('targets with one name say their project and number', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  // The project of the second one is made with the owner.
  expect(owner).toBeDefined();
  await target(agent, 'Pier', '2027-01-06');
  const other = await agent.use('save_milestone', {
    project: 'ANCH',
    name: 'Pier',
    target: '2027-01-06',
  });
  expect(other.ok).toBe(true);
  await target(agent, 'Pier', '2027-01-06');
  await open(page, docket);
  for (const [project, about] of [
    ['Harbor', 'HARB #1'],
    ['Anchor', 'ANCH #2'],
    ['Harbor', 'HARB #3'],
  ] as const) {
    const own = entry(page, 'Pier').filter({ hasText: about });
    await expect(own).toHaveCount(1);
    await expect(own.getByRole('link')).toHaveAccessibleDescription(`Target ${project} ${about}`);
    const button = own.getByRole('button', { name: 'Move Pier', exact: true });
    await expect(button).toHaveAccessibleDescription(`Target ${project} ${about}`);
    await button.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Move Pier' });
    await expect(dialog).toContainText(about);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  }
});

test('the time of projects with one name says which is which', async ({ page, docket, owner }) => {
  await owner.project('Harbor', 'PORT');
  for (const [project, minutes] of [
    ['HARB', 30],
    ['PORT', 45],
  ] as const) {
    const id = await owner.task(project, 'A task');
    const started = await owner.post(`/api/tasks/${id}/start-timer`);
    expect(started.status, started.text).toBeLessThan(300);
    docket.advance(minutes);
  }
  await open(page, docket);
  await openTime(page, '4 Jan 2027');
  const rows = time(page, '4 Jan 2027').getByRole('listitem');
  await expect(rows.filter({ hasText: /HARB/ })).toContainText('30\u00a0min');
  await expect(rows.filter({ hasText: /PORT/ })).toContainText('45\u00a0min');
});

test('the year before the year 1 has another name', async ({ page, docket, owner }) => {
  await due(owner, 'Open', '0000-01-06');
  await open(page, docket, '/plan/calendar?date=0000-01-01');
  await expect(title(page)).toHaveText('January 1 BC');
  await expect(day(page, '6 Jan 1 BC').getByRole('listitem')).toHaveCount(1);
  await page.goto(`${docket.origin}/plan/calendar?date=0001-01-01`);
  await expect(title(page)).toHaveText('January 1');
  await page.goto(`${docket.origin}/plan/calendar?span=week&date=0000-12-31`);
  await expect(title(page)).toContainText('BC');
});

test('a title from an agent is text, not markup', async ({ page, docket, agent }) => {
  const hostile = '<img src=x onerror=alert(1)> "quoted" </li>';
  await target(agent, hostile, '2027-01-06');
  await open(page, docket);
  await expect(entry(page, hostile)).toContainText(hostile);
  await expect(calendar(page).locator('img, script')).toHaveCount(0);
});

for (const [width, scheme] of [
  [360, 'light'],
  [360, 'dark'],
  [1280, 'light'],
  [1280, 'dark'],
] as const) {
  test(`the calendar fits at ${width} px, ${scheme}`, async ({ page, docket, owner, agent }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width, height: 800 });
    const id = await due(owner, 'x'.repeat(200), '2027-01-04');
    await target(agent, 'y'.repeat(100), '2027-01-04');
    await target(agent, 'Pier', '2027-01-05');
    await owner.post(`/api/tasks/${id}/start-timer`);
    docket.advance(15);
    await owner.post(`/api/tasks/${id}/stop-timer`);
    await open(page, docket);
    await expect(day(page, '4 Jan 2027').getByRole('listitem')).toHaveCount(2);
    expect(await overflow(page)).toEqual([0, 0]);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    // Today is in view without scrolling, and no text runs out of its day.
    await expect(day(page, '4 Jan 2027')).toBeInViewport();
    const wide = await day(page, '4 Jan 2027').evaluate(
      (list) => list.scrollWidth - list.clientWidth,
    );
    expect(wide).toBe(0);
    if (width < 400) {
      const controls = [
        ...(await page.getByRole('main').getByRole('button').all()),
        ...(await page.getByRole('main').getByRole('link').all()),
        calendar(page).getByLabel('Time on 4 Jan 2027:'),
      ];
      for (const control of controls) {
        expect((await control.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      }
    }
  });
}

test('a year with five digits is refused in the dialog of the calendar', async ({
  page,
  docket,
  owner,
}) => {
  await due(owner, 'Open', '2027-01-06');
  await open(page, docket);
  const sent = changes(page);
  await page.getByRole('button', { name: 'Move HARB-1' }).click();
  const dialog = page.getByRole('dialog', { name: 'Move HARB-1' });
  const field = dialog.getByLabel('Date');
  await field.fill('20270-01-15');
  await dialog.getByRole('button', { name: 'Save' }).click();
  expect(await field.evaluate((input) => (input as HTMLInputElement).validity.valid)).toBe(false);
  await expect(dialog).toBeVisible();
  await expect(day(page, '6 Jan 2027').getByRole('listitem')).toHaveCount(1);
  expect(sent).toEqual([]);
});

test('"Move" does not cover a long name on a phone', async ({ page, docket, owner }) => {
  const name = 'Show the tide times of all of the harbors on the islands for a whole week';
  await due(owner, name, '2027-01-06');
  await page.setViewportSize({ width: 360, height: 800 });
  await open(page, docket);
  const move = await page.getByRole('button', { name: /^Move/ }).boundingBox();
  const right = await page.locator('.cal-name').evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return Math.max(...[...range.getClientRects()].map((line) => line.right));
  });
  expect(move).not.toBeNull();
  expect(right).toBeLessThanOrEqual(move?.x ?? 0);
});

test('"Move" has its own line on a narrow touch screen', async ({ browser, docket, owner }) => {
  await due(owner, 'Show the tide times', '2027-01-06');
  const context = await browser.newContext({
    viewport: { width: 801, height: 800 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  await open(page, docket);
  const move = await page.getByRole('button', { name: /^Move/ }).boundingBox();
  const text = await page.locator('.cal-text').boundingBox();
  expect(move).not.toBeNull();
  expect((text?.y ?? 0) + (text?.height ?? 0)).toBeLessThanOrEqual(move?.y ?? 0);
  await context.close();
});

test('today stands out also at the end of the month before', async ({ page, docket }) => {
  docket.advance(85 * 24 * 60);
  await open(page, docket, '/plan/calendar?date=2027-04-10');
  await expect(title(page)).toHaveText('April 2027');
  const number = (date: string): Locator => page.locator(`[data-date="${date}"] .cal-number`);
  await expect(number('2027-03-30')).toHaveCSS('font-weight', '680');
  await expect(number('2027-03-31')).toHaveCSS('font-weight', '430');
});

test('AC-078: a drag of a due date and of a target has Undo', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  await due(owner, 'Open', '2027-01-06');
  await target(agent, 'Pier', '2027-01-07');
  await open(page, docket);
  await drag(page, 'HARB-1 Open', day(page, '14 Jan 2027'));
  await expect(day(page, '14 Jan 2027').getByRole('listitem')).toContainText(['HARB-1 Open']);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(day(page, '6 Jan 2027').getByRole('listitem')).toContainText(['HARB-1 Open']);
  await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0);
  await drag(page, 'Pier', day(page, '22 Jan 2027'));
  await expect(day(page, '22 Jan 2027').getByRole('listitem')).toContainText(['Pier']);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(day(page, '7 Jan 2027').getByRole('listitem')).toContainText(['Pier']);
});
