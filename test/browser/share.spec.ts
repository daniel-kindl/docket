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
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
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

/** Makes the storage of a later version, which this one cannot open. */
async function breakStorage(page: Page): Promise<void> {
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
  await expect(page.getByRole('heading', { name: 'Dump', exact: true })).toBeVisible();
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

test('a title that is only a part of a word in the text stays', async ({ page, docket }) => {
  await open(page, docket);
  await share(page, { title: 'Tide', text: 'Tidewater clocks' });
  await expect(field(page)).toHaveValue('Tide\nTidewater clocks');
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
  await expect(page.getByRole('heading', { name: 'Dump', exact: true })).toBeVisible();
  await expect(dialogOf(page)).toBeHidden();
  expect((await owner.get('/api/ideas')).json()).toMatchObject({
    total: 1,
    ideas: [{ line: 'First, with a note' }],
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
  await page.route('**/api/ideas/*/files?name=second.png&*', async (route) => route.abort());
  const bytes = await picture(20, 20);
  await share(page, {
    text: 'Two pictures',
    files: ['first.png', 'second.png'].map((name) => ({ name, type: 'image/png', bytes })),
  });
  await button(page, 'Save').click();
  await expect(dialogOf(page).getByRole('alert')).toContainText('second.png');
  await page.unroute('**/api/ideas/*/files?name=second.png&*');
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
  await breakStorage(page);
  await share(page, { text: 'Lost' });
  await expect(page.getByRole('alert')).toContainText('The shared content did not arrive.');
  await expect(page).toHaveURL(`${docket.origin}/dump`);
});

test('the login keeps the message about a share that did not arrive', async ({ page, docket }) => {
  await open(page, docket);
  await breakStorage(page);
  await page.context().clearCookies();
  await share(page, { text: 'Lost' });
  await login(page);
  await expect(page.getByRole('alert')).toContainText('The shared content did not arrive.');
});

test('an address that only starts like the one in the text stays', async ({ page, docket }) => {
  await open(page, docket);
  await share(page, { text: 'See https://example.com/abc', url: 'https://example.com/a' });
  await expect(field(page)).toHaveValue('See\nhttps://example.com/abc\nhttps://example.com/a');
});

test('two pages save a share once', async ({ page, docket, owner }) => {
  await open(page, docket);
  await share(page, { text: 'Only once' });
  const other = await page.context().newPage();
  await other.goto(`${docket.origin}/dump`);
  await expect(field(other)).toHaveValue('Only once');
  await button(page, 'Save').click();
  await expect(dialogOf(page)).toBeHidden();
  // What this page writes must not bring the share back.
  await field(other).fill('Only once, or twice');
  await button(other, 'Save').click();
  await expect(dialogOf(other).getByRole('alert')).toContainText('changed in another window');
  await other.reload();
  await expect(other.getByRole('heading', { name: 'Dump', exact: true })).toBeVisible();
  await expect(dialogOf(other)).toBeHidden();
  expect((await owner.get('/api/ideas')).json()).toMatchObject({ total: 1 });
});

test('files that the owner adds to a share or removes stay so, also during a save', async ({
  page,
  docket,
  owner,
}) => {
  const bytes = await picture(20, 20);
  const png = (name: string): { name: string; mimeType: string; buffer: Buffer } => ({
    name,
    mimeType: 'image/png',
    buffer: bytes,
  });
  const input = dialogOf(page).locator('input[type=file]');
  await open(page, docket);
  await share(page, {
    files: ['first.png', 'removed.png'].map((name) => ({ name, type: 'image/png', bytes })),
  });
  await button(page, 'Remove removed.png').click();
  await input.setInputFiles(png('added.png'));
  await expect(chosen(page)).toHaveCount(2);
  await page.reload();
  await expect(chosen(page)).toHaveText([/first\.png/, /added\.png/]);

  let go = (): void => undefined;
  const held = new Promise<void>((resolve) => (go = resolve));
  await page.route('**/api/ideas/*/files?name=added.png&*', async (route) => {
    await held;
    await route.continue();
  });
  await button(page, 'Save').click();
  await expect(chosen(page)).toHaveText([/added\.png/]);
  // The button waits for the save, but a drop does not.
  const drop = await page.evaluateHandle((content) => {
    const data = new DataTransfer();
    const file = Uint8Array.from(atob(content), (sign) => sign.charCodeAt(0));
    data.items.add(new File([file], 'late.png', { type: 'image/png' }));
    return data;
  }, bytes.toString('base64'));
  await dialogOf(page).locator('form').dispatchEvent('drop', { dataTransfer: drop });
  await expect(chosen(page)).toHaveCount(2);
  go();
  await expect(chosen(page)).toHaveText([/late\.png/]);
  await page.reload();
  await expect(chosen(page)).toHaveText([/late\.png/]);
  await button(page, 'Save').click();
  await expect(dialogOf(page)).toBeHidden();
  expect((await owner.get('/api/ideas')).json()).toMatchObject({ total: 1 });
  expect((await owner.get('/api/ideas/1')).json()).toMatchObject({
    files: [{ name: 'first.png' }, { name: 'added.png' }, { name: 'late.png' }],
  });
});

test('the form says when the browser stores no change of a share', async ({ page, docket }) => {
  await open(page, docket);
  await share(page, { text: 'Shared' });
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = function put(this: IDBObjectStore) {
      this.transaction.abort();
      return {} as IDBRequest<IDBValidKey>;
    };
  });
  await field(page).fill('Shared, with a note');
  await expect(dialogOf(page).getByRole('alert')).toContainText('did not store this share');
  await button(page, 'Save').click();
  await expect(dialogOf(page)).toBeHidden();
});

test('an address within a line of the text stays a link of its own', async ({ page, docket }) => {
  await open(page, docket);
  await share(page, {
    text: 'Read https://example.com/a today',
    url: 'https://example.com/a',
  });
  await expect(field(page)).toHaveValue('Read https://example.com/a today\nhttps://example.com/a');
});

test('a page does not save or delete what another page added to the share', async ({
  page,
  docket,
  owner,
}) => {
  const buffer = await picture(20, 20);
  await open(page, docket);
  await share(page, { text: 'Shared' });
  const other = await page.context().newPage();
  await other.goto(`${docket.origin}/dump`);
  await expect(field(other)).toHaveValue('Shared');
  await dialogOf(page)
    .locator('input[type=file]')
    .setInputFiles({ name: 'added.png', mimeType: 'image/png', buffer });
  await expect(chosen(page)).toHaveCount(1);
  await button(other, 'Save').click();
  await expect(dialogOf(other).getByRole('alert')).toContainText('changed in another window');
  await button(other, 'Cancel').click();
  await page.reload();
  await expect(chosen(page)).toHaveText([/added\.png/]);
  expect((await owner.get('/api/ideas')).json()).toMatchObject({ total: 0 });
});

test('a file that comes while the pages load again after a save is kept', async ({
  page,
  docket,
}) => {
  await open(page, docket);
  // A live update would load the pages again, and end the wait of the save.
  await page.route('**/api/events', () => undefined);
  await share(page, { text: 'Shared' });
  await expect(page.getByText('The Dump is empty')).toBeAttached();
  let go = (): void => undefined;
  const held = new Promise<void>((resolve) => (go = resolve));
  let isHeld = (): void => undefined;
  const reached = new Promise<void>((resolve) => (isHeld = resolve));
  await page.route('**/api/ideas?*', async (route) => {
    isHeld();
    await held;
    await route.continue();
  });
  await button(page, 'Save').click();
  await expect(
    page.getByRole('link', { name: 'Idea 1 saved', includeHidden: true }),
  ).toBeAttached();
  await reached;
  const drop = await page.evaluateHandle(() => {
    const data = new DataTransfer();
    data.items.add(new File(['late'], 'late.txt', { type: 'text/plain' }));
    return data;
  });
  await dialogOf(page).locator('form').dispatchEvent('drop', { dataTransfer: drop });
  await expect(chosen(page)).toHaveText([/late\.txt/]);
  go();
  await expect(button(page, 'Save')).toBeEnabled();
  await page.reload();
  await expect(chosen(page)).toHaveText([/late\.txt/]);
});

for (const text of ['Shared', undefined]) {
  test(`a lost answer makes no second item, ${text === undefined ? 'without' : 'with'} a text`, async ({
    page,
    docket,
    owner,
  }) => {
    const bytes = await picture(20, 20);
    await open(page, docket);
    await share(page, {
      ...(text === undefined ? {} : { text }),
      files: ['first.png', 'second.png'].map((name) => ({ name, type: 'image/png', bytes })),
    });
    // The server makes the item, and the phone loses the connection.
    const creation = text === undefined ? '**/api/ideas/files?*' : '**/api/ideas';
    await page.route(creation, async (route) => {
      await route.fetch();
      await route.abort();
    });
    await button(page, 'Save').click();
    await expect(dialogOf(page).getByRole('alert')).toContainText('Docket does not answer.');
    expect((await owner.get('/api/ideas')).json()).toMatchObject({ total: 1 });
    await page.unroute(creation);
    await page.reload();
    await expect(chosen(page)).toHaveCount(2);
    await button(page, 'Save').click();
    await expect(dialogOf(page)).toBeHidden();
    expect((await owner.get('/api/ideas')).json()).toMatchObject({ total: 1 });
    expect((await owner.get('/api/ideas/1')).json()).toMatchObject({
      text: text ?? '',
      files: [{ name: 'first.png' }, { name: 'second.png' }],
    });
  });
}

test('the form says when the browser does not remove a share', async ({ page, docket }) => {
  await open(page, docket);
  await share(page, { text: 'Shared' });
  await page.evaluate(() => {
    const working = Object.getOwnPropertyDescriptor(IDBObjectStore.prototype, 'delete') ?? {};
    IDBObjectStore.prototype.delete = function fail(this: IDBObjectStore) {
      Object.defineProperty(IDBObjectStore.prototype, 'delete', working);
      this.transaction.abort();
      return {} as IDBRequest<undefined>;
    };
  });
  await button(page, 'Cancel').click();
  await expect(dialogOf(page).getByRole('alert')).toContainText('did not remove this share');
  await button(page, 'Cancel').click();
  await expect(dialogOf(page)).toBeHidden();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Dump', exact: true })).toBeVisible();
  await expect(dialogOf(page)).toBeHidden();
});

test('a broken answer to the first file makes no second item', async ({ page, docket, owner }) => {
  const bytes = await picture(20, 20);
  await open(page, docket);
  await share(page, {
    files: ['first.png', 'second.png'].map((name) => ({ name, type: 'image/png', bytes })),
  });
  await page.route('**/api/ideas/files?*', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: '{"num' });
  });
  await button(page, 'Save').click();
  await expect(dialogOf(page).getByRole('alert')).toContainText('Docket does not answer.');
  await page.unroute('**/api/ideas/files?*');
  await button(page, 'Save').click();
  await expect(dialogOf(page)).toBeHidden();
  expect((await owner.get('/api/ideas')).json()).toMatchObject({ total: 1 });
  expect((await owner.get('/api/ideas/1')).json()).toMatchObject({
    files: [{ name: 'first.png' }, { name: 'second.png' }],
  });
});

test('a page that could not store its change deletes nothing of another page', async ({
  page,
  docket,
}) => {
  await open(page, docket);
  await share(page, { text: 'Shared' });
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = function put(this: IDBObjectStore) {
      this.transaction.abort();
      return {} as IDBRequest<IDBValidKey>;
    };
  });
  await field(page).fill('Not stored');
  await expect(dialogOf(page).getByRole('alert')).toContainText('did not store this share');
  const other = await page.context().newPage();
  await other.goto(`${docket.origin}/dump`);
  await field(other).fill('Shared, with a note');
  // The change is in the storage when a third page has it.
  const third = await page.context().newPage();
  await expect(async () => {
    await third.goto(`${docket.origin}/dump`);
    await expect(field(third)).toHaveValue('Shared, with a note', { timeout: 500 });
  }).toPass();
  await button(page, 'Cancel').click();
  // The form goes on with what the browser has now.
  await expect(field(page)).toHaveValue('Shared, with a note');
});

test('after a lost answer, the text and the files stay as they were sent', async ({
  page,
  docket,
  owner,
}) => {
  const bytes = await picture(20, 20);
  await open(page, docket);
  await share(page, { files: [{ name: 'screen.png', type: 'image/png', bytes }] });
  await expect(field(page)).toBeEditable();
  await page.route('**/api/ideas/files?*', async (route) => {
    await route.fetch();
    await route.abort();
  });
  await button(page, 'Save').click();
  await expect(dialogOf(page).getByRole('alert')).toContainText('Docket does not answer.');
  // A text would make a second item, and so would another first file.
  await expect(field(page)).not.toBeEditable();
  await expect(button(page, 'Remove screen.png')).toBeDisabled();
  await page.unroute('**/api/ideas/files?*');
  await page.reload();
  await expect(chosen(page)).toHaveCount(1);
  await expect(field(page)).not.toBeEditable();
  await button(page, 'Save').click();
  await expect(dialogOf(page)).toBeHidden();
  expect((await owner.get('/api/ideas')).json()).toMatchObject({ total: 1 });
});

test('after a clear refusal, the owner can change the share', async ({ page, docket, owner }) => {
  await open(page, docket);
  await share(page, { text: 'x'.repeat(30_001) });
  await button(page, 'Save').click();
  await expect(dialogOf(page).getByRole('alert')).toBeVisible();
  await field(page).fill('Short');
  await button(page, 'Save').click();
  await expect(dialogOf(page)).toBeHidden();
  expect((await owner.get('/api/ideas/1')).json()).toMatchObject({ text: 'Short' });
});

test('an ended login after a lost answer does not unlock the share', async ({
  page,
  docket,
  owner,
}) => {
  const bytes = await picture(20, 20);
  await open(page, docket);
  await share(page, { files: [{ name: 'screen.png', type: 'image/png', bytes }] });
  await page.route('**/api/ideas/files?*', async (route) => {
    await route.fetch();
    await route.abort();
  });
  await button(page, 'Save').click();
  await expect(dialogOf(page).getByRole('alert')).toContainText('Docket does not answer.');
  await page.unroute('**/api/ideas/files?*');
  // Behind the dialog, the page shows the new item. Nothing else asks the server after that.
  await expect(
    page.getByRole('region', { name: 'Idea 1', includeHidden: true }).getByRole('listitem', {
      includeHidden: true,
    }),
  ).toBeAttached();
  await page.context().clearCookies();
  await button(page, 'Save').click();
  await login(page);
  await expect(chosen(page)).toHaveCount(1);
  await expect(field(page)).not.toBeEditable();
  await button(page, 'Save').click();
  await expect(dialogOf(page)).toBeHidden();
  expect((await owner.get('/api/ideas')).json()).toMatchObject({ total: 1 });
});

test('a refused file does not unlock the share of a file with a lost answer', async ({
  page,
  docket,
  owner,
}) => {
  const bytes = await picture(20, 20);
  await open(page, docket);
  await share(page, {
    files: [
      { name: 'large.png', type: 'image/png', bytes },
      { name: 'screen.png', type: 'image/png', bytes },
    ],
  });
  await page.route('**/api/ideas/files?name=large.png*', async (route) => {
    await route.fulfill({ status: 413, json: { error: { message: 'The file is too large.' } } });
  });
  await page.route('**/api/ideas/files?name=screen.png*', async (route) => {
    await route.fetch();
    await route.abort();
  });
  await button(page, 'Save').click();
  await expect(dialogOf(page).getByRole('alert')).toContainText('Docket does not answer.');
  await page.unroute('**/api/ideas/files?name=screen.png*');
  await page.route('**/api/ideas/files?name=screen.png*', async (route) => {
    await page.context().clearCookies();
    await route.continue({ headers: { ...route.request().headers(), cookie: '' } });
  });
  await button(page, 'Save').click();
  await login(page);
  await expect(chosen(page)).toHaveCount(2);
  await expect(field(page)).not.toBeEditable();
  await page.unroute('**/api/ideas/files?name=screen.png*');
  await button(page, 'Save').click();
  await expect(dialogOf(page)).toBeHidden();
  expect((await owner.get('/api/ideas')).json()).toMatchObject({ total: 1, ideas: [{ files: 2 }] });
});

test('a change of another page just before the save stops it', async ({ page, docket, owner }) => {
  await open(page, docket);
  await share(page, { text: 'Shared' });
  // The other page writes after this one looked, and before it writes itself.
  await page.evaluate(() => {
    const original = Object.getOwnPropertyDescriptor(IDBDatabase.prototype, 'transaction');
    const start = original?.value as (
      this: IDBDatabase,
      name: string,
      mode: IDBTransactionMode,
    ) => IDBTransaction;
    IDBDatabase.prototype.transaction = function other(this: IDBDatabase, _name, mode) {
      if (mode === 'readwrite') {
        Object.defineProperty(IDBDatabase.prototype, 'transaction', original ?? {});
        const store = start.call(this, 'shares', 'readwrite').objectStore('shares');
        const reading = store.getAll() as IDBRequest<object[]>;
        reading.onsuccess = () => {
          store.put({ ...reading.result[0], text: 'From another page', revision: 'other' });
        };
      }
      return start.call(this, 'shares', mode ?? 'readonly');
    };
  });
  await button(page, 'Save').click();
  await expect(dialogOf(page).getByRole('alert')).toContainText('changed in another window');
  expect((await owner.get('/api/ideas')).json()).toMatchObject({ total: 0 });
  await page.reload();
  await expect(field(page)).toHaveValue('From another page');
  await button(page, 'Save').click();
  await expect(dialogOf(page)).toBeHidden();
  expect((await owner.get('/api/ideas')).json()).toMatchObject({ total: 1 });
});
