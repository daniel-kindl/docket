// Slice 13, part A: the Dump in the browser (R-006, R-045, R-048, R-049, R-057, R-071).
import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { Docket, PASSWORD, type Owner } from '../support/docket.ts';

interface Fixtures {
  docket: Docket;
  owner: Owner;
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
    await owner.project('Anchor', 'ANCH');
    await owner.project('Harbor', 'HARB');
    await use(owner);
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
  await expect(page.locator('main h1').first()).toBeVisible();
}

const main = (page: Page): Locator => page.getByRole('main');
const sidebar = (page: Page): Locator => page.getByRole('navigation');
const rows = (page: Page): Locator =>
  main(page).getByRole('list', { name: 'Ideas' }).getByRole('listitem');
/** The link of a row to the page of its item. */
const title = (page: Page): Locator => main(page).locator('[data-idea]');
const dialogOf = (page: Page, name: string): Locator => page.getByRole('dialog', { name });
const chip = (page: Page, name: string): Locator =>
  main(page).getByRole('group', { name: 'State' }).getByRole('link', { name, exact: true });
const saved = (page: Page): Locator => sidebar(page).getByRole('status');

/** Opens an entry of the menu of an item. */
async function choose(page: Page, name: string): Promise<void> {
  await main(page).getByRole('button', { name: 'More actions' }).click();
  await main(page).getByRole('button', { name, exact: true }).click();
}

async function add(owner: Owner, content: string): Promise<void> {
  const answer = await owner.post('/api/ideas', { content });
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

test('AC-045: the owner adds an item from two pages, with the button and the shortcut', async ({
  page,
  docket,
  owner,
}) => {
  await open(page, docket);
  await sidebar(page).getByRole('button', { name: 'New' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Idea' }).click();
  const dialog = dialogOf(page, 'Add idea');
  await expect(dialog.getByLabel('Idea')).toBeFocused();
  await dialog.getByLabel('Idea').fill('Buy a tide clock\nhttps://example.com/clock');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(saved(page).filter({ hasText: 'saved' })).toHaveText('Idea 1 saved');
  expect((await owner.get('/api/ideas/1')).json()).toMatchObject({
    text: 'Buy a tide clock',
    links: [{ url: 'https://example.com/clock' }],
  });

  await page.goto(`${docket.origin}/settings`);
  await expect(page.getByRole('heading', { name: 'Agents', exact: true })).toBeVisible();
  await page.keyboard.press('Alt+i');
  await expect(dialog.getByLabel('Idea')).toHaveValue('');
  await page.keyboard.type('From the keys page');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(`${docket.origin}/settings`);
  await saved(page).getByRole('link', { name: 'Idea 2 saved' }).click();
  await expect(page).toHaveURL(`${docket.origin}/dump/2`);
  await expect(page.getByRole('heading', { name: 'From the keys page', level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Idea 2' })).toBeVisible();
});

test('an error of the server keeps the dialog and its text', async ({ page, docket, owner }) => {
  await open(page, docket);
  await page.keyboard.press('Alt+i');
  const dialog = dialogOf(page, 'Add idea');
  await dialog.getByLabel('Idea').fill('x'.repeat(30_001));
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByLabel('Idea')).toHaveAccessibleDescription(/30.?000 characters/);
  expect((await dialog.getByLabel('Idea').inputValue()).length).toBe(30_001);
  expect((await owner.get('/api/ideas')).json()).toMatchObject({ total: 0 });
});

test('AC-045: with the server off, the text stays until the server has it', async ({
  page,
  docket,
  owner,
}) => {
  await open(page, docket, '/settings');
  await page.keyboard.press('Alt+i');
  const dialog = dialogOf(page, 'Add idea');
  const field = dialog.getByLabel('Idea');
  await field.fill('Not lost');
  await docket.crash();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Docket does not answer.');
  await expect(field).toHaveValue('Not lost');
  await docket.resume();

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Agents', exact: true })).toBeVisible();
  await page.keyboard.press('Alt+i');
  await expect(field).toHaveValue('Not lost');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await page.keyboard.press('Alt+i');
  await expect(field).toHaveValue('Not lost');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  expect((await owner.get('/api/ideas/1')).json()).toMatchObject({ text: 'Not lost' });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Agents', exact: true })).toBeVisible();
  await page.keyboard.press('Alt+i');
  await expect(field).toHaveValue('');
});

test('the list of the Dump reaches each of more than 1,000 items', async ({
  page,
  docket,
  owner,
}) => {
  for (let count = 1; count <= 1_001; count++) {
    await add(owner, `Item ${count}`);
  }
  await open(page, docket);
  await sidebar(page).getByRole('link', { name: 'Dump' }).click();
  for (let shown = 50; shown < 1_001; shown += 50) {
    await expect(rows(page)).toHaveCount(shown);
    await main(page).getByRole('button', { name: 'Show more' }).click();
  }
  await expect(rows(page)).toHaveCount(1_001);
  await expect(rows(page).last()).toContainText('Item 1');
});

test('the Dump lists items by state, shows more and follows changes', async ({
  page,
  docket,
  owner,
}) => {
  for (let count = 1; count <= 52; count++) {
    await add(owner, `Item ${count}\nSecond line`);
  }
  await owner.post('/api/ideas/1/archive');
  await owner.post('/api/ideas/2/task', { title: 'A task', project: 'HARB' });
  await add(owner, 'Item 53\nSecond line');
  await add(owner, 'Item 54\nSecond line');
  await open(page, docket);
  await sidebar(page).getByRole('link', { name: 'Dump' }).click();
  await expect(page.getByRole('heading', { name: '52 new ideas', level: 1 })).toBeVisible();
  await expect(rows(page)).toHaveCount(50);
  await expect(rows(page).first()).toContainText('Item 54');
  await expect(rows(page).first()).toContainText('You');
  await expect(rows(page).first()).toContainText('0 min');
  await expect(rows(page).first()).toContainText('Second line');
  await expect(main(page)).toContainText('50 of 52');
  await main(page).getByRole('button', { name: 'Show more' }).click();
  await expect(rows(page)).toHaveCount(52);
  await expect(main(page).getByRole('button', { name: 'Show more' })).toHaveCount(0);

  await chip(page, 'Used').click();
  await expect(page).toHaveURL(`${docket.origin}/dump?state=used`);
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText('Item 2');
  await expect(rows(page)).toContainText('Used in A task');
  await chip(page, 'Archived').click();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText('Item 1');
  await page.reload();
  await expect(chip(page, 'Archived')).toHaveAttribute('aria-current', 'true');
  await expect(rows(page)).toHaveCount(1);
  await chip(page, 'New').click();
  await expect(rows(page).first()).toContainText('Item 54');
  await expect(page).toHaveURL(`${docket.origin}/dump`);

  // A change from another page shows without a reload.
  await add(owner, 'Added elsewhere');
  await expect(rows(page).first()).toContainText('Added elsewhere');
  await main(page).getByRole('button', { name: 'Text, link or file' }).click();
  await dialogOf(page, 'Add idea').getByLabel('Idea').fill('Added here');
  await dialogOf(page, 'Add idea').getByRole('button', { name: 'Save' }).click();
  await expect(rows(page).first()).toContainText('Added here');
  await title(page).first().click();
  await expect(page.getByRole('heading', { name: 'Added here', level: 1 })).toBeVisible();
});

test('an item has its own page, and Dump leads back to its row', async ({
  page,
  docket,
  owner,
}) => {
  for (let count = 1; count <= 60; count++) {
    await add(owner, `Item ${count}\nWith a text`);
  }
  await open(page, docket, '/dump');
  await main(page).getByRole('button', { name: 'Show more' }).click();
  await expect(rows(page)).toHaveCount(60);
  await title(page).last().press('Enter');
  await expect(page).toHaveURL(`${docket.origin}/dump/1`);
  await expect(page.getByRole('heading', { name: 'Item 1', level: 1 })).toBeFocused();
  await expect(page.getByRole('region', { name: 'Idea 1' })).toContainText('With a text');
  await main(page).getByRole('link', { name: 'Dump' }).click();
  await expect(title(page).last()).toBeFocused();
  // Also after another page, and after a reload.
  await sidebar(page).getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { name: 'No agent connected' })).toBeVisible();
  await page.goBack();
  await expect(rows(page)).toHaveCount(60);
  await page.reload();
  await expect(rows(page)).toHaveCount(60);

  // An item that the owner archives stays on its page.
  await title(page).last().click();
  await main(page).getByRole('button', { name: 'Archive' }).click();
  await expect(main(page).getByRole('button', { name: 'Restore' })).toBeVisible();

  // The state of the list stays in the address, and after a deletion the list is there.
  await page.goto(`${docket.origin}/dump?state=archived`);
  await title(page).click();
  await expect(page).toHaveURL(`${docket.origin}/dump/1?state=archived`);
  await choose(page, 'Delete');
  await dialogOf(page, 'Delete Idea 1').getByRole('button', { name: 'Delete idea' }).click();
  await expect(page).toHaveURL(`${docket.origin}/dump?state=archived`);
  await expect(main(page)).toContainText('No archived ideas');
});

test('the owner makes a task from the list', async ({ page, docket, owner }) => {
  await add(owner, '# Paint the sign\nIt is grey.');
  await open(page, docket, '/dump');
  await main(page).getByRole('button', { name: 'Make a task of idea 1' }).click();
  const dialog = dialogOf(page, 'Make a task');
  await expect(dialog.getByLabel('Title')).toHaveValue('Paint the sign');
  // It has the look of the form for a new task.
  await expect(dialog.getByLabel('Title')).toHaveCSS('border-top-width', '0px');
  await dialog.getByLabel('Project').selectOption('HARB');
  await dialog.getByRole('button', { name: 'Create task' }).click();
  await expect(main(page)).toContainText('No new ideas');
  await chip(page, 'Used').click();
  await rows(page).getByRole('link', { name: 'Paint the sign' }).last().click();
  await expect(page).toHaveURL(`${docket.origin}/tasks/HARB-1`);
});

test('on a phone, an item has the page for itself, and Dump leads back', async ({
  page,
  docket,
  owner,
}) => {
  await add(owner, 'First');
  await owner.post('/api/ideas/1/archive');
  await page.setViewportSize({ width: 360, height: 740 });
  await open(page, docket, '/dump?state=archived');
  await expect(rows(page)).toBeVisible();
  await expect(page.getByRole('region', { name: 'Idea 1' })).toHaveCount(0);
  for (const control of [
    title(page),
    main(page).getByRole('button', { name: 'Make a task' }),
    chip(page, 'New'),
    main(page).getByRole('button', { name: 'Text, link or file' }),
  ]) {
    expect((await control.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  }
  await title(page).click();
  await expect(page.getByRole('heading', { name: 'First', level: 1 })).toBeFocused();
  await expect(rows(page)).toHaveCount(0);
  // Before the title, only the way back takes the focus, and not what the page hides.
  await page.keyboard.press('Shift+Tab');
  await expect(main(page).getByRole('link', { name: 'Dump' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(main(page).getByRole('button', { name: 'Back to Dump' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(sidebar(page).getByRole('link', { name: 'More' })).toBeFocused();
  await main(page).getByRole('link', { name: 'Dump' }).click();
  await expect(page).toHaveURL(`${docket.origin}/dump?state=archived`);
  await expect(title(page)).toBeFocused();

  // An item that left the list has no place there.
  await title(page).click();
  await main(page).getByRole('button', { name: 'Restore' }).click();
  await expect(main(page).getByRole('button', { name: 'Archive' })).toBeVisible();
  await main(page).getByRole('link', { name: 'Dump' }).click();
  await expect(page.getByRole('heading', { name: 'No archived ideas', level: 1 })).toBeFocused();
});

test('the focus stays on the page of an item after Archive and Restore', async ({
  page,
  docket,
  owner,
}) => {
  await add(owner, 'First');
  await open(page, docket, '/dump/1');
  const heading = page.getByRole('heading', { name: 'First', level: 1 });
  for (const [now, next] of [
    ['Archive', 'Restore'],
    ['Restore', 'Archive'],
  ] as const) {
    await main(page).getByRole('button', { name: now }).focus();
    await page.keyboard.press('Enter');
    await expect(main(page).getByRole('button', { name: next })).toBeVisible();
    await expect(heading).toBeFocused();
  }
});

test('an idea without words has its number as the title', async ({ page, docket, owner }) => {
  await add(owner, '---');
  await open(page, docket, '/dump/1');
  await expect(page.getByRole('heading', { name: 'Idea 1', level: 1 })).toBeVisible();
});

test('AC-084: the headline of the Dump counts the ideas, also none', async ({
  page,
  docket,
  owner,
}) => {
  expect((await owner.get('/api/ideas')).json()).toMatchObject({ total: 0 });
  await open(page, docket, '/dump');
  const headline = main(page).getByRole('heading', { level: 1 });
  await expect(headline).toHaveText('No new ideas');
  await owner.post('/api/ideas', { content: 'A map of the harbor' });
  await expect(headline).toHaveText('1 new idea');
  await owner.post('/api/ideas', { content: 'A lamp' });
  await expect(headline).toHaveText('2 new ideas');
  await main(page).getByRole('button', { name: 'Text, link or file' }).click();
  await expect(dialogOf(page, 'Add idea')).toBeVisible();
});

test('the owner edits, archives, restores and deletes an item', async ({ page, docket, owner }) => {
  await add(owner, 'Old **text**\nhttps://example.com/one');
  await open(page, docket, '/dump/1');
  await expect(main(page).locator('strong')).toHaveText('text');
  await expect(main(page).getByRole('link', { name: 'https://example.com/one' })).toBeVisible();

  await choose(page, 'Edit');
  const edit = dialogOf(page, 'Edit Idea 1');
  await edit.getByLabel('Text').fill('New text');
  await edit.getByRole('button', { name: 'Add link' }).click();
  await edit.getByLabel('Address 2').fill('https://example.com/two');
  await edit.getByLabel('Name 2').fill('Second page');
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(edit).toBeHidden();
  await expect(main(page)).toContainText('New text');
  await expect(main(page).getByRole('link', { name: 'Second page' })).toBeVisible();
  await choose(page, 'Earlier versions');
  await main(page).getByText('Version 1').click();
  await expect(main(page)).toContainText('Old **text**');
  await dialogOf(page, 'Earlier versions').getByRole('button', { name: 'Close' }).click();

  await main(page).getByRole('button', { name: 'Archive' }).click();
  await expect(main(page)).toContainText('Archived');
  await main(page).getByRole('button', { name: 'Restore', exact: true }).click();
  await expect(main(page).getByRole('button', { name: 'Archive' })).toBeVisible();

  await choose(page, 'Delete');
  const remove = dialogOf(page, 'Delete Idea 1');
  await remove.getByRole('button', { name: 'Back' }).click();
  await expect(remove).toBeHidden();
  expect((await owner.get('/api/ideas/1')).status).toBe(200);
  await choose(page, 'Delete');
  await remove.getByRole('button', { name: 'Delete idea' }).click();
  await expect(page).toHaveURL(`${docket.origin}/dump`);
  await expect(rows(page)).toHaveCount(0);
  await page.goto(`${docket.origin}/dump/1`);
  await expect(main(page).getByRole('alert')).toHaveText('There is no item 1.');
});

test('a conflict of an edit shows the current text and keeps the own one', async ({
  page,
  docket,
  owner,
}) => {
  await add(owner, 'Base');
  await open(page, docket, '/dump/1');
  await choose(page, 'Edit');
  const edit = dialogOf(page, 'Edit Idea 1');
  await edit.getByLabel('Text').fill('Mine');
  await owner.send('PATCH', '/api/ideas/1', { version: 1, text: 'Theirs' });
  const { promise, resolve } = Promise.withResolvers<undefined>();
  await page.route('**/api/ideas/1', async (route) => {
    await promise;
    await route.continue();
  });
  await edit.getByRole('button', { name: 'Save' }).click();
  // On the way, nothing changes that the answer would remove.
  await expect(edit.locator('form')).toHaveAttribute('inert');
  resolve(undefined);
  await expect(edit.getByRole('heading', { name: 'You changed the text' })).toBeVisible();
  await expect(edit).toContainText('Theirs');
  // On a desktop, both texts are beside each other.
  const sides = await edit
    .locator('.both > div')
    .evaluateAll((parts) => parts.map((part) => part.getBoundingClientRect().top));
  expect(sides).toEqual([sides[0], sides[0]]);
  await expect(edit.getByLabel('Your text')).toHaveValue('Mine');
  // The choice still waits after another page.
  await page.keyboard.press('Escape');
  await sidebar(page).getByRole('link', { name: 'Plan', exact: true }).click();
  await expect(page).toHaveTitle('Plan · Docket');
  await page.goBack();
  await choose(page, 'Edit');
  await expect(edit).toContainText('Theirs');
  await expect(edit.getByLabel('Your text')).toHaveValue('Mine');
  await edit.getByRole('button', { name: 'Save yours' }).click();
  await expect(edit).toBeHidden();
  expect((await owner.get('/api/ideas/1')).json()).toMatchObject({ version: 3, text: 'Mine' });
});

test('a late answer to an edit keeps what the owner writes in a new one', async ({
  page,
  docket,
  owner,
}) => {
  await add(owner, 'Base');
  await open(page, docket, '/dump/1');
  await choose(page, 'Edit');
  const edit = dialogOf(page, 'Edit Idea 1');
  await edit.getByLabel('Text').fill('First');
  const { promise, resolve } = Promise.withResolvers<undefined>();
  await page.route('**/api/ideas/1', async (route) => {
    if (route.request().method() === 'PATCH') {
      await promise;
    }
    await route.continue();
  });
  await edit.getByRole('button', { name: 'Save' }).click();
  await page.keyboard.press('Escape');
  await expect(edit).toBeHidden();
  await choose(page, 'Edit');
  await edit.getByLabel('Text').fill('First and second');
  resolve(undefined);
  await expect(main(page).locator('h1')).toHaveText('First');
  await page.keyboard.press('Escape');
  await expect(edit).toBeHidden();
  await choose(page, 'Edit');
  await expect(edit.getByLabel('Text')).toHaveValue('First and second');
  await edit.getByRole('button', { name: 'Save' }).click();
  await edit.getByRole('button', { name: 'Save yours' }).click();
  await expect(edit).toBeHidden();
  expect((await owner.get('/api/ideas/1')).json()).toMatchObject({ text: 'First and second' });
});

test('the owner takes from both lists of links in a conflict', async ({ page, docket, owner }) => {
  await add(owner, 'Base');
  await open(page, docket, '/dump/1');
  await choose(page, 'Edit');
  const edit = dialogOf(page, 'Edit Idea 1');
  const addLink = async (address: string, number: number): Promise<void> => {
    await edit.getByRole('button', { name: 'Add link' }).click();
    await edit.getByLabel(`Address ${number}`).fill(address);
  };
  await addLink('https://example.com/mine', 1);
  const theirs = 'https://example.com/theirs';
  await owner.send('PATCH', '/api/ideas/1', { version: 1, links: [{ url: theirs, label: '' }] });
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(edit.getByRole('region', { name: 'links' })).toContainText(theirs);
  await addLink(theirs, 2);
  await edit.getByRole('button', { name: 'Save yours' }).click();
  await expect(edit).toBeHidden();
  expect((await owner.get('/api/ideas/1')).json()).toMatchObject({
    links: [{ url: 'https://example.com/mine' }, { url: theirs }],
  });
});

test('AC-049: the owner makes a task and follows the link both ways', async ({
  page,
  docket,
  owner,
}) => {
  await owner.post('/api/ideas', { content: '# Paint the sign\nIt is grey.', project: 'HARB' });
  await open(page, docket, '/dump/1');
  await main(page).getByRole('button', { name: 'Make a task' }).click();
  const dialog = dialogOf(page, 'Make a task');
  await expect(dialog.getByLabel('Title')).toHaveValue('Paint the sign');
  await expect(dialog.getByLabel('Project')).toHaveValue('HARB');
  await dialog.getByRole('button', { name: 'Create task' }).click();
  await expect(dialog).toBeHidden();
  await expect(main(page)).toContainText('Used');
  await main(page)
    .getByRole('link', { name: /HARB-1/ })
    .click();
  await expect(page.getByRole('heading', { name: 'Paint the sign', level: 1 })).toBeVisible();
  await expect(main(page)).not.toContainText('It is grey.');
  const ideas = page.locator('aside dl > div', { hasText: 'Ideas' });
  await expect(ideas).toBeVisible();
  await ideas.getByRole('link', { name: 'Idea 1' }).click();
  await expect(page.getByRole('heading', { name: 'Paint the sign', level: 1 })).toBeVisible();
  await expect(main(page)).toContainText('It is grey.');
});

test('AC-057 in part: text and links of an item run no script and load nothing', async ({
  page,
  docket,
  owner,
}) => {
  const away: string[] = [];
  page.on('request', (request) => {
    if (!request.url().startsWith(docket.origin)) {
      away.push(request.url());
    }
  });
  let dialogs = 0;
  page.on('dialog', (dialog) => {
    dialogs += 1;
    void dialog.dismiss();
  });
  const attack = [
    '<script>alert(1)</script>',
    '<img src="https://attacker.example/x" onerror="alert(2)">',
    '![picture](https://attacker.example/picture.png)',
    '[press](javascript:alert(3))',
    'javascript:alert(4)',
  ].join('\n\n');
  await add(owner, attack);
  await owner.send('PATCH', '/api/ideas/1', {
    version: 1,
    links: [{ url: 'https://attacker.example/page', label: '<img src=x onerror=alert(5)>' }],
  });
  await open(page, docket, '/dump');
  await expect(rows(page)).toHaveCount(1);
  await title(page).click();
  await expect(page.getByRole('region', { name: 'Idea 1' })).toBeVisible();
  await expect(
    main(page).getByRole('link', { name: '<img src=x onerror=alert(5)>' }),
  ).toBeVisible();
  for (const link of await main(page).locator('a').all()) {
    expect(await link.getAttribute('href')).not.toMatch(/^javascript:/i);
  }
  await expect(main(page).locator('img, script')).toHaveCount(0);
  await main(page).getByText('press', { exact: true }).click();
  expect(away).toEqual([]);
  expect(dialogs).toBe(0);
});

for (const colorScheme of ['light', 'dark'] as const) {
  for (const width of [1280, 390]) {
    test(`the pages and dialogs of the Dump are clean at ${width} px in ${colorScheme}`, async ({
      page,
      docket,
      owner,
    }) => {
      const long = 'averylongwordwithoutanyspace'.repeat(8);
      await add(owner, `${long}\n\n\`\`\`\n${long}\n\`\`\`\nhttps://example.com/${long}`);
      await owner.send('PATCH', '/api/ideas/1', { version: 1, text: `# ${long}\n\n${long}` });
      await owner.post('/api/ideas/1/task', { title: 'A task', project: 'HARB' });
      await open(page, docket, '/dump');
      const name = (part: string): string => `${part} ${colorScheme} ${width}`;
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width, height: 800 });
      await page.goto(`${docket.origin}/dump?state=used`);
      await expect(rows(page)).toHaveCount(1);
      await expectClean(page, name('list'));
      await page.goto(`${docket.origin}/dump/1`);
      await expect(page.getByRole('region', { name: 'Idea 1' })).toBeVisible();
      await expectClean(page, name('item'));
      await choose(page, 'Earlier versions');
      await main(page).getByText('Version 1').click();
      await expectClean(page, name('versions'));
      await page.keyboard.press('Escape');
      for (const [button, title] of [
        ['Make a task', 'Make a task'],
        ['Edit', 'Edit Idea 1'],
        ['Delete', 'Delete Idea 1'],
      ] as const) {
        if (button === 'Make a task') {
          await main(page).getByRole('button', { name: button }).click();
        } else {
          await choose(page, button);
        }
        await expect(dialogOf(page, title)).toBeVisible();
        await expectClean(page, name(title));
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog')).toHaveCount(0);
      }
      await main(page)
        .getByRole('link', { name: /HARB-1/ })
        .click();
      await expect(main(page).getByRole('link', { name: 'Idea 1' })).toBeVisible();
      await expectClean(page, name('task'));
      await page.goto(`${docket.origin}/dump`);
      await main(page).getByRole('button', { name: 'Text, link or file' }).click();
      await expect(dialogOf(page, 'Add idea')).toBeVisible();
      await expectClean(page, name('add'));
      await page.keyboard.press('Escape');
    });
  }
}

test('on a phone, the bar has the Dump, and New has an idea', async ({ page, docket, owner }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await open(page, docket, '/settings');
  await sidebar(page).getByRole('button', { name: 'New' }).click();
  await dialogOf(page, 'New task').getByRole('button', { name: 'Idea' }).click();
  const dialog = dialogOf(page, 'Add idea');
  await dialog.getByLabel('Idea').fill('From the phone');
  await expectClean(page, 'add on the phone');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const link = page.getByRole('link', { name: 'Idea 1 saved' });
  await expect(link).toBeInViewport({ ratio: 1 });
  await expectClean(page, 'saved on the phone');
  await sidebar(page).getByRole('link', { name: 'Dump' }).click();
  await expect(page.getByRole('heading', { name: /new ideas?$/, level: 1 })).toBeVisible();
  await expect(rows(page)).toContainText('From the phone');
  expect((await owner.get('/api/ideas')).json()).toMatchObject({ total: 1 });
});

test('the focus stays on the choice of the state', async ({ page, docket, owner }) => {
  await add(owner, 'First');
  await open(page, docket, '/dump');
  await expect(rows(page)).toHaveCount(1);
  await chip(page, 'Used').press('Enter');
  await expect(main(page)).toContainText('No used ideas');
  await expect(chip(page, 'Used')).toBeFocused();
  await chip(page, 'New').press('Enter');
  await title(page).press('Enter');
  await main(page).getByRole('link', { name: 'Dump' }).press('Enter');
  await expect(title(page)).toBeFocused();
  // The way back counts once.
  await chip(page, 'Archived').press('Enter');
  await expect(main(page)).toContainText('No archived ideas');
  await expect(chip(page, 'Archived')).toBeFocused();
});

test('a long title of an item is a headline, and fits on a phone', async ({
  page,
  docket,
  owner,
}) => {
  await add(owner, `https://example.com/${'tide-tables-of-all-harbors'.repeat(4)}`);
  await page.setViewportSize({ width: 360, height: 740 });
  await open(page, docket, '/dump/1');
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toBeVisible();
  const size = await heading.evaluate((element) =>
    Number.parseFloat(getComputedStyle(element).fontSize),
  );
  expect(size).toBeGreaterThan(20);
  const overflow = await page.evaluate(() =>
    [...document.querySelectorAll('html, main')].map(
      (element) => element.scrollWidth - element.clientWidth,
    ),
  );
  expect(overflow).toEqual([0, 0]);
});

test('a draft of two tabs has the text and the project of one of them', async ({
  page,
  docket,
  owner,
}) => {
  await open(page, docket, '/dump');
  // An earlier version kept the text alone.
  await page.evaluate(() => {
    localStorage.setItem('docket-idea', 'A bell for the pier');
  });
  await page.keyboard.press('Alt+i');
  const dialog = dialogOf(page, 'Add idea');
  await expect(dialog.getByLabel('Idea')).toHaveValue('A bell for the pier');
  const other = await page.context().newPage();
  await other.goto(`${docket.origin}/dump`);
  await other.keyboard.press('Alt+i');
  const later = dialogOf(other, 'Add idea');
  await expect(later.getByLabel('Idea')).toHaveValue('A bell for the pier');
  await later.getByLabel('Project').selectOption('Harbor');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await other.reload();
  await other.keyboard.press('Alt+i');
  await expect(later.getByLabel('Project')).toHaveValue('HARB');
  expect((await owner.get('/api/ideas/1')).json()).toMatchObject({ projects: [] });

  // The first tab still has its form of before: no project, and another text.
  await page.keyboard.press('Alt+i');
  await dialog.getByLabel('Project').selectOption('');
  await later.getByLabel('Project').selectOption('Anchor');
  await dialog.getByLabel('Idea').fill('A flag');
  await other.reload();
  await other.keyboard.press('Alt+i');
  await expect(later.getByLabel('Idea')).toHaveValue('A flag');
  await expect(later.getByLabel('Project')).toHaveValue('');
});

test('AC-045: an idea says which project it belongs to, in the form and later', async ({
  page,
  docket,
  owner,
}) => {
  await open(page, docket, '/dump');
  const dialog = dialogOf(page, 'Add idea');
  await page.keyboard.press('Alt+i');
  await dialog.getByLabel('Idea').fill('A bell for the pier');
  await dialog.getByLabel('Project').selectOption('Harbor');
  // The choice is a part of the draft.
  await page.reload();
  await page.keyboard.press('Alt+i');
  await expect(dialog.getByLabel('Project')).toHaveValue('HARB');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(rows(page)).toContainText('Harbor');
  await page.keyboard.press('Alt+i');
  await expect(dialog.getByLabel('Project')).toHaveValue('');
  await page.keyboard.press('Escape');

  await title(page).click();
  await main(page).getByRole('button', { name: 'Add project' }).click();
  const more = dialogOf(page, 'Add project');
  const choice = more.getByLabel('Project');
  await choice.selectOption('Harbor');
  // Another page archives it. Then no other project takes its place.
  await owner.send('PATCH', '/api/projects/HARB', { archived: true });
  await expect(choice.getByRole('option', { name: 'Harbor' })).toHaveCount(0);
  await expect(choice).toHaveValue('');
  await more.getByRole('button', { name: 'Add' }).click();
  await expect(choice).toHaveAttribute('aria-invalid', 'true');
  await owner.send('PATCH', '/api/projects/HARB', { archived: false });
  await choice.selectOption('Anchor');
  await more.getByRole('button', { name: 'Add' }).click();
  await expect(more).toBeHidden();
  await expect(main(page).getByRole('link', { name: 'Anchor', exact: true })).toBeVisible();
  expect((await owner.get('/api/ideas/1')).json()).toMatchObject({
    projects: [{ key: 'ANCH' }, { key: 'HARB' }],
  });
});

async function fails(page: Page, path: string): Promise<void> {
  await page.route(path, async (route) => {
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'failed', message: 'Docket has an internal error.' } }),
    });
  });
}

test('an idea that does not come has the focus on its title, and so has the list', async ({
  page,
  docket,
  owner,
}) => {
  await add(owner, 'A bell for the pier');
  await open(page, docket, '/dump');
  await fails(page, '**/api/ideas/1');
  await title(page).press('Enter');
  await expect(main(page).getByRole('alert')).toHaveText('Docket has an internal error.');
  await expect(page.getByRole('heading', { name: 'Idea 1', level: 1 })).toBeFocused();
  await page.reload();
  await fails(page, '**/api/ideas?*');
  await main(page).getByRole('link', { name: 'Dump' }).press('Enter');
  await expect(main(page).getByRole('alert')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Dump', level: 1 })).toBeFocused();
});

test('an idea says why its newer data did not come', async ({ page, docket, owner }) => {
  await add(owner, 'A bell for the pier');
  await open(page, docket, '/dump/1');
  await expect(page.getByRole('heading', { name: 'A bell for the pier' })).toBeVisible();
  await fails(page, '**/api/ideas/1');
  await owner.post('/api/ideas/1/projects', { project: 'HARB' });
  await expect(main(page).getByRole('alert')).toHaveText('Docket has an internal error.');
  await expect(page.getByRole('heading', { name: 'A bell for the pier' })).toBeVisible();
});

test('without the projects, the form says it and still shows the one of the draft', async ({
  page,
  docket,
}) => {
  await open(page, docket, '/dump');
  await page.evaluate(() => {
    localStorage.setItem('docket-idea-draft', 'HARB\n');
  });
  await fails(page, '**/api/projects');
  await page.reload();
  await page.keyboard.press('Alt+i');
  const dialog = dialogOf(page, 'Add idea');
  await expect(dialog.getByRole('alert')).toHaveText('Docket has an internal error.');
  await expect(dialog.getByLabel('Project').locator('option:checked')).toHaveText('HARB');
});

test('two projects with one name have their keys in the choice', async ({
  page,
  docket,
  owner,
}) => {
  await owner.project('Harbor', 'PORT');
  await open(page, docket, '/dump');
  await page.keyboard.press('Alt+i');
  const project = dialogOf(page, 'Add idea').getByLabel('Project');
  await expect(project.locator('option', { hasText: 'Harbor' })).toHaveText([
    'Harbor (HARB)',
    'Harbor (PORT)',
  ]);
  await expect(project.locator('option', { hasText: 'Anchor' })).toHaveText('Anchor');
});

test('the choices of a project say why newer projects did not come', async ({
  page,
  docket,
  owner,
}) => {
  await add(owner, 'A bell for the pier');
  await open(page, docket, '/dump/1');
  await expect(main(page).getByRole('button', { name: 'Add project' })).toBeVisible();
  await fails(page, '**/api/projects');
  await owner.project('Buoy', 'BUOY');
  await main(page).getByRole('button', { name: 'Add project' }).click();
  await expect(dialogOf(page, 'Add project').getByRole('alert')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Alt+i');
  const dialog = dialogOf(page, 'Add idea');
  await expect(dialog.getByRole('alert')).toHaveText('Docket has an internal error.');
  await expect(dialog.getByLabel('Project').locator('option', { hasText: 'Harbor' })).toHaveCount(
    1,
  );
});
