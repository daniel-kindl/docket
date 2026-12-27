// Slice 15: what the phone shares becomes an item of the Dump (R-045, R-046). The test sends the
// form that Android makes from a share. The share menu itself is a manual run (AC-046).
import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { Docket, PASSWORD, type Owner } from '../support/docket.ts';
import { picture } from '../support/pictures.ts';

interface Fixtures {
  docket: Docket;
  owner: Owner;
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
  problems: [
    async ({ page }, use) => {
      const problems: string[] = [];
      page.on('pageerror', (error) => problems.push(error.message));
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
  viewport: { width: 412, height: 915 },
});

interface Shared {
  title?: string;
  text?: string;
  url?: string;
  files?: { name: string; type: string; bytes: Buffer }[];
}

const dialogOf = (page: Page): Locator => page.getByRole('dialog', { name: 'Add idea' });
const field = (page: Page): Locator => dialogOf(page).getByLabel('Idea');
const chosen = (page: Page): Locator =>
  dialogOf(page).getByRole('list', { name: 'Files' }).getByRole('listitem');
const button = (page: Page, name: string): Locator =>
  dialogOf(page).getByRole('button', { name, exact: true });

async function login(page: Page): Promise<void> {
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
}

async function open(page: Page, docket: Docket): Promise<void> {
  await page.goto(`${docket.origin}/login`);
  await login(page);
  await expect(page.getByRole('heading', { name: 'Waiting for you' })).toBeVisible();
}

/** Sends a share as Android does: a form that opens a page. */
async function share(page: Page, { files = [], ...texts }: Shared): Promise<void> {
  const sent = files.map(({ name, type, bytes }) => ({
    name,
    type,
    content: bytes.toString('base64'),
  }));
  await page.evaluate(async () => navigator.serviceWorker.ready.then(() => undefined));
  await Promise.all([
    page.waitForEvent('load'),
    page.evaluate(
      ({ fields, sent: parts }) => {
        const form = document.createElement('form');
        form.action = '/share';
        form.method = 'POST';
        form.enctype = 'multipart/form-data';
        for (const [name, value] of Object.entries(fields)) {
          const input = document.createElement('textarea');
          input.name = name;
          input.value = value;
          form.append(input);
        }
        if (parts.length > 0) {
          const input = document.createElement('input');
          input.type = 'file';
          input.name = 'files';
          input.multiple = true;
          const data = new DataTransfer();
          for (const { name, type, content } of parts) {
            const bytes = Uint8Array.from(atob(content), (sign) => sign.charCodeAt(0));
            data.items.add(new File([bytes], name, { type }));
          }
          input.files = data.files;
          form.append(input);
        }
        document.body.append(form);
        form.submit();
      },
      { fields: texts, sent },
    ),
  ]);
}

test('a shared page becomes an item with its link', async ({ page, docket, owner }) => {
  await open(page, docket);
  // Chrome puts the address into the text.
  await share(page, { title: 'Tide clocks', text: 'The best one https://example.com/clock' });
  await expect(page).toHaveURL(`${docket.origin}/dump`);
  await expect(field(page)).toHaveValue('Tide clocks\nThe best one\nhttps://example.com/clock');
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map(({ id }) => id)).toEqual([]);
  await button(page, 'Save').click();
  await expect(dialogOf(page)).toBeHidden();
  await expect(page.getByRole('link', { name: 'Idea 1 saved' })).toBeVisible();
  expect((await owner.get('/api/ideas/1')).json()).toMatchObject({
    text: 'Tide clocks\nThe best one',
    links: [{ url: 'https://example.com/clock' }],
  });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Dump' })).toBeVisible();
  await expect(dialogOf(page)).toBeHidden();
});

test('a title or an address that the text repeats is there once', async ({ page, docket }) => {
  await open(page, docket);
  await share(page, {
    title: 'Tide clocks',
    text: 'Tide clocks https://example.com/clock',
    url: 'https://example.com/clock',
  });
  await expect(field(page)).toHaveValue('Tide clocks\nhttps://example.com/clock');
});

test('a shared image and a PDF become one item with the same bytes', async ({
  page,
  docket,
  owner,
}) => {
  const image = await picture(320, 200);
  const pdf = Buffer.from('%PDF-1.7\n1 0 obj << >> endobj\n%%EOF\n');
  await open(page, docket);
  await share(page, {
    files: [
      { name: 'screenshot.png', type: 'image/png', bytes: image },
      { name: 'plan.pdf', type: 'application/pdf', bytes: pdf },
    ],
  });
  await expect(chosen(page)).toHaveCount(2);
  await expect(field(page)).toHaveValue('');
  await button(page, 'Save').click();
  await expect(dialogOf(page)).toBeHidden();
  expect((await owner.get('/api/ideas')).json()).toMatchObject({ total: 1 });
  for (const [index, bytes] of [image, pdf].entries()) {
    const file = await docket.bytes(
      'GET',
      `${docket.origin}/api/ideas/files/${index + 1}`,
      undefined,
      { cookie: owner.cookie },
    );
    expect(file.bytes.equals(bytes)).toBe(true);
  }
});

test('a share waits for the login', async ({ page, docket }) => {
  await open(page, docket);
  await page.context().clearCookies();
  await share(page, { text: 'Kept over the login' });
  await login(page);
  await expect(field(page)).toHaveValue('Kept over the login');
});

test('shares that are not saved stay, also what the owner writes, and come one by one', async ({
  page,
  docket,
  owner,
}) => {
  await open(page, docket);
  await share(page, { text: 'First' });
  await field(page).fill('First, with a note');
  await share(page, { text: 'Second' });
  await expect(field(page)).toHaveValue('First, with a note');
  // The back key of the phone closes the dialog, but it is no decision.
  await page.keyboard.press('Escape');
  await expect(dialogOf(page)).toBeHidden();
  await page.reload();
  await expect(field(page)).toHaveValue('First, with a note');
  await button(page, 'Save').click();
  await expect(field(page)).toHaveValue('Second');
  await button(page, 'Cancel').click();
  await expect(dialogOf(page)).toBeHidden();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Dump' })).toBeVisible();
  await expect(dialogOf(page)).toBeHidden();
  expect((await owner.get('/api/ideas')).json()).toMatchObject({
    total: 1,
    ideas: [{ text: 'First, with a note' }],
  });
});

test('a share does not touch the text of an idea that is not saved', async ({ page, docket }) => {
  await open(page, docket);
  await page.keyboard.press('Alt+i');
  await field(page).fill('My own idea');
  await share(page, { text: 'Shared' });
  await expect(field(page)).toHaveValue('Shared');
  await button(page, 'Save').click();
  await expect(dialogOf(page)).toBeHidden();
  await page.keyboard.press('Alt+i');
  await expect(field(page)).toHaveValue('My own idea');
});

test('after a refused file, a reload sends only this file again, to the same item', async ({
  page,
  docket,
  owner,
}) => {
  await open(page, docket);
  await page.route('**/api/ideas/*/files?name=second.png', async (route) => route.abort());
  const bytes = await picture(20, 20);
  await share(page, {
    text: 'Two pictures',
    files: ['first.png', 'second.png'].map((name) => ({ name, type: 'image/png', bytes })),
  });
  await button(page, 'Save').click();
  await expect(dialogOf(page).getByRole('alert')).toContainText('second.png');
  await page.unroute('**/api/ideas/*/files?name=second.png');
  await page.reload();
  await expect(chosen(page)).toHaveCount(1);
  await expect(chosen(page)).toContainText('second.png');
  await button(page, 'Save').click();
  await expect(dialogOf(page)).toBeHidden();
  expect((await owner.get('/api/ideas')).json()).toMatchObject({ total: 1 });
  expect((await owner.get('/api/ideas/1')).json()).toMatchObject({
    text: 'Two pictures',
    files: [{ name: 'first.png' }, { name: 'second.png' }],
  });
});

test('a share that the browser cannot keep is reported', async ({ page, docket }) => {
  await open(page, docket);
  // The storage of a later version, which this one cannot open.
  await page.evaluate(
    async () =>
      new Promise<void>((resolve, reject) => {
        const opening = indexedDB.open('docket-shares', 99);
        opening.onsuccess = () => {
          opening.result.close();
          resolve();
        };
        opening.onerror = () => {
          reject(new Error('The storage did not open.'));
        };
      }),
  );
  await share(page, { text: 'Lost' });
  await expect(page.getByRole('alert')).toContainText('The shared content did not arrive.');
  await expect(page).toHaveURL(`${docket.origin}/dump`);
});
