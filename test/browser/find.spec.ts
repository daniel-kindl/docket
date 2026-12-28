// Slice 12, part A: the search page on the desktop and on the phone (R-043, R-044, AC-043).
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
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
  await page.goto(docket.origin + path);
}

const field = (page: Page): Locator => page.getByRole('searchbox', { name: 'Search' });
const rows = (page: Page): Locator => page.getByRole('main').locator('[data-task]');
const main = (page: Page): Locator => page.getByRole('main');
const dialog = (page: Page): Locator => page.getByRole('dialog', { name: 'Search' });
const input = (page: Page): Locator => dialog(page).getByRole('combobox', { name: 'Search' });
const results = (page: Page): Locator => dialog(page).getByRole('option');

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

test('AC-043: the owner types, and the address keeps the query', async ({
  page,
  docket,
  owner,
}) => {
  await owner.task('HARB', 'Přístavní světlo', '', { priority: 'high' });
  await owner.task('HARB', 'Pier map');
  await open(page, docket, '/search');
  await expect(field(page)).toBeFocused();
  await expect(rows(page)).toHaveCount(0);
  await expect(main(page)).not.toContainText('No task found.');
  const length = await page.evaluate(() => history.length);
  await field(page).pressSequentially('pristavni', { delay: 30 });
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText('HARB-1');
  await expect(rows(page)).toContainText('Přístavní světlo');
  await expect(rows(page)).toContainText('High');
  await expect(main(page)).toContainText('1 task');
  await expect(page).toHaveURL(`${docket.origin}/search?q=pristavni`);
  expect(await page.evaluate(() => history.length)).toBe(length);

  // Enter does nothing without a task that the query names.
  await field(page).press('Enter');
  await expect(page).toHaveURL(`${docket.origin}/search?q=pristavni`);
  await page.reload();
  await expect(field(page)).toHaveValue('pristavni');
  await expect(rows(page)).toHaveCount(1);

  await rows(page).getByRole('link').click();
  await expect(page).toHaveURL(`${docket.origin}/tasks/HARB-1`);
  await page.goBack();
  await expect(field(page)).toHaveValue('pristavni');

  await field(page).fill('nothing here');
  await expect(main(page)).toContainText('No task found.');
  await expect(rows(page)).toHaveCount(0);
  await field(page).fill('');
  await expect(main(page)).not.toContainText('No task found.');
  await expect(page).toHaveURL(`${docket.origin}/search`);
});

test('AC-043: Enter opens the task of an ID, also at once', async ({ page, docket, owner }) => {
  await owner.task('HARB', 'First');
  await owner.task('HARB', 'Second');
  await open(page, docket, '/search');
  await field(page).fill('harb-2');
  await field(page).press('Enter');
  await expect(page).toHaveURL(`${docket.origin}/tasks/HARB-2`);
});

test('a change shows without a reload, and the list grows on request', async ({
  page,
  docket,
  owner,
}) => {
  for (let count = 1; count <= 60; count++) {
    await owner.task('HARB', `needle ${count}`);
  }
  await open(page, docket, '/search?q=needle');
  await expect(rows(page)).toHaveCount(50);
  await expect(main(page)).toContainText('60 tasks');
  await page.getByRole('button', { name: 'Show more' }).click();
  await expect(rows(page)).toHaveCount(60);
  await expect(page.getByRole('button', { name: 'Show more' })).toHaveCount(0);
  await owner.task('HARB', 'needle last');
  await expect(rows(page)).toHaveCount(61);
});

test('R-044: the key / opens the search, and on its page it goes to the field', async ({
  page,
  docket,
  owner,
}) => {
  await owner.task('HARB', 'First');
  await open(page, docket, '/board');
  await page.keyboard.press('/');
  await expect(input(page)).toBeFocused();
  await expect(input(page)).toHaveValue('');
  // In a field, the key writes.
  await page.keyboard.type('a/b');
  await expect(input(page)).toHaveValue('a/b');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(page).toHaveURL(`${docket.origin}/board`);

  await page.goto(`${docket.origin}/search?q=first`);
  await expect(field(page)).toBeFocused();
  await field(page).blur();
  await page.keyboard.press('/');
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue('first');
  await expect(dialog(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'New task' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).focus();
  await page.keyboard.press('/');
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('R-043: the search finds each kind from each page, and marks the match', async ({
  page,
  docket,
  owner,
}) => {
  await owner.task('HARB', 'Přístavní světlo');
  await owner.task('HARB', 'Plain', 'The pristav is in the description.');
  const goal = { name: 'Přístav is open', horizon: 'now' };
  expect((await owner.post('/api/projects/HARB/milestones', goal)).status).toBe(201);
  expect((await owner.post('/api/ideas', { content: 'Old pristav maps' })).status).toBe(201);
  await open(page, docket, '/board');
  const button = page.getByRole('navigation').getByRole('button', { name: 'Search' });
  await button.click();
  await expect(input(page)).toBeFocused();
  await expect(results(page)).toHaveCount(0);
  await input(page).fill('pristav');
  await expect(results(page)).toHaveCount(5);
  const group = (name: string): Locator => dialog(page).getByRole('group', { name });
  await expect(group('Tasks').getByRole('option')).toHaveCount(2);
  await expect(group('Tasks').locator('mark')).toHaveText(['Přístav']);
  await expect(group('Tasks')).toContainText('HARB-1, Ready');
  await expect(group('Milestones').locator('mark')).toHaveText(['Přístav']);
  await expect(group('Dump').locator('mark')).toHaveText(['pristav']);
  await group('Milestones').getByRole('option').click();
  await expect(page).toHaveURL(`${docket.origin}/projects/HARB/milestones#milestone-1`);
  await expect(dialog(page)).toHaveCount(0);

  await button.click();
  await expect(input(page)).toHaveValue('');
  await input(page).fill('pristav');
  await results(page).filter({ hasText: 'All results' }).click();
  await expect(page).toHaveURL(`${docket.origin}/search?q=pristav`);
  await expect(field(page)).toHaveValue('pristav');
  await expect(rows(page)).toHaveCount(2);
});

test('R-044: the keyboard selects a result and opens it', async ({ page, docket, owner }) => {
  for (const name of ['One', 'Two', 'Three']) {
    await owner.task('HARB', `needle ${name}`);
  }
  await open(page, docket, '/board');
  const button = page.getByRole('navigation').getByRole('button', { name: 'Search' });
  await button.press('Enter');
  await input(page).fill('needle');
  await expect(results(page)).toHaveCount(4);
  const selected = dialog(page).getByRole('option', { selected: true });
  const expectSelected = async (text: string): Promise<void> => {
    await expect(selected).toHaveCount(1);
    await expect(selected).toContainText(text);
    const id = (await selected.getAttribute('id')) ?? '';
    await expect(input(page)).toHaveAttribute('aria-activedescendant', id);
    await expect(input(page)).toBeFocused();
  };
  await expectSelected('HARB-1');
  await page.keyboard.press('ArrowDown');
  await expectSelected('HARB-2');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expectSelected('All results');
  await page.keyboard.press('ArrowDown');
  await expectSelected('HARB-1');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${docket.origin}/tasks/HARB-3`);
  await expect(dialog(page)).toHaveCount(0);

  // Closed without a result, the focus is back where it was.
  await button.press('Enter');
  await dialog(page).getByRole('button', { name: 'Close' }).press('Enter');
  await expect(dialog(page)).toHaveCount(0);
  await expect(button).toBeFocused();
});

test('a found milestone gets the focus also on the open page of its project', async ({
  page,
  docket,
  owner,
}) => {
  for (let count = 1; count <= 30; count++) {
    const goal = { name: `Goal ${count}x`, horizon: 'now' };
    expect((await owner.post('/api/projects/HARB/milestones', goal)).status).toBe(201);
  }
  // The browser can draw before the dialog closes. Here it always does.
  await page.addInitScript(() => {
    window.requestAnimationFrame = (draw) => {
      queueMicrotask(() => {
        draw(performance.now());
      });
      return 0;
    };
  });
  await open(page, docket, '/projects/HARB/milestones');
  const row = page.locator('#milestone-30');
  await expect(row).toBeAttached();
  // After the first time, the address is already the one of the row.
  for (const time of ['click', 'click again', 'Enter', 'Enter again']) {
    await page.getByRole('main').evaluate((main) => {
      main.scrollTo(0, 0);
    });
    await expect(row, time).not.toBeInViewport();
    await page.getByRole('navigation').getByRole('button', { name: 'Search' }).click();
    await input(page).fill('goal 30x');
    await expect(results(page).first()).toContainText('Goal 30x');
    if (time.startsWith('Enter')) {
      await page.keyboard.press('Enter');
    } else {
      await results(page).first().click();
    }
    await expect(dialog(page)).toHaveCount(0);
    await expect(row, time).toBeFocused();
    await expect(row, time).toBeInViewport();
  }
});

test('the list of the text before has no selection, and Enter follows the text', async ({
  page,
  docket,
  owner,
}) => {
  for (const name of ['alpha one', 'alpha two', 'beta']) {
    await owner.task('HARB', name);
  }
  await open(page, docket, '/board');
  await page.keyboard.press('/');
  await input(page).fill('alpha');
  await expect(results(page)).toHaveCount(3);
  const late = Promise.withResolvers<undefined>();
  await page.route('**/api/find?query=beta*', async (route) => {
    await late.promise;
    await route.continue();
  });
  await input(page).fill('beta');
  await page.keyboard.press('ArrowDown');
  await expect(results(page)).toHaveCount(3);
  await expect(dialog(page).getByRole('option', { selected: true })).toHaveCount(0);
  await expect(input(page)).not.toHaveAttribute('aria-activedescendant');
  await page.keyboard.press('Enter');
  late.resolve(undefined);
  await expect(page).toHaveURL(`${docket.origin}/tasks/HARB-3`);
});

test('AC-043: Enter in the dialog opens the task of an ID, also at once', async ({
  page,
  docket,
  owner,
}) => {
  await owner.task('HARB', 'First');
  await owner.task('HARB', 'Second');
  await open(page, docket, '/board');
  await page.keyboard.press('/');
  await input(page).fill('harb-2');
  await input(page).press('Enter');
  await expect(page).toHaveURL(`${docket.origin}/tasks/HARB-2`);
  await expect(dialog(page)).toHaveCount(0);
});

test('the dialog leads to the archived ideas when nothing is found', async ({
  page,
  docket,
  owner,
}) => {
  expect((await owner.post('/api/ideas', { content: 'needle idea' })).status).toBe(201);
  expect((await owner.post('/api/ideas/1/archive', {})).status).toBeLessThan(300);
  await open(page, docket, '/board');
  await page.keyboard.press('/');
  await input(page).fill('needle');
  await expect(dialog(page).getByRole('status')).toHaveText('Nothing found');
  await expect(results(page)).toHaveText(['Look in the archived ideas']);
  await input(page).press('Enter');
  await expect(page).toHaveURL(`${docket.origin}/search?q=needle&archived=true`);
  await expect(main(page)).toContainText('needle idea');
});

test('the dialog says when Docket refuses, and shows a hostile title as text', async ({
  page,
  docket,
  owner,
}) => {
  const title = '<img src=x onerror="document.title=\'taken\'"> needle';
  await owner.task('HARB', title);
  await open(page, docket, '/board');
  await page.keyboard.press('/');
  await input(page).fill('needle');
  await expect(results(page).first()).toContainText(title);
  await expect(dialog(page).locator('img')).toHaveCount(0);
  await page.route('**/api/find?*', async (route) => {
    await route.fulfill({
      status: 500,
      json: { error: { code: 'failed', message: 'Docket has an internal error.' } },
    });
  });
  await input(page).fill('other');
  await expect(dialog(page).getByRole('alert')).toHaveText('Docket has an internal error.');
});

test('the page says when Docket refuses', async ({ page, docket, owner }) => {
  await owner.task('HARB', 'First');
  await page.route('**/api/find?*', async (route) => {
    await route.fulfill({
      status: 500,
      json: { error: { code: 'failed', message: 'Docket has an internal error.' } },
    });
  });
  await open(page, docket, '/search?q=first');
  await expect(main(page).getByRole('alert')).toHaveText('Docket has an internal error.');
});

test('AC-057 in part: a hostile title is text', async ({ page, docket, owner }) => {
  const title = '<img src=x onerror="document.title=\'taken\'"> needle';
  await owner.task('HARB', title);
  await open(page, docket, '/search?q=needle');
  await expect(rows(page)).toContainText(title);
  await expect(main(page).locator('img')).toHaveCount(0);
  await expect(page).toHaveTitle('Search · Docket');
});

test('R-044: the search on a phone, through More, without a sideways scroll', async ({
  page,
  docket,
  owner,
}) => {
  await owner.task('HARB', `needle ${'wide'.repeat(40)}`, '', {
    priority: 'urgent',
    due: '2027-01-08',
  });
  for (let count = 1; count <= 6; count++) {
    expect((await owner.post('/api/ideas', { content: `needle ${count}` })).status).toBe(201);
    await owner.task('HARB', `needle ${count}`);
  }
  await page.setViewportSize({ width: 360, height: 640 });
  await open(page, docket);
  await page.getByRole('navigation').getByRole('link', { name: 'More' }).click();
  await page.getByRole('main').getByRole('button', { name: 'Search' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await expect(input(page)).toBeFocused();
  await input(page).fill('needle');
  await expect(results(page)).toHaveCount(13);
  expect(await dialog(page).boundingBox()).toEqual({ x: 0, y: 0, width: 360, height: 640 });
  for (const control of [
    input(page),
    dialog(page).getByRole('button', { name: 'Close' }),
    ...(await results(page).all()),
  ]) {
    const box = await control.boundingBox();
    expect(box?.height, await control.innerText()).toBeGreaterThanOrEqual(44);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(360);
  }
  // The field stays in sight while the selection goes through the list.
  await page.keyboard.press('ArrowUp');
  await expect(results(page).last()).toBeInViewport({ ratio: 1 });
  await expect(input(page)).toBeInViewport({ ratio: 1 });
  // The cross at the end of the field is as large as a finger too.
  const field = await input(page).boundingBox();
  await page.mouse.click((field?.x ?? 0) + (field?.width ?? 0) - 40, (field?.y ?? 0) + 4);
  await expect(input(page)).toHaveValue('');
});

for (const [width, scheme] of [
  [360, 'light'],
  [360, 'dark'],
  [1280, 'light'],
  [1280, 'dark'],
] as const) {
  test(`R-044: the search is accessible at ${width} px, ${scheme}`, async ({
    page,
    docket,
    owner,
  }) => {
    await owner.task('HARB', `needle ${'wide'.repeat(30)}`, '', { priority: 'urgent' });
    expect((await owner.post('/api/ideas', { content: 'needle' })).status).toBe(201);
    await page.setViewportSize({ width, height: 800 });
    await page.emulateMedia({ colorScheme: scheme });
    await open(page, docket, '/board');
    await page.keyboard.press('/');
    await input(page).fill('needle');
    await expect(results(page)).toHaveCount(3);
    await expectClean(page, 'dialog');
    await results(page).last().click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(rows(page)).toHaveCount(1);
    await expectClean(page, 'page');
  });
}
