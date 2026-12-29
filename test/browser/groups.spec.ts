// Slice 12, part D: the grouped board of a saved view in the browser (R-035, R-044, AC-035).
import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { Docket, PASSWORD, type Owner } from '../support/docket.ts';
import { openPlaces } from '../support/frame.ts';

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
    await owner.project('Harbor', 'HARB');
    await use(owner);
  },
  problems: [
    async ({ page }, use) => {
      const problems: string[] = [];
      page.on('pageerror', (error) => problems.push(error.message));
      page.on('dialog', (dialog) => problems.push(dialog.message()));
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

async function open(page: Page, docket: Docket, path = '/views/1'): Promise<void> {
  await page.goto(`${docket.origin}/login`);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
  await page.goto(docket.origin + path);
}

const column = (page: Page, name: string): Locator =>
  page.getByRole('region', { name, exact: true });
const card = (page: Page, name: string, title: string): Locator =>
  column(page, name).getByRole('listitem').filter({ hasText: title });
const announced = (page: Page, text: string): Locator =>
  page.getByRole('status').filter({ hasText: text });

/** Starts the drag before the board scrolls to its target. */
async function drag(page: Page, from: Locator, to: Locator): Promise<void> {
  await from.hover();
  await page.mouse.down();
  const box = await from.boundingBox();
  await page.mouse.move((box?.x ?? 0) + 12, (box?.y ?? 0) + 12, { steps: 4 });
  await to.hover();
  await to.hover();
  await page.mouse.up();
}

async function expectClean(page: Page): Promise<void> {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(violations.map((v) => `${v.id} ${v.nodes[0]?.html ?? ''}`)).toEqual([]);
}

async function addView(owner: Owner, group: string): Promise<void> {
  const answer = await owner.post('/api/views', {
    name: 'Grouped',
    scope: 'all',
    layout: 'board',
    group,
  });
  expect(answer.status, answer.text).toBe(201);
}

async function labelled(owner: Owner, title: string, labels: string[]): Promise<string> {
  const id = await owner.task('HARB', title);
  const answer = await owner.send('PATCH', `/api/tasks/${id}`, { changes: { labels } });
  expect(answer.status, answer.text).toBe(200);
  return id;
}

const stored = async (owner: Owner, id: string): Promise<{ priority: string; labels: string[] }> =>
  (await owner.get(`/api/tasks/${id}`)).json() as { priority: string; labels: string[] };

test('the owner makes a grouped view in the form and changes its group', async ({
  page,
  docket,
  owner,
}) => {
  await owner.task('HARB', 'Show tide times', '', { priority: 'high' });
  await open(page, docket, '/');
  await (await openPlaces(page)).getByRole('button', { name: 'New view' }).click();
  const dialog = page.getByRole('dialog', { name: 'New view' });
  await dialog.getByLabel('Name').fill('By priority');
  await expect(dialog.getByLabel('Group by').locator('option')).toHaveText([
    'Status',
    'Priority',
    'Label',
    'Milestone',
    'Project',
  ]);
  await dialog.getByLabel('Group by').selectOption({ label: 'Priority' });
  await dialog.getByLabel('Layout').selectOption({ label: 'List' });
  await expect(dialog.getByLabel('Group by')).toHaveValue('priority');
  await expect(dialog.getByLabel('Group by').locator('option').first()).toHaveText('Nothing');
  await dialog.getByLabel('Layout').selectOption({ label: 'Calendar' });
  await expect(dialog.getByLabel('Group by')).toHaveCount(0);
  await dialog.getByLabel('Layout').selectOption({ label: 'Board' });
  await expect(dialog.getByLabel('Group by')).toHaveValue('priority');
  await dialog.getByRole('button', { name: 'Create view' }).click();
  await expect(page).toHaveURL(`${docket.origin}/views/1`);
  await expect(page.getByRole('main').getByRole('region')).toHaveCount(4);
  for (const name of ['Urgent', 'High', 'Normal', 'Low']) {
    await expect(column(page, name)).toBeVisible();
  }
  // A grouped column does not fold, and the card says its status.
  await expect(page.getByRole('button', { name: /^(Fold|Unfold) / })).toHaveCount(0);
  await expect(card(page, 'High', 'Show tide times')).toContainText('Ready');

  await page.getByRole('button', { name: 'Edit view' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit view' });
  await expect(edit.getByLabel('Group by')).toHaveValue('priority');
  await edit.getByLabel('Group by').selectOption({ label: 'Status' });
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(column(page, 'Ready')).toBeVisible();
  await expect(card(page, 'Ready', 'Show tide times')).not.toContainText('Ready');
  await page.reload();
  await expect(column(page, 'Ready')).toBeVisible();
});

test('a grouped list names each group above its tasks', async ({ page, docket, owner }) => {
  await owner.task('HARB', 'Later', '', { priority: 'low' });
  for (let count = 1; count <= 51; count++) {
    await owner.task('HARB', `Task ${count}`, '', { priority: 'high' });
  }
  const answer = await owner.post('/api/views', {
    name: 'Grouped',
    scope: 'all',
    layout: 'list',
    group: 'priority',
  });
  expect(answer.status, answer.text).toBe(201);
  await open(page, docket);
  const main = page.getByRole('main');
  const rows = main.locator('[data-task]');
  await expect(main.getByRole('rowheader')).toHaveText(['High 51']);
  await expect(rows).toHaveCount(50);
  // Each priority has its color here too.
  await expect(rows.first().locator('.priority.high')).toHaveText('High');
  await main.getByRole('button', { name: 'Show more' }).click();
  await expect(main.getByRole('rowheader')).toHaveText(['High 51', 'Low 1']);
  await expect(rows.last()).toContainText('Later');
  await expectClean(page);

  // Back opens the list as long as it was.
  await rows.last().getByRole('link', { name: 'Later' }).click();
  await expect(page).toHaveURL(`${docket.origin}/tasks/HARB-1`);
  await page.goBack();
  await expect(rows).toHaveCount(52);
  await main.getByRole('columnheader', { name: 'Title' }).getByRole('button').click();
  await expect(main.getByRole('rowheader')).toHaveText(['High 51', 'Low 1']);

  await page.setViewportSize({ width: 390, height: 800 });
  await expect(main.getByRole('region', { name: 'High' }).locator('[data-task]')).toHaveCount(51);
  await expect(main.getByRole('region', { name: 'Low' })).toContainText('Later');
  await expectClean(page);
});

test('AC-035: a drag changes the priority, and it survives a reload', async ({
  page,
  docket,
  owner,
}) => {
  const id = await owner.task('HARB', 'Show tide times');
  await addView(owner, 'priority');
  await open(page, docket);
  await drag(page, card(page, 'Normal', 'Show tide times'), column(page, 'Urgent'));
  await expect(announced(page, `${id} moved to Urgent`)).toBeVisible();
  await page.reload();
  await expect(card(page, 'Urgent', 'Show tide times')).toBeVisible();
  await expect(card(page, 'Normal', 'Show tide times')).toHaveCount(0);
  expect((await stored(owner, id)).priority).toBe('urgent');

  // A change from another place moves the card on the open board.
  await owner.send('PATCH', `/api/tasks/${id}`, { changes: { priority: 'low' } });
  await expect(card(page, 'Low', 'Show tide times')).toBeVisible();
});

test('AC-035: a move by label with the keyboard only', async ({ page, docket, owner }) => {
  const id = await labelled(owner, 'Show tide times', ['map', 'keep']);
  await labelled(owner, 'Other', ['night']);
  await addView(owner, 'label');
  await open(page, docket);
  const button = column(page, 'map').getByRole('button', { name: `Move ${id}` });
  await button.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: `Move ${id}` });
  await expect(dialog.getByRole('button')).toHaveText(['night', 'No label', 'Back']);
  await dialog.getByRole('button', { name: 'night' }).focus();
  await page.keyboard.press('Enter');
  await expect(announced(page, `${id} moved to night`)).toBeVisible();
  await expect(card(page, 'night', 'Show tide times')).toBeVisible();
  await expect(column(page, 'map')).toHaveCount(0);
  await expect(column(page, 'night').getByRole('button', { name: `Move ${id}` })).toBeFocused();
  await page.reload();
  await expect(card(page, 'night', 'Show tide times')).toBeVisible();
  expect((await stored(owner, id)).labels).toEqual(['keep', 'night']);
});

test('AC-035: taps move a card on a phone', async ({ browser, docket, owner }) => {
  const id = await owner.task('HARB', 'Show tide times');
  await addView(owner, 'priority');
  const context = await browser.newContext({
    viewport: { width: 390, height: 800 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  await open(page, docket);
  await page.getByRole('button', { name: `Move ${id}` }).tap();
  const dialog = page.getByRole('dialog', { name: `Move ${id}` });
  await dialog.getByRole('button', { name: 'High' }).tap();
  await expect(card(page, 'High', 'Show tide times')).toBeVisible();
  await expect(announced(page, `${id} moved to High`)).toBeVisible();
  expect((await stored(owner, id)).priority).toBe('high');
  await context.close();
});

test('a refused change puts the card back and says why', async ({ page, docket, owner }) => {
  await owner.task('HARB', 'Show tide times');
  await addView(owner, 'priority');
  await open(page, docket);
  const gate = Promise.withResolvers<undefined>();
  await page.route('**/group', async (route) => {
    await gate.promise;
    await route.fulfill({
      status: 403,
      json: { error: { code: 'not_allowed', message: 'Docket refuses this move.' } },
    });
  });
  await drag(page, card(page, 'Normal', 'Show tide times'), column(page, 'High'));
  await expect(card(page, 'High', 'Show tide times')).toBeVisible();
  await expect(card(page, 'Normal', 'Show tide times')).toHaveCount(0);
  gate.resolve(undefined);
  await expect(page.getByRole('alert')).toHaveText('Docket refuses this move.');
  await expect(card(page, 'Normal', 'Show tide times')).toBeVisible();
  await expect(card(page, 'High', 'Show tide times')).toHaveCount(0);
});

test('a task with two labels moves only in the column it was taken from', async ({
  page,
  docket,
  owner,
}) => {
  const id = await labelled(owner, 'Both', ['one', 'two']);
  await labelled(owner, 'Third', ['three']);
  await addView(owner, 'label');
  await open(page, docket);
  await expect(card(page, 'one', 'Both')).toBeVisible();
  await expect(card(page, 'two', 'Both')).toBeVisible();
  // A column that has the card already is no target. The server says why.
  await drag(page, card(page, 'two', 'Both'), column(page, 'one'));
  await expect(page.getByRole('alert')).toContainText(id);
  await expect(card(page, 'one', 'Both')).toHaveCount(1);
  await expect(card(page, 'two', 'Both')).toHaveCount(1);

  const gate = Promise.withResolvers<undefined>();
  await page.route('**/group', async (route) => {
    await gate.promise;
    await route.continue();
  });
  await drag(page, card(page, 'two', 'Both'), column(page, 'three'));
  await expect(card(page, 'three', 'Both')).toBeVisible();
  await expect(card(page, 'two', 'Both')).toHaveCount(0);
  await expect(card(page, 'one', 'Both')).toHaveCount(1);
  gate.resolve(undefined);
  await expect(announced(page, `${id} moved to three`)).toBeVisible();
  await expect(column(page, 'two')).toHaveCount(0);
  await expect(card(page, 'one', 'Both')).toHaveCount(1);
  await expect(card(page, 'three', 'Both')).toHaveCount(1);
  await expect(page.getByRole('alert')).toHaveCount(0);

  // To No label, the card leaves each column.
  await drag(page, card(page, 'one', 'Both'), column(page, 'No label'));
  await expect(card(page, 'No label', 'Both')).toBeVisible();
  await expect(card(page, 'three', 'Both')).toHaveCount(0);
  expect((await stored(owner, id)).labels).toEqual([]);
});

test('a card by project has no move button and cannot be dragged', async ({
  page,
  docket,
  owner,
}) => {
  await owner.project('Anchor', 'ANCH');
  await owner.task('HARB', 'Show tide times');
  await addView(owner, 'project');
  await open(page, docket);
  const item = card(page, 'Harbor', 'Show tide times');
  await expect(item).toBeVisible();
  await expect(column(page, 'Anchor')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Move / })).toHaveCount(0);
  await expect(item).not.toHaveAttribute('draggable', 'true');
});

test('a label is shown as text, and a move reaches its column', async ({ page, docket, owner }) => {
  const hostile = '"]<img src=x onerror=alert(1)>';
  const long = 'x'.repeat(40);
  const id = await owner.task('HARB', 'Show tide times');
  await labelled(owner, 'Hostile', [hostile, long]);
  await addView(owner, 'label');
  await page.setViewportSize({ width: 390, height: 800 });
  await open(page, docket);
  await expect(column(page, hostile).getByRole('heading')).toContainText(hostile);
  await expect(column(page, long).getByRole('heading')).toContainText(long);
  await expect(page.locator('main img')).toHaveCount(0);
  await column(page, 'No label')
    .getByRole('button', { name: `Move ${id}` })
    .click();
  await page.getByRole('dialog').getByRole('button', { name: hostile }).click();
  await expect(card(page, hostile, 'Show tide times')).toBeVisible();
  await expect(column(page, hostile).getByRole('button', { name: `Move ${id}` })).toBeFocused();
  expect((await stored(owner, id)).labels).toEqual([hostile]);
});

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [390, 1280]) {
    test(`AC-044 in part: the grouped boards are accessible at ${width} px in ${scheme}`, async ({
      page,
      docket,
      owner,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height: 800 });
      await owner.project('A project with a rather long name', 'LONG');
      await labelled(owner, 'Show tide times', ['y'.repeat(40), 'map']);
      for (const group of ['priority', 'label', 'project']) {
        await addView(owner, group);
      }
      await open(page, docket, '/');
      const check = async (name: string): Promise<void> => {
        const { violations } = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
          .analyze();
        expect(
          violations.map((v) => `${v.id} ${v.nodes[0]?.html ?? ''}`),
          name,
        ).toEqual([]);
        const overflow = await page.evaluate(() =>
          [...document.querySelectorAll('html, main')].map(
            (element) => element.scrollWidth - element.clientWidth,
          ),
        );
        expect(overflow, name).toEqual([0, 0]);
      };
      for (const view of [1, 2, 3]) {
        await page.goto(`${docket.origin}/views/${view}`);
        await expect(
          page.getByRole('listitem').filter({ hasText: 'Show tide' }).first(),
        ).toBeVisible();
        await check(`view ${view}`);
      }
      await page.goto(`${docket.origin}/views/2`);
      await page
        .getByRole('button', { name: /^Move / })
        .first()
        .click();
      await check('dialog');
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Edit view' }).click();
      await expect(page.getByLabel('Group by')).toBeVisible();
      await check('form');
    });
  }
}

test('AC-078: a drag of a priority has Undo', async ({ page, docket, owner }) => {
  await owner.task('HARB', 'Show tide times');
  await addView(owner, 'priority');
  await open(page, docket);
  await drag(page, card(page, 'Normal', 'Show tide times'), column(page, 'Urgent'));
  await expect(card(page, 'Urgent', 'Show tide times')).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(card(page, 'Normal', 'Show tide times')).toBeVisible();
});
