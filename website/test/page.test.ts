import { AxeBuilder } from '@axe-core/playwright';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { after, before, test } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import { serve } from './site.ts';

// Each side of the breakpoint, the narrowest phone and a wide screen.
const WIDTHS = [320, 390, 640, 800, 801, 1024, 1280, 1440, 1920, 2560];

let browser: Browser;
let server: Server;
let url: string;

before(async () => {
  ({ server, url } = await serve());
  // CI uses the Chrome of the runner image. Without CHROME, Playwright uses its own Chromium.
  const chrome = process.env['CHROME'];
  browser = await chromium.launch(chrome === undefined ? {} : { executablePath: chrome });
});

after(async () => {
  await browser.close();
  server.close();
});

async function open(width: number, colorScheme: 'light' | 'dark' = 'light'): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width, height: 900 },
    colorScheme,
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  await page.goto(url, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  return page;
}

void test('the page loads each file, and only from its own host', async () => {
  for (const [width, scheme] of [
    [390, 'dark'],
    [1440, 'light'],
  ] as const) {
    const context = await browser.newContext({
      viewport: { width, height: 900 },
      colorScheme: scheme,
    });
    const page = await context.newPage();
    const problems: string[] = [];
    page.on('request', (request) => {
      if (!request.url().startsWith(url)) problems.push(`other host: ${request.url()}`);
    });
    page.on('response', (response) => {
      if (!response.ok()) problems.push(`${String(response.status())}: ${response.url()}`);
    });
    page.on('console', (message) => problems.push(message.text()));
    await page.goto(url);
    for (const image of await page.locator('img:visible').all()) {
      await image.scrollIntoViewIfNeeded();
      await image.evaluate((element: HTMLImageElement) => element.decode());
    }
    assert.deepEqual(problems, []);
    await context.close();
  }
});

void test('no text is cut off at any width', async () => {
  for (const width of WIDTHS) {
    const page = await open(width);
    const problems = await page.evaluate(() => {
      const found: string[] = [];
      const limit = document.documentElement.clientWidth;
      if (document.documentElement.scrollWidth > limit) found.push('the page scrolls sideways');
      for (const element of document.querySelectorAll('h1, h2, h3, p, li, a, pre, .button')) {
        const range = document.createRange();
        range.selectNodeContents(element);
        for (const box of range.getClientRects()) {
          if (box.left < 0 || box.right > limit) {
            found.push(`cut off: ${element.textContent.trim().slice(0, 30)}`);
          }
        }
      }
      return [...new Set(found)];
    });
    assert.deepEqual(problems, [], `at ${String(width)} px`);
    await page.context().close();
  }
});

void test('the first screen shows the headline, the button and the product', async () => {
  for (const width of [390, 1440]) {
    const page = await open(width);
    for (const locator of [
      page.getByRole('heading', { level: 1 }),
      page.locator('.actions').getByRole('link', { name: 'Install' }),
    ]) {
      const box = await locator.boundingBox();
      assert.ok(box !== null && box.y >= 0 && box.y + box.height <= 900);
    }
    const hero = await page.locator('[data-hero] img').boundingBox();
    assert.ok(hero !== null && hero.y < 600, `the product at ${String(width)} px`);
    await page.context().close();
  }
});

void test('a phone gets pictures of the phone, and a dark theme gets dark ones', async () => {
  for (const [width, scheme, expected] of [
    [390, 'light', 'phone-light-board'],
    [390, 'dark', 'phone-dark-board'],
    [1440, 'light', 'desk-light-board'],
    [1440, 'dark', 'desk-dark-board'],
  ] as const) {
    const page = await open(width, scheme);
    const source = await page
      .locator('[data-hero] img')
      .evaluate((image: HTMLImageElement) => image.currentSrc);
    assert.ok(source.includes(`/${expected}.`), source);
    await page.context().close();
  }
});

void test('the page is accessible in both themes', async () => {
  for (const width of [390, 1440]) {
    for (const scheme of ['light', 'dark'] as const) {
      const page = await open(width, scheme);
      const { violations } = await new AxeBuilder({ page }).analyze();
      assert.deepEqual(
        violations.map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.html).join(' ')}`),
        [],
        `${scheme} at ${String(width)} px`,
      );
      await page.context().close();
    }
  }
});
