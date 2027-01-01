// The roadmap (SPEC.md, R-039).
import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { Agent, Docket, PASSWORD, type Owner } from '../support/docket.ts';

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
test.use({ timezoneId: 'America/Los_Angeles', viewport: { width: 1280, height: 800 } });

async function open(page: Page, docket: Docket, path = '/roadmap'): Promise<void> {
  await page.goto(`${docket.origin}/login`);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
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

type Part = 'With a date' | 'Now' | 'Next' | 'Later';
const part = (page: Page, name: Part): Locator =>
  name === 'With a date'
    ? page.getByRole('list', { name, exact: true })
    : page.getByRole('region', { name, exact: true });
const card = (page: Page, name: string): Locator =>
  page.locator('.goal-card').filter({ has: page.getByRole('link', { name, exact: true }) });
const names = (page: Page, name: Part): Locator => part(page, name).locator('.goal-name');
const headline = (page: Page): Locator => page.getByRole('heading', { level: 1 });

/** Opens the menu of a card, and selects an entry. */
async function choose(page: Page, name: string, entry: string): Promise<void> {
  await page.getByRole('button', { name: `Move ${name}` }).click();
  await page.getByRole('button', { name: entry, exact: true }).click();
}

/** The next answer to a move. A reload before it would lose the move. */
const saved = async (page: Page): Promise<unknown> =>
  page.waitForResponse(
    (answer) => answer.request().method() === 'PATCH' && answer.url().includes('/milestones/'),
  );

test('AC-039: milestones of three projects are in their places', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const quay = await save(agent, 'HARB', 'Quay', { target: '2027-03-15' });
  await save(agent, 'BUOY', 'Lamp', { target: '2027-02-28' });
  await save(agent, 'ANCH', 'Chain', { horizon: 'now' });
  await save(agent, 'HARB', 'Pier', { horizon: 'now' });
  await save(agent, 'BUOY', 'Bell', { horizon: 'next' });
  await save(agent, 'HARB', 'Mole', { horizon: 'later' });
  await save(agent, 'ANCH', 'Hook', { horizon: 'now', state: 'reached' });
  for (const title of ['Order stone', 'Lay stone', 'Paint the pier']) {
    await owner.task('HARB', title);
  }
  for (const task of ['HARB-1', 'HARB-2']) {
    await agent.use('update_task', { task, changes: { milestone: quay } });
  }
  await owner.post('/api/tasks/HARB-1/state', { to: 'done' });
  await open(page, docket);
  await expect(names(page, 'With a date')).toHaveText(['Lamp', 'Quay']);
  await expect(names(page, 'Now')).toHaveText(['Chain', 'Pier']);
  await expect(names(page, 'Next')).toHaveText(['Bell']);
  await expect(names(page, 'Later')).toHaveText(['Mole']);
  await expect(page.getByText('Hook')).toHaveCount(0);
  await expect(card(page, 'Quay')).toContainText('15 Mar 2027 · Harbor · 1 of 2');
  await expect(card(page, 'Bell')).toContainText('Buoy · No tasks');

  await page.getByRole('link', { name: 'Quay' }).click();
  await expect(page).toHaveURL(`${docket.origin}/projects/HARB?milestone=${quay}`);
  await expect(page.getByRole('link', { name: 'Lay stone' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Paint the pier' })).toHaveCount(0);
});

test('AC-039, AC-078: a drag from Later to Now survives a reload, and has Undo', async ({
  page,
  docket,
  agent,
}) => {
  await save(agent, 'ANCH', 'Chain', { horizon: 'now' });
  await save(agent, 'HARB', 'Quay', { horizon: 'later' });
  await open(page, docket);
  const answer = saved(page);
  await card(page, 'Quay').dragTo(part(page, 'Now'));
  await expect(names(page, 'Now')).toHaveText(['Chain', 'Quay']);
  await expect(headline(page)).toHaveText('2 milestones now');
  await answer;
  await page.reload();
  await expect(names(page, 'Now')).toHaveText(['Chain', 'Quay']);
  await expect(names(page, 'Later')).toHaveCount(0);

  await card(page, 'Quay').dragTo(part(page, 'Next'));
  await expect(names(page, 'Next')).toHaveText(['Quay']);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(names(page, 'Now')).toHaveText(['Chain', 'Quay']);
});

test('a milestone with a date can be dragged into a column', async ({ page, docket, agent }) => {
  await save(agent, 'HARB', 'Quay', { target: '2027-03-15' });
  await open(page, docket);
  await card(page, 'Quay').dragTo(part(page, 'Next'));
  await expect(names(page, 'Next')).toHaveText(['Quay']);
  await expect(part(page, 'With a date')).toHaveCount(0);
});

test('AC-039, AC-078: the keyboard sets a date and a group, which survive a reload', async ({
  page,
  docket,
  agent,
}) => {
  await save(agent, 'HARB', 'Quay', { horizon: 'later' });
  await open(page, docket);
  const button = page.getByRole('button', { name: 'Move Quay' });
  await button.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Move to Now' })).toBeFocused();
  let answer = saved(page);
  await page.keyboard.press('Enter');
  await expect(names(page, 'Now')).toHaveText(['Quay']);
  await expect(page.getByRole('status').filter({ hasText: 'Quay is in Now' })).toBeAttached();
  await expect(button).toBeFocused();
  await answer;
  await page.reload();
  await expect(names(page, 'Now')).toHaveText(['Quay']);

  await button.focus();
  await page.keyboard.press('Enter');
  for (const _ of ['Next', 'Later', 'date']) {
    await page.keyboard.press('Tab');
  }
  await expect(page.getByRole('button', { name: 'Set a date' })).toBeFocused();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Date of Quay' });
  await expect(dialog.getByLabel('Target date')).toBeFocused();
  await dialog.getByLabel('Target date').fill('2027-03-31');
  answer = saved(page);
  await page.keyboard.press('Enter');
  await expect(names(page, 'With a date')).toHaveText(['Quay']);
  await expect(button).toBeFocused();
  await answer;
  await page.reload();
  await expect(card(page, 'Quay')).toContainText('31 Mar 2027');

  // Its Undo brings the date back.
  await button.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(names(page, 'Now')).toHaveText(['Quay']);
  await page.getByRole('button', { name: 'Undo' }).press('Enter');
  await expect(card(page, 'Quay')).toContainText('31 Mar 2027');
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
  await page.getByRole('navigation').getByRole('link', { name: 'More' }).tap();
  await page.getByRole('main').getByRole('link', { name: 'Roadmap' }).tap();
  await page.getByRole('button', { name: 'Move Quay' }).tap();
  await page.getByRole('button', { name: 'Move to Now' }).tap();
  await expect(names(page, 'Now')).toHaveText(['Quay']);
  await page.getByRole('button', { name: 'Move Quay' }).tap();
  await page.getByRole('button', { name: 'Set a date' }).tap();
  const dialog = page.getByRole('dialog', { name: 'Date of Quay' });
  await dialog.getByLabel('Target date').fill('2027-03-31');
  const answer = saved(page);
  await dialog.getByRole('button', { name: 'Save' }).tap();
  await expect(names(page, 'With a date')).toHaveText(['Quay']);
  await answer;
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
  await card(page, 'Quay').dragTo(part(page, 'Now'));
  await expect(page.getByRole('alert')).toHaveText('The tide is out.');
  await expect(names(page, 'Later')).toHaveText(['Quay']);
  await choose(page, 'Quay', 'Set a date');
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Target date').fill('2027-03-31');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByRole('alert')).toContainText('The tide is out.');
});

test('the moves of one milestone reach the server in their order', async ({
  page,
  docket,
  agent,
}) => {
  await save(agent, 'HARB', 'Quay', { horizon: 'later' });
  await open(page, docket);
  const first = Promise.withResolvers<undefined>();
  const sent: unknown[] = [];
  await page.route('**/api/projects/HARB/milestones/*', async (route) => {
    sent.push(route.request().postDataJSON());
    if (sent.length === 1) {
      await first.promise;
    }
    await route.continue();
  });
  await choose(page, 'Quay', 'Move to Now');
  await expect(names(page, 'Now')).toHaveText(['Quay']);
  await choose(page, 'Quay', 'Move to Next');
  await expect(names(page, 'Next')).toHaveText(['Quay']);
  expect(sent).toEqual([{ horizon: 'now' }]);
  const answers = [saved(page)];
  first.resolve(undefined);
  await Promise.all(answers);
  await expect.poll(() => sent).toEqual([{ horizon: 'now' }, { horizon: 'next' }]);
  await expect(names(page, 'Next')).toHaveText(['Quay']);
  await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
  await page.reload();
  await expect(names(page, 'Next')).toHaveText(['Quay']);
});

test('a date waits for the move before it', async ({ page, docket, agent }) => {
  await save(agent, 'HARB', 'Quay', { horizon: 'later' });
  await open(page, docket);
  const first = Promise.withResolvers<undefined>();
  const sent: unknown[] = [];
  await page.route('**/api/projects/HARB/milestones/*', async (route) => {
    sent.push(route.request().postDataJSON());
    if (sent.length === 1) {
      await first.promise;
    }
    await route.continue();
  });
  await choose(page, 'Quay', 'Move to Now');
  await expect(names(page, 'Now')).toHaveText(['Quay']);
  await choose(page, 'Quay', 'Set a date');
  const dialog = page.getByRole('dialog', { name: 'Date of Quay' });
  await dialog.getByLabel('Target date').fill('2027-03-31');
  await dialog.getByRole('button', { name: 'Save' }).click();
  // Without the wait, the second request is on its way by now.
  await page.waitForTimeout(300);
  expect(sent).toEqual([{ horizon: 'now' }]);
  first.resolve(undefined);
  await expect(card(page, 'Quay')).toContainText('31 Mar 2027');
  expect(sent).toEqual([{ horizon: 'now' }, { target: '2027-03-31' }]);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.reload();
  await expect(card(page, 'Quay')).toContainText('31 Mar 2027');
});

test('a change of an agent leaves the date that the owner writes', async ({
  page,
  docket,
  agent,
}) => {
  const number = await save(agent, 'HARB', 'Quay', { horizon: 'later' });
  await open(page, docket);
  await choose(page, 'Quay', 'Set a date');
  const date = page.getByRole('dialog', { name: 'Date of Quay' }).getByLabel('Target date');
  await date.fill('2027-03-31');
  await agent.use('save_milestone', { milestone: number, horizon: 'now' });
  await expect(page.locator('.lanes > section').first()).toContainText('Quay');
  await expect(date).toHaveValue('2027-03-31');
  await agent.use('save_milestone', { milestone: number, state: 'reached' });
  await expect(page.locator('.goal-card')).toHaveCount(0);
  await expect(date).toHaveValue('2027-03-31');
  await agent.use('save_milestone', { milestone: number, state: 'open' });
  await expect(page.locator('.goal-card')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(card(page, 'Quay')).toContainText('31 Mar 2027');
  await expect(page.getByRole('button', { name: 'Move Quay' })).toBeFocused();
});

test('an agent that moves a milestone back at once counts', async ({ page, docket, agent }) => {
  const number = await save(agent, 'HARB', 'Quay', { horizon: 'later' });
  await open(page, docket);
  await page.route('**/api/projects/HARB/milestones/*', async (route) => {
    const response = await route.fetch();
    await agent.use('save_milestone', { milestone: number, horizon: 'later' });
    await route.fulfill({ response });
  });
  const answer = saved(page);
  await card(page, 'Quay').dragTo(part(page, 'Now'));
  await answer;
  await expect(names(page, 'Later')).toHaveText(['Quay']);
  await expect(names(page, 'Now')).toHaveCount(0);
});

test('a change of an agent appears, and the headline says how many are now', async ({
  page,
  docket,
  agent,
}) => {
  await open(page, docket);
  await expect(headline(page)).toHaveText('No milestones yet');
  const number = await save(agent, 'HARB', 'Pier', { target: '2027-02-15' });
  await expect(card(page, 'Pier')).toContainText('15 Feb 2027');
  await expect(headline(page)).toHaveText('No milestones now');
  await agent.use('save_milestone', { milestone: number, horizon: 'now' });
  await expect(names(page, 'Now')).toHaveText(['Pier']);
  await expect(headline(page)).toHaveText('1 milestone now');
  await agent.use('save_milestone', { milestone: number, state: 'reached' });
  await expect(headline(page)).toHaveText('No milestones yet');
});

test('an error of the server is shown', async ({ page, docket, owner }) => {
  await owner.get('/api/roadmap');
  await page.route('**/api/roadmap', async (route) => {
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'internal', message: 'The disk is full.' } }),
    });
  });
  await open(page, docket);
  await expect(page.getByRole('main').getByRole('alert')).toContainText('The disk is full.');
});

test('a date that the calendar does not have is refused in the dialog', async ({
  page,
  docket,
  agent,
}) => {
  await save(agent, 'HARB', 'Quay', { target: '2027-03-15' });
  await open(page, docket);
  await choose(page, 'Quay', 'Change the date');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Target date')).toHaveValue('2027-03-15');
  await dialog.getByLabel('Target date').fill('12027-03-15');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(card(page, 'Quay')).toContainText('15 Mar 2027');
});

test('a name from an agent is text, not markup', async ({ page, docket, agent }) => {
  const hostile = '<img src=x onerror=alert(1)> "quoted" </li>';
  await save(agent, 'HARB', hostile, { target: '2027-02-15' });
  await open(page, docket);
  await expect(names(page, 'With a date')).toHaveText([hostile]);
  await expect(page.getByRole('main').locator('img, script')).toHaveCount(0);
});

for (const [width, scheme] of [
  [360, 'light'],
  [360, 'dark'],
  [820, 'light'],
  [1280, 'light'],
  [1280, 'dark'],
] as const) {
  test(`the roadmap fits at ${width} px, ${scheme}`, async ({ page, docket, owner, agent }) => {
    await owner.project('z'.repeat(100), 'LONG');
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width, height: 800 });
    await save(agent, 'HARB', 'x'.repeat(100), { target: '2027-02-15' });
    await save(agent, 'LONG', 'y'.repeat(100), { horizon: 'now' });
    for (const month of ['03', '04', '05', '06', '07']) {
      await save(agent, 'ANCH', `Chain ${month}`, { target: `2027-${month}-01` });
    }
    await save(agent, 'BUOY', 'Last', { horizon: 'later' });
    await open(page, docket);
    await expect(page.locator('.goal-card')).toHaveCount(8);
    const overflow = async (): Promise<number[]> =>
      page.evaluate(() =>
        [...document.querySelectorAll('html, main')].map(
          (element) => element.scrollWidth - element.clientWidth,
        ),
      );
    expect(await overflow()).toEqual([0, 0]);
    // A menu at the right edge stays in the page.
    await page.getByRole('button', { name: 'Move Last' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Move to Now' })).toBeVisible();
    expect(await overflow()).toEqual([0, 0]);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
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

test('the addresses of before lead to the roadmap and to the Plan', async ({ page, docket }) => {
  await open(page, docket);
  for (const [from, to] of [
    ['/plan?scale=quarter', '/roadmap'],
    ['/plan/calendar?date=2027-02-15', '/roadmap'],
    ['/calendar', '/roadmap'],
    ['/time?from=2027-01-04&to=2027-01-10', '/'],
  ] as const) {
    await page.goto(docket.origin + from);
    await expect(page).toHaveURL(docket.origin + to);
  }
});

test('the owner adds a milestone on the roadmap', async ({ page, docket, owner }) => {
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
  await expect(card(page, 'Lamp')).toContainText('10 Feb 2027 · Buoy');
});

test('AC-008: a task completed at 23:30 UTC on 1 July has 2 July on its page', async ({
  page,
  docket,
  owner,
}) => {
  const id = await owner.task('HARB', 'Late');
  docket.advance((Date.parse('2027-07-01T23:30:00Z') - docket.now.getTime()) / 60_000);
  await (await docket.login()).post(`/api/tasks/${id}/state`, { to: 'done' });
  await open(page, docket, `/tasks/${id}`);
  const moments = page.locator(`main time[datetime^="2027-07-01T23:30"]`);
  await expect(moments.first()).toContainText('2 Jul');
  expect((await moments.allTextContents()).filter((text) => text.includes('1 Jul'))).toEqual([]);
});
