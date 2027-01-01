import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator } from '@playwright/test';
import { Agent, Docket, type Owner, PASSWORD } from '../support/docket.ts';
import { approve, finish } from '../support/steps.ts';

let docket: Docket;
let owner: Owner;
let claude: Agent;
let problems: string[];

test.beforeEach(async ({ page }) => {
  problems = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => {
    const expected = message.text().startsWith('Failed to load resource');
    if (['warning', 'error'].includes(message.type()) && !expected) {
      problems.push(message.text());
    }
  });
  docket = await Docket.start();
  owner = await docket.login();
  claude = await Agent.connect(docket, (await owner.key('Claude')).key);
  await page.goto(docket.origin);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
});

test.afterEach(async () => {
  await docket.stop();
  expect(problems).toEqual([]);
});

async function done(project: string, title: string): Promise<{ id: string; claim: string }> {
  const id = await owner.task(project, title);
  const { claim_id: claim } = (await claude.use('start_task', { task: id })).data;
  await claude.use('submit_for_review', { claim_id: claim, revision: 'r1' });
  await approve(claude, id);
  await finish(claude, claim);
  return { id, claim };
}

test('AC-001: the owner arranges workspaces and projects', async ({ page }) => {
  await page.goto(`${docket.origin}/projects`);
  await page.getByRole('button', { name: 'New workspace' }).click();
  await page.getByRole('dialog').getByLabel('Name').fill('Port');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main').getByRole('heading', { name: 'Port' })).toBeVisible();

  await page.getByRole('main').getByRole('button', { name: 'New project' }).click();
  const dialog = page.getByRole('dialog', { name: 'New project' });
  await dialog.getByLabel('Workspace').selectOption({ label: 'Port' });
  await dialog.getByLabel('Name').fill('Harbor');
  await dialog.getByLabel('Key').fill('HARB');
  await dialog.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Harbor' })).toBeVisible();
  await page.getByRole('main').getByRole('link', { name: 'Settings' }).click();

  const openEdit = async (name: string): Promise<Locator> => {
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    return page.getByRole('dialog', { name: `Edit ${name}` });
  };
  const edit = await openEdit('Harbor');
  await edit.getByLabel('Name').fill('Harbour');
  await edit.getByLabel('Repository').fill('https://github.com/octo/harbor');
  await edit.getByLabel('Description').fill('**Tides** first.');
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: 'Harbour' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'github.com/octo/harbor' })).toBeVisible();
  const about = page.getByRole('region', { name: 'About' });
  await expect(about.locator('strong')).toHaveText('Tides');
  await expect(about.getByRole('definition').first()).toHaveText('HARB');
  await expect(about.getByRole('definition').nth(1)).toHaveText('Port');
  await expect((await openEdit('Harbour')).getByLabel('Description')).toHaveValue(
    '**Tides** first.',
  );
  await page.keyboard.press('Escape');

  const allows = page.getByRole('switch', { name: 'May complete tasks' });
  await allows.click();
  await expect(allows).toBeChecked();
  await page.reload();
  await expect(allows).toBeChecked();

  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Restore', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Settings' }).first().click();
  const archived = page.getByRole('list', { name: 'Archived' });
  await expect(archived.getByRole('link', { name: /Harbour/ })).toBeVisible();
  await archived.getByRole('link', { name: /Harbour/ }).click();
  await page.getByRole('main').getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Restore', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Archive', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  const removal = page.getByRole('dialog', { name: 'Delete Harbour?' });
  const typed = removal.getByLabel('Type HARB');
  await typed.fill('Harbour');
  await page.keyboard.press('Enter');
  await expect(removal).toContainText('Type HARB to delete the project.');
  await expect(typed).toBeFocused();
  await typed.fill('HARB');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${docket.origin}/projects`);
  const archive = async (): Promise<void> => {
    await page.goto(`${docket.origin}/settings`);
  };
  await archive();
  const deleted = page.getByRole('list', { name: 'Deleted' });
  await expect(deleted.getByRole('listitem')).toContainText('Project');

  await page.goto(`${docket.origin}/projects`);
  const act = async (name: string, entry: string): Promise<void> => {
    await page.getByRole('button', { name: `Actions of ${name}` }).click();
    await page.getByRole('button', { name: entry, exact: true }).click();
  };
  await act('Port', 'Edit');
  await page.getByRole('dialog').getByLabel('Name').fill('Ports');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await act('Ports', 'Archive');
  await expect(page.getByRole('heading', { name: 'Ports' })).toHaveCount(0);
  await archive();
  await expect(archived.getByRole('listitem')).toContainText('Ports');
  await page.getByRole('button', { name: 'Restore Ports' }).click();
  await expect(archived).toHaveCount(0);
  await page.goto(`${docket.origin}/projects`);
  await expect(page.getByRole('main').getByRole('heading', { name: 'Ports' })).toBeVisible();
  await act('Ports', 'Delete');
  await page.getByRole('dialog').getByRole('button', { name: 'Delete workspace' }).click();
  await expect(page.getByRole('heading', { name: 'Ports' })).toHaveCount(0);
  await archive();
  await expect(deleted.getByRole('listitem')).toHaveCount(2);
});

test('AC-040 in part: the next task stays open when the answer about the last one is late', async ({
  page,
}) => {
  await owner.project('Anchor', 'ANCH');
  const first = await owner.task('ANCH', 'Pick a color');
  const second = await owner.task('ANCH', 'Order rope');
  await claude.use('cancel_task', { task: first, reason: 'No color' });
  await claude.use('cancel_task', { task: second, reason: 'Enough rope' });
  await page.goto(`${docket.origin}/inbox`);
  const list = page.getByRole('list', { name: 'Cancelled by agents' });
  await list.getByRole('link', { name: 'Pick a color' }).click();

  // The home page has its new content before the sidebar has.
  const late = Promise.withResolvers<undefined>();
  let answered = 0;
  await page.route('**/api/projects', async (route) => {
    await late.promise;
    await route.continue().catch(() => undefined);
    answered++;
  });
  await page.getByRole('region', { name: first }).getByRole('button', { name: 'Reopen' }).click();
  await expect(list).not.toContainText('Pick a color');
  await list.getByRole('link', { name: 'Order rope' }).click();
  await expect(page).toHaveURL(new RegExp(`/waiting/${second}$`));
  late.resolve(undefined);
  await expect.poll(() => answered).toBeGreaterThan(0);
  await page.waitForLoadState('networkidle');
  await expect(page).toHaveURL(new RegExp(`/waiting/${second}$`));
  await expect(page.getByRole('region', { name: second })).toBeVisible();
});

test('AC-040: the owner decides about each task on the home page', async ({ page }) => {
  await owner.project('Anchor', 'ANCH');
  await owner.project('Buoy', 'BUOY');
  await owner.project('Harbor', 'HARB');
  await owner.send('PATCH', '/api/projects/HARB', { agents_complete: true });
  const asked = await owner.task('ANCH', 'Pick a color');
  const { claim_id: claim } = (await claude.use('start_task', { task: asked })).data;
  await claude.use('ask_owner', { claim_id: claim, question: 'Which color?' });
  const accepted = await done('ANCH', 'Show tide times');
  const changed = await done('BUOY', 'Count the berths');
  await claude.use('update_task', {
    task: changed.id,
    changes: { description: 'Another goal.' },
    version: 1,
  });
  const cancelled = await owner.task('BUOY', 'Order rope');
  await claude.use('cancel_task', { task: cancelled, reason: 'Enough rope' });
  const reopened = await done('HARB', 'Draw the map');
  await claude.use('move_task', { task: reopened.id, to: 'ready', reason: 'One pier is missing' });
  const byAgent = await done('HARB', 'List the boats');
  await claude.use('move_task', { task: byAgent.id, to: 'completed' });

  await page.goto(`${docket.origin}/inbox`);
  const section = (id: string): Locator => page.getByRole('region', { name: id });
  const open = async (list: string, title: string): Promise<void> => {
    await page
      .getByRole('list', { name: list, exact: true })
      .getByRole('link', { name: title })
      .click();
  };
  await open('Waiting for you', 'Which color?');
  await section(asked).getByRole('textbox', { name: 'Your own answer' }).fill('Blue');
  await section(asked).getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByRole('list', { name: 'Waiting for you' })).not.toContainText(
    'Which color?',
  );

  await open('Waiting for you', 'Show tide times');
  await expect(section(accepted.id)).not.toContainText('An agent changed the title');
  await section(accepted.id).getByRole('button', { name: 'Complete' }).click();
  await expect(page.getByRole('list', { name: 'Waiting for you' })).not.toContainText(
    'Show tide times',
  );

  await open('Waiting for you', 'Count the berths');
  await expect(section(changed.id)).toContainText(
    'An agent changed the title or the description after the hand-over',
  );
  await section(changed.id).getByRole('button', { name: 'Send back' }).click();
  await page.getByRole('dialog').getByLabel('Comment').fill('Count again');
  await page.getByRole('dialog').getByRole('button', { name: 'Send back' }).click();
  await expect(page.getByRole('list', { name: 'Waiting for you' })).toHaveCount(0);

  await open('Cancelled by agents', 'Order rope');
  await section(cancelled).getByRole('button', { name: 'Reopen' }).click();
  await expect(page.getByRole('list', { name: 'Cancelled by agents' })).toHaveCount(0);

  await expect(page.getByRole('list', { name: 'Reopened by agents' })).toContainText(
    'Draw the map',
  );
  await open('Completed by agents', 'List the boats');
  await expect(section(byAgent.id)).toContainText(/Completed by.*Claude/);
  await expect(page).toHaveURL(new RegExp(`/waiting/${byAgent.id}$`));

  // A Completed task shows the change on its page, and an unchanged one does not.
  await claude.use('update_task', {
    task: byAgent.id,
    changes: { description: 'A goal after the end.' },
    version: 1,
  });
  await page.goto(`${docket.origin}/tasks/${byAgent.id}`);
  const note = page.getByText('An agent changed the title or the description');
  await expect(note).toBeVisible();
  await page.goto(`${docket.origin}/tasks/${accepted.id}`);
  await expect(page.getByRole('heading', { name: 'Show tide times' })).toBeVisible();
  await expect(note).toHaveCount(0);

  docket.advance(7 * 24 * 60 + 1);
  await page.goto(`${docket.origin}/inbox`);
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Completed by agents' })).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Reopened by agents' })).toHaveCount(0);
});

test('AC-044 in part: the pages fit on a phone, in both themes', async ({ page }) => {
  await owner.project('Harbor', 'HARB');
  await owner.project('Anchor', 'ANCH');
  const workspace = 'A workspace with a rather long name that must wrap';
  await owner.post('/api/workspaces', { name: workspace });
  await owner.send('PATCH', '/api/projects/ANCH', { archived: true });
  await owner.send('PATCH', '/api/projects/HARB', {
    repository: `https://github.com/octo/${'harbor'.repeat(12)}`,
    description: `Rules\n\n\`${'x'.repeat(120)}\``,
    agents_complete: true,
  });
  const { id } = await done('HARB', 'List the boats');
  await claude.use('move_task', { task: id, to: 'completed' });
  await page.setViewportSize({ width: 360, height: 740 });
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    for (const path of ['/projects', '/projects/HARB/settings', `/waiting/${id}`]) {
      await page.goto(docket.origin + path);
      await expect(page.locator('main h1').first()).toBeVisible();
      await expect(
        page
          .getByText(path === '/projects' ? workspace : 'Harbor')
          .filter({ visible: true })
          .first(),
      ).toBeVisible();
      const overflow = await page.evaluate(() =>
        [...document.querySelectorAll('html, main')].map(
          (element) => element.scrollWidth - element.clientWidth,
        ),
      );
      expect(overflow, path).toEqual([0, 0]);
      expect((await new AxeBuilder({ page }).analyze()).violations, path).toEqual([]);
    }
    await page.goto(`${docket.origin}/projects/HARB/settings`);
    const address = page.getByRole('link', { name: /^github\.com/ });
    expect((await address.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await page.goto(`${docket.origin}/projects`);
    for (const name of ['New workspace', 'Edit', 'Delete']) {
      if (name !== 'New workspace') {
        const menu = page.getByRole('button', { name: `Actions of ${workspace}` });
        expect((await menu.boundingBox())?.height).toBeGreaterThanOrEqual(44);
        await menu.click();
      }
      const button = page.getByRole('button', { name, exact: true });
      expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      await button.click();
      await expect(page.getByRole('dialog')).toBeVisible();
      expect((await new AxeBuilder({ page }).analyze()).violations, name).toEqual([]);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
  }
});

test('a row shows what the project is, what waits, who works and the next milestone', async ({
  page,
}) => {
  await owner.project('Harbor', 'HARB');
  await owner.project('Anchor', 'ANCH');
  await done('HARB', 'Show tide times');
  const next = await owner.task('HARB', 'Draw the map');
  await claude.use('start_task', { task: next });
  const reviewer = await Agent.connect(docket, (await owner.key('Claude Reviewer')).key);
  await reviewer.use('start_task', { task: await owner.task('HARB', 'List the boats') });
  await owner.post('/api/projects/HARB/milestones', { name: 'Pier', target: '2027-02-01' });
  await owner.send('PATCH', `/api/tasks/${next}`, { changes: { milestone: 1 } });
  await owner.task('ANCH', 'Paint it');
  await page.goto(`${docket.origin}/projects`);
  const entries = page.getByRole('table', { name: 'General' });
  // The first workspace is of Docket itself (R-067).
  await expect(page.locator('.workspace', { has: entries }).locator('.heading .actor')).toHaveText(
    'Docket',
  );
  const harbor = entries.getByRole('row').filter({ hasText: 'Harbor' });
  await expect(harbor.getByRole('cell')).toHaveText([
    'Pier, 1 Feb 2027',
    /^Claude.*Claude Reviewer$/,
    '1',
    '',
  ]);
  // Two keys of the same product have the same sign.
  await expect(harbor.locator('.actor')).toHaveText(['Claude', 'Claude Reviewer']);
  const anchor = entries.getByRole('row').filter({ hasText: 'Anchor' });
  await expect(anchor.getByRole('cell')).toHaveText(['', '', '', '1']);
  await expect(page.locator('main h1')).toHaveText('2 projects');

  await harbor.getByRole('link').click();
  const sidebar = page.getByRole('navigation');
  await expect(sidebar.locator('[aria-current]')).toContainText('Harbor');
  // The address of before leads to the page of the project.
  await page.goto(`${docket.origin}/projects/HARB/milestones`);
  await expect(page).toHaveURL(`${docket.origin}/projects/HARB`);
  await page.getByRole('main').getByRole('link', { name: 'Settings' }).click();
  await expect(page).toHaveURL(`${docket.origin}/projects/HARB/settings`);
  await page.goto(`${docket.origin}/projects/HARB/board`);
  await expect(page.locator(`main [data-move="${next}"]`)).toBeAttached();
});

test('the form keeps what the owner writes while an agent changes the project', async ({
  page,
}) => {
  await owner.project('Harbor', 'HARB');
  await page.goto(`${docket.origin}/projects/HARB/settings`);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Description').fill('Tides first');
  await claude.use('save_project', {
    project: 'HARB',
    name: 'Harbour',
    description: 'Of the agent',
  });
  await expect(page.locator('main h1')).toHaveText('Harbour');
  await expect(dialog.getByLabel('Description')).toHaveValue('Tides first');

  // Only what the owner changed is sent, so the name of the agent stays. While the answer is on
  // its way, the fields take no text that the end of the dialog would lose.
  const late = Promise.withResolvers<undefined>();
  await page.route('**/api/projects/HARB', async (route) => {
    if (route.request().method() === 'PATCH') {
      expect(route.request().postDataJSON()).toEqual({ description: 'Tides first' });
      await late.promise;
    }
    await route.continue();
  });
  await expect(dialog.locator('.field[inert]')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.locator('.field[inert]')).toHaveCount(4);
  late.resolve(undefined);
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('main h1')).toHaveText('Harbour');
  await expect(page.getByRole('region', { name: 'About' })).toContainText('Tides first');
});

test('the phone has the whole form of a new task on the board of a project', async ({ page }) => {
  await owner.project('Harbor', 'HARB');
  await owner.post('/api/projects/HARB/milestones', { name: 'Pier', target: '2027-02-01' });
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto(`${docket.origin}/projects/HARB/board`);
  const button = page.getByRole('main').getByRole('button', { name: 'New task' }).first();
  expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await button.click();
  const dialog = page.getByRole('dialog', { name: 'New task' });
  await dialog.getByLabel('Title').fill('Show tide times');
  await dialog.getByLabel('Description').fill('For the harbor');
  await dialog.getByLabel('Priority').selectOption({ label: 'High' });
  await dialog.getByLabel('Due').fill('2027-01-08');
  await dialog.getByLabel('Milestone').selectOption({ label: 'Pier' });
  await dialog.getByRole('button', { name: 'Create task' }).click();
  await expect(dialog).toHaveCount(0);
  expect((await owner.get('/api/tasks/HARB-1')).json()).toMatchObject({
    description: 'For the harbor',
    priority: 'high',
    due: '2027-01-08',
    milestone: { name: 'Pier' },
  });
});

test('a saved change shows also when the page cannot load again', async ({ page }) => {
  await owner.project('Harbor', 'HARB');
  await page.goto(`${docket.origin}/projects/HARB/settings`);
  const complete = page.getByRole('switch', { name: 'May complete tasks' });
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Name')).toHaveValue('Harbor');
  await page.route('**/api/projects/HARB', async (route) => {
    await (route.request().method() === 'GET'
      ? route.fulfill({ status: 500, json: { error: { code: 'failed', message: 'Broken' } } })
      : route.continue());
  });
  await dialog.getByLabel('Name').fill('  Harbour ');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  // As the server has it, without the spaces.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Harbour');
  const failed = page.waitForResponse((answer) => answer.status() === 500);
  await complete.click();
  await (await failed).finished();
  // The switch has shown the answer to the failed load by then.
  await page.waitForTimeout(200);
  await expect(complete).toBeChecked();
});

test('the list of a project has each of more than 1,000 tasks', async ({ page }) => {
  await owner.project('Harbor', 'HARB');
  for (let first = 1; first <= 1_001; first += 50) {
    const tasks = Array.from({ length: Math.min(50, 1_002 - first) }, (_, index) => ({
      project: 'HARB',
      title: `Task ${first + index}`,
    }));
    await claude.use('create_tasks', { tasks });
  }
  await page.goto(`${docket.origin}/projects/HARB/board?layout=list`);
  // Tasks of an agent start in Backlog.
  await page
    .getByRole('main')
    .getByRole('button', { name: /Backlog/ })
    .click();
  await expect(page.locator('main tr[data-task]')).toHaveCount(1_001);
});

test('a refused change of a project says why and keeps the text', async ({ page }) => {
  await owner.project('Harbor', 'HARB');
  await page.goto(`${docket.origin}/projects/HARB/settings`);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Repository').fill('not an address');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByLabel('Repository')).toHaveAccessibleDescription(/address/);
  await expect(dialog.getByLabel('Repository')).toHaveValue('not an address');
});

for (const colorScheme of ['light', 'dark'] as const) {
  for (const width of [360, 1280]) {
    test(`the pages of a project have no axe finding in ${colorScheme} at ${width} px`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width, height: 800 });
      await owner.project('Harbor', 'HARB');
      await done('HARB', 'Show tide times');
      const next = await owner.task('HARB', 'Draw the map');
      await claude.use('start_task', { task: next });
      await owner.post('/api/projects/HARB/milestones', { name: 'Pier', target: '2027-02-01' });
      for (const [path, text] of [
        ['/projects', 'Pier'],
        ['/projects/HARB/settings', 'May complete tasks'],
      ] as const) {
        await page.goto(docket.origin + path);
        await expect(page.getByRole('main')).toContainText(text);
        const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        expect(wide, path).toBeLessThanOrEqual(0);
        expect((await new AxeBuilder({ page }).analyze()).violations, path).toEqual([]);
      }
    });
  }
}

test('the lists of a description keep their numbers', async ({ page }) => {
  await owner.project('Harbor', 'HARB');
  const text = '1. Read the **rules** first\n2. Then start';
  await owner.send('PATCH', '/api/projects/HARB', { description: text });
  await owner.post('/api/projects/HARB/milestones', {
    name: 'Pier',
    description: text,
    horizon: 'now',
  });
  await page.goto(`${docket.origin}/projects/HARB/settings`);
  const items = page.locator('main .prose li');
  await expect(items).toHaveCount(4);
  for (const item of await items.all()) {
    await expect(item).toHaveCSS('display', 'list-item');
  }
});

test('the longest names fit on a small phone', async ({ page }) => {
  await owner.post('/api/workspaces', { name: 'w'.repeat(100) });
  await owner.post('/api/projects', { name: 'p'.repeat(100), key: 'LONG', workspace: 2 });
  await page.setViewportSize({ width: 320, height: 640 });
  for (const path of ['/projects', '/projects/LONG', '/projects/LONG/settings']) {
    await page.goto(docket.origin + path);
    await expect(page.getByRole('main').getByText('w'.repeat(100)).last()).toBeVisible();
    expect(
      await page.getByRole('main').evaluate((main) => main.scrollWidth - main.clientWidth),
      path,
    ).toBe(0);
  }
});

test('the focus goes to the title when a status or a workspace leaves', async ({ page }) => {
  await owner.project('Harbor', 'HARB');
  await claude.use('save_status', { project: 'HARB', category: 'ready', name: 'Low tide' });
  await owner.post('/api/workspaces', { name: 'Port' });
  const main = page.getByRole('main');
  const dialog = page.getByRole('dialog');
  await page.goto(`${docket.origin}/projects/HARB/settings`);
  await main.getByRole('button', { name: 'Edit status Low tide' }).press('Enter');
  await dialog.getByRole('button', { name: 'Remove' }).press('Enter');
  await dialog.getByRole('button', { name: 'Remove status' }).press('Enter');
  await expect(main.getByRole('heading', { name: 'Harbor', level: 1 })).toBeFocused();

  await page.goto(`${docket.origin}/projects`);
  await main.getByRole('button', { name: 'Actions of Port' }).press('Enter');
  await main.getByRole('button', { name: 'Delete', exact: true }).press('Enter');
  await dialog.getByRole('button', { name: 'Delete workspace' }).press('Enter');
  await expect(main.getByRole('heading', { name: '1 project', level: 1 })).toBeFocused();
});

test('the pages say why their newer data did not come', async ({ page }) => {
  await owner.project('Harbor', 'HARB');
  const main = page.getByRole('main');
  for (const [path, api] of [
    ['/projects', '**/api/projects'],
    ['/projects/HARB', '**/api/projects/HARB/tasks?*'],
    ['/projects/HARB/settings', '**/api/projects/HARB'],
  ] as const) {
    await page.goto(docket.origin + path);
    await expect(main.getByText('Harbor').filter({ visible: true }).first()).toBeVisible();
    await page.route(api, async (route) =>
      route.fulfill({
        status: 500,
        json: { error: { code: 'failed', message: 'Docket has an internal error.' } },
      }),
    );
    await owner.task('HARB', 'Paint the pier');
    await expect(main.getByRole('alert')).toHaveText('Docket has an internal error.');
    await expect(main.getByText('Harbor').filter({ visible: true }).first()).toBeVisible();
    await page.unroute(api);
  }
});
