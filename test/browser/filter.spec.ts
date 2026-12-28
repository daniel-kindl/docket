// Slice 22: the filter dialog of the board and of its list (R-034, R-035, R-044).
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
    await owner.project('Lantern', 'LANT');
    await owner.task('HARB', 'Mend the net', '', { priority: 'urgent' });
    await owner.task('HARB', 'Paint the pier', '', { priority: 'high' });
    await owner.task('HARB', 'Sweep the hall');
    await owner.task('LANT', 'Light the lamp', '', { priority: 'high' });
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

async function open(page: Page, docket: Docket, path = '/board'): Promise<void> {
  await page.goto(`${docket.origin}/login`);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
  await page.goto(docket.origin + path);
}

const main = (page: Page): Locator => page.getByRole('main');
const button = (page: Page): Locator => main(page).getByRole('button', { name: /^Filter/ });
const dialog = (page: Page): Locator => page.getByRole('dialog', { name: 'Filter' });
const choice = (page: Page, group: string, name: string): Locator =>
  dialog(page).getByRole('group', { name: group }).getByLabel(name, { exact: true });
const cards = (page: Page): Locator => main(page).getByRole('listitem');

test('the owner filters the board, and the address keeps it', async ({ page, docket, owner }) => {
  await owner.task('HARB', 'Count the berths', '', { priority: 'low' });
  await open(page, docket);
  await expect(cards(page)).toHaveCount(5);
  await button(page).click();
  await expect(dialog(page).getByRole('button', { name: 'Show 5 tasks' })).toBeVisible();
  await choice(page, 'Priority', 'Urgent').check();
  await expect(
    dialog(page).getByRole('button', { name: 'Show 1 task', exact: true }),
  ).toBeVisible();
  await choice(page, 'Priority', 'High').check();
  await dialog(page).getByRole('button', { name: 'Show 3 tasks' }).click();
  await expect(dialog(page)).toBeHidden();
  await expect(cards(page)).toHaveText([/Mend the net/, /Paint the pier/, /Light the lamp/]);
  await expect(button(page)).toHaveText('Filter 1');
  await expect(button(page)).toBeFocused();
  await page.reload();
  await expect(cards(page)).toHaveCount(3);

  // The list and the board of a project have the same filter.
  await main(page).getByRole('link', { name: 'List' }).click();
  await expect(cards(page)).toHaveCount(3);
  await (await openPlaces(page)).getByRole('link', { name: 'Harbor' }).click();
  await expect(cards(page)).toHaveText([/Mend the net/, /Paint the pier/]);
  await main(page).getByRole('link', { name: 'Clear' }).click();
  await expect(page).toHaveURL(`${docket.origin}/projects/HARB/board?layout=list`);
  await expect(cards(page)).toHaveCount(4);
  await page.goBack();
  await expect(cards(page)).toHaveCount(2);
});

test('Cancel changes nothing, and the dialog starts with the filter of now', async ({
  page,
  docket,
  owner,
}) => {
  await owner.send('PATCH', '/api/tasks/HARB-3', { changes: { due: '2027-02-01' } });
  await open(page, docket, '/board?priorities=high');
  await button(page).click();
  await expect(choice(page, 'Priority', 'High')).toBeChecked();
  await expect(choice(page, 'Due', 'Any')).toBeChecked();
  await choice(page, 'Priority', 'High').uncheck();
  await choice(page, 'Due', 'No date').check();
  await dialog(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(cards(page)).toHaveCount(2);
  await button(page).click();
  await expect(choice(page, 'Priority', 'High')).toBeChecked();
  await expect(choice(page, 'Due', 'Any')).toBeChecked();
});

test('the keyboard groups the board, and a card still moves', async ({ page, docket, owner }) => {
  await open(page, docket);
  await button(page).press('Enter');
  await choice(page, 'Group by', 'Status').focus();
  await page.keyboard.press('ArrowRight');
  await expect(choice(page, 'Group by', 'Priority')).toBeChecked();
  await expect(dialog(page).getByRole('button', { name: 'Show 4 tasks' })).toBeEnabled();
  await page.keyboard.press('Enter');
  const high = page.getByRole('region', { name: 'High', exact: true });
  await expect(high.getByRole('listitem')).toHaveCount(2);
  await page.getByRole('button', { name: 'Move HARB-3' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'High' }).click();
  await expect(high.getByRole('listitem')).toHaveCount(3);
  expect((await owner.get('/api/tasks/HARB-3')).json()).toMatchObject({ priority: 'high' });
});

test('the owner sorts the list, and saves the sort too', async ({ page, docket, owner }) => {
  await open(page, docket, '/projects/HARB/board?layout=list');
  await expect(cards(page)).toHaveText([/Mend the net/, /Paint the pier/, /Sweep the hall/]);
  await button(page).click();
  await expect(dialog(page).getByRole('group', { name: 'Direction' })).toHaveCount(0);
  await choice(page, 'Sort', 'Title').check();
  await choice(page, 'Direction', 'Descending').check();
  await dialog(page).getByRole('button', { name: 'Show 3 tasks' }).click();
  await expect(cards(page)).toHaveText([/Sweep the hall/, /Paint the pier/, /Mend the net/]);
  await expect(button(page)).toHaveText('Filter 1');
  await button(page).click();
  await dialog(page).getByRole('button', { name: 'Save as view' }).click();
  await dialog(page).getByLabel('Name').fill('From Z');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'From Z' })).toBeVisible();
  expect((await owner.get('/api/views/1')).json()).toMatchObject({
    layout: 'list',
    saved_sort: { by: 'title', descending: true },
  });
  // Without a sort, there is no direction.
  await page.goto(`${docket.origin}/board?sort=title&descending=true`);
  await button(page).click();
  await choice(page, 'Sort', 'Default').check();
  await dialog(page).getByRole('button', { name: 'Show 4 tasks' }).click();
  await expect(page).toHaveURL(`${docket.origin}/board`);
});

test('the owner saves the filter as a view', async ({ page, docket, owner }) => {
  await open(page, docket, '/projects/HARB/board?priorities=urgent,high&group=priority');
  await button(page).click();
  await choice(page, 'Claim', 'No claim').check();
  await choice(page, 'Status', 'Ready').check();
  await dialog(page).getByRole('button', { name: 'Save as view' }).click();
  await expect(dialog(page).getByLabel('Name')).toBeFocused();
  await dialog(page).getByRole('button', { name: 'Back' }).press('Enter');
  const save = dialog(page).getByRole('button', { name: 'Save as view' });
  await expect(save).toBeFocused();
  await save.press('Enter');
  await dialog(page).getByLabel('Name').fill('What to do');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${docket.origin}/views/1`);
  await expect(page.getByRole('heading', { name: 'What to do' })).toBeVisible();
  await expect(cards(page)).toHaveText([/Mend the net/, /Paint the pier/]);
  expect((await owner.get('/api/views/1')).json()).toMatchObject({
    name: 'What to do',
    scope: { projects: ['HARB'] },
    layout: 'board',
    group: 'priority',
    filter: { priorities: ['urgent', 'high'], categories: ['ready'], claim: 'none' },
  });
});

test('the button waits for the number of the new choices', async ({ page, docket, owner }) => {
  expect(owner).toBeDefined();
  await open(page, docket);
  await button(page).click();
  await expect(dialog(page).getByRole('button', { name: 'Show 4 tasks' })).toBeEnabled();
  const answer = Promise.withResolvers<undefined>();
  await page.route('**/api/board?*', async (route) => {
    await answer.promise;
    await route.continue();
  });
  await choice(page, 'Priority', 'Urgent').check();
  await expect(dialog(page).getByRole('button', { name: 'Show tasks' })).toBeDisabled();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${docket.origin}/board`);
  answer.resolve(undefined);
  const show = dialog(page).getByRole('button', { name: 'Show 1 task', exact: true });
  await show.click();
  await expect(page).toHaveURL(`${docket.origin}/board?priorities=urgent`);
});

test('the button waits also for choices that the page knows', async ({ page, docket, owner }) => {
  await open(page, docket);
  await button(page).click();
  const show = (name: string): Locator =>
    dialog(page).getByRole('button', { name: `Show ${name}`, exact: true });
  await choice(page, 'Priority', 'Urgent').check();
  await expect(show('1 task')).toBeEnabled();
  await choice(page, 'Priority', 'Urgent').uncheck();
  await expect(show('4 tasks')).toBeEnabled();
  await owner.task('HARB', 'Fix the rope', '', { priority: 'urgent' });
  await expect(show('5 tasks')).toBeEnabled();
  const answer = Promise.withResolvers<undefined>();
  await page.route('**/api/board?*', async (route) => {
    await answer.promise;
    await route.continue();
  });
  await choice(page, 'Priority', 'Urgent').check();
  await expect(show('tasks')).toBeDisabled();
  answer.resolve(undefined);
  await expect(show('2 tasks')).toBeEnabled();

  // An answer that failed leaves the number of before in the memory of the page.
  await choice(page, 'Priority', 'Urgent').uncheck();
  await expect(show('5 tasks')).toBeEnabled();
  await page.route('**/api/board?*', async (route) => {
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'failed', message: 'The tide is out.' } }),
    });
  });
  await owner.task('HARB', 'Oil the crane', '', { priority: 'urgent' });
  await expect(show('6 tasks')).toBeEnabled();
  await choice(page, 'Priority', 'Urgent').check();
  await expect(dialog(page).getByRole('alert')).toHaveText('The tide is out.');
  await expect(show('tasks')).toBeDisabled();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${docket.origin}/board`);
  await expect(dialog(page)).toBeVisible();
});

test('an address that the owner wrote opens in the dialog and is saved', async ({
  page,
  docket,
  owner,
}) => {
  await owner.task('HARB', 'Fix the rope', '', { priority: 'urgent', due: '2027-01-05' });
  const address = 'priorities=high,%20urgent,&due=tomorrow&sort=title&descending=false';
  await open(page, docket, `/board?${address}`);
  await expect(cards(page)).toHaveText([/Fix the rope/]);
  await button(page).click();
  await expect(choice(page, 'Priority', 'High')).toBeChecked();
  await expect(choice(page, 'Priority', 'Urgent')).toBeChecked();
  await expect(choice(page, 'Due', 'Tomorrow')).toBeChecked();
  await expect(choice(page, 'Sort', 'Title')).toBeChecked();
  await expect(choice(page, 'Direction', 'Ascending')).toBeChecked();
  await dialog(page).getByRole('button', { name: 'Save as view' }).click();
  await dialog(page).getByLabel('Name').fill('Tomorrow');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${docket.origin}/views/1`);
  expect((await owner.get('/api/views/1')).json()).toMatchObject({
    filter: { priorities: ['high', 'urgent'], due: 'tomorrow' },
    saved_sort: { by: 'title', descending: false },
  });
});

test('a task with two labels is one selected task in the list', async ({ page, docket, owner }) => {
  await owner.send('PATCH', '/api/tasks/HARB-1', { changes: { labels: ['map', 'night'] } });
  await open(page, docket, '/board?layout=list&group=label&priorities=urgent');
  const boxes = main(page).getByRole('checkbox', { name: 'Select HARB-1' });
  await expect(boxes).toHaveCount(2);
  await boxes.first().check();
  await expect(boxes.last()).toBeChecked();
  const bar = main(page).getByRole('group', { name: 'Selection' });
  await expect(bar).toContainText('1 selected');
  await bar.getByRole('button', { name: 'Priority' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'High' }).click();
  await expect(cards(page)).toHaveCount(0);
  expect((await owner.get('/api/tasks/HARB-1')).json()).toMatchObject({ priority: 'high' });
});

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [360, 1280]) {
    test(`AC-044 in part: the filter is accessible at ${width} px in ${scheme}`, async ({
      page,
      docket,
      owner,
    }) => {
      await owner.task('HARB', 'One more');
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height: 740 });
      await open(page, docket, '/board?priorities=high&due=none');
      const check = async (): Promise<void> => {
        const { violations } = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
          .analyze();
        expect(violations.map((v) => `${v.id} ${v.nodes[0]?.html ?? ''}`)).toEqual([]);
        const overflow = await page.evaluate(() =>
          [...document.querySelectorAll('html, main, dialog[open]')].map(
            (element) => element.scrollWidth - element.clientWidth,
          ),
        );
        expect(overflow.every((pixels) => pixels === 0)).toBe(true);
        if (width === 360) {
          const scope = (await dialog(page).isVisible()) ? dialog(page) : main(page);
          for (const control of await scope.locator('a, button, input').all()) {
            if (await control.isVisible()) {
              const box = await control.boundingBox();
              expect(box?.height).toBeGreaterThanOrEqual(43.9);
              expect(box?.width).toBeGreaterThanOrEqual(43.9);
            }
          }
        }
      };
      await expect(cards(page)).toHaveCount(2);
      await check();
      await button(page).click();
      await expect(dialog(page).getByRole('button', { name: 'Show 2 tasks' })).toBeVisible();
      await check();
      await dialog(page).getByRole('button', { name: 'Save as view' }).click();
      await check();
    });
  }
}
