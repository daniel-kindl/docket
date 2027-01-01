// Slice 36: the sidebar, the bar of the phone, the running timer and New (SPEC.md, R-085).
import { AxeBuilder } from '@axe-core/playwright';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { Agent, Docket, Owner } from '../support/docket.ts';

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
const timer = (page: Page): Locator => page.getByRole('group', { name: 'Timer' });
const current = (page: Page): Locator => menu(page).locator('[aria-current]');

const PHONE = { width: 375, height: 800 };
const DESKTOP = { width: 1280, height: 800 };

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
  await expect(group('General').getByRole('link')).toHaveText(['General', 'Harbor']);
  await expect(group('Web').getByRole('link')).toHaveText(['Web', 'Beacon']);
  await expect(current(page)).toHaveText(['Beacon']);

  await menu(page).getByRole('link', { name: 'Harbor' }).click();
  await expect(page).toHaveURL(`${docket.origin}/projects/HARB/board`);
  await expect(current(page)).toHaveText(['Harbor']);
  await menu(page).getByRole('link', { name: 'Web' }).click();
  await expect(page.getByRole('heading', { name: 'Web', level: 1 })).toBeVisible();
  await expect(current(page)).toHaveText(['Web']);
  const main = page.getByRole('main');
  await expect(main.getByRole('table', { name: 'Web' })).toContainText('Beacon');
  await expect(main.getByRole('table', { name: 'General' })).toHaveCount(0);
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

test('the sidebar says what waits in a project and who works there', async ({
  page,
  docket,
  owner,
}) => {
  const agent = await Agent.connect(docket, (await owner.key('Claude')).key);
  const asked = await owner.task('HARB', 'Pick a map');
  await owner.task('HARB', 'Paint the pier');
  const { claim_id: claim } = (await agent.use('start_task', { task: asked })).data;
  await agent.use('ask_owner', { claim_id: claim, question: 'Which map?' });
  await agent.use('next_task', {});
  await page.goto(`${docket.origin}/board`);
  const link = menu(page).getByRole('link', { name: 'Harbor' });
  await expect(link).toHaveAccessibleDescription('1 needs you, Claude at work');
  await expect(menu(page).getByRole('link', { name: 'Inbox' })).toHaveText('Inbox 1');
  const { violations } = await new AxeBuilder({ page }).include('nav').analyze();
  expect(violations).toEqual([]);
  await agent.close();
});

for (const [name, viewport] of Object.entries({ desktop: DESKTOP, phone: PHONE })) {
  test(`AC-085: the timer stops from three pages on the ${name}`, async ({
    page,
    docket,
    owner,
  }) => {
    const id = await owner.task('HARB', 'Paint the pier');
    await page.setViewportSize(viewport);
    for (const path of ['/', '/dump', '/projects/SITE']) {
      await owner.post(`/api/tasks/${id}/start-timer`);
      docket.advance(7);
      await page.goto(docket.origin + path);
      await expect(timer(page)).toContainText(id);
      await expect(timer(page)).toContainText('7 min');
      const stop = timer(page).getByRole('button', { name: `Stop the timer of ${id}` });
      expect((await stop.boundingBox())?.height).toBeGreaterThanOrEqual(name === 'phone' ? 44 : 24);
      await stop.click();
      await expect(timer(page)).toHaveCount(0);
    }
  });
}

test('AC-085: a start on another task names the one that stops', async ({
  page,
  docket,
  owner,
}) => {
  const first = await owner.task('HARB', 'Paint the pier');
  const second = await owner.task('SITE', 'Write a page');
  await owner.post(`/api/tasks/${first}/start-timer`);
  await page.goto(`${docket.origin}/tasks/${second}`);
  await page.getByRole('button', { name: 'Start timer' }).click();
  const said = menu(page).getByRole('status').getByRole('link');
  await expect(said).toHaveText(`Timer of ${first} stopped`);
  await expect(timer(page)).toContainText(second);
  await said.click();
  await expect(page.getByRole('heading', { name: 'Paint the pier' })).toBeVisible();
  await expect(said).toHaveCount(0);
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

test('the bar of the phone leads to each page', async ({ page, docket, owner }) => {
  await owner.post('/api/views', { name: 'Late tasks', scope: 'all', layout: 'list' });
  await page.setViewportSize(PHONE);
  await page.goto(docket.origin);
  for (const [entry, heading] of [
    ['Board', 'No tasks yet'],
    ['Plan', 'Nothing planned'],
    ['Dump', 'No new ideas'],
    ['More', 'More'],
  ] as const) {
    await menu(page).getByRole('link', { name: entry }).click();
    await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
    await expect(current(page)).toHaveText([entry]);
  }
  for (const [entry, heading] of [
    ['Inbox', 'Inbox'],
    ['Roadmap', 'No milestones yet'],
    ['Time', 'No work'],
    ['Settings', 'No agent connected'],
    ['Late tasks', 'Late tasks'],
    ['Projects', 'Projects'],
    ['Web', 'Web'],
  ] as const) {
    await page.goto(`${docket.origin}/more`);
    await page.getByRole('main').getByRole('link', { name: entry, exact: true }).click();
    await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
    await expect(current(page)).toHaveText(['More']);
  }
  await page.goto(`${docket.origin}/more`);
  await page.getByRole('main').getByRole('link', { name: 'Harbor' }).click();
  await expect(page).toHaveURL(`${docket.origin}/projects/HARB/board`);
  await expect(current(page)).toHaveText(['Board']);
  await menu(page).getByRole('button', { name: 'New' }).click();
  await expect(page.getByRole('dialog').getByLabel('Title')).toBeFocused();
});

for (const isWritten of [true, false]) {
  const state = isWritten ? 'with its new text' : 'and empties what it sent';
  test(`a late answer to a closed form keeps the next one open, ${state}`, async ({
    page,
    docket,
    owner,
  }) => {
    await owner.project('Anchor', 'ANCH');
    await page.goto(`${docket.origin}/board`);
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
  await page.goto(`${docket.origin}/board`);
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
