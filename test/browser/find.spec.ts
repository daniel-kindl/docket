// Slice 12, part A: the search page on the desktop and on the phone (R-043, R-044, AC-043).
import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { Agent, Docket, PASSWORD, type Owner } from '../support/docket.ts';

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
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await page.goto(docket.origin + path);
}

/** Before the first answer of the server, the single keys do nothing. */
async function pressSlash(page: Page): Promise<void> {
  const button = page.getByRole('button', { name: 'Search' }).first();
  await expect(button).toHaveAttribute('aria-keyshortcuts', 'Control+K /');
  await page.keyboard.press('/');
}

const field = (page: Page): Locator => page.getByRole('searchbox', { name: 'Search' });
const main = (page: Page): Locator => page.getByRole('main');
const group = (page: Page, name: string): Locator => main(page).getByRole('region', { name });
const rows = (page: Page): Locator => group(page, 'Tasks').getByRole('listitem');
const results = (page: Page): Locator => main(page).getByRole('listitem');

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
  await expect(main(page)).not.toContainText('Nothing found');
  const length = await page.evaluate(() => history.length);
  await field(page).pressSequentially('pristavni', { delay: 30 });
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText('Přístavní světlo');
  await expect(rows(page)).toContainText(/^Next.*Harbor$/);
  await expect(main(page)).toContainText('1 task');
  await expect(page).toHaveURL(`${docket.origin}/search?q=pristavni`);
  expect(await page.evaluate(() => history.length)).toBe(length);

  await page.reload();
  await expect(field(page)).toHaveValue('pristavni');
  await expect(rows(page)).toHaveCount(1);

  await rows(page).getByRole('link').click();
  await expect(page).toHaveURL(`${docket.origin}/tasks/HARB-1`);
  await page.goBack();
  await expect(field(page)).toHaveValue('pristavni');

  await field(page).fill('nothing here');
  await expect(main(page).getByRole('status')).toHaveText('Nothing found');
  await expect(rows(page)).toHaveCount(0);
  // Without a result, Enter leads nowhere.
  await field(page).press('Enter');
  await expect(page).toHaveURL(`${docket.origin}/search?q=nothing+here`);
  await field(page).fill('');
  await expect(main(page)).not.toContainText('Nothing found');
  await expect(page).toHaveURL(`${docket.origin}/search`);
});

test('AC-043: each limit alone selects its tasks, and the address keeps it', async ({
  page,
  docket,
  owner,
}) => {
  await owner.project('Beacon', 'BEAC');
  for (const [project, name] of [
    ['HARB', 'First crossing'],
    ['BEAC', 'First light'],
  ]) {
    const path = `/api/projects/${project}/milestones`;
    expect((await owner.post(path, { name, horizon: 'now' })).status).toBe(201);
  }
  await owner.task('HARB', 'needle one', '', { labels: ['map'] });
  await owner.task('HARB', 'needle two', '', { milestone: 1 });
  await owner.task('HARB', 'needle three', '', { for_owner: true });
  await owner.task('BEAC', 'needle four', '', { labels: ['lamp'] });
  await owner.task('BEAC', 'needle five', '', { state: 'later' });
  await owner.post('/api/ideas', { content: 'needle' });
  await open(page, docket, '/search?q=needle');
  await expect(rows(page)).toHaveCount(5);
  await expect(group(page, 'Ideas')).toBeVisible();
  const limit = (name: string): Locator => main(page).getByRole('combobox', { name });
  for (const [name, value, address, titles] of [
    ['State', 'Later', 'state=later', ['five']],
    ['Project', 'Harbor', 'project=HARB', ['one', 'two', 'three']],
    ['Label', 'map', 'label=map', ['one']],
    ['Milestone', 'First crossing, Harbor', 'milestone=1', ['two']],
  ] as const) {
    await limit(name).selectOption(value);
    await expect(page).toHaveURL(`${docket.origin}/search?q=needle&${address}`);
    await expect(rows(page).locator('.hit-title')).toHaveText(titles.map((one) => `needle ${one}`));
    // What is not a task leaves.
    await expect(group(page, 'Ideas')).toHaveCount(0);
    await limit(name).selectOption(`Any ${name.toLowerCase()}`);
    await expect(page).toHaveURL(`${docket.origin}/search?q=needle`);
    await expect(rows(page)).toHaveCount(5);
  }
  const you = main(page).getByRole('checkbox', { name: 'You' });
  await you.check();
  await expect(rows(page).locator('.hit-title')).toHaveText(['needle three']);

  // The limits also work without a text, and stay after a reload.
  await field(page).fill('');
  await expect(page).toHaveURL(`${docket.origin}/search?you=true`);
  await page.reload();
  await expect(you).toBeChecked();
  await expect(rows(page).locator('.hit-title')).toHaveText(['needle three']);
  await expect(main(page).getByRole('checkbox', { name: 'Archived ideas' })).toHaveCount(0);
  await you.uncheck();
  await expect(rows(page)).toHaveCount(0);
});

test('another project takes away a label and a milestone that it does not have', async ({
  page,
  docket,
  owner,
}) => {
  await owner.project('Beacon', 'BEAC');
  const goal = { name: 'First crossing', horizon: 'now' };
  expect((await owner.post('/api/projects/HARB/milestones', goal)).status).toBe(201);
  await owner.task('HARB', 'needle one', '', { labels: ['Map'], milestone: 1 });
  await owner.task('BEAC', 'needle two', '', { labels: ['map'] });
  await open(page, docket, '/search?label=map&milestone=1');
  await expect(rows(page)).toHaveText([/needle one/]);
  const limit = (name: string): Locator => main(page).getByRole('combobox', { name });
  await expect(limit('Milestone')).toHaveValue('1');
  await limit('Project').selectOption('Beacon');
  await expect(page).toHaveURL(`${docket.origin}/search?project=BEAC&label=map`);
  await expect(rows(page)).toHaveText([/needle two/]);
  await expect(limit('Milestone').getByRole('option')).toHaveText(['Any milestone']);
  // The spelling of the address is not a second choice.
  await page.goto(`${docket.origin}/search?project=BEAC&label=MAP`);
  await expect(rows(page)).toHaveText([/needle two/]);
  await expect(limit('Label').getByRole('option')).toHaveText(['Any label', 'map']);
  await expect(limit('Label')).toHaveValue('map');

  // Back leads to the same limits.
  await rows(page).getByRole('link').click();
  await expect(page).toHaveURL(`${docket.origin}/tasks/BEAC-1`);
  await page.goBack();
  await expect(rows(page)).toHaveText([/needle two/]);
  await expect(limit('Project')).toHaveValue('BEAC');
});

test('a limit that is gone says so, until the owner takes it away', async ({
  page,
  docket,
  owner,
}) => {
  const goal = { name: 'First crossing', horizon: 'now' };
  expect((await owner.post('/api/projects/HARB/milestones', goal)).status).toBe(201);
  await owner.task('HARB', 'needle one', '', { milestone: 1 });
  await open(page, docket, '/search?q=needle&milestone=1');
  await expect(rows(page)).toHaveCount(1);
  await owner.send('DELETE', '/api/projects/HARB/milestones/1');
  await expect(main(page).getByRole('alert')).toHaveText(
    'What the search is limited to is not there any more.',
  );
  await main(page).getByRole('combobox', { name: 'Milestone' }).selectOption('Any milestone');
  await expect(main(page).getByRole('alert')).toHaveCount(0);
  await expect(rows(page)).toHaveCount(1);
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
  await page.getByRole('button', { name: 'Show more' }).press('Enter');
  await expect(rows(page)).toHaveCount(60);
  await expect(page.getByRole('button', { name: 'Show more' })).toHaveCount(0);
  // The button is gone, so the focus goes to the first new result.
  await expect(rows(page).nth(50).getByRole('link')).toBeFocused();
  await owner.task('HARB', 'needle last');
  await expect(rows(page)).toHaveCount(61);
  // Back opens the list as long as it was, and another search starts again.
  await rows(page).nth(55).getByRole('link').click();
  await expect(page).toHaveURL(/\/tasks\//);
  await page.goBack();
  await expect(rows(page)).toHaveCount(61);
  await field(page).fill('needl');
  await expect(rows(page)).toHaveCount(50);
  await field(page).fill('needle');
  await expect(page).toHaveURL(/q=needle$/);
  await expect(rows(page)).toHaveCount(50);
});

test('"Show more" of the last group leads to its first new result', async ({
  page,
  docket,
  owner,
}) => {
  for (let count = 1; count <= 101; count++) {
    await owner.post('/api/ideas', { content: `needle ${count}` });
  }
  for (let count = 1; count <= 60; count++) {
    await owner.task('HARB', `needle ${count}`);
  }
  await open(page, docket, '/search?q=needle');
  const ideas = group(page, 'Ideas');
  await expect(ideas.getByRole('listitem')).toHaveCount(50);
  const more = ideas.getByRole('button', { name: 'Show more' });
  await more.press('Enter');
  await expect(ideas.getByRole('listitem')).toHaveCount(100);
  // The button is still there and has the focus.
  await expect(more).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(ideas.getByRole('listitem')).toHaveCount(101);
  await expect(ideas.getByRole('listitem').nth(100).getByRole('link')).toBeFocused();
});

test('R-044: the key / opens the search, and on its page it goes to the field', async ({
  page,
  docket,
  owner,
}) => {
  await owner.task('HARB', 'First');
  await open(page, docket, '/dump');
  await pressSlash(page);
  await expect(page).toHaveURL(`${docket.origin}/search`);
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue('');
  // In a field, the key writes.
  await page.keyboard.type('a/b');
  await expect(field(page)).toHaveValue('a/b');

  await page.goto(`${docket.origin}/search?q=first`);
  await expect(field(page)).toBeFocused();
  await field(page).blur();
  await pressSlash(page);
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue('first');
  await page.goto(`${docket.origin}/dump`);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'New' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).focus();
  await page.keyboard.press('/');
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page).toHaveURL(`${docket.origin}/dump`);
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
  await open(page, docket, '/dump');
  await pressSlash(page);
  await expect(field(page)).toBeFocused();
  await expect(results(page)).toHaveCount(0);
  await field(page).fill('pristav');
  await expect(results(page)).toHaveCount(4);
  await expect(rows(page)).toHaveCount(2);
  // Without the words in its title, a task shows where they are.
  await expect(group(page, 'Tasks').locator('mark')).toHaveText(['Přístav', 'pristav']);
  await expect(rows(page).last()).toContainText('The pristav is in the description.');
  await expect(group(page, 'Comments')).toHaveCount(0);
  await expect(group(page, 'Milestones').locator('mark')).toHaveText(['Přístav']);
  await expect(group(page, 'Ideas').locator('mark')).toHaveText(['pristav']);
  await group(page, 'Milestones').getByRole('link').click();
  await expect(page).toHaveURL(`${docket.origin}/projects/HARB?milestone=1`);

  await pressSlash(page);
  await expect(field(page)).toHaveValue('');
});

test('R-043: a comment shows who wrote it, and leads to its task', async ({
  page,
  docket,
  owner,
}) => {
  const id = await owner.task('HARB', 'Plain');
  const agent = await Agent.connect(docket, (await owner.key('Claude')).key);
  await agent.use('comment', { task: id, text: `${'Before it. '.repeat(20)}The tide is late.` });
  await owner.post(`/api/tasks/${id}/comments`, { text: 'Which tide?' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, docket, '/search?q=tide');
  const comments = group(page, 'Comments').getByRole('listitem');
  await expect(comments).toHaveText(['Which tide?HARB-1', /^… .*The tide is late\.HARB-1$/]);
  await expect(comments.getByRole('img')).toHaveCount(2);
  await expect(comments.last().getByRole('img')).toHaveAccessibleName('Agent Claude');
  await expect(rows(page)).toHaveText(/^NextPlainHarbor$/);
  await expectClean(page, 'two columns');
  await comments.last().getByRole('link').click();
  await expect(page).toHaveURL(`${docket.origin}/tasks/${id}`);
});

test('R-044: the arrow keys go through the results, and Enter opens one', async ({
  page,
  docket,
  owner,
}) => {
  for (const name of ['One', 'Two', 'Three']) {
    await owner.task('HARB', `needle ${name}`);
  }
  await open(page, docket, '/search');
  await field(page).fill('needle');
  await expect(rows(page)).toHaveCount(3);
  const link = (index: number): Locator => rows(page).nth(index).getByRole('link');
  await page.keyboard.press('ArrowDown');
  await expect(link(0)).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(field(page)).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(link(2)).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(field(page)).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${docket.origin}/tasks/HARB-2`);

  // From the field, Enter opens the first one, and the way back leads to the text.
  await page.goBack();
  await expect(field(page)).toBeFocused();
  await field(page).press('Enter');
  await expect(page).toHaveURL(`${docket.origin}/tasks/HARB-1`);
  await page.goBack();
  await expect(field(page)).toHaveValue('needle');
});

const GOALS = ['First goal', 'Second goal'];

test('a found milestone is the selected one on the page of its project, each time', async ({
  page,
  docket,
  owner,
}) => {
  // The last ones are far down in the list of the milestones.
  for (const name of [...Array.from({ length: 28 }, (_, at) => `Filler ${at}`), ...GOALS]) {
    const made = await owner.post('/api/projects/HARB/milestones', { name, horizon: 'now' });
    expect(made.status).toBe(201);
  }
  await open(page, docket, '/projects/HARB');
  for (const [name, key] of [
    ['First goal', 'click'],
    ['Second goal', 'click'],
    ['First goal', 'Enter'],
    ['First goal', 'Enter'],
  ] as const) {
    await pressSlash(page);
    await field(page).fill(name);
    await expect(results(page).first()).toContainText(name);
    if (key === 'Enter') {
      await page.keyboard.press('Enter');
    } else {
      await results(page).first().getByRole('link').click();
    }
    await expect(page.locator('.project-top').getByText(name)).toBeInViewport();
    const title = page.getByRole('heading', { name: 'Harbor', level: 1 });
    await expect(title).toBeInViewport();
    await expect(title).toBeFocused();
    const selected = page.getByRole('main').getByRole('button', { pressed: true });
    await expect(selected).toContainText(name);
    await expect(selected).toHaveCount(1);
  }
});

test('Enter follows the text, also when the list is the one of the text before', async ({
  page,
  docket,
  owner,
}) => {
  for (const name of ['alpha one', 'alpha two', 'beta']) {
    await owner.task('HARB', name);
  }
  await open(page, docket, '/search');
  await field(page).fill('alpha');
  await expect(results(page)).toHaveCount(2);
  const late = Promise.withResolvers<undefined>();
  await page.route('**/api/find?query=beta*', async (route) => {
    await late.promise;
    await route.continue();
  });
  await field(page).fill('beta');
  // The old results leave in a moment, and the focus must not go with them.
  await page.keyboard.press('ArrowDown');
  await expect(results(page)).toHaveCount(2);
  await expect(field(page)).toBeFocused();
  await page.keyboard.press('Enter');
  late.resolve(undefined);
  await expect(page).toHaveURL(`${docket.origin}/tasks/HARB-3`);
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
  await main(page).getByRole('link', { name: 'Search' }).click();
  await expect(field(page)).toBeFocused();
  await field(page).fill('needle');
  await expect(results(page)).toHaveCount(13);
  for (const control of [field(page), ...(await results(page).getByRole('link').all())]) {
    const box = await control.boundingBox();
    expect(box?.height, await control.innerText()).toBeGreaterThanOrEqual(44);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(360);
  }
  await page.keyboard.press('ArrowUp');
  await expect(results(page).last()).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('ArrowDown');
  await expect(field(page)).toBeInViewport({ ratio: 1 });
  // The cross at the end of the field is as large as a finger too.
  const box = await field(page).boundingBox();
  await page.mouse.click((box?.x ?? 0) + (box?.width ?? 0) - 48, (box?.y ?? 0) + 12);
  await expect(field(page)).toHaveValue('');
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
    await open(page, docket, '/search?q=needle');
    await expect(results(page)).toHaveCount(2);
    await expectClean(page, 'results');
    await field(page).fill('nothing here');
    await expect(main(page).getByRole('status')).toHaveText('Nothing found');
    await expectClean(page, 'nothing');
  });
}
