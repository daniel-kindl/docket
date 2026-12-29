// The filter panel of the board and of its list (R-034, R-035, R-044).
import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { Agent, Docket, PASSWORD, type Owner } from '../support/docket.ts';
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
const cards = (page: Page): Locator => main(page).locator('.card, tr[data-task]');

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
  // The page follows each choice at once, behind the panel.
  await expect(cards(page)).toHaveCount(3);
  await expect(main(page).locator('h1')).toHaveText('3 of 5 tasks');
  await dialog(page).getByRole('button', { name: 'Show 3 tasks' }).click();
  await expect(dialog(page)).toBeHidden();
  await expect(cards(page)).toHaveText([/Mend the net/, /Paint the pier/, /Light the lamp/]);
  await expect(button(page)).toHaveText('Filter 2');
  await expect(button(page)).toBeFocused();
  // All choices of one opening are one step back.
  await page.goBack();
  await expect(cards(page)).toHaveCount(5);
  await page.goForward();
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

test('AC-086: each part of the filter goes alone, or all together', async ({
  page,
  docket,
  owner,
}) => {
  expect(owner).toBeDefined();
  // An address that the owner wrote can have a value twice.
  const address = 'priorities=high,urgent,high&claim=none&due=none&group=priority&sort=title';
  await open(page, docket, `/board?${address}&descending=true`);
  await expect(cards(page)).toHaveCount(3);
  const parts = main(page).getByRole('group', { name: 'Filter' });
  const chips = parts.getByRole('button', { name: /^Remove/ });
  const names = ['High×', 'Urgent×', 'No date×', 'No claim×', 'By priority×', 'Title down×'];
  await expect(chips).toHaveText(names);
  // The columns and the order are no filter.
  await expect(button(page)).toHaveText('Filter 4');
  await parts.getByRole('button', { name: 'Remove Urgent' }).press('Enter');
  await expect(cards(page)).toHaveCount(2);
  // The focus goes to the next part.
  await expect(parts.getByRole('button', { name: 'Remove No date' })).toBeFocused();
  await parts.getByRole('button', { name: 'Remove Title down' }).click();
  await parts.getByRole('button', { name: 'Remove By priority' }).click();
  await expect(page).toHaveURL(`${docket.origin}/board?priorities=high&due=none&claim=none`);
  await parts.getByRole('link', { name: 'Clear' }).press('Enter');
  await expect(parts).toHaveCount(0);
  await expect(cards(page)).toHaveCount(4);
  await expect(button(page)).toBeFocused();
});

test('the panel starts with the filter of now, and clears it', async ({ page, docket, owner }) => {
  await owner.send('PATCH', '/api/tasks/HARB-3', { changes: { due: '2027-02-01' } });
  await open(page, docket, '/board?priorities=high');
  await button(page).click();
  await expect(choice(page, 'Priority', 'High')).toBeChecked();
  await expect(choice(page, 'Due', 'Any')).toBeChecked();
  await choice(page, 'Priority', 'High').uncheck();
  await choice(page, 'Due', 'No date').check();
  await expect(cards(page)).toHaveCount(3);
  await dialog(page).getByRole('button', { name: 'Clear' }).click();
  await expect(choice(page, 'Due', 'Any')).toBeChecked();
  await expect(cards(page)).toHaveCount(4);
  // A click beside the panel closes it.
  await page.mouse.click(400, 600);
  await expect(dialog(page)).toBeHidden();
  await expect(page).toHaveURL(`${docket.origin}/board`);
});

test('the owner finds what needs them', async ({ page, docket, owner }) => {
  const agent = await Agent.connect(docket, (await owner.key('Claude')).key);
  const { claim_id } = (await agent.use('start_task', { task: 'LANT-1' })).data;
  await agent.use('ask_owner', { claim_id, question: 'Which lamp?' });
  await open(page, docket);
  await button(page).click();
  await choice(page, 'Status', 'Needs you').check();
  await expect(cards(page)).toHaveText([/Light the lamp/]);
  await expect(page).toHaveURL(`${docket.origin}/board?categories=waiting`);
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
  const reverse = dialog(page).getByLabel('Reverse the order');
  await expect(reverse).toBeDisabled();
  await choice(page, 'Sort by', 'Title').check();
  await reverse.check();
  await dialog(page).getByRole('button', { name: 'Show 3 tasks' }).click();
  await expect(cards(page)).toHaveText([/Sweep the hall/, /Paint the pier/, /Mend the net/]);
  await expect(button(page)).toHaveText('Filter');
  await main(page).getByRole('button', { name: 'Save as view' }).click();
  await page.getByRole('dialog', { name: 'Save as view' }).getByLabel('Name').fill('From Z');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'From Z' })).toBeVisible();
  expect((await owner.get('/api/views/1')).json()).toMatchObject({
    layout: 'list',
    saved_sort: { by: 'title', descending: true },
  });
  // Without a sort, there is no direction.
  await page.goto(`${docket.origin}/board?sort=title&descending=true`);
  await button(page).click();
  await choice(page, 'Sort by', 'Default').check();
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

test('the owner can choose again while the server is slow or fails', async ({
  page,
  docket,
  owner,
}) => {
  expect(owner).toBeDefined();
  await open(page, docket);
  await button(page).click();
  const show = (name: string): Locator =>
    dialog(page).getByRole('button', { name: `Show ${name}`, exact: true });
  await expect(show('4 tasks')).toBeVisible();
  const answer = Promise.withResolvers<undefined>();
  await page.route('**/api/board?*', async (route) => {
    await answer.promise;
    await route.continue();
  });
  await choice(page, 'Priority', 'Urgent').check();
  // The number of before is not the one of this choice.
  await expect(show('tasks')).toBeVisible();
  await expect(cards(page)).toHaveCount(4);
  await choice(page, 'Priority', 'High').check();
  answer.resolve(undefined);
  await expect(show('3 tasks')).toBeVisible();

  await page.route('**/api/board?*', async (route) => {
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'failed', message: 'The tide is out.' } }),
    });
  });
  await choice(page, 'Priority', 'Low').check();
  await expect(dialog(page).getByRole('alert')).toHaveText('The tide is out.');
  await expect(show('tasks')).toBeVisible();
  await expect(cards(page)).toHaveCount(3);
  await page.keyboard.press('Escape');
  await expect(main(page).getByRole('alert')).toHaveText('The tide is out.');
  // The page knows the tasks of this address from before. They can be old.
  await main(page).getByRole('button', { name: 'Remove Low' }).click();
  await expect(cards(page)).toHaveCount(3);
  await expect(main(page).getByRole('alert')).toHaveText('The tide is out.');
  await page.goBack();
  await expect(main(page).getByRole('button', { name: 'Remove Low' })).toBeVisible();
  await page.unroute('**/api/board?*');
  await main(page).getByRole('button', { name: 'Remove Low' }).click();
  await expect(main(page).getByRole('alert')).toHaveCount(0);
  await expect(cards(page)).toHaveCount(3);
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
  await expect(choice(page, 'Sort by', 'Title')).toBeChecked();
  await expect(dialog(page).getByLabel('Reverse the order')).not.toBeChecked();
  await dialog(page).getByRole('button', { name: 'Save as view' }).click();
  await dialog(page).getByLabel('Name').fill('Tomorrow');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${docket.origin}/views/1`);
  expect((await owner.get('/api/views/1')).json()).toMatchObject({
    filter: { priorities: ['high', 'urgent'], due: 'tomorrow' },
    saved_sort: { by: 'title', descending: false },
  });
});

test('a task with two labels is one row in the list', async ({ page, docket, owner }) => {
  await owner.send('PATCH', '/api/tasks/HARB-1', { changes: { labels: ['map', 'night'] } });
  await open(page, docket, '/board?layout=list&group=label&priorities=urgent');
  await expect(cards(page)).toHaveCount(1);
  await main(page).getByRole('checkbox', { name: 'Select HARB-1' }).check();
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
          for (const control of await scope
            .locator('a, button, label, input:not(label input)')
            .all()) {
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
