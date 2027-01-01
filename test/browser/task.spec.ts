// Slice 47: the page of a task, where the owner reads what the agents did and sets its state.
import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type Page } from '@playwright/test';
import { Agent, Docket, PASSWORD, type Owner } from '../support/docket.ts';
import { taskState } from '../support/frame.ts';
import { address, FakeGitHub } from '../support/github.ts';
import { finish } from '../support/steps.ts';

const PULL = 'octo/harbor#1';

const test = base.extend<{ github: FakeGitHub; docket: Docket; owner: Owner; agent: Agent }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright reads this pattern
  github: async ({}, use) => {
    const github = await FakeGitHub.start();
    github.set(PULL, { title: 'Depth lines' });
    await use(github);
    await github.stop();
  },
  docket: async ({ github }, use) => {
    const docket = await Docket.start({ env: github.env });
    await use(docket);
    await docket.stop();
  },
  owner: async ({ docket }, use) => {
    const owner = await docket.login();
    await owner.project('Harbor', 'HARB');
    await use(owner);
  },
  agent: async ({ docket, owner }, use) => {
    const agent = await Agent.connect(docket, (await owner.key('Claude')).key);
    await use(agent);
    await agent.close();
  },
});

async function open(page: Page, docket: Docket, path = '/'): Promise<void> {
  await page.goto(`${docket.origin}/login`);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await page.goto(docket.origin + path);
}

const stateOf = async (owner: Owner, id: string): Promise<string> =>
  ((await owner.get(`/api/tasks/${id}`)).json() as { state: string }).state;

test('AC-004: the owner sets the state with one press, and the page says it after a reload', async ({
  page,
  docket,
  owner,
}) => {
  const id = await owner.task('HARB', 'Show tide times');
  await open(page, docket, `/tasks/${id}`);
  const states = page.getByRole('group', { name: 'State' });
  await expect(states.getByRole('button')).toHaveText(['Later', 'Next', 'Doing', 'Done']);
  await expect(taskState(page)).toHaveText('Next');
  const copy = page.getByRole('button', { name: 'Copy for T3' });
  await expect(copy).toBeVisible();
  for (const [name, state] of [
    ['Later', 'later'],
    ['Doing', 'doing'],
    ['Done', 'done'],
    ['Next', 'next'],
  ] as const) {
    await states.getByRole('button', { name }).click();
    await expect.poll(async () => stateOf(owner, id)).toBe(state);
    await page.reload();
    await expect(taskState(page)).toHaveText(name);
    // R-089: only at what an agent can start
    await expect(copy).toHaveCount(['Later', 'Next'].includes(name) ? 1 : 0);
  }
});

test('a refused state says why, and the old one stays', async ({ page, docket, owner }) => {
  const id = await owner.task('HARB', 'Show tide times');
  await open(page, docket, `/tasks/${id}`);
  await page.route('**/state', async (route) => {
    const error = { code: 'not_allowed', message: 'Not now.' };
    await route.fulfill({ status: 403, json: { error } });
  });
  await page.getByRole('button', { name: 'Doing', exact: true }).click();
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('Not now.');
  await expect(taskState(page)).toHaveText('Next');
});

test('the owner cancels a task, and the reason waits until it is sent', async ({
  page,
  docket,
  owner,
}) => {
  const id = await owner.task('HARB', 'Show tide times');
  await open(page, docket, `/tasks/${id}`);
  const dialog = page.getByRole('dialog', { name: `Cancel ${id}` });
  const ask = async (): Promise<void> => {
    await page.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('button', { name: 'Cancel task' }).click();
  };
  await ask();
  await dialog.getByLabel('Reason').fill('Not this year');
  await dialog.getByRole('button', { name: 'Back' }).click();
  await expect(dialog).toHaveCount(0);
  await ask();
  await expect(dialog.getByLabel('Reason')).toHaveValue('Not this year');
  await dialog.getByRole('button', { name: 'Cancel task' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('region', { name: id })).toContainText('Not this year');
  expect((await owner.get(`/api/tasks/${id}`)).json()).toMatchObject({
    state: 'done',
    cancelled: true,
  });
});

test('unsent text stays with its task', async ({ page, docket, owner }) => {
  const [first, second] = [await owner.task('HARB', 'First'), await owner.task('HARB', 'Second')];
  await open(page, docket, '/projects/HARB');
  const comment = page.getByRole('textbox', { name: 'Comment' });
  // The router, because a new document has no text of the one before.
  const openTask = async (title: string): Promise<void> => {
    await page.getByRole('navigation').getByRole('link', { name: 'Plan', exact: true }).click();
    await page.getByRole('main').getByRole('link', { name: title }).first().click();
    await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
  };
  await openTask('First');
  await comment.fill(`For ${first}`);
  await openTask('Second');
  await expect(comment).toHaveValue('');
  await comment.fill(`For ${second}`);
  await openTask('First');
  await expect(comment).toHaveValue(`For ${first}`);
});

test('the three newest notes are open, and a click opens the others', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const id = await owner.task('HARB', 'Show tide times');
  const { claim_id } = (await agent.use('start_task', { task: id })).data;
  for (const count of [1, 2, 3, 4]) {
    docket.advance(1);
    await agent.use('log_progress', { claim_id, note: `Part **${count}** works` });
  }
  docket.advance(1);
  await finish(agent, id, claim_id);
  await open(page, docket, `/tasks/${id}`);
  const notes = page.getByRole('region', { name: 'Notes' });
  const shown = notes.getByRole('listitem').filter({ visible: true });
  await expect(shown).toHaveText([/^It works\./, /^Part 4 works/, /^Part 3 works/]);
  await expect(notes.locator('strong').first()).toHaveText('4');
  await notes.getByText('2 earlier').click();
  await expect(shown).toHaveCount(5);
  await expect(shown.last()).toContainText('Part 1 works');
});

test('AC-042: two open pages follow a change and a restart', async ({
  browser,
  docket,
  owner,
  agent,
}) => {
  const contexts = [await browser.newContext(), await browser.newContext()];
  const [task, plan] = (await Promise.all(contexts.map(async (context) => context.newPage()))) as [
    Page,
    Page,
  ];
  const id = await owner.task('HARB', 'Pick a map');
  await Promise.all([open(task, docket, `/tasks/${id}`), open(plan, docket, '/projects/HARB')]);
  const headline = plan.getByRole('heading', { level: 1 });
  await expect(taskState(task)).toHaveText('Next');
  await expect(headline).toHaveText('Harbor');
  const doing = plan.getByRole('region', { name: /^Doing/ });
  const { claim_id } = (await agent.use('start_task', { task: id })).data;
  await Promise.all([
    expect(taskState(task)).toHaveText('Doing', { timeout: 2_000 }),
    expect(doing).toContainText('Pick a map', { timeout: 2_000 }),
  ]);

  // The change happens after the restart, before the pages can be connected again.
  await docket.restart();
  await owner.post(`/api/tasks/${id}/state`, { to: 'next' });
  await Promise.all([
    expect(taskState(task)).toHaveText('Next', { timeout: 10_000 }),
    expect(doing).not.toContainText('Pick a map', { timeout: 10_000 }),
  ]);
  expect((await finish(agent, id, claim_id)).ok).toBe(false);
  await owner.post(`/api/tasks/${id}/state`, { to: 'done' });
  await expect(taskState(task)).toHaveText('Done', { timeout: 2_000 });
  await Promise.all(contexts.map(async (context) => context.close()));
});

test('AC-042: a change during the first load of a page is not lost', async ({
  page,
  docket,
  owner,
}) => {
  const id = await owner.task('HARB', 'Changed at once');
  await open(page, docket, '/projects/HARB');
  const row = page.getByRole('main').getByRole('link', { name: /Changed at once/ });
  await expect(row).toBeVisible();

  // The first answer is read before the change and arrives after it.
  const isRead = Promise.withResolvers<undefined>();
  const isChanged = Promise.withResolvers<undefined>();
  await page.route(
    `**/api/tasks/${id}`,
    async (route) => {
      const response = await route.fetch();
      isRead.resolve(undefined);
      await isChanged.promise;
      await route.fulfill({ response }).catch(() => undefined);
    },
    { times: 1 },
  );
  await row.click();
  await isRead.promise;
  await owner.post(`/api/tasks/${id}/state`, { to: 'done' });
  await page.waitForTimeout(500);
  isChanged.resolve(undefined);
  await expect(taskState(page)).toHaveText('Done', { timeout: 2_000 });
});

test('a change of an agent does not take away what the owner writes', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const id = await owner.task('HARB', 'Pick a map');
  await open(page, docket, `/tasks/${id}`);
  const comment = page.getByRole('textbox', { name: 'Comment' });
  await comment.fill('Half a sentence');
  await agent.use('start_task', { task: id });
  await expect(taskState(page)).toHaveText('Doing');
  await expect(comment).toHaveValue('Half a sentence');
});

test('a page returns to the login when its session ends', async ({ page, docket, owner }) => {
  await open(page, docket, `/tasks/${await owner.task('HARB', 'Pick a map')}`);
  await expect(taskState(page)).toBeVisible();
  docket.command(['set-password'], `${PASSWORD}\n`);
  await expect(page.getByLabel('Password')).toBeVisible({ timeout: 15_000 });
  expect((await owner.get('/api/home')).status).toBe(401);
});

test('the addresses of the Inbox lead to the Plan and to the task', async ({
  page,
  docket,
  owner,
}) => {
  const id = await owner.task('HARB', 'Pick a map');
  await open(page, docket);
  for (const [from, to] of [
    ['/inbox', '/'],
    ['/work', '/'],
    [`/waiting/${id}`, `/tasks/${id}`],
  ] as const) {
    await page.goto(docket.origin + from);
    await expect(page).toHaveURL(docket.origin + to);
  }
  await expect(page.getByRole('heading', { name: 'Pick a map' })).toBeVisible();
});

test('R-044: a finger can press each control of the task', async ({ page, docket, owner }) => {
  const id = await owner.task('HARB', 'Pick a map');
  await owner.post(`/api/tasks/${id}/start-timer`);
  await page.setViewportSize({ width: 360, height: 780 });
  await open(page, docket, `/tasks/${id}`);
  await expect(taskState(page)).toBeVisible();
  for (const control of await page
    .getByRole('main')
    .locator('button, textarea, .way a')
    .filter({ visible: true })
    .all()) {
    const name = await control.evaluate((element) => element.outerHTML.slice(0, 120));
    expect((await control.boundingBox())?.height, name).toBeGreaterThanOrEqual(44);
  }
  const stop = page.getByRole('button', { name: `Stop the timer of ${id}` });
  expect((await stop.boundingBox())?.height).toBeGreaterThanOrEqual(44);
});

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [360, 1280]) {
    test(`AC-044 in part: a task is accessible at ${width} px in ${scheme}`, async ({
      page,
      docket,
      owner,
      agent,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height: 800 });
      const waits = await owner.task('HARB', 'Pick a map with a title that is quite long to read');
      const gone = await owner.task('HARB', 'Cancelled');
      const { claim_id } = (await agent.use('start_task', { task: waits })).data;
      for (const note of ['One', 'Two', 'Three', 'Four']) {
        await agent.use('log_progress', { claim_id, note });
      }
      expect((await finish(agent, waits, claim_id, [address(PULL)])).ok).toBe(true);
      await agent.use('cancel_task', { task: gone, reason: 'Nobody needs it' });
      const next = await owner.task('HARB', 'Next');
      await open(page, docket);
      const check = async (name: string): Promise<void> => {
        const { violations } = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
          .analyze();
        expect(
          violations.map((one) => `${one.id} ${one.nodes[0]?.html ?? ''}`),
          name,
        ).toEqual([]);
        const sideways = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(sideways, name).toBe(0);
      };
      for (const id of [waits, gone, next]) {
        await page.goto(`${docket.origin}/tasks/${id}`);
        await expect(taskState(page)).toBeVisible();
        await check(id);
      }
      await page.getByRole('button', { name: 'More actions' }).click();
      await check('More');
      await page.getByRole('button', { name: 'Cancel task' }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await check('Cancel');
    });
  }
}
