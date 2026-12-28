// Slice 13, part B: files in the items of the Dump, for the owner (R-006, R-045, R-047, R-057,
// R-060, R-061, R-068).
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { request, type ClientRequest } from 'node:http';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Docket, type Answer, type Owner } from '../support/docket.ts';
import { interlaced, picture, sizeOf } from '../support/pictures.ts';

interface IdeaFile {
  file: number;
  name: string;
  type: string;
  size: number;
  width: number | null;
  height: number | null;
  preview: boolean;
  by: { kind: string };
  at: string;
}

interface IdeaPage {
  number: number;
  version: number;
  text: string;
  files: IdeaFile[];
  versions: unknown[];
  suggested_title: string;
}

const START = '2027-01-04T09:00:00.000Z';
const LIMIT = 25_000_000;
/** Made once: the largest file, and one byte more. */
const LARGE = Buffer.alloc(LIMIT + 1, 'docket ');
const LARGEST = LARGE.subarray(0, LIMIT);
const PDF = Buffer.from('%PDF-1.7\n1 0 obj << >> endobj\n%%EOF\n');
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const HTML = Buffer.from('<!doctype html><script>alert(1)</script>');
const ZIP = Buffer.from('504b0304140000000000', 'hex');

let dockets: Docket[] = [];
let docket: Docket;
let owner: Owner;

async function open(options: Parameters<typeof Docket.start>[0] = {}): Promise<void> {
  docket = await Docket.start(options);
  dockets.push(docket);
  owner = await docket.login();
}

beforeEach(async () => {
  await open();
});

afterEach(async () => {
  for (const one of dockets) {
    await one.stop();
  }
  dockets = [];
});

const headers = (): Record<string, string> => ({ cookie: owner.cookie, origin: docket.origin });

/** Adds a file to an item, or without one makes a new item from the file. */
async function send(
  idea: number | undefined,
  name: string,
  bytes: Buffer,
): Promise<Answer & { bytes: Buffer }> {
  const item = idea === undefined ? '' : `/${idea}`;
  const path = `/api/ideas${item}/files?name=${encodeURIComponent(name)}`;
  return docket.bytes('POST', docket.origin + path, bytes, headers());
}

async function attach(idea: number, name: string, bytes: Buffer): Promise<number> {
  const answer = await send(idea, name, bytes);
  expect(answer.status, answer.text).toBe(201);
  return (answer.json() as { file: number }).file;
}

async function alone(name: string, bytes: Buffer): Promise<{ number: number; file: number }> {
  const answer = await send(undefined, name, bytes);
  expect(answer.status, answer.text).toBe(201);
  return answer.json() as { number: number; file: number };
}

async function add(content: string): Promise<number> {
  const answer = await owner.post('/api/ideas', { content });
  expect(answer.status, answer.text).toBe(201);
  return (answer.json() as { number: number }).number;
}

const idea = async (number: number): Promise<IdeaPage> =>
  (await owner.get(`/api/ideas/${number}`)).json() as IdeaPage;

const list = async (): Promise<{
  ideas: { number: number; line: string; files: number }[];
  total: number;
}> => (await owner.get('/api/ideas')).json() as Awaited<ReturnType<typeof list>>;

/** The status, the code and the message of a refused request. */
function refused(answer: Answer): [number, string, string] {
  const { error } = answer.json() as { error: { code: string; message: string } };
  return [answer.status, error.code, error.message];
}

const download = async (file: number): Promise<Answer & { bytes: Buffer }> =>
  owner.bytes(`/api/ideas/files/${file}`);

const remove = async (file: number): Promise<Answer> =>
  owner.send('DELETE', `/api/ideas/files/${file}`);

const stored = (): string[] => {
  const folder = join(docket.data, 'idea-files');
  return existsSync(folder) ? readdirSync(folder).sort() : [];
};

const logged = (): Record<string, unknown>[] =>
  docket.log
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line) as Record<string, unknown>);

/** Starts an upload of which this test sends the body itself. */
function begin(path: string, more: Record<string, string>): [ClientRequest, Promise<number>] {
  const outgoing = request({
    host: '127.0.0.1',
    port: docket.port,
    path,
    method: 'POST',
    headers: { ...headers(), host: `127.0.0.1:${docket.port}`, ...more },
  });
  const status = new Promise<number>((resolve, reject) => {
    outgoing.on('response', (incoming) => {
      incoming.resume();
      resolve(incoming.statusCode ?? 0);
    });
    outgoing.on('error', reject);
  });
  return [outgoing, status];
}

describe('R-047: the size and the number of files', () => {
  it('saves 25,000,000 bytes and gives them back', async () => {
    const number = await add('Large');
    const file = await attach(number, 'large.bin', LARGEST);
    expect((await idea(number)).files).toMatchObject([{ file, size: LIMIT }]);
    const answer = await download(file);
    expect(answer.headers['content-length']).toBe(String(LIMIT));
    expect(answer.bytes.equals(LARGEST)).toBe(true);
  });

  it('refuses one byte more with the limit, and keeps the rest of the item', async () => {
    const number = await add('Keeps');
    const file = await attach(number, 'first.pdf', PDF);
    const [status, code, message] = refused(await send(number, 'large.bin', LARGE));
    expect([status, code]).toEqual([413, 'too_large']);
    expect(message).toContain('25,000,000');
    expect(await idea(number)).toMatchObject({ text: 'Keeps', files: [{ file }] });
    expect(stored()).toEqual([String(file)]);
    expect(refused(await send(undefined, 'large.bin', LARGE)).slice(0, 2)).toEqual([
      413,
      'too_large',
    ]);
    expect((await list()).total).toBe(1);
  });

  it('refuses too many bytes of which the length is not announced, and keeps nothing', async () => {
    const [outgoing, status] = begin('/api/ideas/files?name=large.bin', {
      'transfer-encoding': 'chunked',
    });
    outgoing.write(LARGE.subarray(0, 1_000_000));
    outgoing.end(LARGE.subarray(1_000_000));
    expect(await status).toBe(413);
    expect((await list()).total).toBe(0);
    expect(stored()).toEqual([]);
  });

  it('takes a file of which the length is not announced', async () => {
    const [outgoing, status] = begin('/api/ideas/files?name=a.pdf', {
      'transfer-encoding': 'chunked',
    });
    outgoing.write(PDF.subarray(0, 5));
    outgoing.end(PDF.subarray(5));
    expect(await status).toBe(201);
    expect((await download(1)).bytes.equals(PDF)).toBe(true);
  });

  it('keeps nothing of an upload that breaks off', async () => {
    const number = await add('Broken off');
    for (const path of ['/api/ideas/files?name=a.bin', `/api/ideas/${number}/files?name=a.bin`]) {
      const [outgoing, status] = begin(path, { 'content-length': '5000000' });
      outgoing.write(LARGE.subarray(0, 1_000_000));
      await expect.poll(stored).toHaveLength(1);
      outgoing.destroy();
      await expect(status).rejects.toThrow();
      await expect.poll(stored).toEqual([]);
    }
    expect((await list()).total).toBe(1);
    expect((await idea(number)).files).toEqual([]);
  });

  it('refuses an empty file, and makes no item of it', async () => {
    expect(refused(await send(undefined, 'empty.txt', Buffer.alloc(0))).slice(0, 2)).toEqual([
      400,
      'invalid_input',
    ]);
    const number = await add('Empty');
    expect((await send(number, 'empty.txt', Buffer.alloc(0))).status).toBe(400);
    expect((await list()).total).toBe(1);
    expect(stored()).toEqual([]);
  });

  it('takes 20 files and refuses number 21', async () => {
    const number = await add('Full');
    for (let count = 1; count <= 20; count++) {
      await attach(number, `${count}.txt`, Buffer.from(`file ${count}`));
    }
    const [status, code, message] = refused(await send(number, '21.txt', PDF));
    expect([status, code]).toEqual([409, 'conflict']);
    expect(message).toContain('20');
    expect((await idea(number)).files).toHaveLength(20);
    expect(stored()).toHaveLength(20);
  });

  it('takes one of two uploads at the same moment on 19 files', async () => {
    const number = await add('Almost full');
    for (let count = 1; count <= 19; count++) {
      await attach(number, `${count}.txt`, Buffer.from(`file ${count}`));
    }
    const answers = await Promise.all([send(number, 'a.txt', PDF), send(number, 'b.txt', PDF)]);
    expect(answers.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect((await idea(number)).files).toHaveLength(20);
    expect(stored()).toHaveLength(20);
  });

  it('refuses a file for an item that is not there', async () => {
    expect(refused(await send(7, 'a.txt', PDF)).slice(0, 2)).toEqual([404, 'not_found']);
    expect(stored()).toEqual([]);
  });
});

describe('R-047 and R-057: the type comes from the content', () => {
  it.each(['png', 'jpeg', 'gif', 'webp'] as const)('shows a %s with a preview', async (format) => {
    const bytes = await picture(2_000, 1_000, format);
    const number = await add('Image');
    // The name does not count.
    const file = await attach(number, 'page.html', bytes);
    expect((await idea(number)).files).toEqual([
      {
        file,
        name: 'page.html',
        type: `image/${format}`,
        size: bytes.length,
        width: 2_000,
        height: 1_000,
        preview: true,
        by: { kind: 'owner' },
        at: START,
      },
    ]);
    const original = await download(file);
    expect(original.bytes.equals(bytes)).toBe(true);
    expect(original.headers['content-type']).toBe(`image/${format}`);
    expect(original.headers['content-disposition']).toBe(
      `inline; filename="image-${file}.${format}"`,
    );
    expect(original.headers['x-content-type-options']).toBe('nosniff');
    const preview = await owner.bytes(`/api/ideas/files/${file}/preview`);
    expect(preview.headers['content-type']).toBe('image/webp');
    expect(await sizeOf(preview.bytes)).toEqual({ width: 1_568, height: 784 });
  });

  it('stores each other file as it is, for download only', async () => {
    const png = await picture(300, 200);
    const others: [string, Buffer][] = [
      ['paper.pdf', PDF],
      ['drawing.svg', SVG],
      ['page.html', HTML],
      ['page.png', HTML],
      ['cut.png', png.subarray(0, png.length / 2)],
      ['start.png', png.subarray(0, 20)],
      ['notes.txt', Buffer.from('Plain text')],
      ['pack.zip', ZIP],
    ];
    const number = await add('Others');
    for (const [name, bytes] of others) {
      const file = await attach(number, name, bytes);
      const answer = await download(file);
      expect(answer.status, name).toBe(200);
      expect(answer.bytes.equals(bytes), name).toBe(true);
      expect(answer.headers, name).toMatchObject({
        'content-type': 'application/octet-stream',
        'content-length': String(bytes.length),
        'content-disposition': `attachment; filename="${name}"; filename*=UTF-8''${name}`,
        'x-content-type-options': 'nosniff',
        'cross-origin-resource-policy': 'same-origin',
        'referrer-policy': 'no-referrer',
        'cache-control': 'no-store',
      });
      expect(answer.headers['content-security-policy'], name).toContain("default-src 'none'");
      expect((await owner.get(`/api/ideas/files/${file}/preview`)).status, name).toBe(404);
    }
    expect((await idea(number)).files).toMatchObject(
      others.map(([name, bytes]) => ({
        name,
        type: 'application/octet-stream',
        size: bytes.length,
        width: null,
        height: null,
        preview: false,
      })),
    );
    expect(stored()).toHaveLength(others.length);
  });

  it('keeps an image with too many pixels for a download, without a preview', async () => {
    const number = await add('Huge');
    for (const bytes of [await picture(8_000, 7_000), await interlaced(7_000, 7_000)]) {
      const file = await attach(number, 'huge.png', bytes);
      expect((await idea(number)).files.at(-1)).toMatchObject({
        type: 'image/png',
        preview: false,
      });
      expect((await owner.get(`/api/ideas/files/${file}/preview`)).status).toBe(404);
      const answer = await download(file);
      expect(answer.headers['content-disposition']).toBe(
        `attachment; filename="image-${file}.png"`,
      );
      expect(answer.bytes.equals(bytes)).toBe(true);
    }
  });

  it('gives a safe name to each download', async () => {
    const number = await add('Names');
    const names = [
      'a "quoted" name.txt',
      "it's (1)*.txt",
      'Přístav ⚓ 港.txt',
      'sub/folder\\file.txt',
      '../../etc/passwd',
      '100% done;.txt',
    ];
    for (const name of names) {
      const file = await attach(number, name, PDF);
      const disposition = String((await download(file)).headers['content-disposition']);
      const parts = /^attachment; filename="([^"\\/]*)"; filename\*=UTF-8''([\w%.!~-]+)$/.exec(
        disposition,
      );
      expect(parts, disposition).not.toBeNull();
      expect(decodeURIComponent(parts?.[2] ?? '')).toBe(name.replace(/[/\\]/g, '_'));
    }
    expect((await idea(number)).files.map(({ name }) => name)).toEqual(names);
    expect(stored().every((name) => /^\d+$/.test(name))).toBe(true);
  });

  it('refuses the names that an image of a task cannot have', async () => {
    const number = await add('Names');
    for (const name of ['', '   ', 'two\nlines.txt', 'a\u0000b', 'x'.repeat(256)]) {
      for (const item of [number, undefined]) {
        const answer = await send(item, name, PDF);
        expect(refused(answer).slice(0, 2), JSON.stringify(name)).toEqual([400, 'invalid_input']);
      }
    }
    expect((await list()).total).toBe(1);
    expect(stored()).toEqual([]);
  });
});

describe('R-045: what an item needs', () => {
  it('makes an item from a file alone, with the name of its first file as its title', async () => {
    const { number, file } = await alone('tide table.pdf', PDF);
    await attach(number, 'second.txt', Buffer.from('2'));
    expect(await idea(number)).toMatchObject({
      number,
      text: '',
      links: [],
      version: 1,
      versions: [],
      state: 'new',
      created_by: { kind: 'owner' },
      suggested_title: 'tide table.pdf',
      files: [{ file, name: 'tide table.pdf' }, { name: 'second.txt' }],
    });
    expect((await list()).ideas).toMatchObject([{ number, line: 'tide table.pdf', files: 2 }]);
    await owner.send('PATCH', `/api/ideas/${number}`, { version: 1, text: 'Words' });
    expect((await list()).ideas).toMatchObject([{ line: 'Words', files: 2 }]);
  });

  it('has its first image with a preview in the row', async () => {
    const { number } = await alone('tide table.pdf', PDF);
    const file = await attach(number, 'first.png', await picture(20, 10));
    await attach(number, 'second.png', await picture(20, 10));
    expect((await list()).ideas).toMatchObject([{ image: file }]);
  });

  it('cuts a long name in the title', async () => {
    const { number } = await alone(`${'n'.repeat(250)}.txt`, PDF);
    expect((await idea(number)).suggested_title).toBe('n'.repeat(200));
  });

  it('lets an edit empty the text of an item with files, without a change of its version', async () => {
    const number = await add('Text');
    await attach(number, 'a.pdf', PDF);
    expect((await idea(number)).version).toBe(1);
    const answer = await owner.send('PATCH', `/api/ideas/${number}`, { version: 1, text: '' });
    expect(answer.status, answer.text).toBe(200);
    expect(await idea(number)).toMatchObject({ version: 2, text: '', files: [{ name: 'a.pdf' }] });
  });

  it('refuses to delete the last content, and deletes each other file', async () => {
    const { number, file } = await alone('a.pdf', PDF);
    const second = await attach(number, 'b.pdf', PDF);
    expect((await remove(file)).status).toBe(200);
    const [status, code, message] = refused(await remove(second));
    expect([status, code]).toEqual([409, 'conflict']);
    expect(message).toContain('a text, a link or a file');
    expect((await idea(number)).files).toMatchObject([{ file: second }]);
    expect(stored()).toEqual([String(second)]);
    await owner.send('PATCH', `/api/ideas/${number}`, {
      version: 1,
      links: [{ url: 'https://example.com/a' }],
    });
    expect((await remove(second)).status).toBe(200);
    expect(stored()).toEqual([]);
    expect((await remove(second)).status).toBe(404);
  });

  it('never gives the number of a file again', async () => {
    const number = await add('Numbers');
    const first = await attach(number, 'a.pdf', PDF);
    await remove(first);
    expect(await attach(number, 'b.pdf', PDF)).toBe(first + 1);
  });
});

describe('R-006: a deletion', () => {
  it('removes the file, its preview and its name, and leaves an entry', async () => {
    const number = await add('Stays');
    const file = await attach(number, 'marker-name.png', await picture(20, 20));
    const other = await attach(number, 'other.txt', Buffer.from('marker-bytes'));
    expect(stored()).toEqual([String(file), `${file}.webp`, String(other)].sort());
    expect((await remove(file)).status).toBe(200);
    expect((await remove(other)).status).toBe(200);
    expect(stored()).toEqual([]);
    expect(docket.storedBytes()).not.toMatch(/marker-/);
    expect((await download(file)).status).toBe(404);
    const db = new Database(join(docket.data, 'docket.db'), { readonly: true });
    expect(db.prepare('SELECT kind, actor, at, project, task FROM deletions').all()).toEqual(
      Array.from({ length: 2 }, () => ({
        kind: 'idea_file',
        actor: 'owner',
        at: START,
        project: null,
        task: null,
      })),
    );
    db.close();
  });

  it('of an item removes its files too', async () => {
    const number = await add('marker-text');
    await attach(number, 'marker-name.png', await picture(20, 20));
    await attach(number, 'marker-name.txt', Buffer.from('marker-bytes'));
    const kept = await alone('kept.pdf', PDF);
    expect((await owner.send('DELETE', `/api/ideas/${number}`)).status).toBe(200);
    expect(stored()).toEqual([String(kept.file)]);
    expect(docket.storedBytes()).not.toMatch(/marker-/);
    const db = new Database(join(docket.data, 'docket.db'), { readonly: true });
    expect(db.prepare('SELECT kind FROM deletions').pluck().all()).toEqual(['idea']);
    db.close();
  });
});

it('AC-068 in part: logs the numbers of the item and the file, never the name', async () => {
  const { number, file } = await alone('marker-first.pdf', PDF);
  const second = await attach(number, 'marker-second.pdf', Buffer.from('marker-bytes'));
  await send(number, 'marker-empty.pdf', Buffer.alloc(0));
  await download(second);
  await remove(second);
  await remove(file);
  // The last entry takes a moment through the pipe.
  await expect.poll(logged).toContainEqual(expect.objectContaining({ result: 'conflict' }));
  const entry = { actor: 'owner', id: String(number) };
  for (const item of [file, second]) {
    expect(logged()).toContainEqual(
      expect.objectContaining({ ...entry, action: 'upload', item: `file-${item}`, result: 'ok' }),
    );
  }
  expect(logged()).toContainEqual(
    expect.objectContaining({ ...entry, action: 'create_idea', result: 'ok' }),
  );
  expect(logged()).toContainEqual(
    expect.objectContaining({ ...entry, action: 'delete_idea_file', item: `file-${second}` }),
  );
  expect(logged()).toContainEqual(expect.objectContaining({ result: 'invalid_input' }));
  expect(docket.log).not.toMatch(/marker-/);
});

it('tells the open pages about a new and a deleted file', async () => {
  const number = await add('Live');
  const updates = await owner.live();
  const changes = async (work: () => Promise<unknown>): Promise<void> => {
    const before = updates.text().length;
    await work();
    await expect.poll(() => updates.text().length, { timeout: 2_000 }).toBeGreaterThan(before);
  };
  let file = 0;
  await changes(async () => (file = await attach(number, 'a.pdf', PDF)));
  await changes(async () => remove(file));
  updates.close();
});

it('R-060 in part: a start removes the files that a crash left behind', async () => {
  const number = await add('Crash');
  await attach(number, 'a.png', await picture(20, 20));
  const before = stored();
  await docket.crash();
  for (const name of [`new-${randomUUID()}`, '99', '99.webp', 'new-backup.png', 'notes.txt']) {
    writeFileSync(join(docket.data, 'idea-files', name), 'left');
  }
  await docket.resume();
  expect(stored()).toEqual([...before, 'new-backup.png', 'notes.txt'].sort());
});

it('AC-061 in part: the daily copy has the files of items, and a restore works', async () => {
  await open({ env: { DOCKET_BACKUP_TIME: '03:00' }, backup: true });
  const bytes = await picture(300, 200);
  const number = await add('Copied');
  const image = await attach(number, 'a.png', bytes);
  const paper = await attach(number, 'a.pdf', PDF);
  docket.advance(17 * 60);
  await expect
    .poll(async () => (await owner.get('/api/home')).text, { timeout: 10_000 })
    .toContain('"at":"2027-01-05T02:00:00.000Z","failed":false');
  const [name] = readdirSync(docket.backup);
  const copy = join(docket.backup, name ?? '');
  expect(readdirSync(join(copy, 'idea-files')).sort()).toEqual(
    [String(image), `${image}.webp`, String(paper)].sort(),
  );
  expect(readFileSync(join(copy, 'idea-files', String(paper))).equals(PDF)).toBe(true);

  await open({ restore: copy, password: false, time: docket.now });
  expect((await download(image)).bytes.equals(bytes)).toBe(true);
  expect((await download(paper)).bytes.equals(PDF)).toBe(true);
  expect((await owner.get(`/api/ideas/files/${image}/preview`)).status).toBe(200);
});
