// Slice 18: the pages name who made each thing (R-067, AC-067).
import { expect, test as base, type Locator } from '@playwright/test';
import { Agent, Docket, PASSWORD, type Owner } from '../support/docket.ts';
import { KEYS, makeThings, NAMES } from '../support/makers.ts';
import { approve, finish, requestChanges, submit, takeOver } from '../support/steps.ts';

/** A Docket with a project and two agents, and its owner is logged in on the page. */
const test = base.extend<{ docket: Docket; owner: Owner; claude: Agent; codex: Agent }>({
  docket: async ({ page }, use) => {
    const docket = await Docket.start();
    await use(docket);
    await page.goto('about:blank');
    await docket.stop();
  },
  owner: async ({ page, docket }, use) => {
    const owner = await docket.login();
    await owner.project('Harbor', 'HARB');
    await page.goto(`${docket.origin}/login`);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
    await use(owner);
  },
  claude: async ({ docket, owner }, use) => {
    const agent = await Agent.connect(docket, (await owner.key('Claude')).key);
    await use(agent);
    await agent.close();
  },
  // Always the second key.
  codex: async ({ docket, owner, claude }, use) => {
    expect(claude).toBeDefined();
    const agent = await Agent.connect(docket, (await owner.key('Codex')).key);
    await use(agent);
    await agent.close();
  },
});

/** How many things of each maker a page shows with an actor. */
const PAGES: Record<string, number> = {
  // Workspaces.
  '/projects': 1,
  '/projects/HARB/milestones': 1,
  // Statuses.
  '/projects/HARB/settings': 1,
  // Comments, images.
  '/tasks/HARB-1': 2,
  '/dump': 1,
  // Items of the Dump.
  '/search?q=by': 1,
};

/**
 * Each actor of the page that is next to a text such as "Task by Claude", as `maker: name`. The
 * card of a project names the agents at work, who are not the makers of its next task.
 */
async function readActors(area: Locator): Promise<string[]> {
  return area.evaluate((main) =>
    [...main.querySelectorAll('.actor:not(.project-card *)')].flatMap((label) => {
      const thing = label.closest('li, figure, summary, .heading, .top');
      const maker = /by (Owner|Claude|Codex)/.exec(thing?.textContent ?? '')?.[1];
      const icon = label.querySelector('[role="img"]')?.getAttribute('aria-label') ?? '';
      return maker === undefined ? [] : [`${maker}: ${icon}, ${label.textContent}`];
    }),
  );
}

test('AC-067: each page names the maker, also after a key got another name', async ({
  page,
  docket,
  owner,
  claude,
  codex,
}) => {
  const views = await makeThings(docket, owner, [
    ['Claude', claude],
    ['Codex', codex],
  ]);
  const created = { created_by: [{ kind: 'agent', name: 'Codex' }] };
  const view = { name: 'Of one key', scope: 'all', layout: 'list', filter: created };
  const { data: saved } = await claude.use('save_view', view);
  const ofKey = (saved as unknown as { view: number }).view;
  const id = await owner.task('HARB', 'Two claims');
  const { claim_id: first } = (await claude.use('start_task', { task: id })).data;
  await claude.use('comment', { task: id, text: 'In the first', claim_id: first });
  docket.advance(121);
  const { claim_id: second } = (await takeOver(claude, id)).data;
  await claude.use('comment', { task: id, text: 'In the second', claim_id: second });
  await claude.use('comment', { task: id, text: 'In none' });

  await page.goto(`${docket.origin}/tasks/${id}`);
  const comments = page.getByRole('list', { name: 'Comments' }).getByRole('listitem');
  await expect(comments).toHaveText([/In the first/, /In the second/, /In none/]);
  await expect(comments.locator('.actor .cut')).toHaveText(['Claude #1', 'Claude #2', 'Claude']);
  const history = page.getByRole('list', { name: 'Activity' }).getByRole('listitem');
  const commented = history.filter({ hasText: 'Commented' }).locator('.actor .cut');
  await expect(commented).toHaveText(['Claude', 'Claude #2', 'Claude #1']);

  const check = async (names: Record<string, string>): Promise<void> => {
    const see = async (path: string, counts: Record<string, number>): Promise<void> => {
      await page.goto(docket.origin + path);
      const expected = Object.entries(counts).flatMap(([maker, times]) =>
        Array.from({ length: times }, () => `${maker}: ${names[maker] ?? ''}`),
      );
      // The Dump has its list and an item beside it.
      const area = page.locator(
        path === '/dump' ? '.queue' : path.startsWith('/dump/') ? '.decision' : 'main',
      );
      await expect.poll(async () => (await readActors(area)).sort(), path).toEqual(expected.sort());
    };
    for (const [path, times] of Object.entries(PAGES)) {
      await see(path, { Owner: times, Claude: times, Codex: times });
    }
    // Files, tags, notes, tasks, projects and other items. The owner made one of the tasks.
    await see('/dump/1', { Owner: 1, Claude: 6, Codex: 6 });
    for (const [index, view] of views.entries()) {
      await see(`/views/${view}`, { [NAMES[index] ?? '']: 1 });
    }
    const ofItem = page.locator('.decision .meta .actor').first();
    await page.goto(`${docket.origin}/dump/1`);
    await expect(ofItem).toHaveText('You');
    // The view of one key.
    await page.goto(`${docket.origin}/views/${ofKey}`);
    await expect(page.getByRole('main').getByText('Task by Codex')).toBeVisible();
    await expect(
      page.getByRole('main').getByText(/Task by (Owner|Claude)|another key/),
    ).toHaveCount(0);
    // The three tasks and the three projects of makeThings.
    for (const [index, maker] of NAMES.entries()) {
      for (const path of [`/tasks/HARB-${index + 1}`, `/projects/${KEYS[maker]}/settings`]) {
        await page.goto(docket.origin + path);
        await expect(page.getByRole('heading', { level: 1 })).toContainText(`by ${maker}`);
        const fact = page.getByRole('complementary', { name: 'Facts' }).locator('dl > div');
        const label = path.startsWith('/tasks/')
          ? fact.filter({ hasText: 'Created by' }).locator('.actor')
          : page.getByText('Created by').locator('.actor').first();
        await expect(label, path).toHaveText((names[maker] ?? '').split(', ')[1] ?? '');
      }
    }
  };
  const names = { Owner: 'You, You', Claude: 'Agent Claude, Claude' };
  await check({ ...names, Codex: 'Agent Codex, Codex' });
  await owner.send('PATCH', '/api/keys/2', { name: 'Harbor robot' });
  await owner.post('/api/keys/2/revoke');
  const other = await Agent.connect(docket, (await owner.key('Codex')).key);
  const task = { project: 'HARB', title: 'Task of another key' };
  expect((await other.use('create_tasks', { tasks: [task] })).ok).toBe(true);
  await other.close();
  await check({ ...names, Codex: 'Agent Harbor robot, HAHarbor robot' });
});

test('AC-067: the pages name who did each part of the work', async ({
  page,
  docket,
  owner,
  claude,
  codex,
}) => {
  const claimOf = async (): Promise<string> =>
    (await claude.use('start_task', { task: id })).data.claim_id;
  const main = page.getByRole('main');
  const see = async (path: string, part: string, actors: string[]): Promise<void> => {
    await page.goto(docket.origin + path);
    await expect(main.locator(part).locator('.actor .cut'), `${path} ${part}`).toHaveText(actors);
  };
  const seeDecision = async (label: string): Promise<void> => {
    await page.goto(docket.origin);
    await page
      .getByRole('list', { name: `${label} by agents` })
      .getByRole('button', { name: `${label} ${id}` })
      .click();
    const fact = page.getByRole('region', { name: id }).getByText(`${label} by`);
    await expect(fact.locator('.actor .cut'), label).toHaveText('Codex');
  };
  await owner.send('PATCH', '/api/projects/HARB', { agents_complete: true });
  const id = await owner.task('HARB', 'Work');
  await claude.use('ask_owner', { claim_id: await claimOf(), question: 'Blue?' });
  await see('/', '.decision .facts', ['Claude #1']);
  await see(`/tasks/${id}`, 'section[aria-label="Question"] .facts', ['Claude #1']);
  await owner.post(`/api/tasks/${id}/answer`, { question: 1, text: 'Yes' });

  const claim = await claimOf();
  await claude.use('log_progress', { claim_id: claim, note: 'Half of it' });
  docket.advance(5);
  await submit(claude, claim);
  await requestChanges(codex, id, 1);
  await submit(claude, claim);
  await approve(codex, id, 2);
  await finish(claude, claim);
  docket.advance(5);
  await see('/', '.decision .facts', ['Claude #2', 'Codex']);
  await see(`/tasks/${id}`, 'section:has(> h2:text-is("Hand-over")) .facts', [
    'Claude #2',
    'Codex',
  ]);
  await see(`/tasks/${id}`, '[aria-label="Steps"]', [
    'Claude #1',
    'Claude #2',
    'Codex',
    'Claude #2',
  ]);
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('button', { name: 'Start timer' }).click();
  await expect(page.getByRole('button', { name: 'Stop timer' })).toBeVisible();
  const times = page.getByRole('list', { name: 'Time entries' }).getByRole('listitem');
  await expect(times).toHaveText([/^You.*timer/, /^Docket.*Waiting/, /Claude #2.*Working/]);

  await owner.post(`/api/tasks/${id}/complete`);
  await codex.use('move_task', { task: id, to: 'ready', reason: 'Again' });
  await seeDecision('Reopened');
  await codex.use('cancel_task', { task: id, reason: 'No' });
  await seeDecision('Cancelled');
  await claude.use('move_task', { task: id, to: 'ready', reason: 'Yes' });
  const last = await claimOf();
  await submit(claude, last);
  await approve(codex, id, 3);
  await finish(claude, last);
  await codex.use('move_task', { task: id, to: 'completed' });
  await seeDecision('Completed');

  await page.goto(`${docket.origin}/tasks/${id}`);
  const history = page.getByRole('list', { name: 'Activity' }).getByRole('listitem');
  await expect(history.first()).toBeVisible();
  const entries = await history.evaluateAll((items) =>
    items.map((item) =>
      [item.querySelector('.actor .cut'), item.querySelector('.what')]
        .map((part) => part?.textContent)
        .join(': '),
    ),
  );
  expect(entries.sort()).toEqual([
    'Claude #1: Asked you',
    'Claude #1: Started the work',
    'Claude #2: Handed the task over',
    'Claude #2: Progress',
    'Claude #2: Started the work',
    'Claude #2: Submission 1',
    'Claude #2: Submission 2',
    'Claude #3: Handed the task over',
    'Claude #3: Started the work',
    'Claude #3: Submission 3',
    'Claude: Reopened the task',
    'Codex: Approved as R',
    'Codex: Approved as R',
    'Codex: Cancelled the task',
    'Codex: Completed the task',
    'Codex: Reopened the task',
    'Codex: Requested changes as R',
    'Docket: Moved to Active',
    'You: Answered',
    'You: Completed the task',
    'You: Created in Ready',
  ]);
});
