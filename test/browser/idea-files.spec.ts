// Slice 13, part B: files in the items of the Dump, in the browser (R-006, R-045, R-047, R-057).
import { readFile } from 'node:fs/promises';
import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type Locator, type Page, type Request } from '@playwright/test';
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
});

const PDF = Buffer.from('%PDF-1.7\n1 0 obj << >> endobj\n%%EOF\n');

interface Upload {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

const upload = (name: string, buffer: Buffer): Upload => ({
  name,
  mimeType: 'application/octet-stream',
  buffer,
});

async function open(page: Page, docket: Docket, path = '/dump'): Promise<void> {
  await page.goto(`${docket.origin}/login`);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
  await page.goto(docket.origin + path);
  await expect(page.locator('main h1').first()).toBeVisible();
}

const main = (page: Page): Locator => page.getByRole('main');
const addDialog = (page: Page): Locator => page.getByRole('dialog', { name: 'Add idea' });
const chosen = (page: Page): Locator =>
  addDialog(page).getByRole('list', { name: 'Files' }).getByRole('listitem');
const rows = (page: Page): Locator =>
  main(page).getByRole('list', { name: 'Ideas' }).getByRole('listitem');
const others = (page: Page): Locator =>
  main(page).getByRole('list', { name: 'Files' }).getByRole('listitem');
const images = (page: Page): Locator =>
  main(page).getByRole('list', { name: 'Images' }).getByRole('listitem');

async function openDialog(page: Page): Promise<Locator> {
  await page.keyboard.press('Alt+i');
  await expect(addDialog(page).getByLabel('Idea')).toBeFocused();
  return addDialog(page);
}

async function save(page: Page): Promise<void> {
  await addDialog(page).getByRole('button', { name: 'Save' }).click();
}

/** A paste or a drop of files, as the browser sends it. It returns whether the page took it. */
async function give(
  target: Locator,
  event: 'paste' | 'drop',
  files: { name: string; type: string; bytes: Buffer }[],
  text = '',
): Promise<boolean> {
  return target.evaluate(
    (element, { event, files, text }) => {
      const data = new DataTransfer();
      for (const { name, type, bytes } of files) {
        const content = Uint8Array.from(atob(bytes), (sign) => sign.charCodeAt(0));
        data.items.add(new File([content], name, { type }));
      }
      if (text !== '') {
        data.items.add(text, 'text/plain');
      }
      const options = { bubbles: true, cancelable: true };
      if (event === 'paste') {
        return !element.dispatchEvent(
          new ClipboardEvent('paste', { ...options, clipboardData: data }),
        );
      }
      // Without this, the browser opens the file instead.
      const over = new DragEvent('dragover', { ...options, dataTransfer: data });
      const isAllowed = !element.dispatchEvent(over);
      element.dispatchEvent(new DragEvent('drop', { ...options, dataTransfer: data }));
      return isAllowed;
    },
    {
      event,
      text,
      files: files.map((file) => ({ ...file, bytes: file.bytes.toString('base64') })),
    },
  );
}

async function ideas(owner: Owner): Promise<{ total: number; ideas: { files: number }[] }> {
  return (await owner.get('/api/ideas')).json() as { total: number; ideas: { files: number }[] };
}

async function attach(
  docket: Docket,
  owner: Owner,
  idea: number | undefined,
  name: string,
  bytes: Buffer,
): Promise<void> {
  const item = idea === undefined ? '' : `/${idea}`;
  const path = `/api/ideas${item}/files?name=${encodeURIComponent(name)}`;
  const answer = await docket.bytes('POST', docket.origin + path, bytes, {
    cookie: owner.cookie,
    origin: docket.origin,
  });
  expect(answer.status, answer.text).toBe(201);
}

async function downloaded(page: Page, link: Locator): Promise<Buffer> {
  const waiting = page.waitForEvent('download');
  await link.click();
  return readFile(await (await waiting).path());
}

test('AC-045: a pasted screenshot becomes an item with one save', async ({
  page,
  docket,
  owner,
}) => {
  const bytes = await picture(200, 100);
  await open(page, docket);
  const dialog = await openDialog(page);
  const shot = { name: 'image.png', type: 'image/png', bytes };
  expect(await give(dialog.getByLabel('Idea'), 'paste', [shot])).toBe(true);
  await expect(chosen(page)).toHaveCount(1);
  await expect(chosen(page)).toContainText('image.png');
  await save(page);
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('link', { name: 'Idea 1 saved' })).toBeVisible();
  await expect(rows(page)).toContainText('image.png');
  await expect(rows(page)).toContainText('1 file');
  expect((await owner.bytes('/api/ideas/files/1')).bytes.equals(bytes)).toBe(true);
});

test('a paste of text with a picture of it stays text', async ({ page, docket }) => {
  await open(page, docket);
  const dialog = await openDialog(page);
  const shot = { name: 'image.png', type: 'image/png', bytes: await picture(20, 10) };
  expect(await give(dialog.getByLabel('Idea'), 'paste', [shot], 'Words')).toBe(false);
  await expect(chosen(page)).toHaveCount(0);
});

test('AC-045: a dropped PDF becomes an item with one save', async ({ page, docket, owner }) => {
  await open(page, docket);
  const dialog = await openDialog(page);
  const paper = { name: 'tides.pdf', type: 'application/pdf', bytes: PDF };
  expect(await give(dialog.getByLabel('Idea'), 'drop', [paper])).toBe(true);
  await expect(chosen(page)).toContainText('tides.pdf');
  await save(page);
  await expect(dialog).toBeHidden();
  await expect(rows(page)).toContainText('tides.pdf');
  expect(await ideas(owner)).toMatchObject({ total: 1, ideas: [{ files: 1 }] });
});

test('chosen files show, can be taken out, and are saved with the text at once', async ({
  page,
  docket,
  owner,
}) => {
  await open(page, docket);
  const dialog = await openDialog(page);
  await dialog.getByLabel('Idea').fill('Two papers');
  await dialog
    .getByLabel('choose files')
    .setInputFiles([
      upload('one.txt', Buffer.alloc(1_500, 'a')),
      upload('no.txt', Buffer.from('no')),
    ]);
  await dialog.getByLabel('choose files').setInputFiles([upload('two.txt', Buffer.from('two'))]);
  await expect(chosen(page)).toHaveCount(3);
  await expect(chosen(page).first()).toContainText('one.txt');
  await expect(chosen(page).first()).toContainText('1.5 kB');
  await expect(chosen(page).last()).toContainText('3 B');
  await dialog.getByRole('button', { name: 'Remove no.txt' }).click();
  await expect(chosen(page)).toHaveCount(2);
  await save(page);
  await expect(dialog).toBeHidden();
  await expect(rows(page)).toContainText('Two papers');
  await expect(rows(page)).toContainText('2 files');
  expect((await owner.get('/api/ideas/1')).json()).toMatchObject({
    text: 'Two papers',
    files: [{ name: 'one.txt' }, { name: 'two.txt' }],
  });
  await openDialog(page);
  await expect(addDialog(page).getByLabel('Idea')).toHaveValue('');
  await expect(chosen(page)).toHaveCount(0);
});

for (const text of ['With a text', '']) {
  test(`one refused file of two leaves one item${text === '' ? ', also without a text' : ''}`, async ({
    page,
    docket,
    owner,
  }) => {
    await open(page, docket);
    const dialog = await openDialog(page);
    await dialog.getByLabel('Idea').fill(text);
    await dialog
      .getByLabel('choose files')
      .setInputFiles([upload('empty.txt', Buffer.alloc(0)), upload('full.txt', PDF)]);
    const sent: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST') {
        sent.push(new URL(request.url()).pathname + new URL(request.url()).search);
      }
    });
    await save(page);
    await expect(dialog.getByRole('alert')).toContainText('empty.txt');
    await expect(dialog.getByRole('alert')).toContainText('empty');
    await expect(chosen(page)).toHaveCount(1);
    await expect(chosen(page)).toContainText('empty.txt');
    expect(await ideas(owner)).toMatchObject({ total: 1, ideas: [{ files: 1 }] });
    sent.length = 0;
    await save(page);
    await expect(dialog.getByRole('alert')).toContainText('empty.txt');
    await expect.poll(() => sent).toEqual(['/api/ideas/1/files?name=empty.txt']);
    await dialog.getByRole('button', { name: 'Remove empty.txt' }).click();
    await save(page);
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('link', { name: 'Idea 1 saved' })).toBeVisible();
    expect(await ideas(owner)).toMatchObject({ total: 1, ideas: [{ files: 1 }] });
    await openDialog(page);
    await expect(addDialog(page).getByLabel('Idea')).toHaveValue('');
  });
}

test('AC-086: an idea without a text is right again with a file', async ({ page, docket }) => {
  await open(page, docket);
  const dialog = await openDialog(page);
  await save(page);
  const text = dialog.getByLabel('Idea');
  await expect(text).toHaveAttribute('aria-invalid', 'true');
  await dialog.getByLabel('choose files').setInputFiles([upload('full.txt', PDF)]);
  await expect(text).not.toHaveAttribute('aria-invalid');
  await expect(text).toHaveAccessibleDescription('');
  await dialog.getByRole('button', { name: 'Remove full.txt' }).click();

  // The file can also come before the refusal.
  const { promise: isLate, resolve: answer } = Promise.withResolvers<undefined>();
  await page.route('**/api/ideas', async (route) => {
    await isLate;
    await route.continue();
  });
  await save(page);
  await expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled();
  await dialog.locator('form').evaluate((form) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(['a'], 'late.txt'));
    form.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
  });
  answer(undefined);
  await expect(dialog.getByRole('button', { name: 'Save' })).toBeEnabled();
  await expect(chosen(page)).toContainText('late.txt');
  await expect(text).not.toHaveAttribute('aria-invalid');
  await text.pressSequentially('A');
  await expect(text).toHaveValue('A');
  await expect(text).not.toHaveAttribute('aria-invalid');
  await expect(text).toHaveAccessibleDescription('');
});

test('AC-086: after a failure of the server, the same file goes again', async ({
  page,
  docket,
  owner,
}) => {
  await open(page, docket);
  const dialog = await openDialog(page);
  await dialog.getByLabel('Idea').fill('With a file');
  await dialog.getByLabel('choose files').setInputFiles([upload('full.txt', PDF)]);
  await page.route('**/api/ideas/1/files**', async (route) =>
    route.fulfill({
      status: 500,
      json: { error: { code: 'failed', message: 'Docket has an internal error.' } },
    }),
  );
  await save(page);
  await expect(dialog.getByRole('alert')).toHaveText('full.txt: Docket has an internal error.');
  const again = dialog.getByRole('button', { name: 'Try again' });
  await expect(again).toBeFocused();
  await page.unroute('**/api/ideas/1/files**');
  await again.click();
  await expect(dialog).toBeHidden();
  expect(await ideas(owner)).toMatchObject({ total: 1, ideas: [{ files: 1 }] });
});

test('the page of an item shows its files, takes more and deletes them', async ({
  page,
  docket,
  owner,
}) => {
  const image = await picture(400, 200);
  await attach(docket, owner, undefined, 'map.png', image);
  await attach(docket, owner, 1, 'tides.pdf', PDF);
  await open(page, docket, '/dump/1');
  await expect(images(page)).toHaveCount(1);
  await expect(images(page).getByRole('img', { name: 'map.png' })).toHaveAttribute(
    'src',
    '/api/ideas/files/1/preview',
  );
  await expect(images(page).getByRole('link')).toHaveAttribute('href', '/api/ideas/files/1');
  await expect(others(page)).toHaveCount(1);
  await expect(others(page)).toContainText('tides.pdf');
  await expect(others(page)).toContainText(`${PDF.length} B`);
  const link = others(page).getByRole('link', { name: 'Download tides.pdf' });
  expect((await downloaded(page, link)).equals(PDF)).toBe(true);

  await main(page)
    .getByLabel('Add files')
    .setInputFiles([
      upload('chosen.txt', Buffer.from('chosen')),
      upload('empty.txt', Buffer.alloc(0)),
    ]);
  await expect(others(page)).toHaveCount(2);
  await expect(main(page).getByRole('alert')).toContainText('empty.txt');
  const body = page.locator('body');
  const pasted = { name: 'pasted.png', type: 'image/png', bytes: await picture(20, 10) };
  expect(await give(body, 'paste', [pasted])).toBe(true);
  await expect(images(page)).toHaveCount(2);
  const dropped = { name: 'dropped.pdf', type: 'application/pdf', bytes: PDF };
  expect(await give(body, 'drop', [dropped])).toBe(true);
  await expect(others(page)).toHaveCount(3);

  await main(page).getByRole('button', { name: 'Delete file tides.pdf' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete file' });
  await dialog.getByRole('button', { name: 'Back' }).click();
  await expect(others(page)).toHaveCount(3);
  await main(page).getByRole('button', { name: 'Delete file tides.pdf' }).click();
  await dialog.getByRole('button', { name: 'Delete file' }).click();
  await expect(others(page)).toHaveCount(2);
});

test('the menu of an item asks for files, and a paste on the list starts another', async ({
  page,
  docket,
  owner,
}) => {
  await attach(docket, owner, undefined, 'map.png', await picture(400, 200));
  await open(page, docket);
  await expect(rows(page).locator('img')).toHaveAttribute('src', '/api/ideas/files/1/preview');
  // On the list, what the owner pastes or drops is a new item.
  for (const event of ['paste', 'drop'] as const) {
    expect(await give(page.locator('body'), event, [paper('given.pdf')])).toBe(true);
    await expect(chosen(page)).toContainText('given.pdf');
    await addDialog(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(addDialog(page)).toBeHidden();
  }
  await rows(page).getByRole('link').click();
  await expect(images(page)).toHaveCount(1);
  await expect(others(page)).toHaveCount(0);
  const asked = page.waitForEvent('filechooser');
  await main(page).getByRole('button', { name: 'More actions' }).click();
  await main(page).getByRole('button', { name: 'Add files' }).click();
  await (await asked).setFiles([upload('chosen.txt', Buffer.from('chosen'))]);
  await expect(others(page)).toHaveCount(1);
  await expect(others(page)).toContainText('chosen.txt');
});

test('a file that is dropped on the way to a new idea starts one', async ({
  page,
  docket,
  owner,
}) => {
  await owner.post('/api/ideas', { content: 'Papers' });
  await open(page, docket, '/dump');
  const way = main(page).getByRole('button', { name: 'Text, link or file' });
  expect(await give(way, 'drop', [paper('tides.pdf')])).toBe(true);
  await expect(chosen(page)).toContainText('tides.pdf');
  await give(addDialog(page).getByLabel('Idea'), 'drop', [paper('more.pdf')]);
  await expect(chosen(page)).toHaveCount(2);
  await save(page);
  await expect(addDialog(page)).toBeHidden();
  expect(await ideas(owner)).toMatchObject({ total: 2, ideas: [{ files: 2 }, { files: 0 }] });
  // The next one starts empty.
  await openDialog(page);
  await expect(chosen(page)).toHaveCount(0);
});

test('the last content of an item stays, and the page says why', async ({
  page,
  docket,
  owner,
}) => {
  await attach(docket, owner, undefined, 'only.pdf', PDF);
  await open(page, docket, '/dump/1');
  await main(page).getByRole('button', { name: 'Delete file only.pdf' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete file' });
  await dialog.getByRole('button', { name: 'Delete file' }).click();
  await expect(dialog.getByRole('alert')).toContainText('a text, a link or a file');
  await dialog.getByRole('button', { name: 'Back' }).click();
  await expect(others(page)).toHaveCount(1);
});

test('AC-057: attack files opened directly start a download and run no script', async ({
  page,
  docket,
  owner,
}) => {
  const script = '<script>alert(document.domain)</script>';
  const attacks: [string, Buffer][] = [
    ['page.html', Buffer.from(`<!doctype html>${script}`)],
    [
      'drawing.svg',
      Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)">${script}</svg>`),
    ],
    ['page.png', Buffer.from(`<!doctype html>${script}`)],
    ['"><img src=x onerror=alert(1)>.html', Buffer.from(script)],
  ];
  for (const [index, [name, bytes]] of attacks.entries()) {
    await attach(docket, owner, index === 0 ? undefined : 1, name, bytes);
  }
  let dialogs = 0;
  page.on('dialog', (dialog) => {
    dialogs++;
    void dialog.dismiss();
  });
  await open(page, docket, '/dump/1');
  await expect(others(page)).toHaveCount(attacks.length);
  await expect(main(page).locator('img, script, iframe, [onerror]')).toHaveCount(0);
  for (const [index, [, bytes]] of attacks.entries()) {
    const waiting = page.waitForEvent('download');
    // The navigation ends with the start of the download.
    await page.goto(`${docket.origin}/api/ideas/files/${index + 1}`).catch(() => undefined);
    expect((await readFile(await (await waiting).path())).equals(bytes)).toBe(true);
  }
  expect(dialogs).toBe(0);
});

for (const [colorScheme, width] of [
  ['light', 1280],
  ['dark', 390],
] as const) {
  test(`files of an item are accessible at ${width} px in ${colorScheme}`, async ({
    page,
    docket,
    owner,
  }) => {
    const long = `${'averylongfilenamewithoutanyspace'.repeat(6)}.pdf`;
    await attach(docket, owner, undefined, long, PDF);
    await attach(docket, owner, 1, 'map.png', await picture(1_600, 900));
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width, height: 800 });
    await open(page, docket, '/dump/1');
    const expectClean = async (name: string): Promise<void> => {
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, name).toBe(0);
      const { violations } = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(violations.map((v) => `${name} ${v.id} ${v.nodes[0]?.html ?? ''}`)).toEqual([]);
    };
    await expect(others(page)).toHaveCount(1);
    await expectClean('item');
    await page.goto(`${docket.origin}/dump`);
    await expect(rows(page)).toContainText('2 files');
    await expectClean('list');
    // The phone has no shortcut in its bar.
    const dialog = await openDialog(page);
    await dialog.getByLabel('choose files').setInputFiles([upload(long, PDF)]);
    await dialog.getByLabel('choose files').setInputFiles([upload('empty.txt', Buffer.alloc(0))]);
    await expectClean('dialog');
    await save(page);
    await expect(dialog.getByRole('alert')).toContainText('empty.txt');
    await expectClean('refused');
  });
}

/** Holds each upload until the answer is called. */
async function holdUploads(page: Page): Promise<() => void> {
  const { promise, resolve } = Promise.withResolvers<undefined>();
  await page.route('**/api/ideas/*/files?*', async (route) => {
    await promise;
    await route.continue();
  });
  return () => {
    resolve(undefined);
  };
}

const paper = (name: string, bytes = PDF): { name: string; type: string; bytes: Buffer } => ({
  name,
  type: 'application/pdf',
  bytes,
});

test('a file that comes during a save stays in the dialog for the next save', async ({
  page,
  docket,
  owner,
}) => {
  await open(page, docket);
  const release = await holdUploads(page);
  const dialog = await openDialog(page);
  await dialog.getByLabel('Idea').fill('Two papers');
  await give(dialog.getByLabel('Idea'), 'drop', [paper('early.pdf')]);
  const sent = page.waitForRequest(/\/files\?/);
  await save(page);
  await sent;
  await give(dialog.getByLabel('Idea'), 'drop', [paper('late.pdf')]);
  await expect(chosen(page)).toHaveCount(2);
  release();
  await expect(chosen(page)).toHaveCount(1);
  await expect(chosen(page)).toContainText('late.pdf');
  await save(page);
  await expect(dialog).toBeHidden();
  expect(await ideas(owner)).toMatchObject({ total: 1, ideas: [{ files: 2 }] });
});

test('a refusal on the page of an item stays when more files come during the upload', async ({
  page,
  docket,
  owner,
}) => {
  await owner.post('/api/ideas', { content: 'Papers' });
  await open(page, docket, '/dump/1');
  await expect(page.getByRole('region', { name: 'Idea 1' })).toBeVisible();
  const release = await holdUploads(page);
  const sent = page.waitForRequest(/\/files\?/);
  await give(page.locator('body'), 'drop', [paper('empty.pdf', Buffer.alloc(0))]);
  await sent;
  await give(page.locator('body'), 'drop', [paper('good.pdf')]);
  await expect(main(page).getByText('Uploading')).toBeVisible();
  release();
  await expect(others(page)).toHaveCount(1);
  await expect(others(page)).toContainText('good.pdf');
  await expect(main(page).getByText('Uploading')).toHaveCount(0);
  await expect(main(page).getByRole('alert')).toHaveText('empty.pdf: The file is empty.');
});

test('R-044: the download of a file is large enough for a finger', async ({
  page,
  docket,
  owner,
}) => {
  await attach(docket, owner, undefined, 'tides.pdf', PDF);
  await page.setViewportSize({ width: 390, height: 800 });
  await open(page, docket, '/dump/1');
  const link = main(page).getByRole('link', { name: 'Download tides.pdf' });
  const place = await link.boundingBox();
  expect(place?.height).toBeGreaterThanOrEqual(44);
});

test('R-044: the link of a small picture and of one without a preview is large enough for a finger', async ({
  page,
  docket,
  owner,
}) => {
  await attach(docket, owner, undefined, 'dot.png', await picture(4, 4));
  await attach(docket, owner, 1, 'wide.png', await picture(8_000, 7_000));
  await page.setViewportSize({ width: 390, height: 800 });
  await open(page, docket, '/dump/1');
  for (const name of ['dot.png', 'wide.png']) {
    const link = images(page).getByRole('link', { name });
    const place = await link.boundingBox();
    expect(place?.height, name).toBeGreaterThanOrEqual(44);
  }
});

test('the end of a save does not close a dialog that was opened after it', async ({
  page,
  docket,
  owner,
}) => {
  await open(page, docket);
  const release = await holdUploads(page);
  const dialog = await openDialog(page);
  await dialog.getByLabel('Idea').fill('Two papers');
  await give(dialog.getByLabel('Idea'), 'drop', [paper('early.pdf')]);
  const sent = page.waitForRequest(/\/files\?/);
  await save(page);
  await sent;
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  // The page hears of the end of the dialog a moment after the browser hid it.
  await expect(page.locator('dialog form')).toHaveCount(0);
  await openDialog(page);
  await give(dialog.getByLabel('Idea'), 'drop', [paper('late.pdf')]);
  const saved = page.waitForResponse(/\/files\?/);
  release();
  await saved;
  await expect.poll(async () => (await ideas(owner)).ideas).toMatchObject([{ files: 1 }]);
  // The page knows about the end of the save after the answer.
  await page.waitForTimeout(300);
  await expect(chosen(page)).toHaveText(/late\.pdf/);
  await save(page);
  await expect(dialog).toBeHidden();
  expect(await ideas(owner)).toMatchObject({ total: 2, ideas: [{ files: 1 }, { files: 1 }] });
});

test('R-045: the text of an idea does not change during its save', async ({ page, docket }) => {
  await open(page, docket);
  const { promise, resolve } = Promise.withResolvers<undefined>();
  await page.route('**/api/ideas/files?*', async (route) => {
    await promise;
    await route.continue();
  });
  const dialog = await openDialog(page);
  const text = dialog.getByLabel('Idea');
  await give(text, 'drop', [paper('early.pdf')]);
  const sent = page.waitForRequest(/\/files\?/);
  await save(page);
  await sent;
  await expect(text).not.toBeEditable();
  resolve(undefined);
  await expect(dialog).toBeHidden();
  // After a save that failed, the owner can write again.
  await page.route('**/api/ideas/files?*', async (route) => route.abort());
  await openDialog(page);
  await give(text, 'drop', [paper('late.pdf')]);
  await save(page);
  await expect(dialog.getByRole('alert')).toContainText('late.pdf');
  await expect(text).toBeEditable();
});

test('a refusal is visible also when the owner closed the dialog during the save', async ({
  page,
  docket,
}) => {
  await open(page, docket);
  const release = await holdUploads(page);
  const dialog = await openDialog(page);
  await dialog.getByLabel('Idea').fill('Papers');
  await give(dialog.getByLabel('Idea'), 'drop', [
    paper('empty.pdf', Buffer.alloc(0)),
    paper('good.pdf'),
  ]);
  const sent = page.waitForRequest(/\/files\?/);
  await save(page);
  await sent;
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  release();
  const alert = main(page).getByRole('alert');
  await expect(alert).toContainText('empty.pdf: The file is empty.');
  await expect(alert).not.toContainText('good.pdf');
  // It stays on the next page, until the owner closes it.
  await page.getByRole('link', { name: 'Idea 1 saved' }).click();
  await expect(others(page)).toContainText('good.pdf');
  await expect(alert).toContainText('empty.pdf: The file is empty.');
  await alert.getByRole('button', { name: 'Close' }).click();
  await expect(alert).toBeHidden();
});

test('a refusal from before the owner closed the dialog is visible too', async ({
  page,
  docket,
}) => {
  await open(page, docket);
  const { promise, resolve } = Promise.withResolvers<undefined>();
  await page.route(/\/files\?name=good/, async (route) => {
    await promise;
    await route.continue();
  });
  const dialog = await openDialog(page);
  await dialog.getByLabel('Idea').fill('Papers');
  await give(dialog.getByLabel('Idea'), 'drop', [
    paper('empty.pdf', Buffer.alloc(0)),
    paper('good.pdf'),
  ]);
  // The second upload starts only after the page knows the refusal of the first one.
  const second = page.waitForRequest(/\/files\?name=good/);
  await save(page);
  await second;
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  resolve(undefined);
  const alert = main(page).getByRole('alert');
  await expect(alert).toContainText('empty.pdf: The file is empty.');
  await expect(alert).not.toContainText('good.pdf');
});

test('an idea that is not saved after the owner closed the dialog says so', async ({
  page,
  docket,
}) => {
  await open(page, docket);
  const { promise, resolve } = Promise.withResolvers<undefined>();
  await page.route('**/api/ideas', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue();
      return;
    }
    await promise;
    await route.abort();
  });
  const dialog = await openDialog(page);
  await dialog.getByLabel('Idea').fill('Papers');
  await give(dialog.getByLabel('Idea'), 'drop', [paper('good.pdf')]);
  const sent = page.waitForRequest(
    (request) => request.method() === 'POST' && request.url().endsWith('/api/ideas'),
  );
  await save(page);
  await sent;
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  resolve(undefined);
  await expect(main(page).getByRole('alert')).toContainText(
    'The idea was not saved. Docket does not answer.',
  );
  // Its text waits for the next try.
  await openDialog(page);
  await expect(dialog.getByLabel('Idea')).toHaveValue('Papers');
});

for (const [what, address, text] of [
  ['file', /\/files\?/, 'good.pdf: Docket does not answer.'],
  ['text', /\/api\/ideas$/, 'The idea was not saved. Docket does not answer.'],
] as const) {
  test(`a failed ${what} is visible when the page does not know yet that the dialog closed`, async ({
    page,
    docket,
  }) => {
    await open(page, docket);
    const { promise, resolve } = Promise.withResolvers<undefined>();
    await page.route(address, async (route) => {
      if (route.request().method() !== 'POST') {
        await route.continue();
        return;
      }
      await promise;
      await route.abort();
    });
    const dialog = await openDialog(page);
    await dialog.getByLabel('Idea').fill('Papers');
    await give(dialog.getByLabel('Idea'), 'drop', [paper('good.pdf')]);
    const isSave = (request: Request): boolean =>
      request.method() === 'POST' && address.test(request.url());
    const sent = page.waitForRequest(isSave);
    await save(page);
    await sent;
    // A browser can hide a dialog without a question first, and tell the page later.
    // This holds both messages.
    await page.evaluate(() => {
      for (const type of ['cancel', 'close']) {
        window.addEventListener(
          type,
          (event) => {
            event.stopImmediatePropagation();
          },
          { capture: true, once: true },
        );
      }
    });
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(page.locator('dialog form')).toHaveCount(1);
    const failed = page.waitForEvent('requestfailed', isSave);
    resolve(undefined);
    await failed;
    const alert = main(page).getByRole('alert');
    await expect(alert).toContainText(text);
    await page.locator('dialog:has(form)').dispatchEvent('close');
    await expect(page.locator('dialog form')).toHaveCount(0);
    await expect(alert).toContainText(text);
  });
}
