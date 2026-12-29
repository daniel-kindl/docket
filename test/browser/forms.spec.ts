// A form keeps what the owner wrote, and an error is at its field (SPEC.md, R-086).
import { expect, test, type Locator, type Page } from '@playwright/test';
import { Docket, type Owner, PASSWORD } from '../support/docket.ts';

let docket: Docket;
let owner: Owner;

test.beforeEach(async ({ page }) => {
  docket = await Docket.start();
  owner = await docket.login();
  await owner.project('Harbor', 'HARB');
  await page.goto(docket.origin);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
});

test.afterEach(async () => {
  await docket.stop();
});

const dialogOf = (page: Page, name: string): Locator => page.getByRole('dialog', { name });

test('AC-086: each wrong field has its own error until the owner changes it', async ({ page }) => {
  await page.goto(`${docket.origin}/projects`);
  await page.getByRole('main').getByRole('button', { name: 'New project' }).click();
  const dialog = dialogOf(page, 'New project');
  const name = dialog.getByLabel('Name');
  const key = dialog.getByLabel('Key');
  await key.fill('harbor');
  await key.press('Enter');
  await expect(name).toHaveAccessibleDescription('Must not be empty.');
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await expect(name).toBeFocused();
  const wrongKey = 'Must be 2 to 10 capital letters and digits, letter first.';
  await expect(key).toHaveAccessibleDescription(wrongKey);
  await expect(key).toHaveAttribute('aria-invalid', 'true');
  // What a field says, the form does not say again.
  await expect(dialog.getByRole('alert')).toHaveCount(0);

  await name.pressSequentially('W');
  await expect(name).not.toHaveAttribute('aria-invalid');
  await expect(name).toHaveAccessibleDescription('');
  await expect(key).toHaveAccessibleDescription(wrongKey);
  await key.fill('HARB');
  await expect(key).not.toHaveAttribute('aria-invalid');
  await key.press('Enter');
  await expect(key).toHaveAccessibleDescription('The key HARB is used already.');
  await expect(key).toBeFocused();
  await key.fill('WHARF');
  await key.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(`${docket.origin}/projects/WHARF`);
});

test('AC-086: after a failure of the server, the same text goes again', async ({ page }) => {
  await page.keyboard.press('Alt+n');
  const dialog = dialogOf(page, 'New task');
  await dialog.getByLabel('Title').fill('Paint the pier');
  for (const answer of ['abort', '500'] as const) {
    await page.route('**/api/tasks', async (route) =>
      answer === 'abort'
        ? route.abort()
        : route.fulfill({
            status: 500,
            json: { error: { code: 'failed', message: 'Docket has an internal error.' } },
          }),
    );
    await dialog.getByRole('button', { name: /^(Create|Try)/ }).click();
    await expect(dialog.getByRole('alert')).toHaveText(
      answer === 'abort' ? 'Docket does not answer.' : 'Docket has an internal error.',
    );
    await expect(dialog.getByLabel('Title')).toHaveValue('Paint the pier');
    await page.unroute('**/api/tasks');
  }
  await dialog.getByRole('button', { name: 'Try again' }).click();
  await expect(dialog).toBeHidden();
  expect((await owner.get('/api/tasks/HARB-1')).json()).toMatchObject({ title: 'Paint the pier' });
});

test('AC-086: a half date is not sent as no date', async ({ page }) => {
  await page.keyboard.press('Alt+n');
  const dialog = dialogOf(page, 'New task');
  await dialog.getByLabel('Title').fill('Paint the pier');
  const due = dialog.getByLabel('Due date');
  await due.pressSequentially('01');
  await dialog.getByRole('button', { name: 'Create task' }).click();
  await expect(due).toHaveAccessibleDescription('Must be a date with a year of four digits.');
  await expect(due).toBeFocused();
  await due.fill('2027-01-31');
  await expect(due).not.toHaveAttribute('aria-invalid');
  await dialog.getByRole('button', { name: 'Create task' }).click();
  await expect(dialog).toBeHidden();
  expect((await owner.get('/api/tasks/HARB-1')).json()).toMatchObject({ due: '2027-01-31' });
});

test('AC-086: an answer, a comment and an edit have their error at the field too', async ({
  page,
}) => {
  await owner.task('HARB', 'Paint the pier');
  await page.goto(`${docket.origin}/tasks/HARB-1`);
  await page.getByRole('main').getByRole('button', { name: 'Send' }).click();
  const comment = page.getByRole('main').getByLabel('Comment');
  await expect(comment).toHaveAccessibleDescription('Must not be empty.');
  await expect(comment).toBeFocused();
  await page.goto(`${docket.origin}/projects/HARB`);
  await page.getByRole('main').getByRole('button', { name: 'Edit', exact: true }).click();
  const dialog = dialogOf(page, 'Edit Harbor');
  await dialog.getByLabel('Repository').fill('ftp://harbor');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByLabel('Repository')).toHaveAccessibleDescription(
    'Must be an address that begins with https://.',
  );
});
