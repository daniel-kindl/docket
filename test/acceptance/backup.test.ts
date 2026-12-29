import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, expect, it } from 'vitest';
import { Agent, Docket, type Owner } from '../support/docket.ts';
import { picture, pictureOf } from '../support/pictures.ts';

interface Backup {
  /** The time of the last good copy. */
  at: string | null;
  failed: boolean;
}

let dockets: Docket[] = [];
/** The folder of the copies. */
let folder: string;

afterEach(async () => {
  for (const docket of dockets) {
    await docket.stop();
  }
  dockets = [];
});

/** A server that makes copies at 03:00 in Prague. It starts at 10:00 there. */
async function open(env: Record<string, string> = {}): Promise<Docket> {
  const docket = await Docket.start({ env: { DOCKET_BACKUP_TIME: '03:00', ...env }, backup: true });
  dockets.push(docket);
  folder = docket.backup;
  return docket;
}

async function status(owner: Owner): Promise<Backup | null> {
  return ((await owner.get('/api/home')).json() as { backup: Backup | null }).backup;
}

async function hasProblem(owner: Owner): Promise<unknown> {
  return ((await owner.get('/api/home')).json() as { problems: unknown }).problems === 1;
}

async function copyAt(owner: Owner, at: string, timeout = 10_000): Promise<void> {
  await expect.poll(async () => status(owner), { timeout }).toEqual({ at, failed: false });
}

function onlyCopy(): string {
  const names = readdirSync(folder);
  expect(names).toHaveLength(1);
  return join(folder, names[0] ?? '');
}

const FIRST = '2027-01-04T09:00:00.000Z';

it('AC-061: makes the first copy at the start and the next ones at the configured time', async () => {
  const docket = await open();
  const owner = await docket.login();
  await copyAt(owner, FIRST);
  const first = onlyCopy();
  // 02:59 in Prague
  docket.advance(16 * 60 + 59);
  await new Promise((resolve) => setTimeout(resolve, 2_500));
  expect(onlyCopy()).toBe(first);
  docket.advance(1);
  await copyAt(owner, '2027-01-05T02:00:00.000Z');
  expect(onlyCopy()).not.toBe(first);
  expect(docket.log).toContain('"action":"backup"');
});

it('AC-061: makes a missed copy at the next start, and no other one', async () => {
  const docket = await open();
  const owner = await docket.login();
  await copyAt(owner, FIRST);
  const first = onlyCopy();
  await docket.restart();
  await new Promise((resolve) => setTimeout(resolve, 2_500));
  expect(onlyCopy()).toBe(first);
  expect(await status(owner)).toEqual({ at: FIRST, failed: false });
  await docket.crash();
  docket.advance(3 * 24 * 60);
  await docket.resume();
  await copyAt(owner, '2027-01-07T09:00:00.000Z');
});

it('AC-061: makes a copy in the night in which its time does not exist', async () => {
  const docket = await open({ DOCKET_BACKUP_TIME: '02:30' });
  await copyAt(await docket.login(), FIRST);
  // Saturday, 27 March 2027, 12:00 UTC. In the next night, 02:00 to 03:00 is missing.
  docket.advance((Date.parse('2027-03-27T12:00:00Z') - Date.parse(FIRST)) / 60_000);
  const owner = await docket.login();

  await copyAt(owner, '2027-03-27T12:00:00.000Z');
  docket.advance(13 * 60 + 29);
  await new Promise((resolve) => setTimeout(resolve, 2_500));
  expect((await status(owner))?.at).toBe('2027-03-27T12:00:00.000Z');
  docket.advance(1);
  await copyAt(owner, '2027-03-28T01:30:00.000Z');
});

it(
  'AC-061: a copy made during writes restores to a working Docket',
  { timeout: 120_000 },
  async () => {
    const docket = await open();
    const owner = await docket.login();
    await copyAt(owner, FIRST);
    await owner.project('Harbor', 'HARB');
    const agent = await Agent.connect(docket, (await owner.key('Claude')).key);
    const id = await owner.task('HARB', 'Show tide times', 'With a picture');
    const bytes = await pictureOf(1_000_000);
    const upload = async (name: string): Promise<number> =>
      ((await owner.upload(id, name, bytes)).json() as { file: number }).file;
    const early: number[] = [];
    for (let index = 0; index < 30; index++) {
      early.push(await upload(`early-${index}.png`));
    }
    const before = (await owner.get(`/api/tasks/${id}`)).json() as { activity: unknown[] };

    // Writes and deletions go on until the copy is complete.
    let isOver = false;
    const write = async (): Promise<void> => {
      for (let index = 0; !isOver; index++) {
        await agent.use('create_tasks', { tasks: [{ project: 'HARB', title: `Busy ${index}` }] });
      }
    };
    const replace = async (files: number[]): Promise<void> => {
      for (let index = 0; !isOver; index++) {
        files.push(await upload(`busy-${index}.png`));
        await owner.send('DELETE', `/api/files/${files.shift() ?? 0}`);
      }
    };
    const writing = Promise.all([
      write(),
      ...[5, 10, 15, 20, 25].map(async (from) => replace(early.slice(from, from + 5))),
    ]);
    docket.advance(17 * 60);
    // On the hard disk of a home server, this takes 20 seconds.
    await copyAt(owner, '2027-01-05T02:00:00.000Z', 60_000);
    isOver = true;
    await writing;
    // What was deleted during the copy is gone from the data folder after it.
    const live = ((await owner.get(`/api/tasks/${id}`)).json() as { images: { file: number }[] })
      .images;
    await expect
      .poll(
        () => readdirSync(join(docket.data, 'files')).filter((name) => /^\d+$/.test(name)).length,
      )
      .toBe(live.length);

    const copy = onlyCopy();
    const db = new Database(join(copy, 'docket.db'), { readonly: true });
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
    const rows = db.prepare<[], { number: number; size: number }>(
      'SELECT number, size FROM images',
    );
    const images = rows.all();
    const titles = db.prepare<[], string>('SELECT title FROM tasks').pluck().all();
    db.close();
    expect(images.length).toBeGreaterThanOrEqual(5);
    for (const { number, size } of images) {
      expect(readFileSync(join(copy, 'files', String(number)))).toHaveLength(size);
      expect(existsSync(join(copy, 'files', `${number}.webp`))).toBe(true);
    }
    // Each file belongs to an image, so nothing that was deleted stays.
    expect(readdirSync(join(copy, 'files'))).toHaveLength(images.length * 2);

    const restored = await Docket.start({ restore: copy, password: false, time: docket.now });
    dockets.push(restored);
    const session = await restored.login();
    const after = (await session.get(`/api/tasks/${id}`)).json() as {
      title: string;
      activity: unknown[];
      images: { file: number }[];
    };
    expect(after.title).toBe('Show tide times');
    expect(after.activity.length).toBeGreaterThanOrEqual(before.activity.length);
    expect(after.images).toHaveLength(images.length);
    const file = await session.bytes(`/api/files/${early[0] ?? 0}`);
    expect(file.bytes.equals(bytes)).toBe(true);
    const page = (await session.get('/api/projects/HARB')).text;
    for (const title of titles) {
      expect(page).toContain(title);
    }
    // The history goes on, with new numbers.
    expect(await session.task('HARB', 'After the restore')).toBe(`HARB-${titles.length + 1}`);
  },
);

it('AC-061: a failure keeps the old copy, is visible, and is tried again', async () => {
  const docket = await open();
  const owner = await docket.login();
  await copyAt(owner, FIRST);
  const away = `${folder}-away`;
  renameSync(folder, away);
  docket.advance(17 * 60);
  await expect
    .poll(async () => status(owner), { timeout: 10_000 })
    .toEqual({ at: FIRST, failed: true });
  expect(existsSync(folder)).toBe(false);
  expect(readdirSync(away)).toHaveLength(1);
  expect(docket.log).toContain('"action":"backup","result":"ENOENT"');
  renameSync(away, folder);
  // It does not try the whole time.
  await new Promise((resolve) => setTimeout(resolve, 2_500));
  expect((await status(owner))?.failed).toBe(true);
  expect(await hasProblem(owner)).toBe(true);
  docket.advance(60);
  await copyAt(owner, '2027-01-05T03:00:00.000Z');
  expect(await hasProblem(owner)).toBe(false);
  onlyCopy();
});

it('AC-061: a copy without the preview of a picture is not complete', async () => {
  const docket = await open();
  const owner = await docket.login();
  await copyAt(owner, FIRST);
  const first = onlyCopy();
  await owner.post('/api/ideas', { content: 'Harbor' });
  const path = `${docket.origin}/api/ideas/1/files?name=harbor.png`;
  const headers = { cookie: owner.cookie, origin: docket.origin };
  const { file } = (await docket.bytes('POST', path, await picture(20, 10), headers)).json() as {
    file: number;
  };
  const preview = join('idea-files', `${file}.webp`);
  const away = join(docket.data, 'away.webp');
  renameSync(join(docket.data, preview), away);
  docket.advance(17 * 60);
  await expect
    .poll(async () => status(owner), { timeout: 10_000 })
    .toEqual({ at: FIRST, failed: true });
  expect(onlyCopy()).toBe(first);
  renameSync(away, join(docket.data, preview));
  docket.advance(60);
  await copyAt(owner, '2027-01-05T03:00:00.000Z');
  expect(existsSync(join(onlyCopy(), preview))).toBe(true);
});

it('removes only its own old copies, and what a crash left', async () => {
  const docket = await open();
  const owner = await docket.login();
  await copyAt(owner, FIRST);
  const first = onlyCopy();
  mkdirSync(join(folder, 'photos'));
  writeFileSync(join(folder, 'docket-notes.txt'), 'Mine');
  await docket.crash();
  // A copy that did not get its last name is not complete.
  const half = join(folder, `docket-unfinished-${randomUUID()}`);
  mkdirSync(half);

  writeFileSync(join(half, 'docket.db'), 'half');
  await docket.resume();
  docket.advance(17 * 60);
  await copyAt(owner, '2027-01-05T02:00:00.000Z');
  const names = readdirSync(folder);
  expect(names).toHaveLength(3);
  expect(names).toEqual(expect.arrayContaining(['photos', 'docket-notes.txt']));
  expect(existsSync(first)).toBe(false);
});

it('AC-061: a copy keeps the files of items that the owner deletes during it', async () => {
  const docket = await open();
  const owner = await docket.login();
  await copyAt(owner, FIRST);
  const headers = { cookie: owner.cookie, origin: docket.origin };
  const bytes = Buffer.alloc(2_000_000, 'tide ');
  const add = async (idea: number): Promise<number> => {
    const path = `${docket.origin}/api/ideas/${idea}/files?name=tides.pdf`;
    const answer = await docket.bytes('POST', path, bytes, headers);
    expect(answer.status, answer.text).toBe(201);
    return (answer.json() as { file: number }).file;
  };
  const files: { idea: number; file: number }[] = [];
  for (let idea = 1; idea <= 3; idea++) {
    await owner.post('/api/ideas', { content: `Papers ${idea}` });
    for (let count = 0; count < 15; count++) {
      files.push({ idea, file: await add(idea) });
    }
  }

  // The newest file goes first, because the copy starts with the oldest one.
  let isOver = false;
  const replace = async (): Promise<void> => {
    while (!isOver) {
      const last = files.pop();
      if (last !== undefined) {
        await owner.send('DELETE', `/api/ideas/files/${last.file}`);
        files.unshift({ idea: last.idea, file: await add(last.idea) });
      }
    }
  };
  const replacing = Promise.all([replace(), replace(), replace()]);
  docket.advance(17 * 60);
  await copyAt(owner, '2027-01-05T02:00:00.000Z', 60_000);
  isOver = true;
  await replacing;

  const copy = onlyCopy();
  const db = new Database(join(copy, 'docket.db'), { readonly: true });
  const numbers = db.prepare<[], number>('SELECT number FROM idea_files').pluck().all();
  db.close();
  expect(numbers.length).toBeGreaterThan(30);
  expect(readdirSync(join(copy, 'idea-files')).sort()).toEqual(numbers.map(String).sort());
  for (const number of numbers) {
    expect(readFileSync(join(copy, 'idea-files', String(number))).equals(bytes)).toBe(true);
  }
  // What was deleted during the copy is gone from the data folder after it.
  await expect
    .poll(() => readdirSync(join(docket.data, 'idea-files')).sort())
    .toEqual(files.map(({ file }) => String(file)).sort());
}, 90_000);

it('stops during a copy without an error, and makes it at the next start', async () => {
  const docket = await open();
  const owner = await docket.login();
  await docket.restart();
  await copyAt(owner, FIRST);
  onlyCopy();
  expect(docket.log).not.toContain('"result":"failed"');
  expect(docket.log).not.toContain('rror');
});

it('says when copies are off, and refuses wrong settings', async () => {
  const docket = await Docket.start();
  dockets.push(docket);
  expect(await status(await docket.login())).toBeNull();
  for (const time of ['3:00', '24:00', '03:60', 'night']) {
    const result = docket.command(['serve'], '', {
      DOCKET_BACKUP: docket.folder,
      DOCKET_BACKUP_TIME: time,
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('DOCKET_BACKUP_TIME');
  }
  for (const wrong of [docket.data, join(docket.data, 'files')]) {
    const result = docket.command(['serve'], '', { DOCKET_BACKUP: wrong });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('DOCKET_BACKUP');
  }
});
