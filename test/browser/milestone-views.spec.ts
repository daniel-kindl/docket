// Slice 16, part B: milestones in the views, boards and lists of the owner
// (R-006, R-034 to R-036, R-044, AC-034 to AC-036).
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { Agent, Docket, PASSWORD, type Owner } from '../support/docket.ts';
import { openPlaces } from '../support/frame.ts';

let docket: Docket;
let owner: Owner;
let claude: Agent;
let problems: string[];
let pier: number;
let dock: number;

test.beforeEach(async ({ page }) => {
  problems = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => {
    const expected = message.text().startsWith('Failed to load resource');
    if (['warning', 'error'].includes(message.type()) && !expected) {
      problems.push(message.text());
    }
  });
  docket = await Docket.start();
  owner = await docket.login();
  claude = await Agent.connect(docket, (await owner.key('Claude')).key);
  await owner.project('Harbor', 'HARB');
  pier = await milestone('HARB', 'Pier', 'now');
  dock = await milestone('HARB', 'Dock', 'next');
});

test.afterEach(async () => {
  await docket.stop();
  expect(problems).toEqual([]);
});

async function milestone(project: string, name: string, horizon: string): Promise<number> {
  const saved = await claude.use('save_milestone', { project, name, horizon });
  expect(saved.ok, JSON.stringify(saved.data)).toBe(true);
  return (saved.data as unknown as { milestone: number }).milestone;
}

async function add(project: string, title: string, number?: number): Promise<string> {
  const id = await owner.task(project, title);
  if (number !== undefined) {
    const answer = await owner.send('PATCH', `/api/tasks/${id}`, {
      changes: { milestone: number },
    });
    expect(answer.status, answer.text).toBe(200);
  }
  return id;
}

const of = async (id: string): Promise<number | null> =>
  ((await owner.get(`/api/tasks/${id}`)).json() as { milestone: { milestone: number } | null })
    .milestone?.milestone ?? null;

async function open(page: Page, path: string): Promise<void> {
  await page.goto(`${docket.origin}/login`);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
  await page.goto(docket.origin + path);
}

async function addView(view: Record<string, unknown>): Promise<void> {
  const answer = await owner.post('/api/views', {
    name: 'A view',
    scope: 'all',
    layout: 'list',
    ...view,
  });
  expect(answer.status, answer.text).toBe(201);
}

const main = (page: Page): Locator => page.getByRole('main');
const rows = (page: Page): Locator => main(page).locator('[data-task]');
const dialogOf = (page: Page, name: string): Locator => page.getByRole('dialog', { name });
const column = (page: Page, name: string): Locator =>
  page.getByRole('region', { name, exact: true });
const card = (page: Page, name: string, title: string): Locator =>
  column(page, name).getByRole('listitem').filter({ hasText: title });
const select = (page: Page, id: string): Locator =>
  main(page).getByRole('checkbox', { name: `Select ${id}`, exact: true });
const bar = (page: Page): Locator => main(page).getByRole('group', { name: 'Selection' });

async function drag(page: Page, from: Locator, to: Locator): Promise<void> {
  await from.hover();
  await page.mouse.down();
  const box = await from.boundingBox();
  await page.mouse.move((box?.x ?? 0) + 12, (box?.y ?? 0) + 12, { steps: 4 });
  await to.hover();
  await to.hover();
  await page.mouse.up();
}

test('AC-034: the owner filters a view by milestone, also after its delete', async ({ page }) => {
  await add('HARB', 'Alpha', pier);
  await add('HARB', 'Bravo', dock);
  await add('HARB', 'Charlie');
  await open(page, '/');
  await (await openPlaces(page)).getByRole('button', { name: 'New view' }).click();
  const dialog = dialogOf(page, 'New view');
  await dialog.getByLabel('Name').fill('Pier and none');
  await dialog.getByLabel('Layout').selectOption({ label: 'List' });
  await dialog.getByLabel('Scope').selectOption({ label: 'Projects' });
  await dialog.getByRole('group', { name: 'Projects' }).getByLabel('Harbor').check();
  const group = dialog.getByRole('group', { name: 'Milestone' });
  await group.getByLabel('Pier').check();
  await group.getByLabel('No milestone').check();
  await dialog.getByRole('button', { name: 'Create view' }).click();
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).filter({ hasText: 'Alpha' })).toContainText('Pier');
  await expect(rows(page).filter({ hasText: 'Charlie' })).toHaveCount(1);

  const answer = await owner.send('DELETE', `/api/projects/HARB/milestones/${pier}`);
  expect(answer.status, answer.text).toBe(200);
  await addView({ name: 'Only pier', filter: { milestones: [] } });
  await page.goto(`${docket.origin}/views/2`);
  await expect(main(page).getByText('No task found.')).toBeVisible();
  await page.getByRole('button', { name: 'Edit view' }).click();
  await expect(
    dialogOf(page, 'Edit view')
      .getByRole('group', { name: 'Milestone' })
      .getByLabel('Deleted milestone'),
  ).toBeChecked();
});

test('a view of the tasks without a milestone shows no deleted one', async ({ page }) => {
  await addView({ filter: { milestones: ['none'] } });
  await open(page, '/views/1');
  await page.getByRole('button', { name: 'Edit view' }).click();
  const group = dialogOf(page, 'Edit view').getByRole('group', { name: 'Milestone' });
  await expect(group.getByLabel('No milestone')).toBeChecked();
  await expect(group.getByLabel('Deleted milestone')).toHaveCount(0);
});

test('AC-036: the list sorts by milestone and changes it for the selection', async ({ page }) => {
  await add('HARB', 'Alpha', dock);
  await add('HARB', 'Bravo', pier);
  await add('HARB', 'Charlie');
  await addView({});
  await open(page, '/views/1');
  const header = main(page).getByRole('columnheader', { name: 'Milestone', exact: true });
  await header.getByRole('button').click();
  await expect(header).toHaveAttribute('aria-sort', 'ascending');
  await expect(rows(page)).toContainText(['Bravo', 'Alpha', 'Charlie']);

  await select(page, 'HARB-1').check();
  await select(page, 'HARB-3').check();
  await bar(page).getByRole('button', { name: 'Milestone', exact: true }).click();
  await dialogOf(page, 'Milestone').getByRole('button', { name: 'Pier' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(main(page).getByRole('status').filter({ hasText: '2 tasks changed' })).toHaveCount(
    1,
  );
  expect([await of('HARB-1'), await of('HARB-3')]).toEqual([pier, pier]);
  await bar(page).getByRole('button', { name: 'Milestone', exact: true }).press('Enter');
  await dialogOf(page, 'Milestone').getByRole('button', { name: 'None' }).press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect([await of('HARB-1'), await of('HARB-3')]).toEqual([null, null]);
});

test('AC-035: a drag changes the milestone, and another project refuses it', async ({ page }) => {
  await owner.project('Anchor', 'ANCH');
  await milestone('ANCH', 'Pier', 'later');
  const id = await add('HARB', 'Show tide times', pier);
  await addView({ layout: 'board', group: 'milestone' });
  await open(page, '/views/1');
  await drag(page, card(page, 'Harbor: Pier', 'Show tide'), column(page, 'Harbor: Dock'));
  await expect(card(page, 'Harbor: Dock', 'Show tide')).toBeVisible();
  await expect.poll(async () => of(id)).toBe(dock);
  await page.reload();
  await expect(card(page, 'Harbor: Dock', 'Show tide')).toBeVisible();

  await drag(page, card(page, 'Harbor: Dock', 'Show tide'), column(page, 'Anchor: Pier'));
  await expect(page.getByRole('alert')).toContainText('cannot be moved to another project');
  await expect(card(page, 'Harbor: Dock', 'Show tide')).toBeVisible();
  await expect(card(page, 'Anchor: Pier', 'Show tide')).toHaveCount(0);
  expect(await of(id)).toBe(dock);
});

test('AC-035: the keyboard changes the milestone', async ({ page }) => {
  const id = await add('HARB', 'Show tide times', pier);
  await addView({ layout: 'board', group: 'milestone' });
  await open(page, '/views/1');
  await column(page, 'Pier')
    .getByRole('button', { name: `Move ${id}` })
    .press('Enter');
  await dialogOf(page, `Move ${id}`).getByRole('button', { name: 'No milestone' }).press('Enter');
  await expect(card(page, 'No milestone', 'Show tide')).toBeVisible();
  await expect(
    column(page, 'No milestone').getByRole('button', { name: `Move ${id}` }),
  ).toBeFocused();
  expect(await of(id)).toBeNull();
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 800 }, hasTouch: true });

  test('AC-035: taps change the milestone', async ({ page }) => {
    const id = await add('HARB', 'Show tide times');
    await addView({ layout: 'board', group: 'milestone' });
    await open(page, '/views/1');
    await page.getByRole('button', { name: `Move ${id}` }).tap();
    await dialogOf(page, `Move ${id}`).getByRole('button', { name: 'Dock' }).tap();
    await expect(card(page, 'Dock', 'Show tide')).toBeVisible();
    await expect.poll(async () => of(id)).toBe(dock);
  });
});

async function expectClean(page: Page, name: string): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, name).toBe(0);
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    violations.map(({ id }) => id),
    name,
  ).toEqual([]);
}

for (const [scheme, width] of [
  ['light', 390],
  ['dark', 1280],
] as const) {
  test(`AC-044 in part: the milestone views are accessible at ${width} px in ${scheme}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width, height: 800 });
    await add('HARB', 'Show tide times', await milestone('HARB', 'm'.repeat(100), 'later'));
    await addView({});
    await addView({ layout: 'board', group: 'milestone' });
    await open(page, '/views/1');
    await select(page, 'HARB-1').check();
    await expectClean(page, 'list');
    await bar(page).getByRole('button', { name: 'Milestone', exact: true }).click();
    await expect(dialogOf(page, 'Milestone').getByRole('button', { name: 'None' })).toBeVisible();
    await expectClean(page, 'dialog');
    await page.goto(`${docket.origin}/views/2`);
    await expect(card(page, 'No milestone', 'Show tide')).toHaveCount(0);
    await expectClean(page, 'board');
  });
}
