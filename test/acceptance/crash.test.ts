import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, expect, it } from 'vitest';
import { Agent, Docket } from '../support/docket.ts';

let docket: Docket | undefined;

afterEach(async () => {
  await docket?.stop();
  docket = undefined;
});

function look<Result>(data: string, read: (db: Database.Database) => Result): Result {
  const db = new Database(join(data, 'docket.db'));
  try {
    return read(db);
  } finally {
    db.close();
  }
}

it('AC-060: keeps each confirmed write when it is killed during 100 parallel ones', async () => {
  docket = await Docket.start();
  const owner = await docket.login();
  await owner.project('Harbor', 'HARB');
  const agent = await Agent.connect(docket, (await owner.key('Claude')).key);
  const confirmed: string[] = [];
  let enough = (): void => undefined;
  const some = new Promise<void>((resolve) => (enough = resolve));
  const writes = Array.from({ length: 100 }, async (_, index) => {
    const title = `Write ${index}`;
    // One half is from the owner and one from an agent.
    const isDone =
      index % 2 === 0
        ? (await owner.post('/api/tasks', { project: 'HARB', title })).status === 201
        : (await agent.use('create_tasks', { tasks: [{ project: 'HARB', title }] })).ok;
    if (isDone) {
      confirmed.push(title);
    }
    if (confirmed.length === 20) {
      enough();
    }
  });
  const settled = Promise.allSettled(writes);
  await some;
  await docket.crash();
  await settled;
  // Without this, the test would prove nothing about a crash in the middle.
  expect(confirmed.length).toBeLessThan(100);
  await docket.resume();
  const stored = look(docket.data, (db) => {
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
    return db.prepare<[], string>('SELECT title FROM tasks').pluck().all();
  });
  expect(stored).toEqual(expect.arrayContaining(confirmed));
  expect(new Set(stored).size).toBe(stored.length);
  await owner.task('HARB', 'After the crash');
});

it('AC-060: an update that fails leaves the old database as it was', async () => {
  docket = await Docket.start({ password: false });
  await docket.crash();
  const read = (db: Database.Database): unknown => ({
    version: db.pragma('user_version', { simple: true }),
    schema: db.prepare('SELECT name, sql FROM sqlite_schema ORDER BY name').all(),
    tasks: db.prepare('SELECT * FROM tasks').all(),
    claims: db.prepare('SELECT * FROM claims').all(),
    integrity: db.pragma('integrity_check', { simple: true }),
  });
  docket.loadDatabase('version-6.sql', 'CREATE TABLE time_entries (harbor TEXT);');
  const before = look(docket.data, read);
  expect(before).toMatchObject({ version: 6, integrity: 'ok' });
  const result = docket.command(['serve']);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('time_entries');
  expect(look(docket.data, read)).toEqual(before);
  look(docket.data, (db) => db.exec('DROP TABLE time_entries'));
  await docket.resume();
});
