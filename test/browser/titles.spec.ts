// The title of a linked page in the browser (R-051, R-057): plain text, next to the host of the
// address, on a page that updates when the title comes.
import type { ServerResponse } from 'node:http';
import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type Page } from '@playwright/test';
import { Docket, PASSWORD, type Owner } from '../support/docket.ts';
import { Pages } from '../support/pages.ts';

const HOSTILE = `<img src=x onerror=alert(1)> **no** [x](javascript:alert(2)) ${'w'.repeat(120)}`;
/** As a page writes it in its HTML. */
const WRITTEN = HOSTILE.replaceAll('<', '&lt;').replaceAll('>', '&gt;');

interface Site {
  pages: Pages;
  /** Answers the request that waits the longest, with a page of this title. */
  answer: (title: string) => Promise<void>;
}

const test = base.extend<{ site: Site; docket: Docket; owner: Owner; problems: string[] }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright reads this pattern
  site: async ({}, use) => {
    const pages = await Pages.start();
    const waiting: ServerResponse[] = [];
    await pages.name('harbor.test', '11.0.0.1', (_, response) => {
      waiting.push(response);
    });
    await use({
      pages,
      answer: async (title) => {
        await expect.poll(() => waiting.length).toBeGreaterThan(0);
        const response = waiting.shift();
        response?.writeHead(200, { 'content-type': 'text/html' });
        response?.end(`<title>${title}</title>`);
      },
    });
    await pages.stop();
  },
  docket: async ({ site }, use) => {
    const docket = await Docket.start({ net: site.pages.net });
    await use(docket);
    await docket.stop();
  },
  owner: async ({ docket }, use) => {
    await use(await docket.login());
  },
  problems: [
    async ({ page }, use) => {
      const problems: string[] = [];
      page.on('pageerror', (error) => problems.push(error.message));
      page.on('dialog', (dialog) => problems.push(dialog.message()));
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

async function add(owner: Owner, content: string): Promise<void> {
  const answer = await owner.post('/api/ideas', { content });
  expect(answer.status, answer.text).toBe(201);
}

test('R-051: the page of an item gets the title, and shows a hostile one as text', async ({
  page,
  docket,
  owner,
  site,
}) => {
  await add(owner, 'http://harbor.test/chart\nhttp://harbor.test/tides');
  await open(page, docket, '/dump/1');
  const links = page.getByRole('list', { name: 'Links' }).getByRole('listitem');
  await expect(links.getByRole('link')).toHaveText([
    'http://harbor.test/chart',
    'http://harbor.test/tides',
  ]);
  await site.answer('Harbor chart');
  await expect(links.first().getByRole('link')).toHaveText('Harbor chart harbor.test');
  await expect(links.first().getByRole('link')).toHaveAttribute('href', 'http://harbor.test/chart');
  await site.answer(WRITTEN);
  await expect(links.last().getByRole('link')).toContainText(HOSTILE);
  await expect(page.getByRole('main').locator('img')).toHaveCount(0);
});

test('R-048: the list and the form for a task use the title', async ({
  page,
  docket,
  owner,
  site,
}) => {
  await owner.project('Harbor', 'HARB');
  await add(owner, 'http://harbor.test/chart');
  await open(page, docket, '/dump');
  const row = page.getByRole('list', { name: 'Ideas' }).getByRole('listitem');
  await expect(row).toContainText('harbor.test/chart');
  await site.answer('Harbor chart');
  await expect(row).toContainText('Harbor chart');
  await row.getByRole('link').click();
  await page.getByRole('button', { name: 'Make a task' }).click();
  await expect(page.getByRole('dialog').getByLabel('Title')).toHaveValue('Harbor chart');
});

test('R-071: an edit of the text sends no links, also with titles', async ({
  page,
  docket,
  owner,
  site,
}) => {
  await add(owner, 'Words\nhttp://harbor.test/chart');
  await site.answer('Harbor chart');
  await open(page, docket, '/dump/1');
  await expect(page.getByRole('link', { name: 'Harbor chart' })).toBeVisible();
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('button', { name: 'Edit' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Text').fill('Other words');
  const sent = page.waitForRequest((request) => request.method() === 'PATCH');
  await dialog.getByRole('button', { name: 'Save' }).click();
  expect((await sent).postDataJSON()).toEqual({ version: 1, text: 'Other words' });
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('link', { name: 'Harbor chart' })).toBeVisible();
});

test('the page of an item with long titles is accessible on a phone', async ({
  page,
  docket,
  owner,
  site,
}) => {
  await add(owner, `http://harbor.test/${'a'.repeat(200)}`);
  await site.answer('w'.repeat(200));
  await page.setViewportSize({ width: 360, height: 740 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await open(page, docket, '/dump/1');
  await expect(page.getByRole('link', { name: 'w'.repeat(200) })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(violations.map((v) => `${v.id} ${v.nodes[0]?.html ?? ''}`)).toEqual([]);
});
