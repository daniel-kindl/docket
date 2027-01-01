// Slice 46: the page of a project by state, the mark "You" and "Copy for T3" (SPEC.md, R-035, R-089).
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

const rows = (page: Page, list: string): Locator =>
  page.getByRole('list', { name: list, exact: true }).getByRole('listitem');
const part = (page: Page, name: string): Locator => page.getByRole('region', { name, exact: true });
const titles = (page: Page, list: string): Locator => rows(page, list).getByRole('link');

/** Two milestones and a task of each kind. */
async function prepare(docket: Docket, owner: Owner, agent: Agent): Promise<void> {
  await owner.project('Harbor', 'HARB');
  const add = async (name: string, when: object): Promise<number> => {
    const { data } = await agent.use('save_milestone', { project: 'HARB', name, ...when });
    return (data as unknown as { milestone: number }).milestone;
  };
  const pier = await add('First crossing', { horizon: 'now' });
  const lamp = await add('Night trips', { target: '2027-03-31' });
  const tasks = [
    { title: 'Read the sensor', milestone: pier, state: 'doing' },
    { title: 'Paint the pier', milestone: pier, state: 'next', priority: 'high' },
    { title: 'Test the ramp', state: 'next', for_owner: true },
    { title: 'Count the boats', state: 'next' },
    { title: 'Light the lamp', milestone: lamp, state: 'later' },
    { title: 'Write the sign', milestone: pier, state: 'later' },
    { title: 'Ask the harbor office', state: 'later' },
    { title: 'Draw the map', milestone: pier, state: 'done' },
  ];
  for (const [index, { state, ...task }] of tasks.entries()) {
    await agent.use('create_tasks', { tasks: [{ project: 'HARB', ...task }] });
    const id = `HARB-${index + 1}`;
    if (state === 'doing') {
      await agent.use('start_task', { task: id });
    } else if (state !== 'later') {
      await owner.post(`/api/tasks/${id}/state`, { to: state });
    }
  }
  await agent.use('update_task', { task: 'HARB-4', changes: { blocked_by: ['HARB-2'] } });
  // A task that a test completes is newer than the map.
  docket.advance(1);
}

const NEXT = ['Paint the pier', 'Test the ramp', 'Count the boats'];

/** The page shows a move before Docket has it, and a reload would stop the request. */
async function untilSaved(page: Page, id: string, move: () => Promise<void>): Promise<void> {
  const answer = page.waitForResponse(`**/api/tasks/${id}/state`);
  await move();
  expect((await answer).status()).toBe(200);
}

async function drag(page: Page, title: string, to: Locator, y: number): Promise<void> {
  const from = page.getByRole('main').getByRole('link', { name: title, exact: true });
  const box = await to.boundingBox();
  await from.hover();
  await page.mouse.down();
  await page.mouse.move((box?.x ?? 0) + 200, (box?.y ?? 0) + y, { steps: 8 });
  await page.mouse.move((box?.x ?? 0) + 202, (box?.y ?? 0) + y + 1, { steps: 2 });
  await page.mouse.up();
}

for (const [size, viewport] of Object.entries({
  desktop: { width: 1280, height: 900 },
  phone: PHONE,
})) {
  test(`AC-035: a project shows its tasks by state on the ${size}`, async ({
    page,
    docket,
    owner,
    agent,
  }) => {
    await prepare(docket, owner, agent);
    await page.setViewportSize(viewport);
    await page.goto(`${docket.origin}/projects/HARB`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Harbor');
    await expect(page.getByText('1 in progress, 3 next')).toBeVisible();
    await expect(page.getByRole('main').getByRole('heading', { level: 2 })).toHaveText([
      'Doing 1',
      'Next 3',
      'Later 3',
      'Done 1',
      'Milestones',
    ]);
    await expect(rows(page, 'Doing')).toHaveText(/Read the sensor.*Claude/s);
    await expect(titles(page, 'Next')).toHaveText(NEXT);
    await expect(rows(page, 'Next')).toHaveText([/High/, /You/, /After HARB-2/]);
    await expect(titles(page, 'Later in First crossing')).toHaveText(['Write the sign']);
    await expect(titles(page, 'Later in Night trips')).toHaveText(['Light the lamp']);
    await expect(titles(page, 'Later in No milestone')).toHaveText(['Ask the harbor office']);
    await expect(titles(page, 'Done')).toHaveText(['Draw the map']);
    const goals = page.getByRole('complementary', { name: 'Milestones' });
    const first = goals.getByRole('button', { name: 'First crossing' });
    await expect(first).toContainText('Now · 1 of 4');
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations).toEqual([]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await first.click();
    await expect(titles(page, 'Next')).toHaveText(['Paint the pier']);
    await expect(titles(page, 'Later in First crossing')).toHaveText(['Write the sign']);
    await expect(part(page, 'Later').getByRole('link')).toHaveCount(1);
    await first.click();
    await expect(titles(page, 'Next')).toHaveText(NEXT);
  });
}

test('AC-035: a title and Enter add a task at the end of its state', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  await prepare(docket, owner, agent);
  await page.goto(`${docket.origin}/projects/HARB`);
  await page.getByLabel('Add a task in Next').fill('Order paint');
  await page.keyboard.press('Enter');
  await expect(titles(page, 'Next')).toHaveText([...NEXT, 'Order paint']);
  await expect(page.getByLabel('Add a task in Next')).toHaveValue('');
  await expect(page.getByLabel('Add a task in Next')).toBeFocused();
  await page.getByRole('button', { name: 'Night trips' }).click();
  await expect(titles(page, 'Later in Night trips')).toHaveText(['Light the lamp']);
  await page.getByLabel('Add a task in Later').fill('Buy a bulb');
  await page.keyboard.press('Enter');
  await expect(titles(page, 'Later in Night trips')).toHaveText(['Light the lamp', 'Buy a bulb']);
});

test('AC-035: a drag, the menu and the keyboard move a task to another state', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  await prepare(docket, owner, agent);
  // Each state is in view.
  await page.setViewportSize({ width: 1280, height: 1200 });
  await page.goto(`${docket.origin}/projects/HARB`);
  // To the second place of Next: on the lower half of the first one.
  await untilSaved(page, 'HARB-5', async () =>
    drag(page, 'Light the lamp', rows(page, 'Next').first(), 26),
  );
  const withLamp = ['Paint the pier', 'Light the lamp', 'Test the ramp', 'Count the boats'];
  await expect(titles(page, 'Next')).toHaveText(withLamp);
  await page.reload();
  await expect(titles(page, 'Next')).toHaveText(withLamp);
  // On the name of a state, it goes to the end.
  await untilSaved(page, 'HARB-2', async () =>
    drag(page, 'Paint the pier', part(page, 'Done').getByRole('heading'), 12),
  );
  await expect(titles(page, 'Done')).toHaveText(['Paint the pier', 'Draw the map']);
  await page.getByRole('button', { name: 'Move HARB-7' }).click();
  await untilSaved(page, 'HARB-7', async () =>
    page.getByRole('button', { name: 'Next', exact: true }).click(),
  );
  await expect(titles(page, 'Next').last()).toHaveText('Ask the harbor office');
  await page.reload();
  await expect(titles(page, 'Done')).toHaveText(['Paint the pier', 'Draw the map']);
  await expect(titles(page, 'Next').last()).toHaveText('Ask the harbor office');
  // Only with the keyboard: M opens the menu of the row with the focus.
  await titles(page, 'Next').first().focus();
  await page.keyboard.press('m');
  const later = page.getByRole('button', { name: 'Later', exact: true });
  await expect(later).toBeVisible();
  for (
    let step = 0;
    step < 6 && !(await later.evaluate((one) => one.matches(':focus')));
    step += 1
  ) {
    await page.keyboard.press('Tab');
  }
  await page.keyboard.press('Enter');
  await expect(titles(page, 'Later in Night trips')).toHaveText(['Light the lamp']);
  await expect(page.getByRole('button', { name: 'Move HARB-5' })).toBeFocused();
});

test('AC-035 and AC-087: a drag into Later goes to the place in the group of its milestone', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  await prepare(docket, owner, agent);
  await page.setViewportSize({ width: 1280, height: 1200 });
  await page.goto(`${docket.origin}/projects/HARB`);
  const group = 'Later in First crossing';
  await untilSaved(page, 'HARB-2', async () =>
    drag(page, 'Paint the pier', rows(page, group).first(), 6),
  );
  await expect(titles(page, group)).toHaveText(['Paint the pier', 'Write the sign']);
  // A task of Done that opens again has its milestone too.
  await untilSaved(page, 'HARB-8', async () =>
    drag(page, 'Draw the map', rows(page, group).last(), 6),
  );
  const all = ['Paint the pier', 'Draw the map', 'Write the sign'];
  await expect(titles(page, group)).toHaveText(all);
  // On a task of another milestone, it goes to the end of its own group.
  await untilSaved(page, 'HARB-4', async () =>
    drag(page, 'Count the boats', rows(page, group).first(), 6),
  );
  const without = ['Ask the harbor office', 'Count the boats'];
  await expect(titles(page, 'Later in No milestone')).toHaveText(without);
  await page.reload();
  await expect(titles(page, group)).toHaveText(all);
  await expect(titles(page, 'Later in No milestone')).toHaveText(without);
});

test('AC-035: a move with the keyboard keeps the task in view', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  await prepare(docket, owner, agent);
  const tasks = Array.from({ length: 30 }, (_, at) => ({ project: 'HARB', title: `Filler ${at}` }));
  await agent.use('create_tasks', { tasks });
  await page.goto(`${docket.origin}/projects/HARB`);
  await titles(page, 'Later in No milestone').last().focus();
  await page.keyboard.press('m');
  await page.getByRole('button', { name: 'Doing', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(titles(page, 'Doing')).toHaveText(['Read the sensor', 'Filler 29']);
  const moved = page.getByRole('button', { name: 'Move HARB-38' });
  await expect(moved).toBeFocused();
  await expect(moved).toBeInViewport();
  // In the same list, the row stays the same element.
  await titles(page, 'Later in No milestone').last().focus();
  await page.keyboard.press('m');
  await page.getByRole('button', { name: 'Move to the top' }).focus();
  await page.keyboard.press('Enter');
  await expect(titles(page, 'Later in No milestone').first()).toHaveText('Filler 28');
  const first = page.getByRole('button', { name: 'Move HARB-37' });
  await expect(first).toBeFocused();
  await expect(first).toBeInViewport();
});

test('AC-035: Done takes tasks of the other states and has no order to change', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  await prepare(docket, owner, agent);
  await owner.post('/api/tasks/HARB-7/state', { to: 'done' });
  docket.advance(1);
  await page.setViewportSize({ width: 1280, height: 1200 });
  await page.goto(`${docket.origin}/projects/HARB`);
  const sent: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST') {
      sent.push(new URL(request.url()).pathname);
    }
  });
  await drag(page, 'Draw the map', rows(page, 'Done').first(), 6);
  await drag(page, 'Write the sign', rows(page, 'Done').last(), 6);
  await expect(titles(page, 'Done')).toHaveText([
    'Write the sign',
    'Ask the harbor office',
    'Draw the map',
  ]);
  expect(sent).toEqual(['/api/tasks/HARB-6/state']);
  const trips = page.getByRole('button', { name: 'Night trips' });
  await expect(trips).toContainText('31 Mar 2027 · 0 of 1');
  await owner.send('PATCH', '/api/projects/HARB/milestones/2', { state: 'reached' });
  await expect(trips).toContainText('Reached · 31 Mar 2027 · 0 of 1');
});

test('AC-035: a refused move says why, also when another one follows it', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  await prepare(docket, owner, agent);
  await page.goto(`${docket.origin}/projects/HARB`);
  const { promise: isLate, resolve: answer } = Promise.withResolvers<undefined>();
  await page.route('**/HARB-5/state', async (route) => {
    await isLate;
    await route.fulfill({
      status: 409,
      json: { error: { code: 'conflict', message: 'Not now.' } },
    });
  });
  for (const id of ['HARB-5', 'HARB-6']) {
    await page.getByRole('button', { name: `Move ${id}` }).click();
    await page.getByRole('button', { name: 'Next', exact: true }).click();
  }
  await expect(titles(page, 'Next')).toHaveText([...NEXT, 'Light the lamp', 'Write the sign']);
  answer(undefined);
  await expect(titles(page, 'Next')).toHaveText([...NEXT, 'Write the sign']);
  await expect(titles(page, 'Later in Night trips')).toHaveText(['Light the lamp']);
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('Not now.');
});

test('AC-089: a task on its way to Doing has no prompt to copy', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  await prepare(docket, owner, agent);
  await page.goto(`${docket.origin}/projects/HARB`);
  const copy = page.getByRole('button', { name: 'Copy for T3: HARB-2' });
  await expect(copy).toBeAttached();
  const { promise: isLate, resolve: answer } = Promise.withResolvers<undefined>();
  await page.route('**/state', async (route) => {
    await isLate;
    await route.continue();
  });
  await page.getByRole('button', { name: 'Move HARB-2' }).click();
  await page.getByRole('button', { name: 'Doing', exact: true }).click();
  await expect(titles(page, 'Doing')).toHaveText(['Read the sensor', 'Paint the pier']);
  await expect(copy).toHaveCount(0);
  answer(undefined);
  await expect(copy).toHaveCount(0);
});

test('AC-035: a refused move puts the task back and says why', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  await prepare(docket, owner, agent);
  await page.goto(`${docket.origin}/projects/HARB`);
  await page.route('**/state', async (route) =>
    route.fulfill({ status: 409, json: { error: { code: 'conflict', message: 'Not now.' } } }),
  );
  await page.getByRole('button', { name: 'Move HARB-5' }).click();
  await page.getByRole('button', { name: 'Doing', exact: true }).click();
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('Not now.');
  await expect(titles(page, 'Later in Night trips')).toHaveText(['Light the lamp']);
  await expect(titles(page, 'Doing')).toHaveText(['Read the sensor']);
});

test('AC-035: the menu does each move on a phone', async ({ page, docket, owner, agent }) => {
  await prepare(docket, owner, agent);
  await page.setViewportSize(PHONE);
  await page.goto(`${docket.origin}/projects/HARB`);
  for (const [to, list] of [
    ['Doing', 'Doing'],
    ['Next', 'Next'],
    ['Done', 'Done'],
    ['Later', 'Later in No milestone'],
  ] as const) {
    await page.getByRole('button', { name: 'Move HARB-7' }).click();
    await page.getByRole('button', { name: to, exact: true }).click();
    await expect(titles(page, list).filter({ hasText: 'Ask the harbor office' })).toBeVisible();
  }
});

const clipboard = async (page: Page): Promise<string> =>
  page.evaluate(async () => navigator.clipboard.readText());

test('AC-089: the prompt is at each task that can start, and nowhere else', async ({
  page,
  context,
  docket,
  owner,
  agent,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await prepare(docket, owner, agent);
  const title = 'Use **bold** and `code` in [a link](https://example.com)';
  await owner.task('HARB', title);
  await page.goto(`${docket.origin}/projects/HARB`);
  const copies = page.getByRole('button', { name: /^Copy for T3: / });
  await expect(copies).toHaveCount(5);
  expect(
    await copies.evaluateAll((all) => all.map((one) => one.getAttribute('aria-label'))),
  ).toEqual(['HARB-2', 'HARB-9', 'HARB-5', 'HARB-6', 'HARB-7'].map((id) => `Copy for T3: ${id}`));
  await rows(page, 'Next').last().hover();
  await page.getByRole('button', { name: 'Copy for T3: HARB-9' }).click();
  expect(await clipboard(page)).toBe(`Work on HARB-9: ${title}`);
  await page.getByRole('button', { name: 'Copy a planning prompt' }).click();
  expect(await clipboard(page)).toBe(
    'Plan the next work of Harbor with me. Read its tasks in Docket.',
  );
  await page.goto(docket.origin);
  await expect(copies).toHaveCount(2);
  const copy = page.getByRole('button', { name: 'Copy for T3' });
  for (const [id, count] of [
    ['HARB-1', 0],
    ['HARB-2', 1],
    ['HARB-3', 0],
    ['HARB-4', 0],
    ['HARB-5', 1],
    ['HARB-8', 0],
  ] as const) {
    await page.goto(`${docket.origin}/tasks/${id}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(copy).toHaveCount(count);
  }
  await page.goto(`${docket.origin}/tasks/HARB-5`);
  await copy.click();
  expect(await clipboard(page)).toBe('Work on HARB-5: Light the lamp');
  await page.setViewportSize(PHONE);
  await page.goto(`${docket.origin}/projects/HARB`);
  await page.getByRole('button', { name: 'Move HARB-2' }).click();
  await copy.click();
  expect(await clipboard(page)).toBe('Work on HARB-2: Paint the pier');
});

test('AC-089: without the clipboard, the text is shown and selected', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined });
  });
  await prepare(docket, owner, agent);
  await page.goto(`${docket.origin}/projects/HARB`);
  await rows(page, 'Next').first().hover();
  await page.getByRole('button', { name: 'Copy for T3: HARB-2' }).click();
  const field = page.getByLabel('Prompt for HARB-2');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('Work on HARB-2: Paint the pier');
  expect(await page.evaluate(() => getSelection()?.toString())).toBe(
    'Work on HARB-2: Paint the pier',
  );
  await expect(page.getByText('Copied')).toHaveCount(0);
});

test('the owner gives a task the mark "You" and takes it away', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  await prepare(docket, owner, agent);
  await page.goto(`${docket.origin}/tasks/HARB-2`);
  const facts = page.getByRole('complementary', { name: 'Facts' });
  const menu = page.getByRole('button', { name: /^More actions/ });
  await menu.click();
  await page.getByRole('button', { name: 'Only you can do it' }).click();
  await expect(facts).toContainText('You');
  await expect(page.getByRole('button', { name: 'Copy for T3' })).toHaveCount(0);
  await menu.click();
  await page.getByRole('button', { name: 'Let agents do it' }).click();
  await expect(page.getByRole('button', { name: 'Copy for T3' })).toBeVisible();
});
