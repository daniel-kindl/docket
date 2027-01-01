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
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
});

test.afterEach(async () => {
  await docket.stop();
});

test('AC-041: a shortcut, a title and Enter create a task from five pages', async ({ page }) => {
  await owner.project('Anchor', 'ANCH');
  await owner.project('Harbor', 'HARB');
  const id = await owner.task('HARB', 'Show tide times');
  const paths = [
    '/',
    '/projects',
    '/projects/ANCH',
    '/projects/ANCH/settings',
    `/tasks/${id}`,
    '/time',
    '/settings',
  ];
  for (const [index, path] of paths.entries()) {
    await page.goto(docket.origin + path);
    const add = page.getByRole('navigation').getByRole('button', { name: 'New' });
    await expect(add).toBeVisible();
    await expect(page.locator('main h1').first()).toBeVisible();
    await page.keyboard.press('Alt+n');
    const dialog = page.getByRole('dialog', { name: 'New task' });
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

test('the end of a long form is in reach on a low window', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 400 });
  await page.keyboard.press('Alt+i');
  const dialog = page.getByRole('dialog', { name: 'Add idea' });
  const files = [1, 2, 3].map((one) => ({
    name: `${one}.txt`,
    mimeType: 'text/plain',
    buffer: Buffer.from('a'),
  }));
  await dialog.locator('input[type=file]').setInputFiles(files);
  await dialog.getByRole('button', { name: 'Save' }).scrollIntoViewIfNeeded();
  const box = await dialog.boundingBox();
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(400);
});

test.describe('above the keyboard of a phone', () => {
  // What a Galaxy A14 leaves of the page. A test has no keyboard, so the window is as low.
  test.use({ viewport: { width: 384, height: 354 } });

  test('the page asks for the room that the keyboard leaves', async ({ page }) => {
    await expect(page.locator('meta[name=viewport]')).toHaveAttribute(
      'content',
      /interactive-widget=resizes-content/,
    );
  });

  for (const [kind, title, send] of [
    ['Task', 'New task', 'Create task'],
    ['Idea', 'Add idea', 'Save'],
  ] as const) {
    test(`${send} is in reach while the owner writes, and so is an error`, async ({ page }) => {
      await owner.project('Harbor', 'HARB');
      await page.getByRole('navigation').getByRole('button', { name: 'New' }).click();
      await page.getByRole('group', { name: 'Kind' }).getByRole('button', { name: kind }).click();
      const dialog = page.getByRole('dialog', { name: title });
      const button = dialog.getByRole('button', { name: send });
      await expect(button).toBeInViewport({ ratio: 1 });
      await dialog.getByRole('textbox').first().fill('Show tide times');
      await expect(button).toBeInViewport({ ratio: 1 });
      await page.route('**/api/{tasks,ideas}', async (route) => {
        await route.fulfill({ status: 500, json: { code: 'internal', message: 'It failed.' } });
      });
      await button.click();
      const problem = dialog.getByRole('alert');
      await expect(problem).toBeInViewport({ ratio: 1 });
      const end = await problem.evaluate((element) => element.getBoundingClientRect().bottom);
      const row = dialog.locator('form:visible > .buttons');
      const top = await row.evaluate((element) => element.getBoundingClientRect().top);
      expect(end).toBeLessThanOrEqual(top);
    });
  }

  test('the error of a refused file shows above Save', async ({ page }) => {
    await page.getByRole('navigation').getByRole('button', { name: 'New' }).click();
    await page.getByRole('group', { name: 'Kind' }).getByRole('button', { name: 'Idea' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add idea' });
    await dialog
      .locator('input[type=file]')
      .setInputFiles([{ name: 'empty.txt', mimeType: 'text/plain', buffer: Buffer.alloc(0) }]);
    await expect(dialog.getByText('empty.txt')).toBeAttached();
    // The answer comes when the click has moved all that it moves.
    const { promise: isLate, resolve: answer } = Promise.withResolvers<undefined>();
    await page.route('**/api/ideas/files*', async (route) => {
      await isLate;
      await route.continue();
    });
    const button = dialog.getByRole('button', { name: 'Save' });
    await button.click();
    await expect(button).toBeDisabled();
    await dialog.evaluate((element) => {
      element.scrollTo(0, 0);
    });
    answer(undefined);
    const problem = dialog.getByRole('alert');
    await expect(problem).toContainText('empty.txt');
    await expect(problem).toBeInViewport({ ratio: 1 });
    const end = await problem.evaluate((element) => element.getBoundingClientRect().bottom);
    const top = await button.evaluate((element) => element.getBoundingClientRect().top);
    expect(end).toBeLessThanOrEqual(top);
  });

  test('the last field of a long dialog is not behind its buttons', async ({ page }) => {
    await owner.project('Harbor', 'HARB');
    await page.goto(`${docket.origin}/projects/HARB/settings`);
    await page.getByRole('main').getByRole('button', { name: 'New milestone' }).click();
    const dialog = page.getByRole('dialog', { name: 'New milestone' });
    const button = dialog.getByRole('button', { name: 'Add milestone' });
    await expect(button).toBeInViewport({ ratio: 1 });
    const field = dialog.locator('form :is(input, textarea, select):visible').last();
    await field.focus();
    const end = await field.evaluate((element) => element.getBoundingClientRect().bottom);
    const top = await button.evaluate((element) => element.getBoundingClientRect().top);
    expect(end).toBeLessThanOrEqual(top);
    // Nothing of the form shows below the buttons, at the start of the form and at its end.
    for (const place of [0, 10_000]) {
      const left = await dialog.evaluate((element, y) => {
        element.scrollTo(0, y);
        const row = element.querySelector('form > .buttons')?.getBoundingClientRect();
        return element.getBoundingClientRect().bottom - (row?.bottom ?? 0);
      }, place);
      expect(Math.abs(left)).toBeLessThan(1);
    }
  });
});

for (const [name, viewport] of Object.entries({
  desktop: { width: 1280, height: 800 },
  phone: { width: 384, height: 354 },
})) {
  test.describe(`the buttons of a form on a ${name}`, () => {
    test.use({ viewport });

    test('cover nothing that follows the form', async ({ page }) => {
      await owner.project('Harbor', 'HARB');
      // The only status of a category has no Remove.
      const later = { name: 'Later', category: 'ready' };
      expect((await owner.post('/api/projects/HARB/statuses', later)).status).toBe(201);
      await page.goto(`${docket.origin}/projects/HARB/settings`);
      await page.getByRole('button', { name: 'Edit status Later' }).click();
      const dialog = page.getByRole('dialog', { name: 'Edit status Later' });
      await expect(dialog.getByRole('button', { name: 'Save' })).toBeInViewport({ ratio: 1 });
      const remove = dialog.getByRole('button', { name: 'Remove' });
      await remove.scrollIntoViewIfNeeded();
      const top = await remove.evaluate((element) => element.getBoundingClientRect().top);
      const end = await dialog
        .locator('form > .buttons')
        .evaluate((element) => element.getBoundingClientRect().bottom);
      expect(end).toBeLessThanOrEqual(top);
    });

    test('are as wide as the panel of the filter', async ({ page }) => {
      await owner.project('Harbor', 'HARB');
      await page.goto(`${docket.origin}/projects/HARB/board`);
      await page.getByRole('main').getByRole('button', { name: 'Filter' }).click();
      const dialog = page.getByRole('dialog', { name: 'Filter' });
      const lost = await dialog.evaluate(
        (element) => element.clientWidth - (element.querySelector('.filter-end')?.clientWidth ?? 0),
      );
      expect(Math.abs(lost)).toBeLessThan(1);
    });

    test('have the color and the end of the panel in its second step', async ({ page }) => {
      await owner.project('Harbor', 'HARB');
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.goto(`${docket.origin}/projects/HARB/board`);
      await page.getByRole('main').getByRole('button', { name: 'Filter' }).click();
      const dialog = page.getByRole('dialog', { name: 'Filter' });
      await dialog.getByRole('button', { name: 'Save as view' }).click();
      await expect(dialog.getByRole('button', { name: 'Back' })).toBeVisible();
      const found = await dialog.evaluate((element) => {
        const row = element.querySelector('form > .buttons');
        if (row === null) {
          return 'no buttons';
        }
        const [panel, end] = [getComputedStyle(element), getComputedStyle(row)];
        return {
          isSame: panel.backgroundColor === end.backgroundColor,
          left: element.getBoundingClientRect().bottom - row.getBoundingClientRect().bottom,
          room: end.paddingBottom,
        };
      });
      expect(found).toEqual({ isSame: true, left: 0, room: '18px' });
    });
  });
}

test('the choices of a new task are in one line, also with a long name', async ({ page }) => {
  await owner.project('The lighthouse and all the piers of the old harbor'.repeat(2), 'HARB');
  await page.keyboard.press('Alt+n');
  const dialog = page.getByRole('dialog', { name: 'New task' });
  await expect(dialog.getByLabel('Project')).toHaveValue('HARB');
  const tops = await dialog
    .locator('.task-facts :is(select, input)')
    .evaluateAll((fields) => fields.map((field) => field.getBoundingClientRect().top));
  expect(tops.length).toBe(4);
  expect(new Set(tops).size).toBe(1);
  const widths = await dialog.evaluate((element) => [element.scrollWidth, element.clientWidth]);
  expect(widths[0]).toBe(widths[1]);
});

test('Escape leaves the text of the quick form, and Cancel removes it', async ({ page }) => {
  await owner.project('Anchor', 'ANCH');
  await owner.project('Harbor', 'HARB');
  await page.goto(docket.origin);
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  const dialog = page.getByRole('dialog', { name: 'New task' });
  await page.keyboard.press('Alt+n');
  await dialog.getByLabel('Title').fill('Show tide times');
  await dialog.getByLabel('Project').selectOption('HARB');
  await dialog.getByLabel('Priority').selectOption('high');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await page.keyboard.press('Alt+n');
  await expect(dialog.getByLabel('Title')).toHaveValue('Show tide times');
  await expect(dialog.getByLabel('Project')).toHaveValue('HARB');
  await expect(dialog.getByLabel('Priority')).toHaveValue('high');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await page.keyboard.press('Alt+n');
  await expect(dialog.getByLabel('Title')).toHaveValue('');
  await expect(dialog.getByLabel('Priority')).toHaveValue('normal');
  // What was sent does not come back.
  await dialog.getByLabel('Title').fill('Sent');
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await page.keyboard.press('Alt+n');
  await expect(dialog.getByLabel('Title')).toHaveValue('');
});

test('the quick form remembers another project, and leads to the first one', async ({ page }) => {
  await page.keyboard.press('Alt+n');
  const dialog = page.getByRole('dialog', { name: 'New task' });
  await expect(dialog.getByText('No projects')).toBeVisible();
  await dialog.getByRole('link', { name: 'Open projects' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible();

  await owner.project('Anchor', 'ANCH');
  await owner.project('Harbor', 'HARB');
  await page.getByRole('navigation').getByRole('button', { name: 'New' }).click();
  await expect(dialog.getByLabel('Project')).toHaveValue('ANCH');
  await dialog.getByLabel('Title').fill('In Harbor');
  await dialog.getByLabel('Project').selectOption('HARB');
  await dialog.getByRole('button', { name: 'Create task' }).click();
  await expect(dialog).toBeHidden();
  await page.keyboard.press('Alt+n');
  await expect(dialog.getByLabel('Project')).toHaveValue('HARB');
});

test('the quick form takes a description, a priority and a due date', async ({ page }) => {
  await owner.project('Harbor', 'HARB');
  await page.reload();
  await page.keyboard.press('Alt+n');
  const dialog = page.getByRole('dialog', { name: 'New task' });
  await dialog.getByLabel('Title').fill('Show tide times');
  await dialog.getByLabel('Description').fill('For one *week*.');
  await expect(dialog.getByLabel('Priority')).toHaveValue('normal');
  await dialog.getByLabel('Priority').selectOption('high');
  await dialog.getByLabel('Due date').fill('2027-02-03');
  await expect(dialog.getByLabel('Starts in')).toHaveValue('ready');
  await dialog.getByLabel('Starts in').selectOption('Backlog');
  await dialog.getByRole('button', { name: 'Create task' }).click();
  await expect(dialog).toBeHidden();
  expect((await owner.get('/api/tasks/HARB-1')).json()).toMatchObject({
    title: 'Show tide times',
    description: 'For one *week*.',
    priority: 'high',
    due: '2027-02-03',
    category: 'backlog',
  });
});

test('the quick form fits on a phone, in both themes', async ({ page }) => {
  await owner.project('Harbor', 'HARB');
  await page.setViewportSize({ width: 360, height: 740 });
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await page.reload();
    const button = page.getByRole('navigation').getByRole('button', { name: 'New' });
    await expect(button).toBeInViewport({ ratio: 1 });
    await page.getByRole('navigation').getByRole('link', { name: 'More' }).click();
    await expect(page.getByRole('main').getByRole('link', { name: 'Settings' })).toBeInViewport({
      ratio: 1,
    });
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

test('the message about a new task does not come back', async ({ page }) => {
  await owner.project('Harbor', 'HARB');
  await page.keyboard.press('Alt+n');
  await page.getByRole('dialog').getByLabel('Title').fill('Show tide times');
  await page.keyboard.press('Enter');
  const message = page.getByRole('link', { name: 'HARB-1 created' });
  await message.click();
  await expect(page.getByRole('heading', { name: 'Show tide times' })).toBeVisible();
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { name: 'No agent connected' })).toBeVisible();
  await expect(message).toHaveCount(0);
});

test('the quick form closes and takes the title also when the projects come late', async ({
  page,
}) => {
  const dialog = page.getByRole('dialog', { name: 'New task' });
  const cancel = dialog.getByRole('button', { name: 'Cancel' });
  await page.keyboard.press('Alt+n');
  await expect(dialog.getByText('No projects')).toBeVisible();
  await cancel.click();
  await expect(dialog).toBeHidden();

  await owner.project('Harbor', 'HARB');
  let answer = (): void => undefined;
  const late = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route('**/api/projects', async (route) => {
    await late;
    await route.continue();
  });
  await page.goto(`${docket.origin}/settings`);
  await page.keyboard.press('Alt+n');
  await cancel.click();
  await expect(dialog).toBeHidden();
  await page.keyboard.press('Alt+n');
  await expect(cancel).toBeVisible();
  answer();
  await expect(dialog.getByLabel('Title')).toBeFocused();
});

test('only the exact shortcut opens the quick form, and not from a text field', async ({
  page,
}) => {
  await owner.project('Harbor', 'HARB');
  const id = await owner.task('HARB', 'Show tide times');
  await page.goto(`${docket.origin}/tasks/${id}`);
  await expect(page.getByRole('heading', { name: 'Show tide times' })).toBeVisible();
  const dialog = page.getByRole('dialog', { name: 'New task' });
  for (const keys of ['Alt+Shift+n', 'Alt+Meta+n', 'Alt+Control+n', 'n']) {
    await page.keyboard.press(keys);
  }
  await page.getByRole('textbox').first().focus();
  // The second time without a release is a repetition.
  await page.keyboard.down('Alt');
  await page.keyboard.down('n');
  await page.keyboard.down('n');
  await page.keyboard.up('n');
  await page.keyboard.up('Alt');
  await expect(dialog).toBeHidden();
  await page.getByRole('heading', { name: 'Show tide times' }).click();
  await page.keyboard.press('Alt+n');
  await expect(dialog).toBeVisible();
});
