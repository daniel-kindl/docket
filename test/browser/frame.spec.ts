// Slice 36: the sidebar, the bar of the phone and New (SPEC.md, R-085).
import { AxeBuilder } from '@axe-core/playwright';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { Docket, Owner } from '../support/docket.ts';

const test = base.extend<{ docket: Docket; owner: Owner }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright reads this pattern
  docket: async ({}, use) => {
    const docket = await Docket.start({ password: false, env: { DOCKET_LOGIN: 'off' } });
    await use(docket);
    await docket.stop();
  },
  owner: async ({ docket }, use) => {
    const owner = new Owner(docket, docket.origin);
    await owner.project('Harbor', 'HARB');
    await owner.post('/api/workspaces', { name: 'Web' });
    await owner.post('/api/projects', { key: 'SITE', name: 'Beacon', workspace: 2 });
    await use(owner);
  },
});

const menu = (page: Page): Locator => page.getByRole('navigation', { name: 'Main' });
const current = (page: Page): Locator => menu(page).locator('[aria-current]');

const PHONE = { width: 375, height: 800 };

test('AC-085: the sidebar has each project in the group of its workspace', async ({
  page,
  docket,
  owner,
}) => {
  const id = await owner.task('SITE', 'Write a page');
  await page.goto(`${docket.origin}/tasks/${id}`);
  const group = (name: string): Locator =>
    menu(page)
      .locator('section')
      .filter({ has: page.getByRole('heading', { name, exact: true }) });
  await expect(group('Projects').getByRole('link')).toHaveText(['Projects']);
  await expect(group('General').getByRole('link')).toHaveText(['General', 'Harbor']);
  await expect(group('Web').getByRole('link')).toHaveText(['Web', 'Beacon']);
  await expect(current(page)).toHaveText(['Beacon']);

  await menu(page).getByRole('link', { name: 'Harbor' }).click();
  await expect(page).toHaveURL(`${docket.origin}/projects/HARB`);
  await expect(current(page)).toHaveText(['Harbor']);
  await menu(page).getByRole('link', { name: 'Web' }).click();
  await expect(page.getByRole('heading', { name: 'Web', level: 1 })).toBeVisible();
  await expect(current(page)).toHaveText(['Web']);
  const main = page.getByRole('main');
  await expect(main.getByRole('table', { name: 'Web' })).toContainText('Beacon');
  await expect(main.getByRole('table', { name: 'General' })).toHaveCount(0);
  await menu(page).getByRole('link', { name: 'Projects' }).click();
  await expect(page).toHaveURL(`${docket.origin}/projects`);
  await expect(current(page)).toHaveText(['Projects']);
  await expect(main.getByRole('button', { name: 'New workspace' })).toBeVisible();
  for (const name of ['General', 'Web']) {
    await expect(main.getByRole('table', { name })).toBeVisible();
  }
});

test('with one workspace, the sidebar has no name for it', async ({ page, docket, owner }) => {
  await owner.send('PATCH', '/api/workspaces/2', { archived: true });
  await page.goto(`${docket.origin}/projects`);
  const links = menu(page)
    .locator('section')
    .filter({ has: page.getByRole('heading') })
    .getByRole('link');
  await expect(links).toHaveText(['Projects', 'Harbor']);
});

test('a project created on the page of a workspace is in that one', async ({
  page,
  docket,
  owner,
}) => {
  await owner.get('/api/projects');
  await page.goto(`${docket.origin}/projects?workspace=2`);
  await page.getByRole('main').getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Name').fill('Lighthouse');
  await page.getByLabel('Key').fill('LAMP');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByRole('heading', { name: 'Lighthouse', level: 1 })).toBeVisible();
  const { projects } = (await owner.get('/api/projects')).json() as {
    projects: { key: string; workspace: number }[];
  };
  expect(projects.find(({ key }) => key === 'LAMP')?.workspace).toBe(2);
});

test('AC-085: the sidebar has a sign for a task in Doing', async ({ page, docket, owner }) => {
  const id = await owner.task('HARB', 'Pick a map');
  await page.goto(`${docket.origin}/dump`);
  const link = menu(page).getByRole('link', { name: 'Harbor' });
  await expect(link).toBeVisible();
  await expect(link).toHaveAccessibleDescription('');
  // Also without an agent, and without a reload.
  await owner.post(`/api/tasks/${id}/state`, { to: 'doing' });
  await expect(link).toHaveAccessibleDescription('In progress');
  await expect(link.locator('svg')).toBeVisible();
  const other = menu(page).getByRole('link', { name: 'Beacon' });
  await expect(other).toHaveAccessibleDescription('');
  const { violations } = await new AxeBuilder({ page }).include('nav').analyze();
  expect(violations).toEqual([]);
});

test('New makes a task or an idea, and keeps the text of both', async ({ page, docket, owner }) => {
  await owner.get('/api/projects');
  await page.goto(docket.origin);
  await menu(page).getByRole('button', { name: 'New' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Title')).toBeFocused();
  await dialog.getByLabel('Title').fill('Paint the pier');
  await dialog.getByRole('button', { name: 'Idea' }).click();
  await dialog.locator('[name=content]').fill('A map of the harbor');
  await dialog.getByRole('button', { name: 'Task' }).click();
  await expect(dialog.getByLabel('Title')).toHaveValue('Paint the pier');
  await dialog.getByRole('button', { name: 'Create task' }).click();
  await expect(menu(page).getByRole('status')).toHaveText('HARB-1 created');
  await menu(page).getByRole('button', { name: 'New' }).click();
  await dialog.getByRole('button', { name: 'Idea' }).click();
  await expect(dialog.locator('[name=content]')).toHaveValue('A map of the harbor');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(menu(page).getByRole('status')).toHaveText('Idea 1 saved');
});

test('AC-085: the bar of the phone leads to each page', async ({ page, docket, owner }) => {
  await owner.get('/api/projects');
  await page.setViewportSize(PHONE);
  await page.goto(docket.origin);
  for (const [entry, heading] of [
    ['Plan', 'Nothing planned'],
    ['Roadmap', 'No milestones yet'],
    ['Dump', 'No new ideas'],
    ['More', 'More'],
  ] as const) {
    await menu(page).getByRole('link', { name: entry }).click();
    await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
    await expect(current(page)).toHaveText([entry]);
  }
  for (const [entry, heading] of [
    ['Projects', '2 projects'],
    ['Settings', 'No agent connected'],
  ] as const) {
    await page.goto(`${docket.origin}/more`);
    await page.getByRole('main').getByRole('link', { name: entry, exact: true }).click();
    await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
    await expect(current(page)).toHaveText(['More']);
  }
  await page.goto(`${docket.origin}/more`);
  await page.getByRole('main').getByRole('link', { name: 'Harbor' }).click();
  await expect(page).toHaveURL(`${docket.origin}/projects/HARB`);
  await expect(current(page)).toHaveText(['Plan']);
  await menu(page).getByRole('button', { name: 'New' }).click();
  await expect(page.getByRole('dialog').getByLabel('Title')).toBeFocused();
});

test('AC-085: each address of 0.3 opens the Plan, or the page that has its content now', async ({
  page,
  docket,
  owner,
}) => {
  const id = await owner.task('HARB', 'Pick a map');
  for (const [from, to] of [
    ['/inbox', '/'],
    ['/work', '/'],
    ['/board', '/'],
    ['/views/1', '/'],
    ['/time?from=2027-01-04&to=2027-01-10', '/'],
    [`/waiting/${id}`, `/tasks/${id}`],
    ['/plan?scale=quarter', '/roadmap'],
    ['/plan/calendar?date=2027-02-15', '/roadmap'],
    ['/calendar', '/roadmap'],
    ['/projects/HARB/board', '/projects/HARB'],
    ['/projects/HARB/milestones', '/projects/HARB'],
    ['/settings/connections', '/settings#connections'],
    ['/settings/archive', '/settings#archive'],
    ['/keys', '/settings'],
  ] as const) {
    await page.goto(docket.origin + from);
    await expect(page, from).toHaveURL(docket.origin + to);
    await expect(page.getByRole('heading', { level: 1 }), from).toBeVisible();
  }
});

for (const isWritten of [true, false]) {
  const state = isWritten ? 'with its new text' : 'and empties what it sent';
  test(`a late answer to a closed form keeps the next one open, ${state}`, async ({
    page,
    docket,
    owner,
  }) => {
    await owner.project('Anchor', 'ANCH');
    await page.goto(`${docket.origin}/dump`);
    const open = page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('button', { name: 'New' });
    await open.click();
    const dialog = page.getByRole('dialog');
    const title = dialog.getByLabel('Title');
    await title.fill('Paint the pier');
    let answer = (): void => undefined;
    const isAsked = new Promise<void>((resolve) => {
      void page.route('**/api/tasks', async (route) => {
        resolve();
        await new Promise<void>((go) => {
          answer = go;
        });
        await route.continue();
      });
    });
    await dialog.getByRole('button', { name: 'Create task' }).click();
    await isAsked;
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await open.click();
    // Until the answer comes, the text is not lost.
    await expect(title).toHaveValue('Paint the pier');
    if (isWritten) {
      await title.fill('Oil the winch');
    }
    answer();
    await expect(page.getByRole('link', { name: /-1 created$/, includeHidden: true })).toHaveCount(
      1,
    );
    const kept = isWritten ? 'Oil the winch' : '';
    await expect(title).toHaveValue(kept);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await open.click();
    await expect(title).toHaveValue(kept);
  });
}

test('a late answer to one form keeps the other one open, with its files', async ({
  page,
  docket,
  owner,
}) => {
  await owner.project('Anchor', 'ANCH');
  await page.goto(`${docket.origin}/dump`);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'New' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Title').fill('Paint the pier');
  let answer = (): void => undefined;
  const isAsked = new Promise<void>((resolve) => {
    void page.route('**/api/tasks', async (route) => {
      resolve();
      await new Promise<void>((go) => {
        answer = go;
      });
      await route.continue();
    });
  });
  await dialog.getByRole('button', { name: 'Create task' }).click();
  await isAsked;
  await dialog.getByRole('button', { name: 'Idea', exact: true }).click();
  for (const name of ['pier.txt', 'buoy.txt']) {
    await dialog
      .locator('input[type=file]')
      .setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(name) });
  }
  await dialog.getByRole('button', { name: 'Remove buoy.txt' }).click();
  answer();
  await expect(page.getByRole('link', { name: /-1 created$/ })).toBeVisible();
  await expect(dialog).toContainText('pier.txt');
  // What the owner chose stays also while the other form is open.
  await dialog.getByRole('button', { name: 'Task', exact: true }).click();
  await expect(dialog.getByLabel('Title')).toBeVisible();
  await dialog.getByRole('button', { name: 'Idea', exact: true }).click();
  await expect(dialog).toContainText('pier.txt');
  await expect(dialog).not.toContainText('buoy.txt');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
});
