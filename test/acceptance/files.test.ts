// Slice 6: images on a task, with one-time addresses for agents.
import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readdirSync, rmdirSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { setTimeout } from 'node:timers/promises';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Agent, Docket, type Answer, type Owner } from '../support/docket.ts';
import { interlaced, picture, pictureOf, sizeOf, turned } from '../support/pictures.ts';
import { approve, code, submit } from '../support/steps.ts';

let docket: Docket;
let owner: Owner;
let claude: Agent;
let codex: Agent;
let claudeKey: number;
let task: string;

const LIMIT = 25_000_000;

beforeEach(async () => {
  docket = await Docket.start();
  owner = await docket.login();
  const created = await owner.key('Claude');
  claudeKey = created.number;
  claude = await Agent.connect(docket, created.key);
  codex = await Agent.connect(docket, (await owner.key('Codex')).key);
  await owner.project('Harbor', 'HARB');
  task = await owner.task('HARB', 'A task');
});

afterEach(async () => {
  await docket.stop();
});

/** The stored files of all images. */
function files(): string[] {
  const folder = join(docket.folder, 'data', 'files');
  return existsSync(folder) ? readdirSync(folder) : [];
}

async function read(id = task): Promise<Record<string, unknown>> {
  return (await owner.get(`/api/tasks/${id}`)).json() as Record<string, unknown>;
}

async function prepare(size: number, more: Record<string, unknown> = {}): Promise<string> {
  const prepared = await claude.use('prepare_upload', { task, name: 'view.png', size, ...more });
  expect(code(prepared)).toBe('ok');
  return prepared.data.address;
}

async function upload(bytes: Buffer, more: Record<string, unknown> = {}): Promise<number> {
  const answer = await docket.bytes('PUT', await prepare(bytes.length, more), bytes);
  expect(answer.status).toBe(201);
  return (answer.json() as { file: number }).file;
}

function refusal(answer: Answer): string {
  return (answer.json() as { error: { code: string } }).error.code;
}

describe('AC-055: an agent', () => {
  it('uploads and downloads an image with an address alone', async () => {
    const { claim_id: claim } = (await claude.use('start_task', { task })).data;
    const bytes = await picture(300, 200);
    const input = { task, name: 'view.png', size: bytes.length, claim_id: claim };
    const prepared = await claude.use('prepare_upload', input);
    expect(prepared.data.address.startsWith(`${docket.origin}/`)).toBe(true);
    expect(prepared.data.next).toContain('PUT');
    expect(await read()).toMatchObject({ images: [] });
    const sent = await docket.bytes('PUT', prepared.data.address, bytes);
    expect(sent.status).toBe(201);
    const { file } = sent.json() as { file: number };
    const by = { kind: 'agent', name: 'Claude', claim: 1 };
    const facts = { file, type: 'image/png', size: bytes.length, width: 300, height: 200 };
    expect((await codex.use('get_task', { task })).data.images).toEqual([
      {
        ...facts,
        preview: true,
        by,
        at: '2027-01-04T09:00:00.000Z',
        untrusted: { name: 'view.png' },
      },
    ]);
    expect(await read()).toMatchObject({
      images: [{ ...facts, name: 'view.png', by }],
      activity: [{ by, text: 'Added an image' }, {}, {}],
    });

    const got = await codex.use('get_file', { file });
    expect(got.data).toMatchObject({ ...facts, task, untrusted: { name: 'view.png' } });
    const original = await docket.bytes('GET', got.data.address);
    expect(original.status).toBe(200);
    expect(original.bytes.equals(bytes)).toBe(true);
    expect(original.headers).toMatchObject({
      'content-type': 'image/png',
      'x-content-type-options': 'nosniff',
    });
    expect(original.headers['content-disposition']).toContain('attachment');
    expect((await docket.bytes('GET', got.data.address)).status).toBe(404);
  });

  it('needs its key for the tools, and the address is no key', async () => {
    const address = await prepare(10);
    const token = address.split('/').at(-1) ?? '';
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    expect((await docket.call('/mcp', { method: 'POST', body: {}, headers })).status).toBe(401);
  });
});

describe('AC-015 in part: get_file', () => {
  it('returns a small image and the address of the original', async () => {
    const bytes = await picture(3_000, 1_500, 'jpeg');
    const got = await codex.use('get_file', { file: await upload(bytes) });
    expect(got.pictures).toHaveLength(1);
    const [small] = got.pictures;
    expect(await sizeOf(small?.bytes ?? Buffer.alloc(0))).toEqual({ width: 1_568, height: 784 });
    expect((await docket.bytes('GET', got.data.address)).bytes.equals(bytes)).toBe(true);
    expect(JSON.stringify(got.data).length).toBeLessThan(2_000);
  });

  it('does not make a small image larger, and names an unknown file', async () => {
    const got = await codex.use('get_file', { file: await upload(await picture(40, 30, 'webp')) });
    expect(await sizeOf(got.pictures[0]?.bytes ?? Buffer.alloc(0))).toEqual({
      width: 40,
      height: 30,
    });
    expect(code(await codex.use('get_file', { file: 999 }))).toBe('not_found');
  });

  it.each(['png', 'jpeg', 'gif', 'webp'] as const)('knows %s by its content', async (format) => {
    const file = await upload(await picture(20, 10, format), { name: 'no-ending' });
    expect((await codex.use('get_file', { file })).data).toMatchObject({
      type: `image/${format}`,
      width: 20,
      height: 10,
    });
  });
});

describe('AC-058 in part: a one-time address', () => {
  it('works once, also for two uses at the same moment', async () => {
    const bytes = await picture(300, 200);
    const address = await prepare(bytes.length);
    const both = await Promise.all([1, 2].map(async () => docket.bytes('PUT', address, bytes)));
    expect(both.map(({ status }) => status).sort()).toEqual([201, 404]);
    expect((await docket.bytes('PUT', address, bytes)).status).toBe(404);
    const { file } = (await codex.use('get_task', { task })).data.images[0] ?? { file: 0 };
    const { address: download } = (await codex.use('get_file', { file })).data;
    const reads = await Promise.all([1, 2].map(async () => docket.bytes('GET', download)));
    expect(reads.map(({ status }) => status).sort()).toEqual([200, 404]);
    expect(await read()).toMatchObject({ images: [{ file }] });
  });

  it('works for ten minutes', async () => {
    const bytes = await picture(10, 10);
    const inTime = await prepare(bytes.length);
    const late = await prepare(bytes.length);
    docket.advance(9);
    const sent = await docket.bytes('PUT', inTime, bytes);
    expect(sent.status).toBe(201);
    const { file } = sent.json() as { file: number };
    docket.advance(1);
    expect((await docket.bytes('PUT', late, bytes)).status).toBe(404);
    const { address } = (await codex.use('get_file', { file })).data;
    docket.advance(10);
    expect((await docket.bytes('GET', address)).status).toBe(404);
  });

  it('ends when its key is revoked', async () => {
    const bytes = await picture(10, 10);
    const file = await upload(bytes);
    const put = await prepare(bytes.length);
    const { address: get } = (await claude.use('get_file', { file })).data;
    await owner.post(`/api/keys/${claudeKey}/revoke`);
    expect((await docket.bytes('PUT', put, bytes)).status).toBe(404);
    expect((await docket.bytes('GET', get)).status).toBe(404);
    expect(await read()).toMatchObject({ images: [{ file }] });
  });

  it('refuses another method, which does not use it up', async () => {
    const bytes = await picture(10, 10);
    const put = await prepare(bytes.length);
    for (const method of ['GET', 'HEAD', 'POST', 'DELETE']) {
      expect((await docket.bytes(method, put)).status, method).toBe(405);
    }
    const sent = await docket.bytes('PUT', put, bytes);
    expect(sent.status).toBe(201);
    const { file } = sent.json() as { file: number };
    const { address: get } = (await claude.use('get_file', { file })).data;
    for (const method of ['PUT', 'HEAD', 'POST', 'DELETE']) {
      expect((await docket.bytes(method, get)).status, method).toBe(405);
    }
    expect((await docket.bytes('GET', get)).status).toBe(200);
    expect(await read()).toMatchObject({ images: [{ file }] });
  });

  it('answers only under an address of Docket', async () => {
    const address = new URL(await prepare(10));
    address.host = 'evil.example';
    expect((await docket.bytes('PUT', address.href, Buffer.alloc(10))).status).toBe(421);
  });

  it('refuses a larger file, another type and a broken image, and stores nothing', async () => {
    const png = await picture(300, 200);
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>');
    const refused: [string, Buffer, number, string, number][] = [
      ['larger', png, png.length - 1, 'too_large', 413],
      ['svg', svg, svg.length, 'wrong_type', 415],
      ['html', Buffer.from('<script>1</script>'), 100, 'wrong_type', 415],
      ['pdf', Buffer.from('%PDF-1.7\n'), 100, 'wrong_type', 415],
      ['start of a png', png.subarray(0, 20), 100, 'wrong_type', 415],
      ['half of a png', png.subarray(0, png.length / 2), png.length, 'wrong_type', 415],
      ['empty', Buffer.alloc(0), 100, 'wrong_type', 415],
    ];
    for (const [name, bytes, size, expected, status] of refused) {
      const address = await prepare(size);
      const answer = await docket.bytes('PUT', address, bytes);
      expect([name, refusal(answer), answer.status]).toEqual([name, expected, status]);
      expect((await docket.bytes('PUT', address, png)).status, name).toBe(404);
    }
    expect(files()).toEqual([]);
    expect(await read()).toMatchObject({ images: [], activity: [{}] });
    expect(docket.log).toMatch(/"action":"upload","id":"HARB-1","result":"too_large"/);
  });

  it('gets an answer after a slow upload when the server cannot create the file', async () => {
    const folder = join(docket.folder, 'data', 'files');
    const { host, pathname } = new URL(await prepare(1_000));
    // Like many clients, this one reads the answer when it has sent everything.
    const client = connect(docket.port, '127.0.0.1');
    // `text` then says that the connection is closed.
    client.on('error', () => undefined);
    chmodSync(folder, 0o500);
    try {
      client.write(
        `PUT ${pathname} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\nContent-Length: 1000\r\n\r\n`,
      );
      for (let part = 0; part < 10; part++) {
        client.write(Buffer.alloc(100, 1));
        await setTimeout(150);
      }
      expect((await text(client)).split('\r\n')[0]).toBe('HTTP/1.1 500 Internal Server Error');
    } finally {
      client.destroy();
      chmodSync(folder, 0o700);
    }
    expect(files()).toEqual([]);
    expect(await upload(await picture(10, 10))).toBeGreaterThan(0);
  });

  it('says in the log why there is no file, also when the client goes away', async () => {
    const folder = join(docket.folder, 'data', 'files');
    const { host, pathname } = new URL(await prepare(1_000));
    const client = connect(docket.port, '127.0.0.1');
    // The server cannot remove anything there either.
    chmodSync(folder, 0o000);
    try {
      client.write(`PUT ${pathname} HTTP/1.1\r\nHost: ${host}\r\nContent-Length: 1000\r\n\r\n1`);
      await setTimeout(300);
      client.destroy();
      await expect.poll(() => docket.log).toMatch(/"action":"error at [^"]*\bopen\b/);
    } finally {
      client.destroy();
      chmodSync(folder, 0o700);
    }
  });

  it('refuses an upload for a deleted task', async () => {
    const bytes = await picture(10, 10);
    const address = await prepare(bytes.length);
    await owner.send('DELETE', `/api/tasks/${task}`);
    expect((await docket.bytes('PUT', address, bytes)).status).toBe(404);
    expect(files()).toEqual([]);
  });

  it('is in no other answer, and neither in the log nor in the database', async () => {
    const bytes = await picture(10, 10);
    const put = await prepare(bytes.length);
    const token = put.split('/').at(-1) ?? '';
    expect(token.length).toBeGreaterThan(30);
    expect(docket.storedBytes()).not.toContain(token);
    const answer = await docket.bytes('PUT', put, bytes);
    await docket.bytes('PUT', put, bytes);
    const seen = [answer.text, (await codex.use('get_task', { task })).data, await read()];
    expect(JSON.stringify(seen)).not.toContain(token);
    expect(docket.log).not.toContain(token);
  });
});

describe('prepare_upload', () => {
  it('takes up to 25 MB, and names the limit', async () => {
    for (const size of [0, -1, 1.5, LIMIT + 1]) {
      const refused = await claude.use('prepare_upload', { task, name: 'a.png', size });
      expect(code(refused)).toBe('invalid_input');
    }
    const refused = await claude.use('prepare_upload', { task, name: 'a.png', size: LIMIT + 1 });
    expect(refused.data.error.message).toMatch(/25.?000.?000/);
    const bytes = await pictureOf(LIMIT);
    const { address } = (await codex.use('get_file', { file: await upload(bytes) })).data;
    expect((await docket.bytes('GET', address)).bytes.equals(bytes)).toBe(true);
  });

  it('AC-016: refuses a request_id, as do next_task and start_task', async () => {
    const input = { task, name: 'a.png', size: 1, request_id: 'r' };
    expect(code(await claude.use('prepare_upload', input))).toBe('invalid_input');
    expect(code(await claude.use('next_task', { request_id: 'r' }))).toBe('invalid_input');
    expect(code(await claude.use('start_task', { task, request_id: 'r' }))).toBe('invalid_input');
  });

  it('AC-021: keeps the claim of its own task alive', async () => {
    const other = await owner.task('HARB', 'Other');
    const { claim_id: claim } = (await claude.use('start_task', { task })).data;
    docket.advance(100);
    const input = { name: 'a.png', size: 1, claim_id: claim };
    expect(code(await claude.use('prepare_upload', { ...input, task: other }))).toBe('claim_ended');
    expect(code(await claude.use('prepare_upload', { ...input, task }))).toBe('ok');
    docket.advance(100);
    expect(await read()).toMatchObject({ stale: false });
    docket.advance(20);
    expect(await read()).toMatchObject({ stale: true });
  });

  it('AC-064 in part: works for a finished task', async () => {
    await owner.post(`/api/tasks/${task}/state`, { to: 'done' });
    await upload(await picture(10, 10));
    expect(await read()).toMatchObject({ category: 'completed', images: [{}] });
    expect(code(await claude.use('prepare_upload', { task: 'HARB-9', name: 'a', size: 1 }))).toBe(
      'not_found',
    );
  });
});

it('AC-047 in part: a small file with too many pixels has no preview', async () => {
  const bytes = await picture(8_000, 7_000);
  expect(bytes.length).toBeLessThan(1_000_000);
  const file = await upload(bytes);
  const got = await codex.use('get_file', { file });
  expect(got.data).toMatchObject({ preview: false, width: 8_000, height: 7_000 });
  expect(got.pictures).toEqual([]);
  expect((await docket.bytes('GET', got.data.address)).bytes.equals(bytes)).toBe(true);
  expect(await read()).toMatchObject({ images: [{ preview: false }] });
  expect((await owner.get(`/api/files/${file}/preview`)).status).toBe(404);
  expect((await owner.bytes(`/api/files/${file}`)).bytes.equals(bytes)).toBe(true);
});

describe('AC-025: finish_task with a UI change', () => {
  const handover = { summary: 'S', how_to_check: 'H', ui_change: true };

  it('needs an image', async () => {
    const { claim_id: claim } = (await claude.use('start_task', { task })).data;
    await submit(claude, claim);
    await approve(codex, task);
    const refused = await claude.use('finish_task', { claim_id: claim, ...handover });
    expect(code(refused)).toBe('not_ready_to_finish');
    expect(refused.data.error.next).toContain('prepare_upload');
    await upload(await picture(10, 10), { claim_id: claim });
    expect(code(await claude.use('finish_task', { claim_id: claim, ...handover }))).toBe('ok');
    expect((await owner.get('/api/home')).json()).toMatchObject({
      done: [{ id: task, images: [{ type: 'image/png' }] }],
    });
  });

  it('names all three missing conditions', async () => {
    const edit = { version: 1, changes: { checklist: [{ text: 'One' }] } };
    await owner.send('PATCH', `/api/tasks/${task}`, edit);
    const { claim_id: claim } = (await claude.use('start_task', { task })).data;
    await submit(claude, claim);
    const refused = await claude.use('finish_task', { claim_id: claim, ...handover });
    expect(code(refused)).toBe('not_ready_to_finish');
    for (const word of ['approval', 'checklist', 'image']) {
      expect(refused.data.error.message).toContain(word);
    }
  });
});

describe('the owner', () => {
  it('adds an image and sees it with a session only', async () => {
    const bytes = await picture(2_000, 1_000);
    const added = await owner.upload(task, 'Depth of the basin.png', bytes);
    expect(added.status).toBe(201);
    const { file } = added.json() as { file: number };
    expect(await read()).toMatchObject({
      images: [{ file, name: 'Depth of the basin.png', by: { kind: 'owner' }, preview: true }],
    });
    const original = await owner.bytes(`/api/files/${file}`);
    expect(original.bytes.equals(bytes)).toBe(true);
    expect(original.headers['content-type']).toBe('image/png');
    const preview = await owner.bytes(`/api/files/${file}/preview`);
    expect(await sizeOf(preview.bytes)).toEqual({ width: 1_568, height: 784 });
    const without = await docket.call(`/api/files/${file}`);
    expect(without.status).toBe(401);
    expect(docket.log).toMatch(/"actor":"owner","action":"upload","id":"HARB-1","result":"ok"/);
    expect(docket.log).not.toContain('Depth');
  });

  it('gets an error for another type, a larger file, a wrong name and an unknown task', async () => {
    const png = await picture(10, 10);
    expect((await owner.upload(task, 'a.svg', Buffer.from('<svg/>'))).status).toBe(415);
    expect((await owner.upload(task, 'a.png', await pictureOf(LIMIT + 1))).status).toBe(413);
    expect((await owner.upload(task, '', png)).status).toBe(400);
    expect((await owner.upload(task, 'a\nb', png)).status).toBe(400);
    expect((await owner.upload('HARB-9', 'a.png', png)).status).toBe(404);
    expect(files()).toEqual([]);
  });

  it('AC-006 in part: deletes an image with its files', async () => {
    const marker = 'zzmarkerzz';
    const file = await upload(await picture(300, 200), { name: `${marker}.png` });
    const { address } = (await codex.use('get_file', { file })).data;
    expect(files().length).toBeGreaterThan(0);
    docket.advance(1);
    expect((await owner.send('DELETE', `/api/files/${file}`)).status).toBe(200);
    expect(files()).toEqual([]);
    expect(docket.storedBytes()).not.toContain(marker);
    expect(docket.log).not.toContain(marker);
    expect((await docket.bytes('GET', address)).status).toBe(404);
    expect(code(await codex.use('get_file', { file }))).toBe('not_found');
    expect((await owner.get(`/api/files/${file}`)).status).toBe(404);
    expect((await owner.send('DELETE', `/api/files/${file}`)).status).toBe(404);
    expect(await read()).toMatchObject({
      images: [],
      activity: [{ by: { kind: 'owner' }, text: 'Deleted an image' }, {}],
    });
    expect(docket.log).toMatch(/"action":"delete_image","id":"HARB-1","result":"ok"/);
  });

  it('AC-006 in part: deletes the images and the open addresses with the task', async () => {
    const marker = 'zzmarkerzz';
    await upload(await picture(300, 200), { name: `${marker}.png` });
    await prepare(100, { name: `${marker}-later.png` });
    expect((await owner.send('DELETE', `/api/tasks/${task}`)).status).toBe(200);
    expect(files()).toEqual([]);
    expect(docket.storedBytes()).not.toContain(marker);
  });
});

it('keeps the images over a restart, and an image does not change the version', async () => {
  const bytes = await picture(300, 200);
  const file = await upload(bytes);
  await docket.restart();
  expect((await owner.bytes(`/api/files/${file}`)).bytes.equals(bytes)).toBe(true);
  expect(await read()).toMatchObject({ version: 1, images: [{ file }] });
});

it('an interlaced image that needs too much memory has no preview', async () => {
  const bytes = await interlaced(7_000, 7_000);
  expect(await sizeOf(bytes)).toEqual({ width: 7_000, height: 7_000 });
  const file = await upload(bytes);
  const got = await codex.use('get_file', { file });
  expect(got.data).toMatchObject({ preview: false, width: 7_000 });
  expect(got.pictures).toEqual([]);
});

it('shows a photo the way it was taken', async () => {
  const file = await upload(await turned(300, 200));
  const got = await codex.use('get_file', { file });
  expect(got.data).toMatchObject({ width: 200, height: 300 });
  expect(await sizeOf(got.pictures[0]?.bytes ?? Buffer.alloc(0))).toEqual({
    width: 200,
    height: 300,
  });
});

it('R-060 in part: a start removes the files that a crash left behind', async () => {
  const bytes = await picture(300, 200);
  const file = await upload(bytes);
  const before = files();
  for (const name of [`new-${randomUUID()}`, '99', '99.webp', 'new-backup.png', 'notes.txt']) {
    writeFileSync(join(docket.folder, 'data', 'files', name), 'left');
  }
  await docket.restart();
  // Docket leaves alone what it did not write.
  expect(files().sort()).toEqual([...before, 'new-backup.png', 'notes.txt'].sort());
  expect((await owner.bytes(`/api/files/${file}`)).bytes.equals(bytes)).toBe(true);
});

it('R-068 in part: the log names the comment and the image', async () => {
  const file = await upload(await picture(10, 10));
  const { comment } = (await claude.use('comment', { task, text: 'x' })).data;
  expect(docket.log).toContain(`"result":"ok","item":"image-${file}"`);
  expect(docket.log).toContain(`"result":"ok","item":"comment-${comment}"`);
});

it.each(['png', 'jpeg', 'gif', 'webp'] as const)(
  'AC-058 in part: refuses a part of a large %s, which has no preview',
  async (format) => {
    const bytes = await picture(8_000, 7_000, format);
    for (const part of [64, Math.floor(bytes.length / 2), bytes.length - 1]) {
      const address = await prepare(bytes.length);
      const answer = await docket.bytes('PUT', address, bytes.subarray(0, part));
      expect([part, answer.status]).toEqual([part, 415]);
    }
    expect(files()).toEqual([]);
    const file = await upload(bytes);
    expect((await codex.use('get_file', { file })).data).toMatchObject({ preview: false });
  },
  30_000,
);

it('leaves nothing under a number that the next image gets', async () => {
  // A folder with the name of the next original makes the last step of the storage fail.
  const blocker = join(docket.folder, 'data', 'files', '1');
  mkdirSync(join(blocker, 'x'), { recursive: true });
  const bytes = await picture(300, 200);
  expect((await docket.bytes('PUT', await prepare(bytes.length), bytes)).status).toBe(500);
  expect(files()).toEqual(['1']);
  expect(await read()).toMatchObject({ images: [], activity: [{}] });
  rmdirSync(join(blocker, 'x'));
  rmdirSync(blocker);
  const file = await upload(await picture(8_000, 7_000));
  expect(file).toBe(1);
  expect((await codex.use('get_file', { file })).pictures).toEqual([]);
  expect((await owner.get(`/api/files/${file}/preview`)).status).toBe(404);
});

it.each(['png', 'gif', 'jpeg', 'webp'] as const)(
  'AC-058 in part: refuses a small %s without its end',
  async (format) => {
    const bytes = await picture(40, 40, format);
    const part = bytes.subarray(0, bytes.length - (format === 'png' ? 12 : 1));
    const answer = await docket.bytes('PUT', await prepare(bytes.length), part);
    expect(answer.status).toBe(415);
    expect(files()).toEqual([]);
  },
);

/** After each change, Docket looks for questions to send. This makes only that step fail. */
async function withoutQuestions(work: () => Promise<void>): Promise<void> {
  const db = new Database(join(docket.folder, 'data', 'docket.db'));
  db.exec('ALTER TABLE questions RENAME COLUMN notification TO hidden');
  await work();
  db.exec('ALTER TABLE questions RENAME COLUMN hidden TO notification');
  db.close();
}

it('keeps the files of a stored image when what follows fails', async () => {
  const bytes = await picture(300, 200);
  const address = await prepare(bytes.length);
  await withoutQuestions(async () => {
    expect((await docket.bytes('PUT', address, bytes)).status).toBe(500);
  });
  expect(await read()).toMatchObject({ images: [{ file: 1, preview: true }] });
  expect((await owner.bytes('/api/files/1')).bytes.equals(bytes)).toBe(true);
  expect((await owner.bytes('/api/files/1/preview')).status).toBe(200);
});

it('AC-006 in part: removes the files and the text when what follows a deletion fails', async () => {
  const marker = 'zzmarkerzz';
  const bytes = await picture(300, 200);
  const file = await upload(bytes, { name: `${marker}.png` });
  await withoutQuestions(async () => {
    await owner.send('DELETE', `/api/files/${file}`);
    expect(files()).toEqual([]);
    expect(docket.storedBytes()).not.toContain(marker);
  });
  await upload(bytes, { name: `${marker}.png` });
  await owner.post(`/api/tasks/${task}/comments`, { text: marker });
  await withoutQuestions(async () => {
    await owner.send('DELETE', `/api/tasks/${task}`);
    expect(files()).toEqual([]);
    expect(docket.storedBytes()).not.toContain(marker);
  });
});

it('R-047: an image without a preview is a download for the owner too', async () => {
  const small = await upload(await picture(300, 200));
  const large = await upload(await picture(8_000, 7_000));
  const shown = async (file: number): Promise<unknown> =>
    (await owner.bytes(`/api/files/${file}`)).headers['content-disposition'];
  expect(await shown(small)).toMatch(/^inline/);
  expect(await shown(large)).toMatch(/^attachment/);
});
