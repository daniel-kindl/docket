import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { Docket, type Owner, PASSWORD } from '../support/docket.ts';

let docket: Docket;
let owner: Owner;

test.beforeEach(async ({ page }) => {
  docket = await Docket.start();
  owner = await docket.login();
  await page.goto(docket.origin);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Waiting for you' })).toBeVisible();
});

test.afterEach(async () => {
  await docket.stop();
});

test('AC-041: a shortcut, a title and Enter create a task from five pages', async ({ page }) => {
  await owner.project('Anchor', 'ANCH');
  await owner.project('Harbor', 'HARB');
  const id = await owner.task('HARB', 'Show tide times');
  const paths = ['/', '/projects', '/projects/ANCH', `/tasks/${id}`, '/time', '/keys'];
  for (const [index, path] of paths.entries()) {
    await page.goto(docket.origin + path);
    await expect(page.getByRole('button', { name: 'Add task' })).toBeVisible();
    await expect(page.locator('main h1').first()).toBeVisible();
    await page.keyboard.press('Alt+n');
    const dialog = page.getByRole('dialog', { name: 'Add task' });
    await expect(dialog.getByLabel('Project')).toHaveValue('HARB');
    await page.keyboard.type(`Quick ${index}`);
    await page.keyboard.press('Enter');
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(docket.origin + path);
    const created = `HARB-${index + 2}`;
    await expect(page.getByRole('navigation').getByRole('status')).toHaveText(`${created} created`);
    const task = (await owner.get(`/api/tasks/${created}`)).json();
    expect(task).toMatchObject({ title: `Quick ${index}`, category: 'ready' });
  }
  await page.getByRole('navigation').getByRole('status').getByRole('link').click();
  await expect(page.getByRole('heading', { name: `Quick ${paths.length - 1}` })).toBeVisible();
});

test('the quick form remembers another project, and leads to the first one', async ({ page }) => {
  await page.keyboard.press('Alt+n');
  const dialog = page.getByRole('dialog', { name: 'Add task' });
  await expect(dialog.getByText('No projects')).toBeVisible();
  await dialog.getByRole('link', { name: 'Open projects' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible();

  await owner.project('Anchor', 'ANCH');
  await owner.project('Harbor', 'HARB');
  await page.getByRole('button', { name: 'Add task' }).click();
  await expect(dialog.getByLabel('Project')).toHaveValue('ANCH');
  await dialog.getByLabel('Title').fill('In Harbor');
  await dialog.getByLabel('Project').selectOption('HARB');
  await dialog.getByRole('button', { name: 'Create task' }).click();
  await expect(dialog).toBeHidden();
  await page.keyboard.press('Alt+n');
  await expect(dialog.getByLabel('Project')).toHaveValue('HARB');
});

test('the quick form fits on a phone, in both themes', async ({ page }) => {
  await owner.project('Harbor', 'HARB');
  await page.setViewportSize({ width: 360, height: 740 });
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await page.reload();
    const button = page.getByRole('button', { name: 'Add task' });
    await expect(button).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('button', { name: 'Log out' })).toBeInViewport({ ratio: 1 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
    await button.click();
    await page.getByRole('dialog').getByLabel('Title').fill(`In ${colorScheme}`);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('navigation').getByRole('status')).toBeInViewport({ ratio: 1 });
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  }
});
