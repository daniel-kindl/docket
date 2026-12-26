// The owner deletes one tag or one note of an item of the Dump (R-006, R-016, R-050, R-068,
// AC-006).
import Database from 'better-sqlite3';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Agent, Docket, type Answer, type Owner } from '../support/docket.ts';
import { ok } from '../support/titles.ts';

interface Page {
  state: string;
  version: number;
  text: string;
  links: unknown[];
  files: unknown[];
  tags: { tag: string }[];
  notes: { number: number; text: string }[];
  tasks: unknown[];
  projects: unknown[];
  ideas: unknown[];
  versions: unknown[];
}

const START = '2027-01-04T09:00:00.000Z';
const TAG = 'Zylofontag';
const NOTE = 'Kvedlofonnote';

let docket: Docket;
let owner: Owner;
let claude: Agent;

beforeEach(async () => {
  docket = await Docket.start();
  owner = await docket.login();
  claude = await Agent.connect(docket, (await owner.key('Claude')).key);
  await owner.project('Harbor', 'HARB');
});

afterEach(async () => {
  await docket.stop();
});

const add = async (content: string): Promise<number> =>
  (await ok<{ number: number }>(owner.post('/api/ideas', { content }))).number;
const page = async (number: number): Promise<Page> => ok<Page>(owner.get(`/api/ideas/${number}`));

async function use(name: string, input: Record<string, unknown>): Promise<object> {
  const result = await claude.use(name, input);
  expect(result.ok, JSON.stringify(result.data)).toBe(true);
  return result.data;
}

const annotate = async (input: Record<string, unknown>): Promise<object> =>
  use('annotate_idea', input);

const removeTag = async (idea: number, tag: string): Promise<Answer> =>
  owner.send('DELETE', `/api/ideas/${idea}/tags?tag=${encodeURIComponent(tag)}`);
const removeNote = async (note: number): Promise<Answer> =>
  owner.send('DELETE', `/api/ideas/notes/${note}`);

async function noteNumber(idea: number, text: string): Promise<number> {
  const found = (await page(idea)).notes.find((note) => note.text === text);
  expect(found?.number).toEqual(expect.any(Number));
  return found?.number ?? 0;
}

const tagsOf = async (idea: number): Promise<string[]> =>
  (await page(idea)).tags.map(({ tag }) => tag);

function rows(sql: string): unknown[] {
  const db = new Database(join(docket.data, 'docket.db'), { readonly: true });
  const found = db.prepare(sql).all();
  db.close();
  return found;
}

const deletions = (): unknown[] =>
  rows('SELECT kind, actor, at, project, task FROM deletions ORDER BY row');
const entry = (kind: string): object => ({
  kind,
  actor: 'owner',
  at: START,
  project: null,
  task: null,
});

const stored = (word: string): boolean =>
  docket.storedBytes().toLowerCase().includes(Buffer.from(word.toLowerCase()).toString('latin1'));

const found = async (query: string): Promise<number[]> =>
  (await ok<{ ideas: { number: number }[] }>(owner.get(`/api/find?query=${query}`))).ideas.map(
    ({ number }) => number,
  );

const logged = (): Record<string, unknown>[] =>
  docket.log
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line) as Record<string, unknown>);

/** An item with two tags, two notes and each kind of relation. */
async function prepare(): Promise<number> {
  const number = await add('A bell for the pier\nhttps://example.com/bells');
  const other = await add('Foghorn');
  const task = await owner.task('HARB', 'Order a bell');
  await annotate({
    idea: number,
    tags: [TAG, 'kept'],
    note: NOTE,
    tasks: [task],
    projects: ['HARB'],
    ideas: [other],
  });
  await annotate({ idea: number, note: 'A note that stays' });
  return number;
}

describe('AC-006: the owner deletes one tag or one note', () => {
  it('removes it from the page, the agents, the search and the files, and leaves an entry', async () => {
    const number = await prepare();
    for (const word of [TAG, NOTE]) {
      expect(await found(word), word).toEqual([number]);
      expect(stored(word), word).toBe(true);
    }
    const before = await page(number);
    const note = await noteNumber(number, NOTE);

    expect((await removeTag(number, TAG)).status).toBe(200);
    expect((await removeNote(note)).status).toBe(200);

    const after = await page(number);
    expect(after).toEqual({
      ...before,
      tags: before.tags.filter(({ tag }) => tag !== TAG),
      notes: before.notes.filter(({ text }) => text !== NOTE),
    });
    const read = JSON.stringify(await use('get_idea', { idea: number }));
    for (const word of [TAG, NOTE]) {
      expect(read).not.toContain(word);
      expect(await found(word), word).toEqual([]);
      expect(JSON.stringify(await use('find', { query: word }))).not.toContain(word);
      expect(stored(word), word).toBe(false);
      expect(docket.log).not.toContain(word);
    }
    expect(await found('kept')).toEqual([number]);
    expect(await found('stays')).toEqual([number]);
    expect(deletions()).toEqual([entry('idea_tag'), entry('idea_note')]);
    expect(rows('PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }]);
    const log = { actor: 'owner', id: String(number), result: 'ok' };
    await expect
      .poll(logged, { timeout: 2_000 })
      .toContainEqual(expect.objectContaining({ ...log, action: 'delete_idea_tag' }));
    expect(logged()).toContainEqual(
      expect.objectContaining({ ...log, action: 'delete_idea_note', item: `note-${note}` }),
    );
  });

  it('does not return it for a repeated call, and an agent can add it again', async () => {
    const number = await add('One');
    const input = { idea: number, tags: [TAG], note: NOTE, request_id: 'a-1' };
    const first = await annotate(input);
    expect((await removeTag(number, TAG)).status).toBe(200);
    expect((await removeNote(await noteNumber(number, NOTE))).status).toBe(200);
    const repeated = await annotate(input);
    expect(repeated).toEqual(first);
    expect(await page(number)).toMatchObject({ tags: [], notes: [] });
    expect(stored(TAG)).toBe(false);
    expect(stored(NOTE)).toBe(false);

    await annotate({ idea: number, tags: [TAG], note: NOTE });
    expect(await tagsOf(number)).toEqual([TAG]);
    expect((await page(number)).notes).toMatchObject([{ text: NOTE }]);
    expect(await found(NOTE)).toEqual([number]);
  });

  it('takes a tag with signs of an address and capital letters', async () => {
    const number = await add('One');
    const tags = ['a/b', '..', '50% #1', 'x?y&z=1', 'Žlutý kůň', '+'];
    await annotate({ idea: number, tags: [...tags, 'kept'] });
    for (const tag of tags) {
      expect((await removeTag(number, tag.toUpperCase())).status, tag).toBe(200);
    }
    expect(await tagsOf(number)).toEqual(['kept']);
  });

  it('deletes the tag of one item only', async () => {
    const first = await add('One');
    const second = await add('Two');
    await annotate({ idea: first, tags: ['shared'] });
    await annotate({ idea: second, tags: ['shared'] });
    expect((await removeTag(first, 'shared')).status).toBe(200);
    expect(await tagsOf(first)).toEqual([]);
    expect(await tagsOf(second)).toEqual(['shared']);
  });

  it('refuses what is not there, and leaves no entry', async () => {
    const number = await add('One');
    await annotate({ idea: number, tags: ['kept'], note: 'Kept' });
    for (const [answer, message] of [
      [await removeTag(number, TAG), `Item ${number} has no such tag.`],
      [await removeTag(99, 'kept'), 'There is no item 99.'],
      [await removeNote(99), 'There is no note 99.'],
    ] as const) {
      expect(answer.status).toBe(404);
      expect(answer.json()).toMatchObject({ error: { code: 'not_found', message } });
    }
    expect((await owner.send('DELETE', `/api/ideas/${number}/tags`)).status).toBe(400);
    expect(deletions()).toEqual([]);
    expect(await page(number)).toMatchObject({ tags: [{ tag: 'kept' }], notes: [{}] });
    expect(docket.log).not.toContain(TAG);
  });

  it('deletes once when two pages ask at the same moment', async () => {
    const number = await add('One');
    await annotate({ idea: number, tags: [TAG], note: NOTE });
    const note = await noteNumber(number, NOTE);
    for (const remove of [async () => removeTag(number, TAG), async () => removeNote(note)]) {
      const answers = await Promise.all([remove(), remove()]);
      expect(answers.map(({ status }) => status).sort()).toEqual([200, 404]);
    }
    expect(deletions()).toEqual([entry('idea_tag'), entry('idea_note')]);
  });

  it('says so when another program still reads the old text, and removes it later', async () => {
    const number = await add('One');
    await annotate({ idea: number, note: NOTE });
    const note = await noteNumber(number, NOTE);
    const release = docket.holdDatabase();
    const answer = await removeNote(note);
    expect(answer.status).toBe(409);
    expect(answer.json()).toMatchObject({ error: { code: 'conflict' } });
    expect((await page(number)).notes).toEqual([]);
    release();
    await expect.poll(() => stored(NOTE), { timeout: 10_000 }).toBe(false);
  }, 20_000);

  it('tells the open pages', async () => {
    const number = await add('One');
    await annotate({ idea: number, tags: [TAG], note: NOTE });
    const note = await noteNumber(number, NOTE);
    const updates = await owner.live();
    for (const remove of [async () => removeTag(number, TAG), async () => removeNote(note)]) {
      const before = updates.text().length;
      await remove();
      await expect.poll(() => updates.text().length, { timeout: 2_000 }).toBeGreaterThan(before);
    }
    updates.close();
  });

  it('is not a tool of the agents, also not with their key on the web', async () => {
    const names = (await claude.tools()).map(({ name }) => name);
    expect(names.filter((name) => /delete|remove/.test(name))).toEqual([]);
    const number = await add('One');
    await annotate({ idea: number, tags: ['kept'], note: 'Kept' });
    const key = (await owner.key('Other')).key;
    const headers = { origin: docket.origin, authorization: `Bearer ${key}` };
    for (const path of [`/api/ideas/${number}/tags?tag=kept`, '/api/ideas/notes/1']) {
      const answer = await docket.call(path, { method: 'DELETE', body: {}, headers });
      expect(answer.status, path).toBe(401);
    }
    expect(await page(number)).toMatchObject({ tags: [{}], notes: [{}] });
  });
});
