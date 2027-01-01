// A form keeps what the owner wrote, and an error is at its field (SPEC.md, R-086).
import { expect, test, type Locator, type Page } from '@playwright/test';
import { Agent, Docket, type Owner, PASSWORD } from '../support/docket.ts';
import { openPlaces } from '../support/frame.ts';

let docket: Docket;
let owner: Owner;

test.beforeEach(async ({ page }) => {
  docket = await Docket.start();
  owner = await docket.login();
  await owner.project('Harbor', 'HARB');
  await page.goto(docket.origin);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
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
  for (const [answer, button] of [
    ['abort', 'Create task'],
    ['500', 'Try again'],
  ] as const) {
    await page.route('**/api/tasks', async (route) =>
      answer === 'abort'
        ? route.abort()
        : route.fulfill({
            status: 500,
            json: { error: { code: 'failed', message: 'Docket has an internal error.' } },
          }),
    );
    await dialog.getByRole('button', { name: button }).click();
    await expect(dialog.getByRole('alert')).toHaveText(
      answer === 'abort' ? 'Docket does not answer.' : 'Docket has an internal error.',
    );
    await expect(dialog.getByLabel('Title')).toHaveValue('Paint the pier');
    await expect(dialog.getByRole('button', { name: 'Try again' })).toBeFocused();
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

test('AC-086: a comment and an edit have their error at the field too', async ({ page }) => {
  await owner.task('HARB', 'Paint the pier');
  await page.goto(`${docket.origin}/tasks/HARB-1`);
  await page.getByRole('main').getByRole('button', { name: 'Send' }).click();
  const comment = page.getByRole('main').getByLabel('Comment');
  await expect(comment).toHaveAccessibleDescription('Must not be empty.');
  await expect(comment).toBeFocused();
  await page.goto(`${docket.origin}/projects/HARB/settings`);
  await page.getByRole('main').getByRole('button', { name: 'Edit', exact: true }).click();
  const dialog = dialogOf(page, 'Edit Harbor');
  await dialog.getByLabel('Repository').fill('ftp://harbor');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByLabel('Repository')).toHaveAccessibleDescription(
    'Must be an address that begins with https://.',
  );
});

test('AC-086: what the owner corrected stays correct beside a half date', async ({ page }) => {
  await page.keyboard.press('Alt+n');
  const dialog = dialogOf(page, 'New task');
  const [title, due] = [dialog.getByLabel('Title'), dialog.getByLabel('Due date')];
  await dialog.getByRole('button', { name: 'Create task' }).click();
  await expect(title).toHaveAccessibleDescription('Must not be empty.');
  await title.fill('Paint the pier');
  await due.pressSequentially('01');
  await dialog.getByRole('button', { name: 'Create task' }).click();
  await expect(due).toBeFocused();
  await expect(title).not.toHaveAttribute('aria-invalid');
});

test('AC-086: an answer has its error at the field, until another one is chosen', async ({
  page,
}) => {
  const agent = await Agent.connect(docket, (await owner.key('Claude')).key);
  const task = await owner.task('HARB', 'Paint the pier');
  const { claim_id } = (await agent.use('start_task', { task })).data;
  await agent.use('ask_owner', { claim_id, question: 'Which color?', options: ['Red', 'Blue'] });
  await page.goto(`${docket.origin}/tasks/${task}`);
  const main = page.getByRole('main');
  const words = main.locator('[name="words"]');
  await main.getByRole('button', { name: 'Send answer' }).click();
  await expect(words).toHaveAccessibleDescription('Must not be empty.');
  await expect(words).toBeFocused();
  await main.getByRole('radio', { name: 'Red' }).click();
  await expect(words).not.toHaveAttribute('aria-invalid');

  const { promise: isLate, resolve: answer } = Promise.withResolvers<undefined>();
  await page.route('**/answer', async (route) => {
    await isLate;
    await route.abort();
  });
  await main.getByRole('button', { name: 'Send answer' }).click();
  // Another choice would not go with the answer that is on the way.
  await expect(main.getByRole('radio', { name: 'Blue' })).toBeDisabled();
  await expect(main.getByRole('radio', { name: 'Red' })).toBeChecked();
  answer(undefined);
  await expect(main.getByRole('alert')).toHaveText('Docket does not answer.');
  await expect(main.getByRole('radio', { name: 'Blue' })).toBeEnabled();
  await page.unroute('**/answer');
  await main.getByRole('button', { name: 'Try again' }).click();
  await expect(words).toHaveCount(0);
});

test('AC-086: what comes after "Cancel" opens no page', async ({ page }) => {
  const { promise: isLate, resolve: answer } = Promise.withResolvers<undefined>();
  const hold = async (address: string): Promise<void> => {
    await page.route(address, async (route) => {
      await isLate;
      await route.continue();
    });
  };
  await page.goto(`${docket.origin}/time`);
  await page.getByRole('button', { name: 'Dates' }).click();
  await dialogOf(page, 'Dates').getByLabel('From').fill('2027-01-01');
  await hold('**/api/time?*');
  await dialogOf(page, 'Dates').getByRole('button', { name: 'Show' }).click();
  await dialogOf(page, 'Dates').getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('navigation').getByRole('link', { name: 'Board' }).click();
  await (await openPlaces(page)).getByRole('button', { name: 'New view' }).click();
  await dialogOf(page, 'New view').getByLabel('Name').fill('Late');
  await hold('**/api/views');
  await dialogOf(page, 'New view').getByRole('button', { name: 'Create view' }).click();
  await dialogOf(page, 'New view').getByRole('button', { name: 'Cancel' }).click();
  const answers = Promise.all([
    page.waitForResponse(/\/api\/time\?/),
    page.waitForResponse((response) => response.request().method() === 'POST'),
  ]);
  answer(undefined);
  await answers;
  await expect(page.getByRole('link', { name: 'Late' }).first()).toBeAttached();
  await expect(page).toHaveURL(`${docket.origin}/board`);
});

test('AC-086: the dates of a report have their error in the form', async ({ page }) => {
  await page.goto(`${docket.origin}/time`);
  await page.getByRole('button', { name: 'Dates' }).click();
  const dialog = dialogOf(page, 'Dates');
  await dialog.getByLabel('From').fill('');
  await dialog.getByRole('button', { name: 'Show' }).click();
  await expect(dialog.getByLabel('From')).toHaveAccessibleDescription(
    'Must be a day such as 2027-01-31.',
  );
  await dialog.getByLabel('From').fill('2027-01-05');
  await dialog.getByLabel('To').fill('2027-01-04');
  await dialog.getByRole('button', { name: 'Show' }).click();
  await expect(dialog.getByLabel('To')).toHaveAccessibleDescription('Must not be before from.');
  await dialog.getByLabel('To').fill('2027-01-06');
  await dialog.getByRole('button', { name: 'Show' }).click();
  await expect(page).toHaveURL(/from=2027-01-05&to=2027-01-06$/);
  await expect(dialog).toBeHidden();
});

test('AC-086: the last text of an idea and a text after a conflict have their error too', async ({
  page,
}) => {
  const main = page.getByRole('main');
  await owner.post('/api/ideas', { content: 'A bell' });
  await page.goto(`${docket.origin}/dump/1`);
  await main.getByRole('button', { name: 'More actions' }).click();
  await main.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('dialog').getByLabel('Text').fill('');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('dialog').getByLabel('Text')).toHaveAccessibleDescription(
    'An item needs a text, a link or a file.',
  );

  const task = await owner.task('HARB', 'Paint the pier');
  await page.goto(`${docket.origin}/tasks/${task}`);
  await main.getByRole('button', { name: 'Edit' }).click();
  await main.getByLabel('Title').fill('Paint it red');
  await owner.send('PATCH', `/api/tasks/${task}`, { version: 1, changes: { title: 'Paint it' } });
  await main.getByRole('button', { name: 'Save' }).click();
  await main.getByLabel('Your title').fill('');
  await main.getByRole('button', { name: 'Save yours' }).click();
  // The form with all fields is back, because the choice of the text is made.
  const title = main.getByRole('textbox', { name: 'Title', exact: true });
  await expect(title).toHaveAccessibleDescription('Must not be empty.');
});

test('AC-086: the name that follows the agent leaves its error behind', async ({ page }) => {
  await owner.post('/api/keys', { client: 'claude', name: 'Claude laptop' });
  await page.goto(`${docket.origin}/settings`);
  await page.getByRole('button', { name: 'Connect an agent' }).click();
  const dialog = dialogOf(page, 'Connect an agent');
  const name = dialog.getByLabel('Name');
  await dialog.getByRole('button', { name: 'Create key' }).click();
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await dialog.getByRole('radio', { name: 'Codex' }).check();
  await expect(name).toHaveValue('Codex laptop');
  await expect(name).not.toHaveAttribute('aria-invalid');
});

test('AC-086: while a form sends, only its buttons are active', async ({ page }) => {
  await page.goto(`${docket.origin}/settings`);
  await page.getByRole('main').getByRole('button', { name: 'Connect an agent' }).click();
  const dialog = page.getByRole('dialog');
  const { promise: isLate, resolve: answer } = Promise.withResolvers<undefined>();
  await page.route('**/api/keys', async (route) => {
    await isLate;
    await route.abort();
  });
  await dialog.getByRole('button', { name: 'Create key' }).click();
  await expect(dialog.getByRole('button', { name: 'Create key' })).toBeDisabled();
  const codex = dialog.getByRole('radio', { name: 'Codex', includeHidden: true });
  await codex.click({ force: true });
  await expect(codex).not.toBeChecked();
  answer(undefined);
  await expect(dialog.getByRole('alert')).toHaveText('Docket does not answer.');
  await codex.click();
  await expect(codex).toBeChecked();
  await expect(dialog.getByLabel('Name')).toHaveValue('Codex laptop');
});

test('AC-086: a list with too many rows has its error until one goes away', async ({ page }) => {
  const id = await owner.task('HARB', 'Paint the pier');
  const links = Array.from({ length: 20 }, (_, index) => ({
    url: `https://example.com/${index}`,
    label: '',
  }));
  const saved = await owner.send('PATCH', `/api/tasks/${id}`, { changes: { links } });
  expect(saved.status, saved.text).toBe(200);
  await page.goto(`${docket.origin}/tasks/${id}`);
  const main = page.getByRole('main');
  await main.getByRole('button', { name: 'Edit' }).click();
  await main.getByRole('button', { name: 'Add link' }).click();
  await main.getByLabel('Address 21').fill('https://example.com/20');
  await main.getByRole('button', { name: 'Save' }).click();
  const list = main.getByRole('group', { name: 'Links' });
  await expect(list).toHaveAccessibleDescription(/20/);
  await expect(list).toBeFocused();
  await expect(main.getByRole('alert')).toHaveCount(0);
  await main.getByRole('button', { name: 'Remove link 21' }).click();
  await expect(list).toHaveAccessibleDescription('');
  await expect(main.getByRole('alert')).toHaveCount(0);
});

test('AC-086: a conflict that the owner decided is no error of the form', async ({ page }) => {
  await owner.post('/api/ideas', { content: 'A bell' });
  await page.goto(`${docket.origin}/dump/1`);
  const main = page.getByRole('main');
  await main.getByRole('button', { name: 'More actions' }).click();
  await main.getByRole('button', { name: 'Edit', exact: true }).click();
  const dialog = dialogOf(page, 'Edit Idea 1');
  await dialog.getByLabel('Text').fill('A loud bell');
  await dialog.getByRole('button', { name: 'Add link' }).click();
  await dialog.getByLabel('Address 1').fill('https://example.com/bell');
  await owner.send('PATCH', '/api/ideas/1', { version: 1, text: 'A quiet bell' });
  await dialog.getByRole('button', { name: 'Save' }).click();
  await dialog.getByRole('button', { name: 'Keep this' }).click();
  await expect(dialog.getByLabel('Text')).toHaveValue('A quiet bell');
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
});

test('AC-086: each row of a list has its own error', async ({ page }) => {
  await owner.task('HARB', 'Paint the pier');
  await page.goto(`${docket.origin}/tasks/HARB-1`);
  const main = page.getByRole('main');
  await main.getByRole('button', { name: 'Edit' }).click();
  const item = (row: number): Locator =>
    main.getByRole('textbox', { name: `Item ${row}`, exact: true });
  for (let row = 0; row < 3; row++) {
    await main.getByRole('button', { name: 'Add item' }).click();
  }
  await item(2).fill('Buy paint');
  await main.getByRole('button', { name: 'Add link' }).click();
  await main.getByLabel('Address 1').fill('ftp://harbor');
  await main.getByRole('button', { name: 'Save' }).click();
  const [first, third] = [item(1), item(3)];
  await expect(first).toBeFocused();
  await expect(first).toHaveAccessibleDescription('Must not be empty.');
  await expect(item(2)).not.toHaveAttribute('aria-invalid');
  await expect(main.getByLabel('Address 1')).toHaveAccessibleDescription(/https/);
  await expect(main.getByRole('alert')).toHaveCount(0);
  await first.fill('Find a brush');
  await expect(first).not.toHaveAttribute('aria-invalid');
  await expect(third).toHaveAccessibleDescription('Must not be empty.');
  // An error stays with its row, also at another place.
  await main.getByRole('button', { name: 'Remove item 1' }).click();
  await expect(item(1)).not.toHaveAttribute('aria-invalid');
  await expect(item(2)).toHaveAccessibleDescription('Must not be empty.');
  await main.getByRole('button', { name: 'Move item 2 up' }).click();
  await expect(item(1)).toHaveAccessibleDescription('Must not be empty.');
  await expect(item(2)).not.toHaveAttribute('aria-invalid');
  await main.getByRole('button', { name: 'Remove item 1' }).click();
  const address = main.getByLabel('Address 1');
  await expect(address).toHaveAttribute('aria-invalid', 'true');
  await address.fill('https://example.com');
  await expect(address).not.toHaveAttribute('aria-invalid');
  await expect(main.getByRole('alert')).toHaveCount(0);
});

test('AC-086: a milestone with a horizon needs no date any more', async ({ page }) => {
  await page.goto(`${docket.origin}/projects/HARB/settings`);
  await page.getByRole('main').getByRole('button', { name: 'New milestone' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill('Open the harbor');
  await dialog.getByLabel('When').selectOption({ label: 'Target date' });
  await dialog.getByRole('button', { name: 'Add milestone' }).click();
  await expect(dialog.getByLabel('Target date')).toHaveAttribute('aria-invalid', 'true');
  await dialog.getByLabel('When').selectOption({ label: 'Now' });
  await dialog.getByLabel('Name').fill('Open the pier');
  await expect(dialog.getByRole('alert')).toHaveCount(0);
});
