import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { Agent, Docket, type Owner, PASSWORD } from '../support/docket.ts';
import { taskState } from '../support/frame.ts';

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
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
});

test.afterEach(async () => {
  await docket.stop();
  expect(problems).toEqual([]);
});

const section = (page: Page): Locator => page.getByRole('region', { name: 'Statuses' });
const active = (page: Page): Locator =>
  section(page).getByRole('listitem').filter({ hasText: 'Active' });

/** Opens a status and asks to remove it. */
async function startRemoval(page: Page, name: string): Promise<Locator> {
  await section(page)
    .getByRole('button', { name: `Edit status ${name}` })
    .click();
  const dialog = page.getByRole('dialog', { name: `Edit status ${name}` });
  await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
  return page.getByRole('dialog', { name: `Remove ${name}?` });
}

async function addPlaytest(): Promise<void> {
  const added = await claude.use('save_status', {
    project: 'HARB',
    category: 'active',
    name: 'Playtest',
  });
  expect(added.ok).toBe(true);
}

test('AC-003: the owner arranges the statuses, and changes one of a task', async ({ page }) => {
  const id = await owner.task('HARB', 'Show tide times');
  await claude.use('start_task', { task: id });
  await page.goto(`${docket.origin}/projects/HARB/settings`);
  await expect(section(page).getByRole('listitem')).toHaveCount(5);
  await section(page).getByRole('button', { name: 'Edit status Active' }).click();
  const first = page.getByRole('dialog', { name: 'Edit status Active' });
  await expect(first).toContainText('Created by Docket');
  // The last status of a category stays.
  await expect(first.getByRole('button', { name: 'Remove' })).toHaveCount(0);
  await first.getByRole('button', { name: 'Cancel' }).click();

  await section(page).getByRole('button', { name: 'New status' }).focus();
  await page.keyboard.press('Enter');
  const add = page.getByRole('dialog', { name: 'New status' });
  await add.getByLabel('Beside').selectOption({ label: 'Active' });
  await add.getByLabel('Name').fill('Play');
  await page.keyboard.press('Enter');
  await expect(active(page)).toHaveCount(2);
  await expect(active(page).nth(1)).toContainText('Play');
  await expect(active(page).nth(1)).toContainText('You');

  await section(page).getByRole('button', { name: 'Edit status Play' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit status Play' });
  await edit.getByLabel('Name').fill('Playtest');
  await edit.getByLabel('Place').fill('1');
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(active(page).first()).toContainText('Playtest');

  await page.goto(`${docket.origin}/projects/HARB/board`);
  await page.getByRole('button', { name: `Move ${id}` }).click();
  const change = page.getByRole('dialog', { name: `Move ${id}` });
  await change.getByRole('button', { name: 'Playtest' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.goto(`${docket.origin}/tasks/${id}`);
  await expect(taskState(page)).toHaveText('Doing');
  const facts = page.getByRole('complementary', { name: 'Facts' });
  await expect(facts).toContainText('StatusPlaytest');
  await expect(page.getByRole('list', { name: 'Activity' })).toContainText('Changed the status');

  await page.goto(`${docket.origin}/projects/HARB/board?layout=list`);
  const row = page.locator('main [data-task]').filter({ hasText: 'Show tide times' });
  await expect(row).toContainText('Playtest');
  await page.getByRole('main').getByRole('link', { name: 'Project', exact: true }).click();
  await page.getByRole('main').getByRole('link', { name: 'Settings' }).click();
  const remove = await startRemoval(page, 'Playtest');
  await expect(remove.getByLabel('Move its task to')).toBeVisible();
  await remove.getByLabel('Move its task to').selectOption({ label: 'Active' });
  await remove.getByRole('button', { name: 'Remove status' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(active(page)).toHaveCount(1);
  await page.goto(`${docket.origin}/projects/HARB/board?layout=list`);
  await expect(row).toContainText('Active');
});

test('AC-003: a status without a task needs no target', async ({ page }) => {
  await addPlaytest();
  await page.goto(`${docket.origin}/projects/HARB/settings`);
  const remove = await startRemoval(page, 'Playtest');
  await expect(remove.getByRole('combobox')).toHaveCount(0);
  await remove.getByRole('button', { name: 'Back' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit status Playtest' });
  await expect(edit.getByLabel('Name')).toHaveValue('Playtest');
  // The focus stays in the dialog when its step changes.
  await page.keyboard.press('Tab');
  await expect(edit.getByLabel('Name')).toBeFocused();
  await edit.getByRole('button', { name: 'Remove', exact: true }).click();
  await remove.getByRole('button', { name: 'Remove status' }).click();
  await expect(active(page)).toHaveCount(1);
});

test('AC-086: a status cannot go away while its change is saved', async ({ page }) => {
  await addPlaytest();
  await page.goto(`${docket.origin}/projects/HARB/settings`);
  await page.getByRole('button', { name: 'Edit status Playtest' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill('Check');
  const { promise: isLate, resolve: answer } = Promise.withResolvers<undefined>();
  await page.route('**/statuses/*', async (route) => {
    await isLate;
    await route.abort();
  });
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByRole('button', { name: 'Remove' })).toBeDisabled();
  answer(undefined);
  await expect(dialog.getByRole('alert')).toHaveText('Docket does not answer.');
  await expect(dialog.getByRole('button', { name: 'Remove' })).toBeEnabled();
  await expect(dialog.getByLabel('Name')).toHaveValue('Check');

  // A save ends only when the page has the new data.
  await page.unroute('**/statuses/*');
  const { promise: isRead, resolve: read } = Promise.withResolvers<undefined>();
  await page.route('**/api/projects/HARB', async (route) => {
    await isRead;
    await route.continue();
  });
  const saved = page.waitForResponse(/\/statuses\/\d+$/);
  const asked = page.waitForRequest('**/api/projects/HARB');
  await dialog.getByRole('button', { name: 'Try again' }).click();
  expect((await saved).status()).toBe(200);
  await asked;
  await expect(dialog.getByRole('button', { name: 'Remove' })).toBeDisabled();
  read(undefined);
  await expect(dialog).toHaveCount(0);
});

test('AC-044 in part: the statuses fit on a phone, in both themes', async ({ page }) => {
  const long = 'A status with a rather long name';
  await claude.use('save_status', { project: 'HARB', category: 'ready', name: long });
  await claude.use('save_status', { project: 'HARB', category: 'ready', name: 'x'.repeat(50) });
  const id = await owner.task('HARB', 'Show tide times');
  await page.setViewportSize({ width: 360, height: 740 });
  const fits = async (name: string): Promise<void> => {
    const overflow = await page.evaluate(() =>
      [...document.querySelectorAll('html, main')].map(
        (element) => element.scrollWidth - element.clientWidth,
      ),
    );
    expect(overflow, name).toEqual([0, 0]);
    expect((await new AxeBuilder({ page }).analyze()).violations, name).toEqual([]);
  };
  const open = async (name: string, step?: string): Promise<void> => {
    const button = page.getByRole('button', { name, exact: true });
    expect((await button.boundingBox())?.height, name).toBeGreaterThanOrEqual(44);
    await button.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    if (step !== undefined) {
      await dialog.getByRole('button', { name: step, exact: true }).click();
      await expect(dialog.getByRole('button', { name: `${step} status` })).toBeVisible();
    }
    await fits(name);
    for (const control of await dialog
      .locator('button, input, select')
      .filter({ visible: true })
      .all()) {
      expect((await control.boundingBox())?.height, name).toBeGreaterThanOrEqual(44);
    }
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  };
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await page.goto(`${docket.origin}/projects/HARB/settings`);
    await expect(section(page)).toContainText(long);
    await fits('project');
    for (const name of ['New status', `Edit status ${long}`]) {
      await open(name);
    }
    await open(`Edit status ${long}`, 'Remove');
    await page.goto(`${docket.origin}/tasks/${id}`);
    await expect(page.getByRole('heading', { name: 'Show tide times' })).toBeVisible();
    await fits('task');
    await page.goto(`${docket.origin}/projects/HARB/board`);
    await open(`Move ${id}`);
  }
});
