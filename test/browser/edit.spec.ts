// Slice 5: the owner edits and deletes a task on its page, and sees who changed what.
import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type Page } from '@playwright/test';
import { Agent, Docket, PASSWORD, type Owner } from '../support/docket.ts';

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

async function openTask(page: Page, docket: Docket, id: string): Promise<void> {
  await page.goto(docket.origin);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
  await page.goto(`${docket.origin}/tasks/${id}`);
  await expect(page.getByRole('list', { name: 'Steps' })).toBeVisible();
}

test('the owner edits each field, and the history shows both values', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const blocker = await owner.task('HARB', 'Blocker');
  const id = await owner.task('HARB', 'Old title', 'Old text');
  await openTask(page, docket, id);
  await page.getByRole('button', { name: 'Edit' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Title')).toHaveValue('Old title');
  await dialog.getByLabel('Title').fill('New title');
  await dialog.getByLabel('Description').fill('New text');
  await dialog.getByLabel('Priority').selectOption('High');
  await dialog.getByLabel('Due date').fill('2027-01-31');
  await dialog.getByLabel('Labels').fill('map, night');
  await dialog.getByLabel('Blocked by').fill(blocker);
  for (const [index, text] of ['First', 'Second', 'Third'].entries()) {
    await dialog.getByRole('button', { name: 'Add item' }).click();
    await dialog.getByLabel(`Item ${index + 1}`, { exact: true }).fill(text);
  }
  await dialog.getByRole('button', { name: 'Move item 3 up' }).click();
  await dialog.getByRole('button', { name: 'Remove item 1' }).click();
  await dialog.getByRole('button', { name: 'Add link' }).click();
  await dialog.getByLabel('Address 1').fill('https://example.com/chart');
  await dialog.getByLabel('Name 1').fill('Chart');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);

  await expect(page.getByRole('heading', { name: 'New title' })).toBeVisible();
  await expect(page.getByText('Blocked', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Chart' })).toHaveAttribute(
    'href',
    'https://example.com/chart',
  );
  await expect(page.getByRole('link', { name: /HARB-1.*Blocker/ })).toBeVisible();
  const items = page.getByRole('checkbox');
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toHaveAccessibleName('Third');
  await items.nth(1).click();
  await expect(page.getByRole('checkbox', { name: 'Second' })).toBeChecked();
  const { data } = await agent.use('get_task', { task: id });
  expect(data).toMatchObject({
    task: { title: 'New title', description: 'New text', priority: 'high', due: '2027-01-31' },
    labels: ['map', 'night'],
    blocked_by: [{ id: blocker }],
    checklist: [
      { text: 'Third', done: false },
      { text: 'Second', done: true },
    ],
  });

  const activity = page.getByRole('list', { name: 'Activity' });
  const entry = activity.getByRole('listitem').filter({ hasText: 'Changed the description' });
  await entry.getByText('Show the change').click();
  await expect(entry).toContainText('Old text');
  await expect(entry).toContainText('New text');
  await expect(activity).toContainText('31 Jan 2027');
});

test('AC-017 in part: a refused edit keeps what the owner wrote and shows the current text', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const id = await owner.task('HARB', 'A task', 'First');
  await openTask(page, docket, id);
  await page.getByRole('button', { name: 'Edit' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Description').fill('Mine');
  await agent.use('update_task', { task: id, version: 1, changes: { description: 'Theirs' } });
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByRole('alert')).toContainText('changed');
  await expect(dialog).toContainText('Theirs');
  await expect(dialog.getByLabel('Description')).toHaveValue('Mine');
  await dialog.getByLabel('Description').fill('Both');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('Both', { exact: true }).first()).toBeVisible();
  expect((await agent.use('get_task', { task: id })).data.task?.description).toBe('Both');
});

test('a refused edit takes over what the owner did not change', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const id = await owner.task('HARB', 'A task', 'First');
  await openTask(page, docket, id);
  await page.getByRole('button', { name: 'Edit' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Title').fill('My title');
  const changes = { description: 'Theirs', checklist: [{ text: 'Their item' }] };
  await agent.use('update_task', { task: id, version: 1, changes });
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByRole('alert')).toContainText('changed');
  await expect(dialog.getByLabel('Description')).toHaveValue('Theirs');
  await expect(dialog.getByLabel('Item 1', { exact: true })).toHaveValue('Their item');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  const { data } = await agent.use('get_task', { task: id });
  expect(data).toMatchObject({
    task: { title: 'My title', description: 'Theirs' },
    checklist: [{ text: 'Their item' }],
  });
});

test('an item that both sides rewrote is open again', async ({ page, docket, owner, agent }) => {
  const id = await owner.task('HARB', 'A task');
  const start = { checklist: [{ text: 'Old', done: true }] };
  await owner.send('PATCH', `/api/tasks/${id}`, { version: 1, changes: start });
  await openTask(page, docket, id);
  await page.getByRole('button', { name: 'Edit' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Item 1', { exact: true }).fill('Mine');
  const changes = { checklist: [{ id: 1, text: 'Theirs' }] };
  await agent.use('update_task', { task: id, version: 2, changes });
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByRole('alert')).toContainText('changed');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  const { data } = await agent.use('get_task', { task: id });
  expect(data.checklist).toMatchObject([{ text: 'Mine', done: false }]);
});

test('a page shows that another one deleted the task', async ({ page, docket, owner }) => {
  const id = await owner.task('HARB', 'Wrong one');
  await openTask(page, docket, id);
  await owner.send('DELETE', `/api/tasks/${id}`);
  await expect(page.getByRole('alert')).toContainText(id);
  await expect(page.getByText('Wrong one')).toHaveCount(0);
});

test('the owner deletes a task after a confirmation', async ({ page, docket, owner }) => {
  const id = await owner.task('HARB', 'Wrong one');
  await openTask(page, docket, id);
  await page.getByRole('button', { name: 'Delete' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Back' }).click();
  await expect(dialog).toHaveCount(0);
  expect((await owner.get(`/api/tasks/${id}`)).status).toBe(200);
  await page.getByRole('button', { name: 'Delete' }).click();
  await dialog.getByRole('button', { name: 'Delete task' }).click();
  await expect(page.getByRole('heading', { name: 'Harbor' })).toBeVisible();
  await expect(page.getByText('Wrong one')).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Deleted' })).toContainText('Task');
});

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [360, 1280]) {
    test(`AC-044 in part: editing is accessible at ${width} px in ${scheme}`, async ({
      page,
      docket,
      owner,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height: 800 });
      const blocker = await owner.task('HARB', 'Blocker');
      const id = await owner.task('HARB', 'A task with a title that is quite long to read');
      const long = 'a'.repeat(120);
      const changes = {
        description: 'Text',
        checklist: [{ text: 'First', done: true }, { text: long }],
        labels: ['map', 'a label with several words'],
        links: [{ url: `https://example.com/${long}` }],
        blocked_by: [blocker],
      };
      await owner.send('PATCH', `/api/tasks/${id}`, { version: 1, changes });
      await openTask(page, docket, id);
      const check = async (): Promise<void> => {
        const { violations } = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
          .analyze();
        expect(violations.map((v) => `${v.id} ${v.nodes[0]?.html ?? ''}`)).toEqual([]);
        const sideways = await page.evaluate(() =>
          [document.documentElement, ...document.querySelectorAll('dialog[open]')].some(
            (node) => node.scrollWidth > node.clientWidth,
          ),
        );
        expect(sideways).toBe(false);
      };
      await page.getByText('Show the change').first().click();
      await check();
      await page.getByRole('button', { name: 'Edit' }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await check();
      await page.goto(`${docket.origin}/projects/HARB`);
      await expect(page.getByText('Blocked', { exact: true })).toBeVisible();
      await check();
    });
  }
}
