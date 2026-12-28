// Slice 4: the owner decides on the page, and the page follows each change.
import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type Page } from '@playwright/test';
import { Agent, Docket, PASSWORD, type Owner } from '../support/docket.ts';
import { approve, finish, requestChanges, submit } from '../support/steps.ts';
import { openProjects } from '../support/frame.ts';

interface Fixtures {
  docket: Docket;
  owner: Owner;
  agent: Agent;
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
});

async function login(page: Page, docket: Docket): Promise<void> {
  await page.goto(docket.origin);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
}

async function claim(owner: Owner, agent: Agent, title: string): Promise<[string, string]> {
  const id = await owner.task('HARB', title);
  return [id, (await agent.use('start_task', { task: id })).data.claim_id];
}

async function handOver(owner: Owner, agent: Agent, title: string): Promise<string> {
  const [id, claimId] = await claim(owner, agent, title);
  await submit(agent, claimId);
  await approve(agent, id);
  expect((await finish(agent, claimId)).ok).toBe(true);
  return id;
}

async function ask(owner: Owner, agent: Agent, title: string): Promise<string> {
  const [id, claimId] = await claim(owner, agent, title);
  await agent.use('ask_owner', {
    claim_id: claimId,
    question: 'Which map do you want?',
    options: ['Vector', 'Satellite'],
  });
  return id;
}

test('AC-040 in part: the owner decides everything on the home page', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const asked = await ask(owner, agent, 'Pick a map');
  const back = await handOver(owner, agent, 'Not good yet');
  const good = await handOver(owner, agent, 'Good');
  const gone = await owner.task('HARB', 'Cancelled by an agent');
  await agent.use('cancel_task', { task: gone, reason: 'Nobody needs it' });
  await login(page, docket);
  await expect(page.getByRole('link', { name: 'Inbox 3' })).toBeVisible();

  const question = page.getByRole('region', { name: asked });
  await expect(question).toContainText('Which map do you want?');
  await expect(question).toContainText('Notifications are off');
  await question.getByRole('button', { name: 'Satellite' }).click();
  const dialog = page.getByRole('dialog');
  const field = dialog.getByLabel('Answer');
  await expect(field).toHaveValue('Satellite');
  await field.fill('Satellite, with names');
  await dialog.getByRole('button', { name: 'Answer', exact: true }).click();

  const first = page.getByRole('region', { name: back });
  await first.getByRole('button', { name: 'Send back' }).click();
  await dialog.getByLabel('Comment').fill('The names are missing');
  await dialog.getByRole('button', { name: 'Send back' }).click();
  await expect(dialog).toHaveCount(0);

  await page.getByRole('region', { name: good }).getByRole('button', { name: 'Complete' }).click();
  await expect(page.getByText('Nothing waits for you')).toBeVisible();

  await page
    .getByRole('list', { name: 'Cancelled by agents' })
    .getByRole('link', { name: 'Cancelled by an agent' })
    .click();
  const cancelled = page.getByRole('region', { name: gone });
  await expect(cancelled.getByRole('heading', { name: 'Cancelled by an agent' })).toBeVisible();
  await expect(cancelled).toContainText('Nobody needs it');
  await cancelled.getByRole('button', { name: 'Reopen' }).click();
  await expect(page.getByRole('list', { name: 'Cancelled by agents' })).toHaveCount(0);

  const next = await agent.use('next_task');
  expect(next.data).toMatchObject({
    task: { id: asked },
    owner_reply: { text: 'Satellite, with names' },
  });
  expect((await agent.use('next_task')).data).toMatchObject({
    task: { id: back },
    owner_reply: { text: 'The names are missing' },
  });
  expect((await agent.use('next_task')).data.task?.id).toBe(gone);
});

test('AC-027 in part: the task page answers, sends back and cancels', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const [failed, claimId] = await claim(owner, agent, 'Failed');
  for (const submission of [1, 2, 3]) {
    await submit(agent, claimId);
    await requestChanges(agent, failed, submission);
  }
  const done = await handOver(owner, agent, 'Done');
  await login(page, docket);
  await page.goto(`${docket.origin}/projects/HARB/board?layout=list`);
  await expect(page.locator('main [data-task]').filter({ hasText: 'Failed' })).toContainText(
    'Question',
  );
  await page.goto(`${docket.origin}/tasks/${failed}`);
  const question = page.getByRole('region', { name: 'Question' });
  await expect(question).toContainText('Finding 3');
  await page.getByRole('button', { name: 'Write an answer' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Answer').fill('Start with the chart');
  // Escape and Back leave the text for the next time.
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: 'Write an answer' }).click();
  await expect(dialog.getByLabel('Answer')).toHaveValue('Start with the chart');
  await dialog.getByRole('button', { name: 'Answer', exact: true }).click();
  await expect(question).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Activity' })).toContainText('Start with the chart');

  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('button', { name: 'Cancel task' }).click();
  await dialog.getByLabel('Reason').fill('Not this year');
  await dialog.getByRole('button', { name: 'Back' }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('button', { name: 'Cancel task' }).click();
  await expect(dialog.getByLabel('Reason')).toHaveValue('Not this year');
  await dialog.getByRole('button', { name: 'Cancel task' }).click();
  await expect(page.locator('.task-status')).toHaveText('Cancelled');
  await expect(page.getByRole('list', { name: 'Activity' })).toContainText('Not this year');

  await page.goto(`${docket.origin}/tasks/${done}`);
  await page.getByRole('button', { name: 'Send back' }).click();
  await dialog.getByLabel('Comment').fill(' ');
  await dialog.getByRole('button', { name: 'Send back' }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await dialog.getByLabel('Comment').fill('Once more');
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: 'Inbox' }).first().click();
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
  await page.goBack();
  await page.getByRole('button', { name: 'Send back' }).click();
  await expect(dialog.getByLabel('Comment')).toHaveValue('Once more');
  await dialog.getByRole('button', { name: 'Send back' }).click();
  await expect(page.locator('.task-status')).toHaveText('Ready');
});

test('unsent text stays with its task', async ({ page, docket, owner, agent }) => {
  const one = await ask(owner, agent, 'First');
  const other = await ask(owner, agent, 'Second');
  await login(page, docket);
  const dialog = page.getByRole('dialog');
  // The router, because a new document has no text of the one before.
  const openTask = async (title: string): Promise<void> => {
    await page.getByRole('navigation').getByRole('link', { name: 'Board', exact: true }).click();
    await page.getByRole('main').getByRole('link', { name: title }).first().click();
    await expect(page.getByRole('region', { name: 'Question' })).toBeVisible();
  };
  for (const start of ['Write an answer', 'Vector']) {
    await openTask('First');
    await page.getByRole('button', { name: start, exact: true }).click();
    await dialog.getByLabel('Answer').fill(`For ${one}`);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await openTask('Second');
    await page.getByRole('button', { name: start, exact: true }).click();
    await expect(dialog.getByLabel('Answer')).toHaveValue(start === 'Vector' ? 'Vector' : '');
    await expect(dialog).toHaveAccessibleName(`Answer: ${other}`);
    await page.keyboard.press('Escape');
    await openTask('First');
    await page.getByRole('button', { name: start, exact: true }).click();
    await expect(dialog.getByLabel('Answer')).toHaveValue(`For ${one}`);
    await page.keyboard.press('Escape');
  }
});

test('AC-042: two open pages follow a change and a restart', async ({
  browser,
  docket,
  owner,
  agent,
}) => {
  const contexts = [await browser.newContext(), await browser.newContext()];
  const pages = await Promise.all(contexts.map(async (context) => context.newPage()));
  const [home, project] = pages as [Page, Page];
  await Promise.all(pages.map(async (page) => login(page, docket)));
  await openProjects(project);
  await project
    .getByRole('main')
    .getByRole('link', { name: /Harbor/ })
    .click();
  await expect(project.getByRole('heading', { name: 'Harbor' })).toBeVisible();
  await project.goto(`${docket.origin}/projects/HARB/board?layout=list`);
  await expect(project.getByRole('heading', { name: 'Harbor', level: 1 })).toBeVisible();

  const asked = await ask(owner, agent, 'Pick a map');
  await Promise.all([
    expect(home.getByRole('region', { name: asked })).toBeVisible({ timeout: 2_000 }),
    expect(project.locator('main [data-task]').filter({ hasText: 'Pick a map' })).toContainText(
      'Question',
      {
        timeout: 2_000,
      },
    ),
  ]);

  // The change happens after the restart, before the pages can be connected again.
  await docket.restart();
  await owner.post(`/api/tasks/${asked}/answer`, { question: 1, text: 'Vector' });
  await Promise.all([
    expect(home.getByText('Nothing waits for you')).toBeVisible({ timeout: 10_000 }),
    expect(project.locator('main [data-task]').filter({ hasText: 'Pick a map' })).not.toContainText(
      'Question',
      {
        timeout: 10_000,
      },
    ),
  ]);
  await agent.use('next_task');
  await expect(home.getByRole('list', { name: 'At work', exact: true })).toContainText(
    'Pick a map',
    {
      timeout: 2_000,
    },
  );
  await Promise.all(contexts.map(async (context) => context.close()));
});

test('AC-042: a change during the first load of a page is not lost', async ({
  page,
  docket,
  owner,
}) => {
  const id = await owner.task('HARB', 'Changed at once');
  await login(page, docket);
  await page.goto(`${docket.origin}/projects/HARB/board?layout=list`);
  const row = page.getByRole('link', { name: /Changed at once/ });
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
  await owner.post(`/api/tasks/${id}/complete`);
  await page.waitForTimeout(500);
  isChanged.resolve(undefined);
  await expect(page.locator('.task-status')).toHaveText('Completed', { timeout: 2_000 });
});

test('a new question does not take away what the owner writes', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const done = await handOver(owner, agent, 'Done');
  await login(page, docket);
  await page.getByRole('region', { name: done }).getByRole('button', { name: 'Send back' }).click();
  await page.getByLabel('Comment').fill('Half a sentence');
  await ask(owner, agent, 'Pick a map');
  await expect(page.locator('.count')).toHaveText('2');
  await expect(page.getByLabel('Comment')).toHaveValue('Half a sentence');
});

test('a page returns to the login when its session ends', async ({ page, docket, owner }) => {
  await login(page, docket);
  await openProjects(page);
  await expect(page.getByRole('main').getByRole('link', { name: /Harbor/ })).toBeVisible();
  docket.command(['set-password'], `${PASSWORD}\n`);
  await expect(page.getByLabel('Password')).toBeVisible({ timeout: 15_000 });
  expect((await owner.get('/api/home')).status).toBe(401);
});

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [360, 1280]) {
    test(`AC-044 in part: decisions are accessible at ${width} px in ${scheme}`, async ({
      page,
      docket,
      owner,
      agent,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height: 800 });
      const asked = await ask(owner, agent, 'Pick a map with a title that is quite long to read');
      const done = await handOver(owner, agent, 'Done');
      const gone = await owner.task('HARB', 'Cancelled');
      await agent.use('cancel_task', { task: gone, reason: 'Nobody needs it' });
      await login(page, docket);
      const check = async (): Promise<void> => {
        const { violations } = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
          .analyze();
        expect(violations.map((v) => `${v.id} ${v.nodes[0]?.html ?? ''}`)).toEqual([]);
        const sideways = await page.evaluate(
          () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
        );
        expect(sideways).toBe(false);
      };
      for (const id of [asked, done, gone]) {
        await page.goto(`${docket.origin}/waiting/${id}`);
        await expect(page.getByRole('region', { name: id })).toBeVisible();
        await check();
        await page.goto(`${docket.origin}/tasks/${id}`);
        await expect(page.locator('.task-status')).toBeVisible();
        await check();
      }
      await page.goto(`${docket.origin}/projects/HARB/board?layout=list`);
      await expect(page.locator('main [data-task]').filter({ hasText: 'Question' })).toBeVisible();
      await check();
      await page.goto(`${docket.origin}/waiting/${done}`);
      await page.getByRole('button', { name: 'Send back' }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await check();
    });
  }
}
