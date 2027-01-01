// Slice 12, part B1: saved views in the browser (R-034, R-035, R-044, AC-034).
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

async function open(page: Page, docket: Docket, path = '/'): Promise<void> {
  await page.goto(`${docket.origin}/login`);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await page.goto(docket.origin + path);
}

const views = (page: Page): Locator => page.getByRole('group', { name: 'Views' });
const main = (page: Page): Locator => page.getByRole('main');
const rows = (page: Page): Locator => main(page).locator('[data-task]');
const column = (page: Page, name: string): Locator =>
  page.getByRole('region', { name, exact: true });
const card = (page: Page, name: string, title: string): Locator =>
  column(page, name).getByRole('listitem').filter({ hasText: title });
const dialogOf = (page: Page, name: string): Locator => page.getByRole('dialog', { name });

async function addView(owner: Owner, view: Record<string, unknown>): Promise<void> {
  const answer = await owner.post('/api/views', {
    name: 'A view',
    scope: 'all',
    layout: 'list',
    ...view,
  });
  expect(answer.status, answer.text).toBe(201);
}

async function expectClean(page: Page, name: string): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, name).toBe(0);
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(violations.map((v) => `${name} ${v.id} ${v.nodes[0]?.html ?? ''}`)).toEqual([]);
}

test('an edit of a view keeps its limit to what only the owner can do', async ({
  page,
  docket,
  owner,
}) => {
  const id = await owner.task('HARB', 'For me', '', { priority: 'high' });
  await owner.send('PATCH', `/api/tasks/${id}`, { changes: { for_owner: true } });
  await owner.task('HARB', 'For an agent', '', { priority: 'high' });
  await addView(owner, { name: 'Mine', filter: { for_owner: true } });
  await open(page, docket, '/views/1');
  await expect(rows(page)).toHaveCount(1);
  await page.getByRole('button', { name: 'Edit view' }).click();
  const edit = dialogOf(page, 'Edit view');
  await edit.getByRole('checkbox', { name: 'High' }).check();
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(edit).toBeHidden();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText('For me');
});

test('AC-034: the owner makes a view, edits it and deletes it', async ({ page, docket, owner }) => {
  await owner.task('HARB', 'High one', '', { priority: 'high' });
  await owner.task('HARB', 'Normal one');
  await open(page, docket);
  await (await openPlaces(page)).getByRole('button', { name: 'New view' }).click();
  const dialog = dialogOf(page, 'New view');
  await dialog.getByLabel('Name').fill('High tasks');
  await dialog.getByLabel('Layout').selectOption({ label: 'List' });
  await dialog.getByRole('group', { name: 'Priority' }).getByLabel('High').check();
  await dialog.getByRole('button', { name: 'Create view' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(`${docket.origin}/views/1`);
  await expect(page.getByRole('heading', { name: 'High tasks' })).toBeVisible();
  // R-067: the creator is shown for each kind.
  await expect(main(page).locator('header')).toContainText('You');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText('High one');
  await expect(main(page)).toContainText('1 task');
  await openPlaces(page);
  await expect(views(page).getByRole('link', { name: 'High tasks' })).toHaveAttribute(
    'aria-current',
    'true',
  );
  await page.reload();
  await expect(rows(page)).toHaveCount(1);

  await page.getByRole('button', { name: 'Edit view' }).click();
  const edit = dialogOf(page, 'Edit view');
  await expect(edit.getByLabel('Name')).toHaveValue('High tasks');
  await expect(edit.getByRole('group', { name: 'Priority' }).getByLabel('High')).toBeChecked();
  await edit.getByLabel('Name').fill('All tasks');
  await edit.getByRole('group', { name: 'Priority' }).getByLabel('High').uncheck();
  await edit.getByLabel('Sort').selectOption({ label: 'Title' });
  await edit.getByLabel('Direction').selectOption({ label: 'Descending' });
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'All tasks' })).toBeVisible();
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).first()).toContainText('Normal one');

  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  const remove = dialogOf(page, 'Delete All tasks');
  await remove.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByRole('heading', { name: 'All tasks' })).toBeVisible();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await remove.getByRole('button', { name: 'Delete view' }).click();
  await expect(page).toHaveURL(`${docket.origin}/board`);
  await openPlaces(page);
  await expect(views(page).getByRole('link')).toHaveCount(0);
  await expect(views(page).getByRole('button', { name: 'New view' })).toBeVisible();

  await page.goto(`${docket.origin}/views/1`);
  await expect(main(page).getByRole('alert')).toHaveText('There is no view 1.');
});

test('the dialog shows what the server refuses, and each part of a filter', async ({
  page,
  docket,
  owner,
}) => {
  await open(page, docket, '/board');
  await openPlaces(page);
  await views(page).getByRole('button', { name: 'New view' }).click();
  const dialog = dialogOf(page, 'New view');
  await dialog.getByLabel('Name').fill('Picky');
  await dialog.getByLabel('Scope').selectOption({ label: 'Projects' });
  await dialog.getByRole('button', { name: 'Create view' }).click();
  const scope = dialog.getByLabel('Scope');
  await expect(scope).toHaveAttribute('aria-invalid', 'true');
  await expect(scope).toBeFocused();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await dialog.getByRole('group', { name: 'Projects' }).getByLabel('Harbor').check();
  await expect(scope).not.toHaveAttribute('aria-invalid');
  await dialog.getByRole('group', { name: 'Category' }).getByLabel('Ready').check();
  await dialog.getByRole('group', { name: 'Status' }).getByLabel('Ready').check();
  await dialog.getByRole('group', { name: 'Created by' }).getByLabel('Owner').check();
  await dialog.getByLabel('Text', { exact: true }).fill('pier');
  await dialog.getByLabel('Labels').fill('one, two');
  await dialog.getByLabel('Due', { exact: true }).selectOption({ label: 'Between' });
  await dialog.getByLabel('Due from').fill('2027-01-05');
  await dialog.getByRole('combobox', { name: 'Completed' }).selectOption({ label: 'This week' });
  await dialog.getByLabel('Claim').selectOption({ label: 'Held' });
  await dialog.getByRole('button', { name: 'Create view' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const saved = (await owner.get('/api/views/1')).json() as Record<string, unknown>;
  expect(saved).toMatchObject({ name: 'Picky', layout: 'board', scope: { projects: ['HARB'] } });
  expect(saved['filter']).toEqual({
    categories: ['ready'],
    statuses: [2],
    created_by: [{ kind: 'owner' }],
    text: 'pier',
    labels: ['one', 'two'],
    due: { from: '2027-01-05' },
    completed: 'this_week',
    claim: 'held',
  });

  // An edit keeps each part that the owner does not change.
  await page.getByRole('button', { name: 'Edit view' }).click();
  const edit = dialogOf(page, 'Edit view');
  await edit.getByLabel('Text', { exact: true }).fill('quay');
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const edited = (await owner.get('/api/views/1')).json() as Record<string, unknown>;
  expect(edited['filter']).toEqual({ ...(saved['filter'] as object), text: 'quay' });
});

test('a board is saved as a view with its scope', async ({ page, docket, owner }) => {
  await owner.task('HARB', 'Show tide times');
  await open(page, docket, '/projects/HARB/board');
  const dialog = dialogOf(page, 'Filter');
  const save = async (name: string): Promise<void> => {
    await main(page).getByRole('button', { name: 'Filter' }).click();
    await dialog.getByRole('button', { name: 'Save as view' }).click();
    await dialog.getByLabel('Name').fill(name);
    await dialog.getByRole('button', { name: 'Create view' }).click();
    await expect(page.getByRole('heading', { name })).toBeVisible();
    await expect(card(page, 'Ready', 'Show tide times')).toBeVisible();
  };
  await save('Harbor board');
  await page.goto(`${docket.origin}/board`);
  await save('Every board');
  expect((await owner.get('/api/views/1')).json()).toMatchObject({
    scope: { projects: ['HARB'] },
    layout: 'board',
  });
  expect((await owner.get('/api/views/2')).json()).toMatchObject({ scope: 'all', layout: 'board' });
});

test('AC-035: a drag and the Move button work on a view board', async ({ page, docket, owner }) => {
  const id = await owner.task('HARB', 'Show tide times');
  await addView(owner, { name: 'Moving', layout: 'board' });
  await open(page, docket, '/views/1');
  await card(page, 'Ready', 'Show tide times').dragTo(column(page, 'Active'));
  await expect(card(page, 'Active', 'Show tide times')).toBeVisible();
  await page.reload();
  await expect(card(page, 'Active', 'Show tide times')).toBeVisible();
  await page.getByRole('button', { name: `Move ${id}` }).click();
  await dialogOf(page, `Move ${id}`).getByRole('button', { name: 'Ready' }).click();
  await expect(card(page, 'Ready', 'Show tide times')).toBeVisible();
});

test('a view of an agent appears without a reload, with its creator', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  await owner.task('HARB', 'Show tide times');
  await open(page, docket, '/board');
  await openPlaces(page);
  await expect(views(page).getByRole('button', { name: 'New view' })).toBeVisible();
  const saved = await agent.use('save_view', { name: 'By an agent', scope: 'all', layout: 'list' });
  expect(saved.ok).toBe(true);
  await views(page).getByRole('link', { name: 'By an agent' }).click();
  await expect(rows(page)).toHaveCount(1);
  await expect(main(page).locator('header')).toContainText('Claude');
  const renamed = await agent.use('save_view', { view: 1, name: 'Renamed' });
  expect(renamed.ok).toBe(true);
  await expect(page.getByRole('heading', { name: 'Renamed' })).toBeVisible();
});

test('a list view grows on request', async ({ page, docket, owner }) => {
  for (let count = 1; count <= 55; count++) {
    await owner.task('HARB', `Task ${count}`);
  }
  await addView(owner, {});
  await open(page, docket, '/views/1');
  await expect(rows(page)).toHaveCount(50);
  await expect(main(page)).toContainText('55 tasks');
  await page.getByRole('button', { name: 'Show more' }).click();
  await expect(rows(page)).toHaveCount(55);
});

test('AC-057 in part: a hostile view name is text', async ({ page, docket, owner }) => {
  const name = '<img src=x onerror="document.title=\'taken\'">';
  await addView(owner, { name });
  await open(page, docket, '/views/1');
  await expect(page.getByRole('heading', { name })).toBeVisible();
  await openPlaces(page);
  await expect(views(page).getByRole('link')).toHaveText(name);
  await expect(page.locator('img')).toHaveCount(0);
  await expect(page).toHaveTitle(`${name} · Docket`);
});

test('R-044: views on a phone, through More, in both themes', async ({ page, docket, owner }) => {
  await owner.task('HARB', `needle ${'wide'.repeat(40)}`, '', { priority: 'high' });
  await addView(owner, { name: `A list ${'long'.repeat(20)}` });
  await addView(owner, { name: 'A board', layout: 'board' });
  await page.setViewportSize({ width: 390, height: 800 });
  await open(page, docket);
  const more = async (): Promise<Locator> => {
    await page.getByRole('navigation').getByRole('link', { name: 'More' }).click();
    await expect(page.getByRole('heading', { name: 'More' })).toBeVisible();
    return main(page);
  };
  await (await more()).getByRole('link', { name: 'A board' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'A board' })).toBeVisible();
  await expect(main(page).getByRole('button', { name: 'New view' })).toHaveCount(0);
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await page.goto(`${docket.origin}/views/2`);
    await expect(card(page, 'Ready', 'needle')).toBeVisible();
    await expectClean(page, `${colorScheme} board`);
    await page.goto(`${docket.origin}/views/1`);
    await expect(rows(page)).toHaveCount(1);
    await expectClean(page, `${colorScheme} list`);
    await page.getByRole('button', { name: 'Edit view' }).click();
    const edit = dialogOf(page, 'Edit view');
    await edit.getByLabel('Scope').selectOption({ label: 'Projects' });
    await edit.getByLabel('Due', { exact: true }).selectOption({ label: 'Between' });
    await expectClean(page, `${colorScheme} dialog`);
    for (const control of await edit.locator('button, select, input:not([type=checkbox])').all()) {
      expect((await control.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    }
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  await (await more()).getByRole('button', { name: 'New view' }).click();
  const created = dialogOf(page, 'New view');
  await created.getByLabel('Name').fill('From the phone');
  await created.getByLabel('Layout').selectOption({ label: 'List' });
  await created.getByRole('button', { name: 'Create view' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'From the phone' })).toBeVisible();
});

interface Stored {
  name: string;
  scope: unknown;
  filter: Record<string, unknown>;
  sort: unknown;
  layout: string;
}

async function stored(owner: Owner): Promise<Stored> {
  return (await owner.get('/api/views/1')).json() as Stored;
}

async function saveByAgent(agent: Agent, view: Record<string, unknown>): Promise<void> {
  const saved = await agent.use('save_view', {
    name: 'By an agent',
    scope: 'all',
    layout: 'list',
    ...view,
  });
  expect(saved.ok, JSON.stringify(saved.data)).toBe(true);
}

async function addStatus(owner: Owner, key: string, name: string): Promise<number> {
  const answer = await owner.post(`/api/projects/${key}/statuses`, { category: 'active', name });
  return (answer.json() as { status: number }).status;
}

async function editView(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Edit view' }).click();
  return dialogOf(page, 'Edit view');
}

async function saveDialog(page: Page): Promise<void> {
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

test('R-067: a form that is open keeps the key that was renamed', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const codex = await owner.key('Codex');
  await saveByAgent(agent, { filter: { created_by: [{ kind: 'agent', name: 'Codex' }] } });
  await open(page, docket, '/views/1');
  const edit = await editView(page);
  const creators = edit.getByRole('group', { name: 'Created by' });
  await expect(creators.getByLabel('Codex')).toBeChecked();
  expect((await owner.send('PATCH', `/api/keys/${codex.number}`, { name: 'Codex2' })).status).toBe(
    200,
  );
  await owner.key('Codex');
  await edit.getByRole('group', { name: 'Priority' }).getByLabel('High').check();
  await saveDialog(page);
  expect((await stored(owner)).filter).toEqual({
    priorities: ['high'],
    created_by: [{ kind: 'agent', name: 'Codex2', key: codex.number }],
  });
});

test('a status filter of an agent is shown in each scope, and can be removed', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  await owner.project('Anchor', 'ANCH');
  const playtest = await addStatus(owner, 'HARB', 'Playtest');
  await saveByAgent(agent, { filter: { statuses: [playtest] } });
  await open(page, docket, '/views/1');
  let edit = await editView(page);
  let statuses = edit.getByRole('group', { name: 'Status' });
  await expect(statuses.getByRole('checkbox')).toHaveCount(1);
  await expect(statuses.getByLabel('Harbor: Playtest')).toBeChecked();

  // Another scope keeps what is checked.
  await edit.getByLabel('Scope').selectOption({ label: 'Projects' });
  await edit.getByRole('group', { name: 'Projects' }).getByLabel('Anchor').check();
  await expect(statuses.getByLabel('Harbor: Playtest')).toBeChecked();
  await saveDialog(page);
  expect(await stored(owner)).toMatchObject({
    scope: { projects: ['ANCH'] },
    filter: { statuses: [playtest] },
  });

  edit = await editView(page);
  statuses = edit.getByRole('group', { name: 'Status' });
  await statuses.getByLabel('Harbor: Playtest').uncheck();
  await saveDialog(page);
  expect((await stored(owner)).filter).toEqual({});
});

test('AC-086: too many choices have their error at the choices', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const milestones = await Promise.all(
    Array.from({ length: 50 }, async (_, index) => {
      const input = { name: `Pier ${index}`, horizon: 'now' };
      const answer = await owner.post('/api/projects/HARB/milestones', input);
      return (answer.json() as { milestone: number }).milestone;
    }),
  );
  await saveByAgent(agent, { filter: { milestones } });
  await open(page, docket, '/views/1');
  const edit = await editView(page);
  const without = edit.getByLabel('No milestone');
  await without.check();
  await edit.getByRole('button', { name: 'Save' }).click();
  const first = edit.getByRole('group', { name: 'Milestone' }).getByRole('checkbox').first();
  await expect(first).toHaveAttribute('aria-invalid', 'true');
  await expect(first).toHaveAccessibleDescription(/50/);
  await expect(first).toBeFocused();
  await expect(edit.getByRole('alert')).toHaveCount(0);
  await without.uncheck();
  await expect(first).not.toHaveAttribute('aria-invalid');
});

test('a view of deleted statuses shows that, and the owner can remove it', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const playtest = await addStatus(owner, 'HARB', 'Playtest');
  const other = await addStatus(owner, 'HARB', 'Other');
  await saveByAgent(agent, { filter: { statuses: [playtest] } });
  const removed = await owner.send('DELETE', `/api/projects/HARB/statuses/${playtest}`, {
    target: other,
  });
  expect(removed.status, removed.text).toBe(200);
  await open(page, docket, '/views/1');
  let edit = await editView(page);
  await expect(edit.getByRole('group', { name: 'Status' }).getByRole('checkbox')).toHaveCount(1);
  await expect(edit.getByLabel('Deleted status')).toBeChecked();
  await edit.getByLabel('Scope').selectOption({ label: 'Projects' });
  await edit.getByRole('group', { name: 'Projects' }).getByLabel('Harbor').check();
  await expect(edit.getByLabel('Deleted status')).toBeChecked();
  await edit.getByRole('group', { name: 'Priority' }).getByLabel('High').check();
  await saveDialog(page);
  expect((await stored(owner)).filter).toEqual({ statuses: [], priorities: ['high'] });

  edit = await editView(page);
  await edit.getByLabel('Deleted status').uncheck();
  await saveDialog(page);
  expect((await stored(owner)).filter).toEqual({ priorities: ['high'] });
});

test('the owner can remove the creator kind system', async ({ page, docket, owner, agent }) => {
  await saveByAgent(agent, { filter: { created_by: [{ kind: 'owner' }, { kind: 'system' }] } });
  await open(page, docket, '/views/1');
  const edit = await editView(page);
  const creators = edit.getByRole('group', { name: 'Created by' });
  await expect(creators.getByLabel('Docket')).toBeChecked();
  await creators.getByLabel('Docket').uncheck();
  await saveDialog(page);
  expect((await stored(owner)).filter).toEqual({ created_by: [{ kind: 'owner' }] });
});

test('each field that an agent set is in the form, and a save keeps it', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  await owner.project('Anchor', 'ANCH');
  await owner.project('Pier', 'PIER');
  const playtest = await addStatus(owner, 'HARB', 'Playtest');
  const mooring = await addStatus(owner, 'PIER', 'Mooring');
  const former = await owner.key('Former');
  await saveByAgent(agent, {
    scope: { projects: ['ANCH', 'HARB'] },
    filter: {
      text: 'tide times',
      categories: ['ready', 'active'],
      statuses: [playtest, mooring],
      priorities: ['urgent', 'high'],
      labels: ['night shift', 'map'],
      due: { from: '2027-01-05' },
      completed: { to: '2027-02-01' },
      created_by: [
        { kind: 'owner' },
        { kind: 'agent', name: 'Former' },
        { kind: 'agent' },
        { kind: 'system' },
      ],
      claim: 'stale',
    },
    sort: { by: 'due', descending: true },
    layout: 'board',
  });
  for (const answer of [
    await owner.post(`/api/keys/${former.number}/revoke`),
    await owner.send('PATCH', '/api/projects/ANCH', { archived: true }),
  ]) {
    expect(answer.status, answer.text).toBe(200);
  }
  const before = await stored(owner);
  await open(page, docket, '/views/1');
  let edit = await editView(page);
  const group = (name: string): Locator => edit.getByRole('group', { name, exact: true });
  for (const [name, checked] of [
    ['Projects', ['Anchor', 'Harbor']],
    ['Category', ['Ready', 'Active']],
    ['Status', ['Harbor: Playtest', 'Pier: Mooring']],
    ['Priority', ['Urgent', 'High']],
    ['Created by', ['Owner', 'Former', 'Any agent', 'Docket']],
  ] as const) {
    await expect(group(name).getByRole('checkbox', { checked: true })).toHaveCount(checked.length);
    for (const label of checked) {
      await expect(group(name).getByLabel(label)).toBeChecked();
    }
  }
  await expect(edit.getByLabel('Text', { exact: true })).toHaveValue('tide times');
  await expect(edit.getByLabel('Labels')).toHaveValue('night shift, map');
  await expect(edit.getByLabel('Due from')).toHaveValue('2027-01-05');
  await expect(edit.getByLabel('Completed to')).toHaveValue('2027-02-01');
  await expect(edit.getByLabel('Claim')).toHaveValue('stale');
  await expect(edit.getByLabel('Sort')).toHaveValue('due');
  await expect(edit.getByLabel('Direction')).toHaveValue('desc');
  await expect(edit.getByLabel('Layout')).toHaveValue('board');
  await saveDialog(page);
  expect(await stored(owner)).toEqual(before);

  // A change of one field sends the whole filter. Each other part stays.
  edit = await editView(page);
  await edit.getByLabel('Claim').selectOption({ label: 'Held' });
  await saveDialog(page);
  expect(await stored(owner)).toEqual({ ...before, filter: { ...before.filter, claim: 'held' } });
});
