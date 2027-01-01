// Slice 5: the owner edits and deletes a task on its page, and sees who changed what.
import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type Page } from '@playwright/test';
import { Agent, Docket, PASSWORD, type Owner } from '../support/docket.ts';
import { taskState } from '../support/frame.ts';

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
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await page.goto(`${docket.origin}/tasks/${id}`);
  await expect(taskState(page)).toBeVisible();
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
  const form = page.getByRole('form', { name: /^Edit/ });
  await expect(form.getByLabel('Title')).toHaveValue('Old title');
  await form.getByLabel('Title').fill('New title');
  await form.getByLabel('Description').fill('New text');
  await form.getByLabel('Priority').selectOption('High');
  await form.getByLabel('Due date').fill('2027-01-31');
  await form.getByLabel('Labels').fill('map, night');
  await form.getByLabel('Blocked by').fill(blocker);
  for (const [index, text] of ['First', 'Second', 'Third'].entries()) {
    await form.getByRole('button', { name: 'Add item' }).click();
    await form.getByLabel(`Item ${index + 1}`, { exact: true }).fill(text);
  }
  await form.getByRole('button', { name: 'Move item 3 up' }).click();
  await form.getByRole('button', { name: 'Remove item 1' }).click();
  await form.getByRole('button', { name: 'Add link' }).click();
  await form.getByLabel('Address 1').fill('https://example.com/chart');
  await form.getByLabel('Name 1').fill('Chart');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toHaveCount(0);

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
  const form = page.getByRole('form', { name: /^Edit/ });
  await form.getByLabel('Description').fill('Mine');
  await agent.use('update_task', { task: id, version: 1, changes: { description: 'Theirs' } });
  await form.getByRole('button', { name: 'Save' }).click();
  const yours = page.getByLabel('Your description');
  await expect(page.getByRole('region', { name: 'description' })).toContainText('Theirs');
  await expect(yours).toHaveValue('Mine');
  await yours.fill('Both');
  await page.getByRole('button', { name: 'Save yours' }).click();
  await expect(yours).toHaveCount(0);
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
  const form = page.getByRole('form', { name: /^Edit/ });
  await form.getByLabel('Title').fill('My title');
  const changes = { description: 'Theirs', checklist: [{ text: 'Their item' }] };
  await agent.use('update_task', { task: id, version: 1, changes });
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByRole('alert')).toContainText('changed');
  await expect(form.getByLabel('Description')).toHaveValue('Theirs');
  await expect(form.getByLabel('Item 1', { exact: true })).toHaveValue('Their item');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toHaveCount(0);
  const { data } = await agent.use('get_task', { task: id });
  expect(data).toMatchObject({
    task: { title: 'My title', description: 'Theirs' },
    checklist: [{ text: 'Their item' }],
  });
});

test('the owner takes over the current text of a refused edit', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const id = await owner.task('HARB', 'A task', 'First');
  await openTask(page, docket, id);
  await page.getByRole('button', { name: 'Edit' }).click();
  const form = page.getByRole('form', { name: /^Edit/ });
  await expect(form.getByLabel('Title')).toBeFocused();
  await form.getByLabel('Description').fill('Mine');
  await agent.use('update_task', { task: id, version: 1, changes: { description: 'Theirs' } });
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { name: 'Claude changed the description' })).toBeFocused();
  await expect(page.locator('mark')).toHaveText('Theirs');
  await page.getByRole('button', { name: 'Keep this' }).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Edit' })).toBeFocused();
  expect((await agent.use('get_task', { task: id })).data.task).toMatchObject({
    description: 'Theirs',
    version: 2,
  });
});

test('the current text of a refused edit stays when another field is wrong', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const id = await owner.task('HARB', 'A task', 'First');
  await openTask(page, docket, id);
  await page.getByRole('button', { name: 'Edit' }).click();
  const form = page.getByRole('form', { name: /^Edit/ });
  await form.getByLabel('Description').fill('Mine');
  await form.getByRole('button', { name: 'Add item' }).click();
  await form.getByLabel('Item 1', { exact: true }).fill('My item');
  await form.getByLabel('Blocked by').fill('HARB-99');
  const changes = { description: 'Theirs', checklist: [{ text: 'Their item' }] };
  await agent.use('update_task', { task: id, version: 1, changes });
  await form.getByRole('button', { name: 'Save' }).click();
  const checklist = page.getByRole('region', { name: 'checklist' });
  await expect(checklist.getByLabel('Item 1', { exact: true })).toHaveValue('My item');
  await checklist.getByRole('button', { name: 'Keep this' }).click();
  await expect(checklist).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'description' })).toContainText('Theirs');
  await page.getByRole('button', { name: 'Save yours' }).click();
  const blockedBy = form.getByLabel('Blocked by');
  await expect(blockedBy).toHaveAccessibleDescription('There is no task HARB-99.');
  await expect(blockedBy).toBeFocused();
  await expect(form.getByLabel('Description')).toHaveValue('Mine');
  await expect(form.getByLabel('Item 1', { exact: true })).toHaveValue('Their item');
});

test('editing keeps a comment that is not sent', async ({ page, docket, owner }) => {
  const id = await owner.task('HARB', 'A task', 'First');
  await openTask(page, docket, id);
  await page.getByLabel('Comment').fill('Half of a thought');
  await page.getByRole('button', { name: 'Edit' }).click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByLabel('Comment', { exact: true })).toHaveValue('Half of a thought');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Activity' })).toContainText('Half of a thought');
  await expect(page.getByLabel('Comment', { exact: true })).toHaveValue('');
});

test('an edit that is not saved is still there after another page', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const id = await owner.task('HARB', 'A task', 'First');
  await openTask(page, docket, id);
  await page.getByRole('button', { name: 'Edit' }).click();
  const form = page.getByRole('form', { name: /^Edit/ });
  await form.getByLabel('Description').fill('Mine');
  await agent.use('update_task', { task: id, version: 1, changes: { description: 'Theirs' } });
  await form.getByRole('button', { name: 'Save' }).click();
  const yours = page.getByLabel('Your description');
  await expect(yours).toHaveValue('Mine');
  await page.getByRole('navigation').getByRole('link', { name: 'Plan', exact: true }).click();
  await expect(page.getByRole('heading', { name: '1 next' })).toBeVisible();
  await page.goBack();
  await expect(yours).toHaveValue('Mine');
  // The conflict is not forgotten, so the owner does not write over it without a word.
  await expect(page.getByRole('region', { name: 'description' })).toContainText('Theirs');

  await page.getByRole('button', { name: 'Keep this' }).click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await expect(form.getByLabel('Description')).toHaveValue('Theirs');
  await page.getByRole('navigation').getByRole('link', { name: 'Plan', exact: true }).click();
  await expect(page.getByRole('heading', { name: '1 next' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'A task' })).toBeVisible();
  await expect(form).toHaveCount(0);
});

test('AC-083: a new change during the choice shows the conflict again', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const id = await owner.task('HARB', 'A task', 'Red 😃');
  await openTask(page, docket, id);
  await page.getByRole('button', { name: 'Edit' }).click();
  await page.getByRole('form', { name: /^Edit/ }).getByLabel('Description').fill('Blue paint');
  await agent.use('update_task', { task: id, version: 1, changes: { description: 'Red 😀' } });
  await page.getByRole('button', { name: 'Save' }).click();
  // The two signs have the same first half.
  await expect(page.locator('mark')).toHaveText('😀');
  await agent.use('update_task', { task: id, version: 2, changes: { description: 'No paint' } });
  await page.getByRole('button', { name: 'Save yours' }).click();
  await expect(page.locator('mark')).toHaveText('No paint');
  expect((await agent.use('get_task', { task: id })).data.task?.description).toBe('No paint');
  await page.getByLabel('Your description').fill('Blue paint, twice');
  await page.getByRole('button', { name: 'Save yours' }).click();
  await expect(page.getByLabel('Your description')).toHaveCount(0);
  expect((await agent.use('get_task', { task: id })).data.task).toMatchObject({
    description: 'Blue paint, twice',
    version: 4,
  });
  const history = page.getByRole('list', { name: 'Activity' });
  await expect(history).toContainText('Red 😀');
  await expect(history).toContainText('Blue paint, twice');
});

for (const [name, field] of [
  ['Description', 'Description'],
  ['Done when', 'Item 1'],
  ['Label', 'Labels'],
  ['Link', 'Address 1'],
  ['Blocker', 'Blocked by'],
  ['Pull request', 'Pull requests'],
] as const) {
  test(`the owner adds with "${name}" and starts at its field`, async ({ page, docket, owner }) => {
    const id = await owner.task('HARB', 'A task');
    await openTask(page, docket, id);
    await page.getByRole('button', { name: 'Add to the task' }).click();
    await page.getByRole('main').getByRole('button', { name, exact: true }).click();
    await expect(page.getByRole('form').getByLabel(field, { exact: true })).toBeFocused();
  });
}

test('an item that both sides added keeps the tick of the agent', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const id = await owner.task('HARB', 'A task');
  await openTask(page, docket, id);
  await page.getByRole('button', { name: 'Edit' }).click();
  const form = page.getByRole('form', { name: /^Edit/ });
  await form.getByLabel('Description').fill('Mine');
  await form.getByRole('button', { name: 'Add item' }).click();
  await form.getByLabel('Item 1', { exact: true }).fill('Same');
  const changes = { checklist: [{ text: 'Same', done: true }] };
  await agent.use('update_task', { task: id, version: 1, changes });
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByRole('alert')).toContainText('changed');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toHaveCount(0);
  const { data } = await agent.use('get_task', { task: id });
  expect(data.task).toMatchObject({ description: 'Mine' });
  expect(data.checklist).toMatchObject([{ id: 1, text: 'Same', done: true }]);
});

test('an item of now that the owner had rewritten comes back with its tick', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const id = await owner.task('HARB', 'A task');
  const old = { checklist: [{ text: 'Old', done: true }] };
  await agent.use('update_task', { task: id, version: 1, changes: old });
  await openTask(page, docket, id);
  await page.getByRole('button', { name: 'Edit' }).click();
  await page.getByLabel('Item 1', { exact: true }).fill('Mine');
  const changes = { checklist: [{ id: 1, text: 'Old' }, { text: 'Extra' }] };
  await agent.use('update_task', { task: id, version: 2, changes });
  await page.getByRole('button', { name: 'Save' }).click();
  const checklist = page.getByRole('region', { name: 'checklist' });
  await checklist.getByRole('button', { name: 'Add item' }).click();
  await checklist.getByLabel('Item 2', { exact: true }).fill('Old');
  await page.getByRole('button', { name: 'Save yours' }).click();
  await expect(checklist).toHaveCount(0);
  const { data } = await agent.use('get_task', { task: id });
  expect(data.checklist).toMatchObject([
    { text: 'Mine', done: false },
    { id: 1, text: 'Old', done: true },
  ]);
});

test('nothing changes in the form while it is on the way', async ({ page, docket, owner }) => {
  const id = await owner.task('HARB', 'A task', 'First');
  await openTask(page, docket, id);
  await page.getByRole('button', { name: 'Edit' }).click();
  const form = page.locator('form.edit-task');
  const title = form.locator('[name="title"]');
  await title.fill('Mine');
  const { promise, resolve } = Promise.withResolvers<undefined>();
  await page.route(`**/api/tasks/${id}`, async (route) => {
    await promise;
    await route.abort();
  });
  await title.press('Enter');
  await expect(form).toHaveAttribute('inert');
  await page.keyboard.type(' and more');
  await expect(title).toHaveValue('Mine');
  resolve(undefined);
  await expect(form.getByRole('alert')).toBeVisible();
  // The owner goes on where they were.
  await expect(title).toBeFocused();
  await page.unroute(`**/api/tasks/${id}`);
  await title.press('Enter');
  await expect(form).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Mine', level: 1 })).toBeVisible();
});

test('nothing changes in a conflict while it is on the way', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const id = await owner.task('HARB', 'A task', 'First');
  await openTask(page, docket, id);
  await page.getByRole('button', { name: 'Edit' }).click();
  await page.getByRole('form', { name: /^Edit/ }).getByLabel('Description').fill('Mine');
  await agent.use('update_task', { task: id, version: 1, changes: { description: 'Theirs' } });
  await page.getByRole('button', { name: 'Save' }).click();
  const yours = page.locator('textarea[name="description"]');
  await expect(page.getByRole('heading', { name: 'Claude changed the description' })).toBeVisible();
  const { promise, resolve } = Promise.withResolvers<undefined>();
  await page.route(`**/api/tasks/${id}`, async (route) => {
    await promise;
    await route.continue();
  });
  await yours.press('ControlOrMeta+End');
  await page.getByRole('button', { name: 'Save yours' }).click();
  await expect(page.locator('.clash')).toHaveAttribute('inert');
  await page.keyboard.type(' and more');
  await expect(yours).toHaveValue('Mine');
  resolve(undefined);
  await expect(yours).toHaveCount(0);
  expect((await agent.use('get_task', { task: id })).data.task?.description).toBe('Mine');
});

test('an item that both sides rewrote is open again', async ({ page, docket, owner, agent }) => {
  const id = await owner.task('HARB', 'A task');
  const start = { checklist: [{ text: 'Old', done: true }] };
  await owner.send('PATCH', `/api/tasks/${id}`, { version: 1, changes: start });
  await openTask(page, docket, id);
  await page.getByRole('button', { name: 'Edit' }).click();
  const form = page.getByRole('form', { name: /^Edit/ });
  await form.getByLabel('Item 1', { exact: true }).fill('Mine');
  const changes = {
    checklist: [
      { id: 1, text: 'Theirs' },
      { text: 'Theirs too', done: true },
    ],
  };
  await agent.use('update_task', { task: id, version: 2, changes });
  const theirs = (await agent.use('get_task', { task: id })).data.checklist[1]?.id;
  await form.getByRole('button', { name: 'Save' }).click();
  // The owner can still take from both.
  const checklist = page.getByRole('region', { name: 'checklist' });
  await expect(checklist).toContainText('Theirs');
  await checklist.getByRole('button', { name: 'Add item' }).click();
  await checklist.getByLabel('Item 2', { exact: true }).fill('Theirs too');
  await page.getByRole('button', { name: 'Save yours' }).click();
  await expect(page.getByRole('region', { name: 'checklist' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Edit' })).toBeVisible();
  const { data } = await agent.use('get_task', { task: id });
  expect(data.checklist).toMatchObject([
    { text: 'Mine', done: false },
    { id: theirs, text: 'Theirs too', done: true },
  ]);
});

test('a page shows that another one deleted the task', async ({ page, docket, owner }) => {
  const id = await owner.task('HARB', 'Wrong one');
  await openTask(page, docket, id);
  await owner.send('DELETE', `/api/tasks/${id}`);
  await expect(page.getByRole('alert')).toContainText(id);
  await expect(page.getByText('Wrong one')).toHaveCount(0);
});

test('the owner sets the priority and the due date in More', async ({ page, docket, owner }) => {
  const id = await owner.task('HARB', 'A task');
  await openTask(page, docket, id);
  const facts = page.getByRole('complementary', { name: 'Facts' });
  const dialog = page.getByRole('dialog');
  const more = async (name: string): Promise<void> => {
    await page.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('button', { name, exact: true }).click();
  };
  await more('Priority');
  await dialog.getByLabel('Priority').selectOption('Urgent');
  const { promise, resolve } = Promise.withResolvers<undefined>();
  await page.route(`**/api/tasks/${id}`, async (route) => {
    await promise;
    await route.continue();
  });
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.locator('.field[inert]').getByText('Priority')).toBeVisible();
  resolve(undefined);
  await expect(facts).toContainText('Urgent');
  await more('Due date');
  await dialog.getByLabel('Due date').fill('2027-03-01');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(facts).toContainText('1 Mar 2027');
  await more('Due date');
  await dialog.getByLabel('Due date').fill('');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(facts).not.toContainText('1 Mar 2027');
});

test('the owner deletes a task after a confirmation', async ({ page, docket, owner }) => {
  const id = await owner.task('HARB', 'Wrong one');
  await openTask(page, docket, id);
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('button', { name: 'Delete' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Back' }).click();
  await expect(dialog).toHaveCount(0);
  expect((await owner.get(`/api/tasks/${id}`)).status).toBe(200);
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('button', { name: 'Delete' }).click();
  await dialog.getByRole('button', { name: 'Delete task' }).click();
  await expect(page.getByRole('heading', { name: 'Harbor' })).toBeVisible();
  await expect(page.getByText('Wrong one')).toHaveCount(0);
  await page.getByRole('main').getByRole('link', { name: 'Settings' }).click();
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
      if (width === 360) {
        for (const name of [/^HARB-1/, 'Harbor']) {
          const link = page.getByRole('main').getByRole('link', { name });
          expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(44);
        }
      }
      const check = async (): Promise<void> => {
        // A control that is half under the bar looks too small. At the end, the bar covers nothing.
        await page.evaluate(() => {
          for (const area of document.querySelectorAll('main')) {
            area.scrollTo(0, area.scrollHeight);
          }
        });
        const { violations } = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
          .analyze();
        expect(violations.map((v) => `${v.id} ${v.nodes[0]?.html ?? ''}`)).toEqual([]);
        const sideways = await page.evaluate(() =>
          [document.documentElement, ...document.querySelectorAll('main, dialog[open]')].some(
            (node) => node.scrollWidth > node.clientWidth,
          ),
        );
        expect(sideways).toBe(false);
      };
      await page.getByText('Show the change').first().click();
      await check();
      if (width === 360) {
        await page.getByRole('button', { name: 'More actions' }).click();
      }
      await page.getByRole('button', { name: 'Edit' }).click();
      await expect(page.getByRole('form', { name: /^Edit/ })).toBeVisible();
      await check();
      await page.goto(`${docket.origin}/projects/HARB`);
      await expect(page.getByText('After HARB-1')).toBeVisible();
      await check();
    });
  }
}

test('a new item without a text is no draft', async ({ page, docket, owner }) => {
  const id = await owner.task('HARB', 'Paint the pier');
  await openTask(page, docket, id);
  await page.getByRole('button', { name: 'Add to the task' }).click();
  await page.getByRole('button', { name: 'Done when', exact: true }).click();
  await expect(page.getByLabel('Item 1', { exact: true })).toBeFocused();
  await page.getByRole('navigation').getByRole('link', { name: 'Roadmap' }).click();
  await expect(page.getByRole('form')).toHaveCount(0);
  await page.goBack();
  await expect(taskState(page)).toHaveText('Next');
  await expect(page.getByRole('form', { name: /^Edit/ })).toHaveCount(0);
});

test('the focus stays on the page of a task when an action takes its button away', async ({
  page,
  docket,
  owner,
}) => {
  const id = await owner.task('HARB', 'Paint the pier');
  await owner.post(`/api/tasks/${id}/state`, { to: 'later' });
  await owner.post(`/api/tasks/${id}/comments`, { text: 'First line\n\nSecond line' });
  await openTask(page, docket, id);
  const title = page.getByRole('heading', { name: 'Paint the pier', level: 1 });
  const next = page.getByRole('button', { name: 'Next', exact: true });
  await next.focus();
  await page.keyboard.press('Enter');
  await expect(taskState(page)).toHaveText('Next');
  await expect(next).toBeFocused();

  const remove = page.getByRole('button', { name: /^Delete comment/ });
  // As high as a button, not as its comment.
  await expect.poll(async () => (await remove.boundingBox())?.height ?? 99).toBeLessThan(50);
  await remove.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete comment' }).click();
  await expect(remove).toHaveCount(0);
  await expect(title).toBeFocused();
});
