// Slice 36: the palette, and the switch of the single keys (SPEC.md, R-080).
import AxeBuilder from '@axe-core/playwright';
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
    await use(owner);
  },
});

const menu = (page: Page): Locator => page.getByRole('navigation', { name: 'Main' });
const field = (page: Page): Locator => page.getByRole('combobox', { name: 'Search or go to' });
const option = (page: Page, name: string): Locator =>
  page.getByRole('option', { name, exact: true });
const marked = (page: Page): Locator => page.getByRole('option', { selected: true });

test('AC-080: Ctrl+K finds a page, a project and a task, with the keyboard only', async ({
  page,
  docket,
  owner,
}) => {
  await owner.project('Anchor', 'ANCH');
  const id = await owner.task('HARB', 'Paint the pier');
  await owner.task('HARB', `Move the sign of ${id}`);
  await owner.post('/api/workspaces', { name: 'Coast' });
  await owner.post('/api/views', { name: 'Late work', scope: 'all', layout: 'list' });
  await page.goto(`${docket.origin}/dump`);
  await expect(page.getByRole('heading', { name: /new ideas?$/, level: 1 })).toBeVisible();
  for (const [text, name, path] of [
    ['search', 'Search Page', '/search'],
    ['road', 'Roadmap Page', '/plan'],
    ['late', 'Late work View', '/views/1'],
    ['coast', 'Coast Workspace', '/projects?workspace=2'],
    ['calen', 'Calendar Page', '/plan/calendar'],
    ['an', 'Anchor Project', '/projects/ANCH'],
    ['paint pier', 'Paint the pier Harbor', `/tasks/${id}`],
  ] as const) {
    await page.keyboard.press('Control+k');
    await expect(field(page)).toBeFocused();
    await page.keyboard.type(text);
    await expect(marked(page)).toHaveAccessibleName(name);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(docket.origin + path);
    await expect(field(page)).toHaveCount(0);
  }
  // The settings of a project come after its page.
  await page.keyboard.press('Control+k');
  await field(page).fill('anch');
  await expect(marked(page)).toHaveAccessibleName('Anchor Project');
  await option(page, 'Anchor Settings of the project').click();
  await expect(page).toHaveURL(`${docket.origin}/projects/ANCH/settings`);
  // An ID opens its task, also before the list has it.
  await page.goto(`${docket.origin}/board`);
  await page.keyboard.press('Control+k');
  await expect(field(page)).toBeFocused();
  await page.keyboard.type(id.toLowerCase());
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${docket.origin}/tasks/${id}`);
});

test('AC-080: the palette finds what is in the archive, and the archive only with something in it', async ({
  page,
  docket,
  owner,
}) => {
  await owner.project('Anchor', 'ANCH');
  await page.goto(`${docket.origin}/dump`);
  await menu(page).getByRole('button', { name: 'Search' }).click();
  await field(page).fill('more');
  await expect(option(page, 'More Page')).toBeVisible();
  await field(page).fill('arch');
  await expect(marked(page)).toHaveAccessibleName('Search all text for “arch”');
  await owner.send('PATCH', '/api/projects/ANCH', { archived: true });
  await expect(option(page, 'Archive Page')).toBeVisible();
  for (const text of ['ancho', 'anch']) {
    await field(page).fill(text);
    await expect(marked(page)).toHaveAccessibleName('Anchor Archived project');
  }
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${docket.origin}/projects/ANCH`);
});

test('AC-080: the palette selects with the arrows and leads to the whole search', async ({
  page,
  docket,
  owner,
}) => {
  await owner.task('HARB', 'Paint the pier');
  await page.goto(`${docket.origin}/board`);
  await menu(page).getByRole('button', { name: 'Search' }).click();
  await field(page).fill('pier');
  await expect(marked(page)).toHaveAccessibleName('Paint the pier Harbor');
  await page.keyboard.press('ArrowUp');
  await expect(marked(page)).toHaveAccessibleName('Search all text for “pier”');
  await expect(field(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${docket.origin}/search?q=pier`);
  await expect(page.getByRole('searchbox', { name: 'Search' })).toBeFocused();
  // Escape leaves the page as it is, also from a text field.
  await page.keyboard.press('Control+k');
  await expect(field(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(field(page)).toHaveCount(0);
  await expect(page.getByRole('searchbox', { name: 'Search' })).toBeFocused();
});

test('AC-080: the palette creates a task, and shows only that before typing', async ({
  page,
  docket,
  owner,
}) => {
  await owner.task('HARB', 'Paint the pier');
  await page.goto(`${docket.origin}/board`);
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('option')).toHaveCount(1);
  await page.keyboard.type('new');
  await expect(option(page, 'New task Alt N')).toBeVisible();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'New task' });
  await expect(dialog.getByLabel('Title')).toBeFocused();
  // Another dialog keeps its place.
  await page.keyboard.press('Control+k');
  await expect(field(page)).toHaveCount(0);
  await page.keyboard.type('Row');
  await expect(dialog.getByLabel('Title')).toHaveValue('Row');
});

test('a second Enter does not open the entry again', async ({ page, docket }) => {
  await page.goto(docket.origin);
  await page.keyboard.press('Control+k');
  const field = page.getByRole('combobox', { name: 'Search or go to' });
  await field.fill('Settings');
  await expect(page.getByRole('option', { name: 'Settings Page' })).toBeVisible();
  const before = await page.evaluate(() => history.length);
  await field.evaluate((element) => {
    for (let count = 0; count < 2; count++) {
      element.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      );
    }
  });
  await expect(page).toHaveURL(`${docket.origin}/settings`);
  expect(await page.evaluate(() => history.length)).toBe(before + 1);
});

test('Enter does not ask again for an answer that is there', async ({ page, docket, owner }) => {
  await owner.task('HARB', 'Paint the pier');
  await page.goto(`${docket.origin}/settings`);
  await page.keyboard.press('Control+k');
  await field(page).fill('paint');
  await expect(marked(page)).toContainText('Paint the pier');
  let asked = 0;
  await page.route('**/api/find?*', async (route) => {
    asked++;
    await route.continue();
  });
  await field(page).press('Enter');
  await expect(page).toHaveURL(`${docket.origin}/tasks/HARB-1`);
  expect(asked).toBe(0);
});

test('the settings name each key that works, and no other', async ({ page, docket }) => {
  await page.goto(`${docket.origin}/settings`);
  const keys = page.getByRole('region', { name: 'Keyboard' }).locator('kbd');
  await expect(keys).toHaveText(['Ctrl K', 'Alt N', 'Alt I', '/', 'M']);
});

test('a switch shows whether it is on also with forced colors', async ({ page, docket }) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await page.goto(`${docket.origin}/settings`);
  const single = page.getByRole('switch', { name: 'Single-key shortcuts' });
  await expect(single).toBeChecked();
  const seen = async (): Promise<string> => {
    await page.mouse.move(0, 0);
    return (await single.screenshot({ animations: 'disabled' })).toString('base64');
  };
  await single.focus();
  const on = await seen();
  await single.press('Space');
  await expect(single).not.toBeChecked();
  await expect(single).toBeFocused();
  expect(await seen()).not.toBe(on);
});

test('AC-080: the switch turns the single keys off, also in another browser', async ({
  page,
  docket,
  owner,
  browser,
}) => {
  await owner.task('HARB', 'Paint the pier');
  await page.goto(`${docket.origin}/settings`);
  const single = page.getByRole('switch', { name: 'Single-key shortcuts' });
  await expect(single).toBeChecked();
  await single.press('Space');
  await expect(single).not.toBeChecked();
  await expect(single).toBeFocused();
  await page.reload();
  await expect(single).not.toBeChecked();
  const other = await (await browser.newContext()).newPage();
  for (const one of [page, other]) {
    await one.goto(`${docket.origin}/board`);
    await expect(one.getByRole('link', { name: 'Paint the pier' })).toBeVisible();
    await one.keyboard.press('/');
    // The next key still works, and nothing came before it.
    await one.keyboard.press('Control+k');
    await expect(field(one)).toBeFocused();
    await expect(one).toHaveURL(`${docket.origin}/board`);
    await one.keyboard.press('Escape');
    await one.keyboard.press('Alt+n');
    await expect(one.getByRole('dialog', { name: 'New task' })).toBeVisible();
    await one.keyboard.press('Escape');
  }
  await page.goto(`${docket.origin}/settings`);
  await single.click();
  await expect(single).toBeChecked();
  // The other browser follows without a reload.
  await expect(async () => {
    await other.keyboard.press('/');
    await expect(other).toHaveURL(`${docket.origin}/search`, { timeout: 200 });
  }).toPass();
  await other.context().close();
});

for (const [width, colorScheme] of [
  [1280, 'light'],
  [360, 'dark'],
] as const) {
  test(`AC-044 in part: the palette and the switch are accessible at ${width} px in ${colorScheme}`, async ({
    page,
    docket,
    owner,
  }) => {
    await owner.task('HARB', `Paint ${'the long pier '.repeat(10)}`);
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width, height: 740 });
    await page.goto(`${docket.origin}/settings`);
    const single = page.getByRole('switch', { name: 'Single-key shortcuts' });
    await expect(single).toBeVisible();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.keyboard.press('Control+k');
    await field(page).fill('pa');
    const results = page.getByRole('option');
    await expect(results).toHaveCount(2);
    if (width === 360) {
      expect((await field(page).boundingBox())?.width).toBe(360);
    }
    await marked(page).hover();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    const least = width === 360 ? 44 : 24;
    for (const control of [single, ...(await results.all())]) {
      const box = await control.boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(least);
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
    }
  });
}
