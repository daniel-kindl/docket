// Slice 14, part C: the pages of the owner show the tags, notes and relations of an item apart
// from the original (R-050, R-057, AC-050).
import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { Agent, Docket, PASSWORD, type Owner } from '../support/docket.ts';

interface Fixtures {
  docket: Docket;
  owner: Owner;
  claude: Agent;
  problems: string[];
}

const test = base.extend<Fixtures>({
  // eslint-disable-next-line no-empty-pattern -- Playwright reads this pattern
  docket: async ({}, use) => {
    const docket = await Docket.start();
    await use(docket);
    await docket.stop();
  },
  owner: async ({ docket }, use) => {
    await use(await docket.login());
  },
  claude: async ({ docket, owner }, use) => {
    await use(await Agent.connect(docket, (await owner.key('Claude')).key));
  },
  problems: [
    async ({ page }, use) => {
      const problems: string[] = [];
      page.on('pageerror', (error) => problems.push(error.message));
      page.on('dialog', (dialog) => {
        problems.push(dialog.message());
        void dialog.dismiss();
      });
      page.on('console', (message) => {
        const expected = message.text().startsWith('Failed to load resource');
        if (['warning', 'error'].includes(message.type()) && !expected) {
          problems.push(message.text());
        }
      });
      await use(problems);
      expect(problems).toEqual([]);
    },
    { auto: true },
  ],
});

async function open(page: Page, docket: Docket, path: string): Promise<void> {
  await page.goto(`${docket.origin}/login`);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
  await page.goto(docket.origin + path);
  await expect(page.locator('main h1').first()).toBeVisible();
}

const main = (page: Page): Locator => page.getByRole('main');
const section = (page: Page, name: string): Locator =>
  main(page)
    .locator('section')
    .filter({ hasNot: page.locator('section') })
    .filter({ has: page.getByRole('heading', { name, exact: true }) });

/** An item with each kind of addition. */
async function annotated(owner: Owner, claude: Agent, note: string): Promise<void> {
  await owner.project('Harbor', 'HARB');
  await owner.post('/api/ideas', { content: 'A bell for the pier' });
  await owner.post('/api/ideas', { content: 'Foghorn' });
  await owner.task('HARB', 'Order a bell');
  const result = await claude.use('annotate_idea', {
    idea: 1,
    tags: ['sound'],
    note,
    tasks: ['HARB-1'],
    projects: ['HARB'],
    ideas: [2],
  });
  expect(result.ok, JSON.stringify(result.data)).toBe(true);
}

test('AC-050: the item shows them with the key, and its links work', async ({
  page,
  docket,
  owner,
  claude,
}) => {
  await annotated(owner, claude, 'It was **cracked**.');
  await open(page, docket, '/dump/1');
  for (const [name, count] of [
    ['Tags', 1],
    ['Notes', 1],
    ['Belongs to', 3],
  ] as const) {
    const rows = section(page, name).locator('.added > li');
    await expect(rows).toHaveCount(count);
    for (const row of await rows.all()) {
      await expect(row.getByRole('img', { name: 'Agent Claude' })).toBeVisible();
      await expect(row.locator('time')).toBeVisible();
    }
  }
  await expect(section(page, 'Tags')).toContainText('sound');
  await expect(section(page, 'Notes').locator('strong')).toHaveText('cracked');

  const project = section(page, 'Belongs to').getByRole('link', { name: 'Harbor' });
  await expect(
    section(page, 'Belongs to')
      .getByRole('listitem')
      .filter({ has: page.getByRole('link', { name: 'Harbor' }) }),
  ).toContainText('Project HARB');
  await project.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${docket.origin}/projects/HARB/board`);
  await page.goto(`${docket.origin}/projects/HARB`);
  // The project shows the relation too.
  await expect(section(page, 'Ideas').getByRole('img', { name: 'Agent Claude' })).toBeVisible();
  await section(page, 'Ideas').getByRole('link', { name: 'Idea 1 A bell for the pier' }).click();
  await expect(page).toHaveURL(`${docket.origin}/dump/1`);
  await section(page, 'Belongs to').getByRole('link', { name: 'Idea 2 Foghorn' }).click();
  await expect(page).toHaveURL(`${docket.origin}/dump/2`);
  await expect(section(page, 'Belongs to').getByRole('link', { name: /Idea 1/ })).toBeVisible();

  await page.goto(`${docket.origin}/tasks/HARB-1`);
  await expect(main(page).getByRole('link', { name: 'Idea 1' })).toBeVisible();
  await expect(main(page).getByRole('list', { name: 'Activity' })).toContainText(
    'Changed the ideas',
  );
});

test('a note that agents add shows without a reload', async ({ page, docket, owner, claude }) => {
  await owner.post('/api/ideas', { content: 'Plain' });
  await open(page, docket, '/dump/1');
  await claude.use('annotate_idea', { idea: 1, note: 'Arrived' });
  await expect(section(page, 'Notes')).toContainText('Arrived', { timeout: 2_000 });
});

test('a hostile note, tag and title run nothing and load nothing', async ({
  page,
  docket,
  owner,
  claude,
}) => {
  const hostile =
    '<img src=x onerror=alert(1)><script>alert(2)</script>\n\n[go](javascript:alert(3))\n\n![far](https://example.com/far.png)';
  await owner.post('/api/ideas', { content: 'Base' });
  await owner.post('/api/ideas', { content: '<img src=y onerror=alert(4)>' });
  await claude.use('annotate_idea', {
    idea: 1,
    tags: ['<img src=z onerror=alert(5)>'],
    note: hostile,
    ideas: [2],
  });
  const outside: string[] = [];
  page.on('request', (request) => {
    if (!request.url().startsWith(docket.origin)) {
      outside.push(request.url());
    }
  });
  await open(page, docket, '/dump/1');
  await expect(section(page, 'Tags')).toContainText('<img src=z onerror=alert(5)>');
  await expect(section(page, 'Notes').getByText('go', { exact: true })).toBeVisible();
  await expect(main(page).locator('img:not(.actor img), script')).toHaveCount(0);
  await expect(main(page).locator('a[href^="javascript"]')).toHaveCount(0);
  expect(outside).toEqual([]);
});

test('a phone reads and opens them, on a clean page', async ({
  browser,
  docket,
  owner,
  claude,
}) => {
  await annotated(owner, claude, `A long word ${'x'.repeat(200)}`);
  await claude.use('annotate_idea', { idea: 1, tags: ['y'.repeat(40)] });
  const context = await browser.newContext({
    viewport: { width: 360, height: 780 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  await open(page, docket, '/dump/1');
  const links = section(page, 'Belongs to').getByRole('link');
  await expect(links).toHaveCount(3);
  for (const link of await links.all()) {
    expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  }
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(violations.map((v) => `${v.id} ${v.nodes[0]?.html ?? ''}`)).toEqual([]);
  await context.close();
});

/** An item with two tags and two notes. */
async function tagged(owner: Owner, claude: Agent): Promise<void> {
  await owner.post('/api/ideas', { content: 'A bell for the pier' });
  await claude.use('annotate_idea', { idea: 1, tags: ['sound', 'pier'], note: 'It was cracked.' });
  await claude.use('annotate_idea', { idea: 1, note: 'Weigh it.' });
}

const button = (page: Page, name: string): Locator =>
  main(page).getByRole('button', { name, exact: true });

test('AC-006: the keyboard deletes a tag and a note after a confirmation', async ({
  page,
  docket,
  owner,
  claude,
}) => {
  await tagged(owner, claude);
  await open(page, docket, '/dump/1');
  const confirm = async (name: string, label: string): Promise<void> => {
    await button(page, name).focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name });
    await dialog.getByRole('button', { name: label }).focus();
    await page.keyboard.press('Enter');
    await expect(dialog).toBeHidden();
  };

  await button(page, 'Delete tag sound').focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Delete tag sound' });
  await dialog.getByRole('button', { name: 'Back' }).focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(button(page, 'Delete tag sound')).toBeFocused();
  await expect(section(page, 'Tags').getByRole('listitem')).toHaveCount(2);

  // The next one takes its place.
  await confirm('Delete tag sound', 'Delete tag');
  await expect(section(page, 'Tags').getByRole('listitem')).toHaveCount(1);
  await expect(button(page, 'Delete tag pier')).toBeFocused();
  // The section goes with its last tag.
  await confirm('Delete tag pier', 'Delete tag');
  await expect(section(page, 'Tags')).toHaveCount(0);
  await expect(main(page).locator('h1')).toBeFocused();

  // The last one of a list gives the focus to the one before it.
  await confirm('Delete note 2', 'Delete note');
  await expect(section(page, 'Notes')).not.toContainText('Weigh it.');
  await expect(button(page, 'Delete note 1')).toBeFocused();
  await confirm('Delete note 1', 'Delete note');
  await expect(section(page, 'Notes')).toHaveCount(0);
  await expect(main(page).locator('h1')).toBeFocused();
});

test('a deletion shows on another page, also one with its confirmation open', async ({
  page,
  docket,
  owner,
  claude,
}) => {
  await tagged(owner, claude);
  await open(page, docket, '/dump/1');
  const other = await page.context().newPage();
  await other.goto(`${docket.origin}/dump/1`);
  await button(other, 'Delete note 1').click();
  await expect(other.getByRole('dialog', { name: 'Delete note 1' })).toBeVisible();

  await button(page, 'Delete note 1').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete note' }).click();
  await expect(section(other, 'Notes')).not.toContainText('It was cracked.', { timeout: 2_000 });
  await expect(section(other, 'Notes')).toContainText('Weigh it.');
  await expect(other.getByRole('dialog')).toHaveCount(0);
  await other.close();
});

for (const [colorScheme, width] of [
  ['light', 1280],
  ['dark', 390],
] as const) {
  test(`the deletions are accessible at ${width} px in ${colorScheme}`, async ({
    browser,
    docket,
    owner,
    claude,
  }) => {
    await tagged(owner, claude);
    await claude.use('annotate_idea', { idea: 1, tags: ['y'.repeat(40)] });
    const context = await browser.newContext({
      viewport: { width, height: 800 },
      hasTouch: true,
      isMobile: width < 800,
      colorScheme,
    });
    const page = await context.newPage();
    await open(page, docket, '/dump/1');
    for (const name of ['Delete tag sound', 'Delete note 1']) {
      const box = await button(page, name).boundingBox();
      expect(box?.height, name).toBeGreaterThanOrEqual(44);
      expect(box?.width, name).toBeGreaterThanOrEqual(44);
    }
    const expectClean = async (): Promise<void> => {
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBe(0);
      const { violations } = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(violations.map((v) => `${v.id} ${v.nodes[0]?.html ?? ''}`)).toEqual([]);
    };
    await expectClean();
    await button(page, 'Delete tag sound').click();
    await expectClean();
    await context.close();
  });
}
