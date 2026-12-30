// Slice 16, part C: the roadmap (R-039, R-034, R-044, AC-039, AC-034).
import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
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
    await owner.project('Buoy', 'BUOY');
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
test.use({ timezoneId: 'America/Los_Angeles', viewport: { width: 1600, height: 800 } });

async function open(page: Page, docket: Docket, path = '/plan'): Promise<void> {
  await page.goto(`${docket.origin}/login`);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
  await page.goto(docket.origin + path);
}

async function save(
  agent: Agent,
  project: string,
  name: string,
  more: Record<string, unknown>,
): Promise<number> {
  const saved = await agent.use('save_milestone', { project, name, ...more });
  expect(saved.ok, JSON.stringify(saved.data)).toBe(true);
  return (saved.data as unknown as { milestone: number }).milestone;
}

const roadmap = (page: Page): Locator => page.getByRole('region', { name: 'Roadmap' });
const row = (page: Page, project: string): Locator =>
  page.getByRole('region', { name: project, exact: true });
type Part = 'Time line' | 'Now' | 'Next' | 'Later';
const part = (page: Page, project: string, name: Part): Locator =>
  row(page, project).getByRole('list', { name, exact: true });
const card = (page: Page, name: string): Locator =>
  roadmap(page)
    .getByRole('listitem')
    .filter({ has: page.getByRole('link', { name, exact: true }) });
const tick = (page: Page, day: string): Locator => roadmap(page).locator(`[data-tick="${day}"]`);
const announced = (page: Page, text: string): Locator =>
  page.getByRole('status').filter({ hasText: text });

async function left(locator: Locator): Promise<number> {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  return box?.x ?? 0;
}

/** The card starts in the part of the time line between the two ticks. */
async function expectBetween(page: Page, name: string, from: string, to: string): Promise<void> {
  await expect(tick(page, from)).toBeAttached();
  await expect(tick(page, to)).toBeAttached();
  const x = await left(card(page, name));
  expect(x).toBeGreaterThanOrEqual((await left(tick(page, from))) - 1);
  expect(x).toBeLessThan(await left(tick(page, to)));
}

/** The place of a day of March 2027 on the time line of the month scale. */
async function marchDay(page: Page, day: number): Promise<number> {
  const start = await left(tick(page, '2027-03-01'));
  const width = (await left(tick(page, '2027-04-01'))) - start;
  return start + ((day - 0.5) * width) / 31;
}

/** Holds a card and moves it to a place. The caller releases it. */
async function hold(page: Page, name: string, to: { x: number; y: number }): Promise<void> {
  const from = card(page, name);
  await from.scrollIntoViewIfNeeded();
  const box = await from.boundingBox();
  const start = { x: (box?.x ?? 0) + 10, y: (box?.y ?? 0) + 8 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 12, start.y + 12, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.move(to.x, to.y);
}

async function drag(page: Page, name: string, to: { x: number; y: number }): Promise<void> {
  await hold(page, name, to);
  await page.mouse.up();
}

/** A place on an empty part of a list. */
async function middle(locator: Locator): Promise<{ x: number; y: number }> {
  const box = await locator.boundingBox();
  return { x: (box?.x ?? 0) + 20, y: (box?.y ?? 0) + (box?.height ?? 0) - 6 };
}

test('AC-039: milestones of three projects are in their places on both scales', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  await owner.project('Mole', 'MOLE');
  const pier = await save(agent, 'HARB', 'Pier', { target: '2027-02-15' });
  await save(agent, 'HARB', 'Quay', { horizon: 'later' });
  await save(agent, 'ANCH', 'Chain', { target: '2027-05-20', state: 'reached' });
  await save(agent, 'ANCH', 'Rope', { horizon: 'now' });
  await save(agent, 'BUOY', 'Lamp', { horizon: 'next' });
  await open(page, docket, '/board');
  await page.getByRole('navigation').getByRole('link', { name: 'Plan' }).click();
  await expect(page).toHaveURL(`${docket.origin}/plan`);
  await expect(page.getByRole('heading', { name: 'Pier, in 42 days', level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: 'No milestone' }).getByRole('link')).toHaveText([
    'Mole',
  ]);
  await expect(roadmap(page).locator('.road').getByRole('heading', { level: 2 })).toHaveText([
    'Harbor',
    'Anchor',
    'Buoy',
  ]);
  await expect(part(page, 'Harbor', 'Time line').getByRole('listitem')).toHaveCount(1);
  await expect(part(page, 'Harbor', 'Later').getByRole('listitem')).toContainText(['Quay']);
  await expect(part(page, 'Anchor', 'Now').getByRole('listitem')).toContainText(['Rope']);
  await expect(part(page, 'Buoy', 'Next').getByRole('listitem')).toContainText(['Lamp']);
  for (const text of ['Pier', '15 Feb 2027']) {
    await expect(card(page, 'Pier')).toContainText(text);
  }
  await expect(card(page, 'Chain')).toContainText('Reached');
  await expect(roadmap(page).locator('[data-today="2027-01-04"]')).toHaveText('Today');
  await expectBetween(page, 'Pier', '2027-02-01', '2027-03-01');
  await expectBetween(page, 'Chain', '2027-05-01', '2027-06-01');
  await expect(page.getByRole('link', { name: 'Months', exact: true })).toHaveAttribute(
    'aria-current',
    'true',
  );

  await page.getByRole('link', { name: 'Quarters', exact: true }).click();
  await expect(page).toHaveURL(`${docket.origin}/plan?scale=quarter`);
  await page.reload();
  await expect(page.getByRole('link', { name: 'Quarters', exact: true })).toHaveAttribute(
    'aria-current',
    'true',
  );
  await expect(tick(page, '2027-02-01')).toHaveCount(0);
  await expectBetween(page, 'Pier', '2027-01-01', '2027-04-01');
  await expectBetween(page, 'Chain', '2027-04-01', '2027-07-01');

  await card(page, 'Pier').getByRole('link', { name: 'Pier' }).click();
  await expect(page).toHaveURL(`${docket.origin}/projects/HARB#milestone-${pier}`);
});

test('AC-039: a drag to another month says the date and survives a reload', async ({
  page,
  docket,
  agent,
}) => {
  await save(agent, 'HARB', 'Pier', { target: '2027-02-15' });
  await open(page, docket);
  const box = await part(page, 'Harbor', 'Time line').boundingBox();
  await hold(page, 'Pier', { x: await marchDay(page, 10), y: (box?.y ?? 0) + 10 });
  await expect(card(page, 'Pier').getByRole('status', { name: 'New date' })).toHaveText(
    '10 Mar 2027',
  );
  // The milestone itself is at the pointer.
  await expectBetween(page, 'Pier', '2027-03-01', '2027-04-01');
  await page.mouse.up();
  await expect(card(page, 'Pier')).toContainText('10 Mar 2027');
  await expect(announced(page, 'Pier moved to 10 Mar 2027')).toBeAttached();
  await expect(page.getByRole('status', { name: 'New date' })).toHaveCount(0);
  await page.reload();
  await expect(card(page, 'Pier')).toContainText('10 Mar 2027');
  await expectBetween(page, 'Pier', '2027-03-01', '2027-04-01');
});

test('AC-039: drags between the groups and the time line survive a reload', async ({
  page,
  docket,
  agent,
}) => {
  await save(agent, 'HARB', 'Quay', { horizon: 'later' });
  await open(page, docket);
  await drag(page, 'Quay', await middle(part(page, 'Harbor', 'Now')));
  await expect(part(page, 'Harbor', 'Now').getByRole('listitem')).toContainText(['Quay']);
  await expect(announced(page, 'Quay moved to Now')).toBeAttached();
  await page.reload();
  await expect(part(page, 'Harbor', 'Now').getByRole('listitem')).toContainText(['Quay']);
  await expect(part(page, 'Harbor', 'Later').getByRole('listitem')).toHaveCount(0);

  const line = await part(page, 'Harbor', 'Time line').boundingBox();
  await drag(page, 'Quay', { x: await marchDay(page, 1), y: (line?.y ?? 0) + 10 });
  await expect(card(page, 'Quay')).toContainText('1 Mar 2027');
  await page.reload();
  await expect(part(page, 'Harbor', 'Time line').getByRole('listitem')).toContainText(['Quay']);

  await drag(page, 'Quay', await middle(part(page, 'Harbor', 'Next')));
  await expect(part(page, 'Harbor', 'Next').getByRole('listitem')).toContainText(['Quay']);
  await page.reload();
  await expect(part(page, 'Harbor', 'Next').getByRole('listitem')).toContainText(['Quay']);
});

test('AC-039: the keyboard moves a milestone, and the move survives a reload', async ({
  page,
  docket,
  agent,
}) => {
  await save(agent, 'HARB', 'Pier', { target: '2027-02-15' });
  await save(agent, 'HARB', 'Quay', { horizon: 'later' });
  await open(page, docket);
  const move = page.getByRole('button', { name: 'Move Pier' });
  await move.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Move Pier' });
  await expect(dialog.getByLabel('Target date')).toHaveValue('2027-02-15');
  await dialog.getByLabel('Target date').fill('2027-04-02');
  await dialog.getByLabel('Target date').press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(card(page, 'Pier')).toContainText('2 Apr 2027');
  await expect(move).toBeFocused();

  await page.getByRole('button', { name: 'Move Quay' }).focus();
  await page.keyboard.press('Enter');
  const other = page.getByRole('dialog', { name: 'Move Quay' });
  await other.getByLabel('When').focus();
  await page.keyboard.press('n');
  await expect(other.getByLabel('When')).toHaveValue('now');
  await other.getByRole('button', { name: 'Save' }).focus();
  await page.keyboard.press('Enter');
  await expect(part(page, 'Harbor', 'Now').getByRole('listitem')).toContainText(['Quay']);
  await expect(page.getByRole('button', { name: 'Move Quay' })).toBeFocused();
  await page.reload();
  await expect(part(page, 'Harbor', 'Now').getByRole('listitem')).toContainText(['Quay']);
  await expect(card(page, 'Pier')).toContainText('2 Apr 2027');
});

test('AC-039: a phone moves a milestone with taps', async ({ browser, docket, agent }) => {
  await save(agent, 'HARB', 'Quay', { horizon: 'later' });
  const context = await browser.newContext({
    viewport: { width: 390, height: 800 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  await open(page, docket, '/');
  const nav = page.getByRole('navigation');
  await nav.getByRole('link', { name: 'More' }).tap();
  await page.getByRole('main').getByRole('link', { name: 'Plan' }).tap();
  await page.getByRole('button', { name: 'Move Quay' }).tap();
  const dialog = page.getByRole('dialog', { name: 'Move Quay' });
  await dialog.getByLabel('When').selectOption({ label: 'Now' });
  await dialog.getByRole('button', { name: 'Save' }).tap();
  await expect(part(page, 'Harbor', 'Now').getByRole('listitem')).toContainText(['Quay']);
  await page.getByRole('button', { name: 'Move Quay' }).tap();
  await dialog.getByLabel('When').selectOption({ label: 'Target date' });
  await dialog.getByLabel('Target date').fill('2027-03-31');
  await dialog.getByRole('button', { name: 'Save' }).tap();
  await expect(part(page, 'Harbor', 'Time line').getByRole('listitem')).toContainText(['Quay']);
  await page.reload();
  await expect(card(page, 'Quay')).toContainText('31 Mar 2027');
  await context.close();
});

test('a refused move puts the milestone back and says why', async ({ page, docket, agent }) => {
  await save(agent, 'HARB', 'Quay', { horizon: 'later' });
  await open(page, docket);
  await page.route('**/api/projects/HARB/milestones/*', async (route) => {
    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'conflict', message: 'The tide is out.' } }),
    });
  });
  await drag(page, 'Quay', await middle(part(page, 'Harbor', 'Now')));
  await expect(page.getByRole('alert')).toContainText('The tide is out.');
  await expect(part(page, 'Harbor', 'Later').getByRole('listitem')).toContainText(['Quay']);
  await expect(part(page, 'Harbor', 'Now').getByRole('listitem')).toHaveCount(0);

  await page.getByRole('button', { name: 'Move Quay' }).click();
  const dialog = page.getByRole('dialog', { name: 'Move Quay' });
  await dialog.getByLabel('When').selectOption({ label: 'Next' });
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByRole('alert')).toContainText('The tide is out.');
});

test('a drag to the row of another project changes nothing', async ({ page, docket, agent }) => {
  await save(agent, 'HARB', 'Quay', { horizon: 'later' });
  await save(agent, 'ANCH', 'Rope', { horizon: 'now' });
  await open(page, docket);
  const changes: string[] = [];
  page.on('request', (request) => {
    if (request.method() !== 'GET') {
      changes.push(request.url());
    }
  });
  await drag(page, 'Quay', await middle(part(page, 'Anchor', 'Next')));
  await expect(part(page, 'Harbor', 'Later').getByRole('listitem')).toContainText(['Quay']);
  await expect(part(page, 'Anchor', 'Next').getByRole('listitem')).toHaveCount(0);
  expect(changes).toEqual([]);
});

test('a change of an agent appears, and an empty roadmap says so', async ({
  page,
  docket,
  agent,
}) => {
  await open(page, docket);
  await expect(page.getByRole('heading', { name: 'No milestones yet' })).toBeVisible();
  const number = await save(agent, 'HARB', 'Pier', { target: '2027-02-15' });
  await expect(card(page, 'Pier')).toContainText('15 Feb 2027');
  await agent.use('save_milestone', { milestone: number, target: '2027-05-03' });
  await expect(card(page, 'Pier')).toContainText('3 May 2027');
  await expectBetween(page, 'Pier', '2027-05-01', '2027-06-01');
  await agent.use('save_milestone', { milestone: number, horizon: 'next' });
  await expect(part(page, 'Harbor', 'Next').getByRole('listitem')).toContainText(['Pier']);
});

test('an error of the server is shown', async ({ page, docket, owner }) => {
  await owner.task('HARB', 'A task');
  await page.route('**/api/roadmap', async (route) => {
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'failed', message: 'Docket has an internal error.' } }),
    });
  });
  await open(page, docket);
  await expect(page.getByRole('alert')).toContainText('Docket has an internal error.');
});

/** The cards of a list that lie over each other. */
async function overlaps(list: Locator): Promise<number> {
  return list.getByRole('listitem').evaluateAll((items) => {
    const boxes = items.map((item) => item.getBoundingClientRect());
    return boxes.flatMap((one, index) =>
      boxes
        .slice(index + 1)
        .filter(
          (other) =>
            one.left < other.right - 1 &&
            other.left < one.right - 1 &&
            one.top < other.bottom - 1 &&
            other.top < one.bottom - 1,
        ),
    ).length;
  });
}

test('milestones close to each other do not hide each other', async ({ page, docket, agent }) => {
  await save(agent, 'HARB', 'x'.repeat(100), { target: '2027-03-10' });
  for (const [name, target] of [
    ['Same day', '2027-03-10'],
    ['Next day', '2027-03-11'],
    ['Next week', '2027-03-18'],
    ['Next month', '2027-04-18'],
  ] as const) {
    await save(agent, 'HARB', name, { target });
  }
  await open(page, docket);
  const line = part(page, 'Harbor', 'Time line');
  await expect(line.getByRole('listitem')).toHaveCount(5);
  expect(await overlaps(line)).toBe(0);
  await page.getByRole('link', { name: 'Quarters', exact: true }).click();
  await expect(tick(page, '2027-02-01')).toHaveCount(0);
  expect(await overlaps(line)).toBe(0);
});

test('200 milestones are all there, and none hides another', async ({ page, docket, agent }) => {
  for (let index = 0; index < 200; index++) {
    await save(agent, 'HARB', `Mark ${index}`, {
      target: index % 3 === 0 ? '2027-04-01' : `2027-0${(index % 8) + 1}-15`,
    });
  }
  await open(page, docket);
  const line = part(page, 'Harbor', 'Time line');
  await expect(line.getByRole('listitem')).toHaveCount(200);
  expect(await overlaps(line)).toBe(0);
});

test('targets far in the past and in the future are reached by scrolling', async ({
  page,
  docket,
  agent,
}) => {
  await save(agent, 'HARB', 'Old', { target: '1999-05-05' });
  await save(agent, 'HARB', 'Far', { target: '2099-12-30' });
  await open(page, docket);
  // It opens at today, and draws only the ticks near the part that is in view.
  await expect(tick(page, '2027-02-01')).toBeInViewport();
  expect(await roadmap(page).locator('[data-tick]').count()).toBeLessThan(100);
  for (const [name, from, to] of [
    ['Old', '1999-05-01', '1999-06-01'],
    ['Far', '2099-12-01', '2100-01-01'],
  ] as const) {
    await card(page, name).getByRole('link', { name }).focus();
    await expect(card(page, name)).toBeInViewport();
    await expectBetween(page, name, from, to);
  }
});

test('the change to summer time and the end of February move no date', async ({
  page,
  docket,
  agent,
}) => {
  await save(agent, 'HARB', 'Before', { target: '2027-03-27' });
  await save(agent, 'HARB', 'On', { target: '2027-03-28' });
  await save(agent, 'HARB', 'After', { target: '2027-03-29' });
  await save(agent, 'HARB', 'Leap', { target: '2027-02-28' });
  await open(page, docket);
  const before = await left(card(page, 'Before'));
  const on = await left(card(page, 'On'));
  const day = (await left(card(page, 'After'))) - on;
  expect(day).toBeGreaterThan(1);
  expect(Math.abs(on - before - day)).toBeLessThan(0.6);
  await expect(card(page, 'Leap')).toContainText('28 Feb 2027');
  const line = await part(page, 'Harbor', 'Time line').boundingBox();
  await drag(page, 'Leap', { x: await marchDay(page, 28), y: (line?.y ?? 0) + 10 });
  await expect(card(page, 'Leap')).toContainText('28 Mar 2027');
  await drag(page, 'Leap', { x: await marchDay(page, 31), y: (line?.y ?? 0) + 10 });
  await expect(card(page, 'Leap')).toContainText('31 Mar 2027');
});

test('a year with five digits is refused in the dialog of the roadmap', async ({
  page,
  docket,
  agent,
}) => {
  await save(agent, 'HARB', 'Pier', { target: '2027-02-15' });
  await open(page, docket);
  const sent: string[] = [];
  page.on('request', (request) => {
    if (request.method() !== 'GET') {
      sent.push(request.url());
    }
  });
  await page.getByRole('button', { name: 'Move Pier' }).click();
  const dialog = page.getByRole('dialog', { name: 'Move Pier' });
  const field = dialog.getByLabel('Target date');
  await field.fill('20270-01-15');
  await dialog.getByRole('button', { name: 'Save' }).click();
  expect(await field.evaluate((input) => (input as HTMLInputElement).validity.valid)).toBe(false);
  await expect(dialog).toBeVisible();
  await expect(card(page, 'Pier')).toContainText('15 Feb 2027');
  expect(sent).toEqual([]);
});

test('AC-034: the form saves a view as a roadmap', async ({ page, docket, agent }) => {
  await save(agent, 'HARB', 'Pier', { target: '2027-02-15' });
  await save(agent, 'ANCH', 'Chain', { horizon: 'now' });
  await open(page, docket, '/board');
  await (await openPlaces(page)).getByRole('button', { name: 'New view' }).click();
  const dialog = page.getByRole('dialog', { name: 'New view' });
  await dialog.getByLabel('Name').fill('Harbor plan');
  await dialog.getByLabel('Layout').selectOption({ label: 'Roadmap' });
  await expect(dialog.getByLabel('Group by')).toHaveCount(0);
  await dialog.getByLabel('Scope').selectOption({ label: 'Projects' });
  await dialog.getByRole('checkbox', { name: 'Harbor' }).check();
  await dialog.getByRole('button', { name: 'Create view' }).click();
  await expect(page).toHaveURL(/\/views\/1$/);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Harbor plan' })).toBeVisible();
  await expect(card(page, 'Pier')).toContainText('15 Feb 2027');
  await expect(card(page, 'Chain')).toHaveCount(0);
  await page.getByRole('link', { name: 'Quarters', exact: true }).click();
  await expect(page).toHaveURL(`${docket.origin}/views/1?scale=quarter`);
});

for (const [from, more] of [
  ['the time line', { target: '2027-02-15' }],
  ['a group', { horizon: 'now' }],
] as const) {
  test(`AC-039: a drag from ${from} to the last visible day shows the date`, async ({
    page,
    docket,
    agent,
  }) => {
    await save(agent, 'HARB', 'Pier', more);
    await save(agent, 'HARB', 'Far', { target: '2028-12-01' });
    await open(page, docket);
    const line = await part(page, 'Harbor', 'Time line').boundingBox();
    const groups = await left(part(page, 'Harbor', 'Now'));
    await hold(page, 'Pier', { x: groups - 12, y: (line?.y ?? 0) + 10 });
    const date = page.getByRole('status', { name: 'New date' });
    await expect(date).toBeVisible();
    const box = await date.boundingBox();
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(groups);
    await page.mouse.up();
  });
}

test('a milestone from the time line shows in the group where it would go', async ({
  page,
  docket,
  agent,
}) => {
  await save(agent, 'HARB', 'Pier', { target: '2027-02-15' });
  await open(page, docket);
  const group = part(page, 'Harbor', 'Next');
  await hold(page, 'Pier', await middle(group));
  await expect(group).toHaveAttribute('data-coming', 'Pier');
  await expect(card(page, 'Pier').getByRole('status', { name: 'New group' })).toHaveText('Next');
  await page.mouse.up();
  await expect(group.getByRole('listitem')).toContainText('Pier');
  await expect(group).not.toHaveAttribute('data-coming');
});

test('a name from an agent is text, not markup', async ({ page, docket, agent }) => {
  const hostile = '<img src=x onerror=alert(1)> "quoted" </li>';
  await save(agent, 'HARB', hostile, { target: '2027-02-15' });
  await open(page, docket);
  await expect(card(page, hostile)).toContainText(hostile);
  await expect(roadmap(page).locator('img, script')).toHaveCount(0);
});

for (const [width, scheme] of [
  [360, 'light'],
  [360, 'dark'],
  [1000, 'light'],
  [1280, 'light'],
  [1280, 'dark'],
] as const) {
  test(`the roadmap fits at ${width} px, ${scheme}`, async ({ page, docket, owner, agent }) => {
    await owner.project('z'.repeat(100), 'LONG');
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width, height: 800 });
    await save(agent, 'HARB', 'x'.repeat(100), { target: '2027-02-15' });
    await save(agent, 'HARB', 'y'.repeat(100), { horizon: 'now' });
    await save(agent, 'ANCH', 'Chain', { horizon: 'later', state: 'reached' });
    await open(page, docket);
    await expect(roadmap(page).locator('.goal-card')).toHaveCount(3);
    const overflow = await page.evaluate(() =>
      [...document.querySelectorAll('html, main')].map(
        (element) => element.scrollWidth - element.clientWidth,
      ),
    );
    expect(overflow).toEqual([0, 0]);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    // What is not on the time line needs no sideways scrolling.
    for (const name of ['y'.repeat(100), 'Chain']) {
      const box = await card(page, name).boundingBox();
      expect((box?.x ?? -1) + (box?.width ?? width + 1)).toBeLessThanOrEqual(width);
    }
    if (width < 400) {
      const controls = [
        ...(await page.getByRole('main').getByRole('button').all()),
        ...(await page.getByRole('main').getByRole('link').all()),
      ];
      for (const control of controls) {
        expect((await control.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      }
    }
  });
}

test('a short time line reaches the groups, and takes a drop at its end', async ({
  page,
  docket,
  agent,
}) => {
  await page.setViewportSize({ width: 1920, height: 800 });
  await save(agent, 'HARB', 'Pier', { target: '2027-02-15' });
  await open(page, docket, '/plan?scale=quarter');
  const line = part(page, 'Harbor', 'Time line');
  await expect(line).toBeVisible();
  const box = await line.boundingBox();
  const end = await left(part(page, 'Harbor', 'Now'));
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeGreaterThanOrEqual(end - 1);
  // The server has no day there, and the drop still sets the one under the pointer.
  await drag(page, 'Pier', { x: end - 30, y: (box?.y ?? 0) + 10 });
  await expect(card(page, 'Pier')).toContainText('2028');
});

test('a change of an agent counts after a move of the owner', async ({ page, docket, agent }) => {
  const number = await save(agent, 'HARB', 'Quay', { horizon: 'later' });
  await open(page, docket);
  await drag(page, 'Quay', await middle(part(page, 'Harbor', 'Now')));
  await expect(announced(page, 'Quay moved to Now')).toBeAttached();
  await agent.use('save_milestone', { milestone: number, horizon: 'next' });
  await expect(part(page, 'Harbor', 'Next').getByRole('listitem')).toContainText(['Quay']);
});

const CHANGE = '**/api/projects/HARB/milestones/*';

test('an agent that moves a milestone back at once counts', async ({ page, docket, agent }) => {
  const number = await save(agent, 'HARB', 'Quay', { horizon: 'later' });
  await open(page, docket);
  await page.route(CHANGE, async (route) => {
    const response = await route.fetch();
    await agent.use('save_milestone', { milestone: number, horizon: 'later' });
    await route.fulfill({ response });
  });
  await drag(page, 'Quay', await middle(part(page, 'Harbor', 'Now')));
  await expect(announced(page, 'Quay moved to Now')).toBeAttached();
  await expect(part(page, 'Harbor', 'Later').getByRole('listitem')).toContainText(['Quay']);
});

test('the server gets the moves of one milestone in their order', async ({
  page,
  docket,
  agent,
}) => {
  const number = await save(agent, 'HARB', 'Quay', { horizon: 'later' });
  await open(page, docket);
  const first = Promise.withResolvers<undefined>();
  const loads = Promise.withResolvers<undefined>();
  const sent: unknown[] = [];
  const done: unknown[] = [];
  await page.route(CHANGE, async (route) => {
    const change: unknown = route.request().postDataJSON();
    sent.push(change);
    if (sent.length === 1) {
      await first.promise;
    }
    const response = await route.fetch();
    done.push(change);
    await route.fulfill({ response });
  });
  await expect(card(page, 'Quay')).toBeVisible();
  // No answer of the server comes between the moves.
  await page.route('**/api/roadmap', async (route) => {
    await loads.promise;
    await route.continue();
  });
  await drag(page, 'Quay', await middle(part(page, 'Harbor', 'Now')));
  await expect(part(page, 'Harbor', 'Now').getByRole('listitem')).toContainText(['Quay']);
  await drag(page, 'Quay', await middle(part(page, 'Harbor', 'Later')));
  await expect(part(page, 'Harbor', 'Later').getByRole('listitem')).toContainText(['Quay']);
  first.resolve(undefined);
  await expect.poll(() => done).toEqual([{ horizon: 'now' }, { horizon: 'later' }]);
  loads.resolve(undefined);
  await expect(announced(page, 'Quay moved to Later')).toBeAttached();
  await agent.use('save_milestone', { milestone: number, name: 'Long quay' });
  await expect(part(page, 'Harbor', 'Later').getByRole('listitem')).toContainText(['Long quay']);
  await expect(part(page, 'Harbor', 'Now').getByRole('listitem')).toHaveCount(0);
  await expect(announced(page, 'Quay moved to Later')).toBeAttached();
});

test('a refusal of a move that a later one replaced stays silent', async ({
  page,
  docket,
  agent,
}) => {
  const number = await save(agent, 'HARB', 'Quay', { horizon: 'later' });
  await open(page, docket);
  await expect(card(page, 'Quay')).toBeVisible();
  const first = Promise.withResolvers<undefined>();
  const sent: unknown[] = [];
  await page.route(CHANGE, async (route) => {
    sent.push(route.request().postDataJSON());
    if (sent.length > 1) {
      await route.continue();
      return;
    }
    await first.promise;
    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'conflict', message: 'The first move is refused.' } }),
    });
  });
  await drag(page, 'Quay', await middle(part(page, 'Harbor', 'Now')));
  await expect(part(page, 'Harbor', 'Now').getByRole('listitem')).toContainText(['Quay']);
  await drag(page, 'Quay', await middle(part(page, 'Harbor', 'Next')));
  const refused = page.waitForResponse((response) => response.status() === 409);
  first.resolve(undefined);
  await (await refused).finished();
  await expect(announced(page, 'Quay moved to Next')).toBeAttached();
  expect(sent).toEqual([{ horizon: 'now' }, { horizon: 'next' }]);
  // The page has handled the refusal when it shows a later change.
  await agent.use('save_milestone', { milestone: number, name: 'Long quay' });
  await expect(part(page, 'Harbor', 'Next').getByRole('listitem')).toContainText(['Long quay']);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(announced(page, 'Quay moved to Next')).toBeAttached();
});

test('the old address of the roadmap leads to the plan, with its scale', async ({
  page,
  docket,
}) => {
  await open(page, docket, '/roadmap?scale=quarter');
  await expect(page).toHaveURL(`${docket.origin}/plan?scale=quarter`);
  await expect(page.getByRole('link', { name: 'Quarters' })).toHaveAttribute(
    'aria-current',
    'true',
  );
});

test('the owner adds a milestone on the plan', async ({ page, docket, owner }) => {
  await owner.task('ANCH', 'Oil the chain');
  await open(page, docket);
  await page.getByRole('main').getByRole('button', { name: 'New milestone' }).click();
  const dialog = page.getByRole('dialog', { name: 'New milestone' });
  // The project that was used last.
  await expect(dialog.getByLabel('Project')).toHaveValue('ANCH');
  await dialog.getByLabel('Project').selectOption({ label: 'Buoy' });
  await dialog.getByLabel('Name').fill('Lamp');
  await dialog.getByLabel('Target date').fill('2027-02-10');
  await dialog.getByRole('button', { name: 'Add milestone' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(part(page, 'Buoy', 'Time line').getByRole('listitem')).toContainText(['Lamp']);
});

test('what has no date is in one column, as Now, Next and Later', async ({
  page,
  docket,
  agent,
}) => {
  await save(agent, 'HARB', 'Quay', { horizon: 'later' });
  await save(agent, 'HARB', 'Slip', { horizon: 'next' });
  await save(agent, 'HARB', 'Rope', { horizon: 'now' });
  await open(page, docket);
  await expect(roadmap(page).getByText('Without a date', { exact: true })).toBeVisible();
  const places: { x: number; y: number }[] = [];
  for (const [name, own] of [
    ['Now', 'Rope'],
    ['Next', 'Slip'],
    ['Later', 'Quay'],
  ] as const) {
    await expect(part(page, 'Harbor', name).getByRole('listitem')).toContainText([own]);
    await expect(card(page, own)).toContainText(name);
    places.push((await card(page, own).boundingBox()) ?? { x: 0, y: 0 });
  }
  const [now, next, later] = places;
  expect(next?.x).toBe(now?.x);
  expect(later?.x).toBe(now?.x);
  expect(next?.y).toBeGreaterThan(now?.y ?? 0);
  expect(later?.y).toBeGreaterThan(next?.y ?? 0);
});

test('without room for the time line, the milestones are a list', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  await page.setViewportSize({ width: 1000, height: 800 });
  const pier = await save(agent, 'HARB', 'Pier', { target: '2027-02-15' });
  const task = await owner.task('HARB', 'Drive the piles');
  await owner.send('PATCH', `/api/tasks/${task}`, { changes: { milestone: pier } });
  await save(agent, 'HARB', 'Mole', { target: '2027-02-20' });
  await save(agent, 'HARB', 'Slip', { target: '2027-03-01' });
  await save(agent, 'HARB', 'Quay', { horizon: 'later' });
  await open(page, docket);
  // The scale belongs to the time line.
  await expect(page.getByRole('group', { name: 'Scale' })).toHaveCount(0);
  const cards = row(page, 'Harbor').getByRole('listitem');
  await expect(cards).toHaveText([
    /Pier15 Feb 20270 of 1 done/,
    /Mole20 Feb 2027/,
    /Slip1 Mar 2027/,
    /QuayLater/,
  ]);
  await page.getByRole('button', { name: 'Move Quay' }).click();
  const dialog = page.getByRole('dialog', { name: 'Move Quay' });
  await dialog.getByLabel('When').selectOption({ label: 'Now' });
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(cards.last()).toContainText('Now');
  await expect(page.getByRole('button', { name: 'Move Quay' })).toBeFocused();
  // The time line comes back with the room, and opens at today.
  await page.setViewportSize({ width: 1600, height: 800 });
  await expect(roadmap(page).locator('[data-today]')).toBeInViewport();
});

test('the focus on a group leaves the time line in its place', async ({ page, docket, agent }) => {
  await save(agent, 'HARB', 'Pier', { target: '2027-02-15' });
  await save(agent, 'HARB', 'Quay', { horizon: 'later' });
  await open(page, docket);
  await expect(card(page, 'Pier')).toBeVisible();
  const before = await left(card(page, 'Pier'));
  await page.getByRole('button', { name: 'Move Quay' }).focus();
  await card(page, 'Quay').scrollIntoViewIfNeeded();
  expect(await left(card(page, 'Pier'))).toBe(before);
});

test('what has the focus is not under the axis', async ({ page, docket, owner, agent }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  for (const [index, key] of ['GATE', 'KEEL', 'MAST', 'OARS'].entries()) {
    await owner.project(`Shed ${index}`, key);
  }
  for (const key of ['HARB', 'ANCH', 'BUOY', 'GATE', 'KEEL', 'MAST', 'OARS']) {
    await save(agent, key, `Now ${key}`, { horizon: 'now' });
    await save(agent, key, `Day ${key}`, { target: '2027-01-15' });
  }
  await open(page, docket);
  await page.getByRole('button', { name: 'Move Now OARS' }).focus();
  for (let count = 0; count < 30; count++) {
    const isSeen = await page.evaluate(() => {
      const element = document.activeElement;
      const box = element?.getBoundingClientRect();
      if (element === null || box === undefined || element.closest('.road') === null) {
        return null;
      }
      const at = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return at !== null && element.contains(at);
    });
    expect(isSeen).not.toBe(false);
    await page.keyboard.press('Shift+Tab');
  }
});

test('a drag works on a small desktop too', async ({ page, docket, agent }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await save(agent, 'HARB', 'Quay', { horizon: 'later' });
  await open(page, docket);
  const line = await part(page, 'Harbor', 'Time line').boundingBox();
  const feb = await left(tick(page, '2027-02-01'));
  await drag(page, 'Quay', { x: feb + 12, y: (line?.y ?? 0) + 10 });
  await expect(card(page, 'Quay')).toContainText('3 Feb 2027');
  await drag(page, 'Quay', await middle(part(page, 'Harbor', 'Next')));
  await page.reload();
  await expect(part(page, 'Harbor', 'Next').getByRole('listitem')).toContainText(['Quay']);
});

test('AC-084: the headline names what comes next, or what is late', async ({
  page,
  docket,
  agent,
}) => {
  await open(page, docket);
  const headline = page.getByRole('main').getByRole('heading', { level: 1 });
  await expect(headline).toHaveText('No milestones yet');
  for (const [name, more, text] of [
    ['Quay', { horizon: 'later' }, 'No open milestone has a date'],
    ['Pier', { target: '2027-01-21' }, 'Pier, in 17 days'],
    ['Slip', { target: '2027-01-21' }, 'Pier and Slip, in 17 days'],
    ['Mole', { target: '2027-01-21' }, '3 milestones, in 17 days'],
    ['Rope', { target: '2027-01-05' }, 'Rope, in 1 day'],
    ['Lamp', { target: '2027-01-04' }, 'Lamp, today'],
    ['Chain', { target: '2027-01-01' }, 'Chain is 3 days late'],
    ['Buoy', { target: '2027-01-01' }, 'Chain and Buoy are 3 days late'],
  ] as const) {
    await save(agent, 'HARB', name, more);
    await expect(headline).toHaveText(text);
  }
});

// The styles of the board are loaded on a view, and after a board was open.
for (const from of ['view', 'board'] as const) {
  test(`on a phone, each move button is on its card, coming from a ${from}`, async ({
    browser,
    docket,
    owner,
    agent,
  }) => {
    await save(agent, 'HARB', 'Pier', { target: '2027-02-15' });
    await save(agent, 'HARB', 'Quay', { horizon: 'later' });
    await owner.post('/api/views', { name: 'Goals', scope: 'all', layout: 'roadmap' });
    const context = await browser.newContext({
      viewport: { width: 360, height: 800 },
      hasTouch: true,
      isMobile: true,
    });
    const page = await context.newPage();
    if (from === 'view') {
      await open(page, docket, '/views/1');
    } else {
      await open(page, docket, '/board');
      await expect(page.getByRole('region', { name: 'Ready', exact: true })).toBeVisible();
      await page.getByRole('navigation').getByRole('link', { name: 'More' }).tap();
      await page.getByRole('main').getByRole('link', { name: 'Plan' }).tap();
    }
    for (const name of ['Pier', 'Quay']) {
      const own = await card(page, name).boundingBox();
      const move = await page.getByRole('button', { name: `Move ${name}` }).boundingBox();
      expect(move?.x).toBeGreaterThanOrEqual(own?.x ?? 0);
      expect(move?.y).toBeGreaterThanOrEqual(own?.y ?? 0);
      expect((move?.x ?? 0) + (move?.width ?? 0)).toBeLessThanOrEqual(
        (own?.x ?? 0) + (own?.width ?? 0),
      );
      expect((move?.y ?? 0) + (move?.height ?? 0)).toBeLessThanOrEqual(
        (own?.y ?? 0) + (own?.height ?? 0),
      );
    }
    const overflow = await page.evaluate(() =>
      [...document.querySelectorAll('html, main')].map(
        (element) => element.scrollWidth - element.clientWidth,
      ),
    );
    expect(overflow).toEqual([0, 0]);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    const controls = [
      ...(await page.getByRole('main').getByRole('button').all()),
      ...(await page.getByRole('main').getByRole('link').all()),
    ];
    for (const control of controls) {
      expect((await control.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    }
    await page.getByRole('button', { name: 'Move Quay' }).tap();
    const dialog = page.getByRole('dialog', { name: 'Move Quay' });
    await dialog.getByLabel('When').selectOption({ label: 'Now' });
    await dialog.getByRole('button', { name: 'Save' }).tap();
    await expect(part(page, 'Harbor', 'Now').getByRole('listitem')).toContainText(['Quay']);
    await context.close();
  });
}

test('"Move" does not cover a long name on a phone', async ({ page, docket, agent }) => {
  const name = 'Show the tide times of all of the harbors on the islands for a whole week';
  await save(agent, 'HARB', name, { horizon: 'later' });
  await page.setViewportSize({ width: 360, height: 800 });
  await open(page, docket);
  const move = await page.getByRole('button', { name: /^Move/ }).boundingBox();
  const right = await page.locator('.goal-name').evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return Math.max(...[...range.getClientRects()].map((line) => line.right));
  });
  expect(move).not.toBeNull();
  expect(right).toBeLessThanOrEqual(move?.x ?? 0);
});

test('AC-078: a drag of a milestone to another group has Undo', async ({ page, docket, agent }) => {
  await save(agent, 'HARB', 'Quay', { horizon: 'later' });
  await open(page, docket);
  await drag(page, 'Quay', await middle(part(page, 'Harbor', 'Now')));
  await expect(part(page, 'Harbor', 'Now').getByRole('listitem')).toContainText(['Quay']);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(part(page, 'Harbor', 'Later').getByRole('listitem')).toContainText(['Quay']);
});
