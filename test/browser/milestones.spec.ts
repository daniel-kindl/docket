// Slice 16, part A: the milestones on the pages of the owner (R-038, R-043, AC-006, AC-038).
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { Agent, Docket, PASSWORD, type Owner } from '../support/docket.ts';

let docket: Docket;
let owner: Owner;
let claude: Agent;
let problems: string[];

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
  await page.goto(docket.origin);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
});

test.afterEach(async () => {
  await docket.stop();
  expect(problems).toEqual([]);
});

const section = (page: Page): Locator => page.getByRole('region', { name: 'Milestones' });
const rows = (page: Page): Locator => section(page).getByRole('listitem');

async function save(input: Record<string, unknown>): Promise<number> {
  const saved = await claude.use('save_milestone', { project: 'HARB', ...input });
  expect(saved.ok, JSON.stringify(saved.data)).toBe(true);
  return (saved.data as unknown as { milestone: number }).milestone;
}

const project = async (page: Page): Promise<unknown> =>
  page.goto(`${docket.origin}/projects/HARB/milestones`);

/** Opens the menu of a milestone and takes an entry. */
async function act(page: Page, name: string, entry: string): Promise<void> {
  await section(page)
    .getByRole('button', { name: `Actions of ${name}` })
    .click();
  await section(page).getByRole('button', { name: entry, exact: true }).click();
}

test('AC-038: the page shows the progress, and each change of an agent', async ({ page }) => {
  const number = await save({ name: 'Pier', horizon: 'now' });
  const ids: string[] = [];
  for (const title of ['One', 'Two', 'Three', 'Four']) {
    const id = await owner.task('HARB', title);
    await claude.use('update_task', { task: id, changes: { milestone: number } });
    ids.push(id);
  }
  await owner.post(`/api/tasks/${ids[0]}/complete`);
  await owner.post(`/api/tasks/${ids[1]}/cancel`, {});
  await project(page);
  await expect(rows(page)).toContainText(['1 of 3']);
  await expect(rows(page).locator('progress')).toHaveAttribute('value', '1');
  await expect(rows(page).locator('progress')).toHaveAttribute('max', '3');
  await expect(rows(page)).toContainText(['Now']);
  await expect(rows(page)).toContainText(['Claude']);
  // A live update.
  await save({ name: 'Quay', target: '2027-03-31' });
  await expect(rows(page)).toContainText(['31 Mar 2027', 'Now']);
  await expect(rows(page).first()).toContainText('0 of 0');
});

test('the owner adds, edits, reaches and deletes a milestone', async ({ page }) => {
  await project(page);
  await section(page).getByRole('button', { name: 'New milestone' }).focus();
  await page.keyboard.press('Enter');
  const add = page.getByRole('dialog', { name: 'New milestone' });
  await add.getByLabel('Name').fill('Pier');
  await add.getByLabel('Description').fill('Lamps and **ropes**.');
  await add.getByLabel('When').selectOption({ label: 'Next' });
  await expect(add.getByLabel('Target date')).toHaveCount(0);
  await add.getByRole('button', { name: 'Add milestone' }).click();
  await expect(rows(page)).toContainText(['Pier']);
  await expect(rows(page)).toContainText(['Next']);
  await expect(rows(page).locator('strong', { hasText: 'ropes' })).toBeVisible();

  await act(page, 'Pier', 'Edit');
  const edit = page.getByRole('dialog', { name: 'Edit milestone Pier' });
  await expect(edit.getByLabel('Description')).toHaveValue('Lamps and **ropes**.');
  await edit.getByLabel('Name').fill('Quay');
  await edit.getByLabel('When').selectOption({ label: 'Target date' });
  await edit.getByLabel('Target date').fill('2027-03-31');
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(rows(page)).toContainText(['31 Mar 2027']);

  await act(page, 'Quay', 'Mark reached');
  await expect(rows(page)).toContainText(['Reached']);
  await act(page, 'Quay', 'Reopen');
  await expect(rows(page)).not.toContainText(['Reached']);

  await act(page, 'Quay', 'Delete');
  const confirm = page.getByRole('dialog', { name: 'Delete Quay' });
  await confirm.getByRole('button', { name: 'Back' }).click();
  await expect(rows(page)).toHaveCount(1);
  await act(page, 'Quay', 'Delete');
  await confirm.getByRole('button', { name: 'Delete milestone' }).click();
  await expect(rows(page)).toHaveCount(0);
  await page.getByRole('main').getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('list', { name: 'Deleted' })).toContainText('Milestone');
});

test('AC-002: a task has its milestone on the page and in both forms', async ({ page }) => {
  await save({ name: 'Pier', horizon: 'now' });
  await save({ name: 'Quay', horizon: 'later' });
  await project(page);
  await page.getByRole('main').getByRole('button', { name: 'New task' }).click();
  const add = page.getByRole('dialog', { name: 'New task' });
  await add.getByLabel('Title').fill('Show tide times');
  await add.getByLabel('Milestone').selectOption({ label: 'Quay' });
  await add.getByRole('button', { name: 'Create task' }).click();
  await page.getByRole('main').getByRole('link', { name: 'Tasks', exact: true }).click();
  await page.getByRole('link', { name: /Show tide times/ }).click();
  const facts = page.getByRole('complementary', { name: 'Facts' });
  await expect(facts).toContainText('Quay');

  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const edit = page.getByRole('form', { name: /^Edit HARB-1/ });
  await expect(edit.getByLabel('Milestone').locator('option')).toHaveText(['None', 'Pier', 'Quay']);
  await edit.getByLabel('Milestone').selectOption({ label: 'Pier' });
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(edit).toHaveCount(0);
  await expect(facts).toContainText('Pier');
  await expect(page.getByRole('list', { name: 'Activity' })).toContainText('Changed the milestone');

  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await edit.getByLabel('Milestone').selectOption({ label: 'None' });
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(edit).toHaveCount(0);
  await expect(facts).not.toContainText('Milestone');
});

test('AC-043: a found milestone leads to its place on the project page', async ({ page }) => {
  await save({ name: 'Přístavní světlo', horizon: 'now' });
  for (let index = 0; index < 20; index++) {
    await save({ name: `Filler ${index}`, horizon: 'now' });
  }
  const last = await save({ name: 'Lantern', horizon: 'later' });
  await page.goto(`${docket.origin}/search?q=lantern`);
  const link = page.getByRole('main').getByRole('link', { name: /Lantern/ });
  await expect(link).toContainText('Harbor');
  // The box asks for more kinds of items, and the milestones stay.
  await page.getByRole('checkbox', { name: 'Archived ideas' }).check();
  await expect(page).toHaveURL(/archived=true/);
  await expect(link).toBeVisible();
  await link.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${docket.origin}/projects/HARB/milestones#milestone-${last}`);
  const row = page.locator(`#milestone-${last}`);
  await expect(row).toBeFocused();
  await expect(row).toBeInViewport();
});

test('names from an agent are text, not markup', async ({ page }) => {
  const hostile = '<img src=x onerror=alert(1)> "quoted" </li>';
  await save({ name: hostile, description: '<script>alert(2)</script>', horizon: 'now' });
  await project(page);
  await expect(rows(page)).toContainText([hostile]);
  await expect(section(page).locator('img, script')).toHaveCount(0);
  await page.goto(`${docket.origin}/search?q=quoted`);
  await expect(page.getByRole('main')).toContainText(hostile);
  await expect(page.getByRole('main').locator('img')).toHaveCount(0);
});

for (const [width, scheme] of [
  [360, 'light'],
  [390, 'light'],
  [390, 'dark'],
  [1280, 'light'],
  [1280, 'dark'],
] as const) {
  test(`the milestones fit at ${width} px, ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width, height: 800 });
    await save({ name: 'x'.repeat(100), description: 'y'.repeat(300), target: '2027-03-31' });
    const number = await save({ name: 'Reached one', horizon: 'now', state: 'reached' });
    const id = await owner.task('HARB', 'A task');
    await claude.use('update_task', { task: id, changes: { milestone: number } });
    await project(page);
    await expect(rows(page)).toHaveCount(2);
    const overflow = await page.evaluate(() =>
      [...document.querySelectorAll('html, main')].map(
        (element) => element.scrollWidth - element.clientWidth,
      ),
    );
    expect(overflow).toEqual([0, 0]);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    if (width < 400) {
      for (const button of await section(page).getByRole('button').all()) {
        expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      }
    }
  });
}
