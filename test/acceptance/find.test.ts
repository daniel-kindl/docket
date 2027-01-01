// Slice 12, part A: `find`, search, filters, and `next_task` for a project or a label
// (R-001, R-006, R-011, R-015, R-034, R-043, R-067, AC-011, AC-043).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { Agent, Docket, type Owner, type ToolResult } from '../support/docket.ts';
import { expectSameRows } from '../support/upgrade.ts';
import { picture } from '../support/pictures.ts';
import { code } from '../support/steps.ts';

interface Row {
  id: string;
  title: string;
  state: string;
  cancelled: boolean;
  priority: string;
  due: string | null;
  holder: { kind: string; name?: string; claim?: number } | null;
  created_by: { kind: string; name?: string };
  blocked: boolean;
  stale: boolean;
  since: string;
}

interface Found {
  tasks: Row[];
  total: number;
  entries_left_out: number;
  cursor: string | null;
}

interface WebFound {
  tasks: Row[];
  total: number;
  opens: string | null;
}

interface Ask {
  query?: string;
  filter?: Record<string, unknown>;
}

let docket: Docket;
let owner: Owner;
let claude: Agent;
let codex: Agent;

async function open(options: Parameters<typeof Docket.start>[0] = {}): Promise<void> {
  docket = await Docket.start(options);
  owner = await docket.login();
  claude = await Agent.connect(docket, (await owner.key('Claude')).key);
  codex = await Agent.connect(docket, (await owner.key('Codex')).key);
}

afterEach(async () => {
  await docket.stop();
});

async function send(method: string, path: string, body: unknown = {}): Promise<void> {
  const { status, text } = await owner.send(method, path, body);
  expect(status, text).toBeLessThan(300);
}

async function found(agent: Agent, input: Record<string, unknown> = {}): Promise<Found> {
  const result = await agent.use('find', input);
  expect(result.ok, JSON.stringify(result.data)).toBe(true);
  return result.data as unknown as Found;
}

function webPath({ query, filter }: Ask, limit?: number): string {
  const search = new URLSearchParams({
    ...(query === undefined ? {} : { query }),
    ...(filter === undefined ? {} : { filter: JSON.stringify(filter) }),
    ...(limit === undefined ? {} : { limit: String(limit) }),
  });
  return `/api/find?${search.toString()}`;
}

async function webFound(ask: Ask, limit?: number): Promise<WebFound> {
  const { status, text, json } = await owner.get(webPath(ask, limit));
  expect(status, text).toBe(200);
  return json() as WebFound;
}

/** The IDs that MCP finds. The web API must find the same ones in the same order. */
async function ids(ask: Ask = {}): Promise<string[]> {
  const agent = await found(claude, { ...ask });
  const web = await webFound(ask);
  const list = agent.tasks.map((task) => task.id);
  expect(web.tasks.map((task) => task.id)).toEqual(list);
  expect([agent.total, web.total]).toEqual([list.length, list.length]);
  return list;
}

const by = async (filter: Record<string, unknown>): Promise<string[]> => ids({ filter });
const search = async (query: string): Promise<string[]> => ids({ query });

function error(result: ToolResult): [string, string] {
  expect(result.ok).toBe(false);
  return [result.data.error.code, result.data.error.message];
}

/** Moves the clock of the server to a later moment. */
function moveTo(moment: string): void {
  const minutes = (Date.parse(moment) - docket.now.getTime()) / 60_000;
  expect(minutes).toBeGreaterThanOrEqual(0);
  docket.advance(minutes);
}

/** How the index keeps a word, and how the database keeps it, as the bytes of a file show them. */
function folded(word: string): string {
  return word.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}
const asStored = (word: string): string => Buffer.from(word).toString('latin1');

describe('the words that find finds', () => {
  async function prepare(): Promise<void> {
    await open();
    await owner.project('Harbor', 'HARB');
    await owner.task('HARB', 'Kormidelník hlídá anchorage');
    await owner.task('HARB', 'Plain', 'Nové přístaviště pro lodě.');
    await owner.task('HARB', 'Third');
    await owner.task('HARB', 'Fourth', 'Kormidelník má volno.');
    await send('POST', '/api/tasks/HARB-3/comments', { text: 'Žaluzie jsou zavřené.' });
    await claude.use('comment', { task: 'HARB-4', text: 'Šroubovák je v dílně.' });
    const upload = await owner.upload('HARB-2', 'plachetnice-náčrt.png', await picture(10, 10));
    expect(upload.status, upload.text).toBe(201);
  }

  it.each([
    ['the title', 'Kormidelník', 'Kormi', 'kormidelnik', ['HARB-1', 'HARB-4']],
    ['the description', 'přístaviště', 'přísta', 'pristaviste', ['HARB-2']],
    ['a comment of the owner', 'Žaluzie', 'Žalu', 'zaluzie', ['HARB-3']],
    ['a comment of an agent', 'Šroubovák', 'Šrou', 'sroubovak', ['HARB-4']],
    ['a file name', 'plachetnice', 'plach', 'nacrt', ['HARB-2']],
    ['a word without diacritics', 'anchorage', 'ancho', 'ánchoráge', ['HARB-1']],
  ])('AC-043: finds a word of %s', async (_place, word, start, other, expected) => {
    await prepare();
    for (const query of [word, start, other, word.toUpperCase()]) {
      expect(await search(query), query).toEqual(expected);
    }
  });

  it('wants each word somewhere in the task, not in one place', async () => {
    await prepare();
    expect(await search('zaluzie third')).toEqual(['HARB-3']);
    expect(await search('  sroubovak   volno ')).toEqual(['HARB-4']);
    expect(await search('plachetnice lode')).toEqual(['HARB-2']);
    expect(await search('zaluzie volno')).toEqual([]);
    expect(await by({ text: 'sroubovak volno' })).toEqual(['HARB-4']);
    expect(await ids({ query: 'kormidelnik', filter: { text: 'volno' } })).toEqual(['HARB-4']);
  });

  it('reads no syntax of the query', async () => {
    await prepare();
    expect(await search('"Kormidelník" (volno)')).toEqual(['HARB-4']);
    expect(await search('kormidel*')).toEqual(['HARB-1', 'HARB-4']);
    expect(await search('kormidelnik "')).toEqual(['HARB-1', 'HARB-4']);
    expect(await search('korm"idel')).toEqual([]);
    for (const query of ['"', '*', '(', '-', '🙂', 'title:', 'NOT', 'a AND (', 'x\u0000y']) {
      expect(await search(query), query).toEqual([]);
    }
    expect(await search('title:kormidelník')).toEqual([]);
    expect(await search('kormidelnik NOT volno')).toEqual([]);
    expect(await search('^volno')).toEqual(['HARB-4']);
  });

  it('puts the task of an ID first, in any case, and says on the web that it opens', async () => {
    await prepare();
    await owner.task('HARB', 'Follows harb-2', 'After HARB-2.', { priority: 'urgent' });
    expect(await search('harb-2')).toEqual(['HARB-2', 'HARB-5']);
    expect((await webFound({ query: 'harb-2' })).opens).toBe('HARB-2');
    expect((await webFound({ query: ' HARB-3 ' })).opens).toBe('HARB-3');
    expect(await search('HARB-3')).toEqual(['HARB-3']);
    expect((await webFound({ query: 'kormidelnik' })).opens).toBeNull();
    expect((await webFound({ query: 'HARB-99' })).opens).toBeNull();
    expect((await webFound({})).opens).toBeNull();
    expect(await search('HARB-99')).toEqual([]);
    // The filter holds also for the task that the query names.
    expect(await ids({ query: 'harb-2', filter: { priorities: ['urgent'] } })).toEqual(['HARB-5']);
    const filtered = { query: 'harb-2', filter: { priorities: ['urgent'] } };
    expect((await webFound(filtered)).opens).toBeNull();
  });

  it('keeps step with an edit of the title and the description', async () => {
    await prepare();
    expect(await search('pristaviste')).toEqual(['HARB-2']);
    const changes = { title: 'Lighthouse', description: 'Beacon.' };
    await claude.use('update_task', { task: 'HARB-2', version: 1, changes });
    expect(await search('pristaviste')).toEqual([]);
    expect(await search('plain')).toEqual([]);
    expect(await search('lighthouse beacon nacrt')).toEqual(['HARB-2']);
    await send('PATCH', '/api/tasks/HARB-2', { version: 2, changes: { description: null } });
    expect(await search('beacon')).toEqual([]);
    expect(await search('lighthouse')).toEqual(['HARB-2']);
  });
});

describe('R-006: the index keeps nothing that the owner deleted', () => {
  async function prepare(): Promise<void> {
    await open();
    await owner.project('Harbor', 'HARB');
    await owner.task('HARB', 'Stays');
  }

  function expectStored(words: string[]): void {
    const bytes = docket.storedBytes();
    for (const word of words) {
      expect(bytes, word).toContain(asStored(word));
      expect(bytes, word).toContain(asStored(folded(word)));
    }
  }

  function expectGone(words: string[]): void {
    const bytes = docket.storedBytes();
    for (const word of words) {
      expect(bytes, word).not.toContain(asStored(word));
      expect(bytes, word).not.toContain(asStored(folded(word)));
    }
  }

  it('of a comment, an image and a task, also without diacritics and in small letters', async () => {
    await prepare();
    const comment = 'Žlutozelený';
    const file = 'Čmeláček';
    const title = 'Řeřichový';
    const description = 'Ďábelský';
    await owner.task('HARB', title, description);
    await send('POST', '/api/tasks/HARB-1/comments', { text: comment });
    const upload = await owner.upload('HARB-1', `${file}.png`, await picture(10, 10));
    expect(upload.status, upload.text).toBe(201);
    const { file: image } = upload.json() as { file: number };

    expect(await search(folded(comment))).toEqual(['HARB-1']);
    expectStored([comment, file, title, description]);
    await send('DELETE', '/api/comments/1');
    expect(await search(folded(comment))).toEqual([]);
    expectGone([comment]);
    expect(await search(folded(file))).toEqual(['HARB-1']);
    await send('DELETE', `/api/files/${image}`);
    expect(await search(folded(file))).toEqual([]);
    expectGone([comment, file]);
    expect(await search(folded(title))).toEqual(['HARB-2']);
    await send('DELETE', '/api/tasks/HARB-2');
    expect(await search(folded(title))).toEqual([]);
    expect(await search(folded(description))).toEqual([]);
    expectGone([comment, file, title, description]);
  });

  /** Invented words, and each one again with a longer ending, as languages have them. */
  function words(seed: string, count: number): string[] {
    return Array.from({ length: count }, (_, index) => {
      const hex = createHash('sha256').update(`${seed}${index}`).digest('hex').slice(0, 14);
      return hex.replace(/./g, (digit) => 'bcdfghjklmnpqrst'.charAt(Number.parseInt(digit, 16)));
    }).flatMap((word) => [word, `${word}s`]);
  }

  /**
   * The words that are in the files. They have only the letters of `words`, so it is enough to
   * search the long runs of those. A search of all bytes blocks the test for so long that the
   * server closes the idle connection of the agent.
   */
  function stored(list: string[]): string[] {
    const runs = docket.storedBytes().match(/[bcdfghjklmnpqrst]{14,}/g) ?? [];
    const text = runs.join('\n');
    return list.filter((word) => text.includes(word));
  }

  it('of long texts, which fill many pages of the index', async () => {
    await prepare();
    const texts = ['a', 'b', 'c', 'd', 'e', 'f'].map((seed) => words(seed, 900));
    const comment = async (task: string, list: string[]): Promise<void> => {
      await send('POST', `/api/tasks/${task}/comments`, { text: list.join(' ') });
    };
    await owner.task('HARB', 'Goes');
    for (const [index, list] of texts.entries()) {
      await comment(index < 3 ? 'HARB-2' : 'HARB-1', list);
    }
    const gone = texts.slice(0, 3).flat();
    expect(await search(gone[0] ?? '')).toEqual(['HARB-2']);
    expect(stored(gone)).toEqual(gone);
    await send('DELETE', '/api/tasks/HARB-2');
    expect(stored(gone)).toEqual([]);
    for (const number of [4, 5, 6]) {
      await send('DELETE', `/api/comments/${number}`);
    }
    expect(stored(texts.flat())).toEqual([]);
    expect(await search('stays')).toEqual(['HARB-1']);
  }, 60_000);

  // With fewer and shorter texts, the index can keep no word also without a new index.
  it('of thirty long comments, of which the half goes with its task', async () => {
    await prepare();
    await owner.task('HARB', 'Goes');
    // The dash keeps the words of text 1 apart from the ones of text 10.
    const texts = Array.from({ length: 30 }, (_, index) => words(`s${index}-`, 900));
    for (const [index, list] of texts.entries()) {
      const task = index < 15 ? 'HARB-2' : 'HARB-1';
      await send('POST', `/api/tasks/${task}/comments`, { text: list.join(' ') });
    }
    await send('DELETE', '/api/tasks/HARB-2');
    expect(stored(texts.slice(0, 15).flat())).toEqual([]);
  }, 120_000);
});

/**
 * Seven tasks that differ in each field. All of them, in the order of `find`: the unfinished ones
 * of each project in Doing, Next and Later, then the finished ones with the newest first.
 */
const ALL = ['HARB-3', 'HARB-1', 'HARB-4', 'ANCH-2', 'ANCH-1', 'HARB-5', 'HARB-2'];

async function prepareSet(): Promise<{ claim: string }> {
  await open();
  await send('POST', '/api/workspaces', { name: 'Port' });
  await owner.project('Harbor', 'HARB');
  await send('POST', '/api/projects', { name: 'Anchor', key: 'ANCH', workspace: 2 });
  await owner.task('HARB', 'Alpha lantern', '', { priority: 'urgent', due: '2027-01-03' });
  await send('PATCH', '/api/tasks/HARB-1', { changes: { labels: ['Light'] } });
  await owner.task('HARB', 'Bravo', '', { priority: 'high', due: '2027-01-03' });
  await send('PATCH', '/api/tasks/HARB-2', { changes: { labels: ['light', 'Paint'] } });
  await owner.task('HARB', 'Charlie', '', { priority: 'low', due: '2027-01-04' });
  await claude.use('create_tasks', {
    tasks: [{ project: 'HARB', title: 'Delta', labels: ['Údržba'] }],
  });
  await codex.use('create_tasks', { tasks: [{ project: 'HARB', title: 'Echo' }] });
  await owner.task('ANCH', 'Foxtrot', '', { due: '2027-01-05' });
  await owner.task('ANCH', 'Golf');
  docket.advance(10);
  await send('POST', '/api/tasks/HARB-2/state', { to: 'done' });
  docket.advance(1);
  await send('POST', '/api/tasks/HARB-5/cancel');
  docket.advance(1);
  // It is in work, and nobody holds it.
  await send('POST', '/api/tasks/ANCH-2/state', { to: 'doing' });
  docket.advance(1);
  const claim = (await claude.use('start_task', { task: 'HARB-3' })).data.claim_id;
  return { claim };
}

describe('AC-034 in part: the filter', () => {
  it('lists all without a query and a filter, with short rows', async () => {
    await prepareSet();
    expect(await ids()).toEqual(ALL);
    expect(await ids({ filter: {} })).toEqual(ALL);
    const { tasks, total, entries_left_out, cursor } = await found(codex);
    expect([total, entries_left_out, cursor]).toEqual([7, 0, null]);
    expect(Object.keys(tasks[0] ?? {}).sort()).toEqual(
      'blocked cancelled created_by due for_owner holder id late milestone priority silent since stale state title waits_for_merge'
        .split(' ')
        .sort(),
    );
    expect(tasks.find((task) => task.id === 'HARB-3')).toMatchObject({
      title: 'Charlie',
      state: 'doing',
      priority: 'low',
      due: '2027-01-04',
      holder: { kind: 'agent', name: 'Claude', claim: 1 },
      created_by: { kind: 'owner' },
      waits_for_merge: false,
      blocked: false,
      stale: false,
      since: '2027-01-04T09:13:00.000Z',
    });
    expect(tasks.find((task) => task.id === 'HARB-4')).toMatchObject({
      holder: null,
      created_by: { kind: 'agent', name: 'Claude' },
    });
  });

  it('selects by each field alone', async () => {
    await prepareSet();
    expect(await by({ workspaces: [2] })).toEqual(['ANCH-2', 'ANCH-1']);
    expect(await by({ workspaces: [1, 2] })).toEqual(ALL);
    expect(await by({ projects: ['ANCH'] })).toEqual(['ANCH-2', 'ANCH-1']);
    expect(await by({ text: 'lantern' })).toEqual(['HARB-1']);
    expect(await by({ text: '"' })).toEqual([]);
    expect(await by({ states: ['next'] })).toEqual(['HARB-1', 'ANCH-1']);
    expect(await by({ states: ['later', 'doing'] })).toEqual(['HARB-3', 'HARB-4', 'ANCH-2']);
    expect(await by({ states: ['done'] })).toEqual(['HARB-5', 'HARB-2']);
    expect(await by({ states: ['done'], cancelled: false })).toEqual(['HARB-2']);
    expect(await by({ cancelled: true })).toEqual(['HARB-5']);
    expect(await by({ priorities: ['urgent', 'low'] })).toEqual(['HARB-3', 'HARB-1']);
    expect(await by({ labels: ['LIGHT'] })).toEqual(['HARB-1', 'HARB-2']);
    expect(await by({ labels: ['údržba'] })).toEqual(['HARB-4']);
    expect(await by({ labels: ['ÚDRŽBA', 'paint'] })).toEqual(['HARB-4', 'HARB-2']);
    expect(await by({ labels: ['udrzba'] })).toEqual([]);
    expect(await by({ due: { from: '2027-01-04', to: '2027-01-05' } })).toEqual([
      'HARB-3',
      'ANCH-1',
    ]);
    expect(await by({ due: { to: '2027-01-03' } })).toEqual(['HARB-1', 'HARB-2']);
    expect(await by({ due: { from: '2027-01-05' } })).toEqual(['ANCH-1']);
    expect(await by({ due: 'none' })).toEqual(['HARB-4', 'ANCH-2', 'HARB-5']);
    expect(await by({ due: 'overdue' })).toEqual(['HARB-1']);
    expect(await by({ completed: 'today' })).toEqual(['HARB-2']);
    expect(await by({ completed: 'yesterday' })).toEqual([]);
    expect(await by({ completed: { from: '2027-01-01', to: '2027-01-04' } })).toEqual(['HARB-2']);
    expect(await by({ created_by: [{ kind: 'owner' }] })).toEqual([
      'HARB-3',
      'HARB-1',
      'ANCH-2',
      'ANCH-1',
      'HARB-2',
    ]);
    expect(await by({ created_by: [{ kind: 'agent' }] })).toEqual(['HARB-4', 'HARB-5']);
    expect(await by({ created_by: [{ kind: 'agent', name: 'Codex' }] })).toEqual(['HARB-5']);
    expect(await by({ created_by: [{ kind: 'system' }] })).toEqual([]);
    expect(
      await by({ created_by: [{ kind: 'agent', name: 'Claude' }, { kind: 'owner' }] }),
    ).toEqual(['HARB-3', 'HARB-1', 'HARB-4', 'ANCH-2', 'ANCH-1', 'HARB-2']);
    expect(await by({ claim: 'held' })).toEqual(['HARB-3']);
    expect(await by({ claim: 'stale' })).toEqual([]);
    expect(await by({ claim: 'none' })).toEqual(ALL.filter((id) => id !== 'HARB-3'));
  });

  it('holds all fields that are given', async () => {
    await prepareSet();
    const filter = {
      projects: ['HARB'],
      priorities: ['urgent', 'low'],
      due: { from: '2027-01-04' },
    };
    expect(await by(filter)).toEqual(['HARB-3']);
    expect(await ids({ query: 'charlie', filter })).toEqual(['HARB-3']);
    expect(await ids({ query: 'alpha', filter })).toEqual([]);
    expect(await by({ ...filter, workspaces: [2] })).toEqual([]);
  });

  it('finds the key of an agent by its name of today, also a revoked one', async () => {
    await prepareSet();
    const byName = async (name: string): Promise<string[]> =>
      by({ created_by: [{ kind: 'agent', name }] });
    await send('POST', '/api/keys/2/revoke');
    expect(await byName('codex')).toEqual(['HARB-5']);
    await send('PATCH', '/api/keys/2', { name: 'Former' });
    expect(await byName('FORMER')).toEqual(['HARB-5']);
    const refused = await claude.use('find', {
      filter: { created_by: [{ kind: 'agent', name: 'Codex' }] },
    });
    expect(error(refused)[0]).toBe('not_found');
  });

  it('R-021: calls a claim stale after two hours without activity', async () => {
    await prepareSet();
    docket.advance(120 - 1 / 60);
    expect(await by({ claim: 'held' })).toEqual(['HARB-3']);
    expect(await by({ claim: 'stale' })).toEqual([]);
    docket.advance(1 / 60);
    expect(await by({ claim: 'held' })).toEqual([]);
    expect(await by({ claim: 'stale' })).toEqual(['HARB-3']);
    expect((await found(codex, { filter: { claim: 'stale' } })).tasks[0]?.stale).toBe(true);
    // Reading is no activity.
    await claude.use('get_task', { task: 'HARB-3' });
    expect(await by({ claim: 'stale' })).toEqual(['HARB-3']);
  });

  it.each([
    ['an unknown field', { surprise: 1 }, 'surprise'],
    ['an empty list', { projects: [] }, 'projects'],
    ['a list of 51', { labels: Array.from({ length: 51 }, (_, index) => `l${index}`) }, 'labels'],
    ['from after to', { due: { from: '2027-01-05', to: '2027-01-04' } }, 'due'],
    ['completed from after to', { completed: { from: '2027-01-05', to: '2027-01-04' } }, 'compl'],
    ['a period without a day', { due: {} }, 'due'],
    ['a day that does not exist', { due: { from: '2027-02-30' } }, 'due'],
    ['a future word for completed', { completed: 'tomorrow' }, 'completed'],
    ['a name of the owner', { created_by: [{ kind: 'owner', name: 'x' }] }, 'name'],
    ['a name of the system', { created_by: [{ kind: 'system', name: 'x' }] }, 'name'],
    ['a category of 0.3', { states: ['backlog'] }, 'states'],
    ['a claim state that does not exist', { claim: 'free' }, 'claim'],
    ['a text of 201 characters', { text: 'x'.repeat(201) }, 'text'],
  ])('refuses %s', async (_name, filter, field) => {
    await open();
    const [refused, message] = error(await claude.use('find', { filter }));
    expect(refused).toBe('invalid_input');
    expect(message).toContain(field);
    const web = await owner.get(webPath({ filter }));
    expect(web.status, web.text).toBe(400);
    expect(web.text).toContain('invalid_input');
    expect(web.text).toContain(field);
  });

  it.each([
    ['projects', { projects: ['HARB', 'NOPE'] }],
    ['workspaces', { workspaces: [99] }],
    ['milestones', { milestones: [999] }],
    ['created_by', { created_by: [{ kind: 'agent', name: 'Nobody' }] }],
  ])('names %s when the named thing does not exist', async (field, filter) => {
    await open();
    await owner.project('Harbor', 'HARB');
    const [refused, message] = error(await claude.use('find', { filter }));
    expect(refused).toBe('not_found');
    expect(message).toContain(field);
    const web = await owner.get(webPath({ filter }));
    expect(web.status, web.text).toBe(404);
    expect(web.text).toContain(field);
  });

  it('refuses inputs of later slices, a wrong query and a wrong limit', async () => {
    await open();
    expect((await found(claude)).total).toBe(0);
    for (const input of [
      { group: 'priority' },
      { query: '' },
      { query: '   ' },
      { query: 'x'.repeat(201) },
      { limit: 0 },
      { limit: 201 },
    ]) {
      expect(error(await claude.use('find', input))[0], JSON.stringify(input)).toBe(
        'invalid_input',
      );
    }
    for (const path of [
      'filter=%7Bnot-json',
      'filter=%5B1%5D',
      'limit=0',
      'limit=many',
      'query=',
    ]) {
      const answer = await owner.get(`/api/find?${path}`);
      expect(answer.status, path).toBe(400);
      expect(answer.text).toContain('invalid_input');
    }
    expect((await owner.get('/api/find?limit=100000')).status).toBe(200);
  });
});

describe('the filter by milestone', () => {
  const byNumber = async (milestones: unknown[], more: object = {}): Promise<string[]> =>
    (await by({ milestones, ...more })).toSorted();

  async function save(input: Record<string, unknown>): Promise<number> {
    const result = await claude.use('save_milestone', { horizon: 'now', ...input });
    expect(result.ok, JSON.stringify(result.data)).toBe(true);
    return (result.data as unknown as { milestone: number }).milestone;
  }

  it('selects exactly the expected tasks, also those without one', async () => {
    await open();
    await owner.project('Harbor', 'HARB');
    await owner.project('Anchor', 'ANCH');
    const pier = await save({ project: 'HARB', name: 'Pier' });
    const dock = await save({ project: 'HARB', name: 'Dock' });
    // The same name in another project is another milestone.
    const other = await save({ project: 'ANCH', name: 'Pier' });
    await owner.task('HARB', 'Alpha', '', { milestone: pier });
    await owner.task('HARB', 'Bravo', '', { milestone: dock });
    await owner.task('HARB', 'Charlie');
    await owner.task('ANCH', 'Delta', '', { milestone: other });
    await owner.task('ANCH', 'Echo');
    expect(await byNumber([pier])).toEqual(['HARB-1']);
    expect(await byNumber([pier, other])).toEqual(['ANCH-1', 'HARB-1']);
    expect(await byNumber(['none'])).toEqual(['ANCH-2', 'HARB-3']);
    expect(await byNumber([dock, 'none'])).toEqual(['ANCH-2', 'HARB-2', 'HARB-3']);
    expect(await byNumber([pier, 'none'], { projects: ['ANCH'] })).toEqual(['ANCH-2']);
    for (const milestones of [[], ['Pier'], [0], 'none']) {
      const [refused, message] = error(await claude.use('find', { filter: { milestones } }));
      expect(refused, JSON.stringify(milestones)).toBe('invalid_input');
      expect(message).toContain('milestones');
    }

    await save({ milestone: pier, name: 'Quay' });
    const { tasks } = await found(claude, { filter: { milestones: [pier] } });
    expect(tasks[0]).toMatchObject({ milestone: { milestone: pier, name: 'Quay' } });
    expect((await webFound({ filter: { milestones: ['none'] } })).tasks[0]).toMatchObject({
      milestone: null,
    });
    await send('PATCH', '/api/projects/ANCH', { archived: true });
    expect(await byNumber([other])).toEqual([]);
  });

  it('R-015: keeps each answer below the limit with a long name', async () => {
    await open();
    await owner.project('Harbor', 'HARB');
    const milestone = await save({ project: 'HARB', name: 'n'.repeat(100) });
    for (let batch = 0; batch < 3; batch += 1) {
      const tasks = Array.from({ length: 40 }, (_, index) => ({
        project: 'HARB',
        title: `Task ${batch}-${index}`,
        milestone,
      }));
      expect((await claude.use('create_tasks', { tasks })).ok).toBe(true);
    }
    const all = new Set<string>();
    let cursor: string | null = null;
    do {
      const part = await found(claude, {
        limit: 200,
        filter: { milestones: [milestone] },
        ...(cursor === null ? {} : { cursor }),
      });
      expect(JSON.stringify(part).length).toBeLessThanOrEqual(20_000);
      for (const { id } of part.tasks) {
        all.add(id);
      }
      cursor = part.cursor;
    } while (cursor !== null);
    expect(all.size).toBe(120);
  });
});

describe('dates that are relative, in the time zone of Docket', () => {
  // Europe/Prague is one hour ahead of UTC in winter and two in summer.
  it.each([
    ['2027-07-01T23:30:00Z', '2027-07-02', '2027-07-01'],
    ['2027-03-27T22:30:00Z', '2027-03-27', '2027-03-28'],
    ['2027-03-27T23:30:00Z', '2027-03-28', '2027-03-27'],
    ['2027-03-28T22:30:00Z', '2027-03-29', '2027-03-28'],
    ['2027-10-30T22:30:00Z', '2027-10-31', '2027-10-30'],
    ['2027-10-31T23:30:00Z', '2027-11-01', '2027-10-31'],
  ])('AC-008: a task completed at %s is found for %s and not for %s', async (time, day, other) => {
    await open({ time: new Date(time) });
    await owner.project('Harbor', 'HARB');
    const id = await owner.task('HARB', 'Late');
    await owner.post(`/api/tasks/${id}/state`, { to: 'done' });
    const on = async (date: string): Promise<string[]> =>
      by({ completed: { from: date, to: date } });
    expect(await on(day)).toEqual([id]);
    expect(await on(other)).toEqual([]);
  });

  // Europe/Prague. At 23:30 UTC on Sunday 31 January, it is Monday 1 February there.
  const days = [
    '2026-12-31',
    '2027-01-01',
    '2027-01-24',
    '2027-01-25',
    '2027-01-30',
    '2027-01-31',
    '2027-02-01',
    '2027-02-02',
    '2027-02-07',
    '2027-02-08',
    '2027-02-14',
    '2027-02-15',
    '2027-02-28',
    '2027-03-01',
    '2027-03-31',
    '2027-04-01',
  ];

  it.each([
    ['yesterday', ['2027-01-31']],
    ['today', ['2027-02-01']],
    ['tomorrow', ['2027-02-02']],
    ['last_week', ['2027-01-25', '2027-01-30', '2027-01-31']],
    ['this_week', ['2027-02-01', '2027-02-02', '2027-02-07']],
    ['next_week', ['2027-02-08', '2027-02-14']],
    ['last_month', ['2027-01-01', '2027-01-24', '2027-01-25', '2027-01-30', '2027-01-31']],
    ['this_month', days.filter((day) => day.startsWith('2027-02'))],
    ['next_month', ['2027-03-01', '2027-03-31']],
    ['overdue', days.filter((day) => day < '2027-02-01')],
  ])('due %s at a border of a week and a month', async (word, expected) => {
    await open({ time: new Date('2027-01-31T23:30:00Z') });
    await owner.project('Harbor', 'HARB');
    for (const day of days) {
      await owner.task('HARB', day, '', { due: day });
    }
    expect(
      (await found(claude, { filter: { due: word } })).tasks.map((task) => task.title),
    ).toEqual(expected);
    expect((await webFound({ filter: { due: word } })).tasks.map((task) => task.title)).toEqual(
      expected,
    );
  });

  it('completed, around the change to summer time', async () => {
    await open({ time: new Date('2027-03-26T09:00:00Z') });
    await owner.project('Harbor', 'HARB');
    // Summer time begins on 28 March at 01:00 UTC.
    const moments = [
      '2027-03-27T22:30:00Z',
      '2027-03-27T23:30:00Z',
      '2027-03-28T21:30:00Z',
      '2027-03-28T22:30:00Z',
    ];
    const tasks: string[] = [];
    for (const moment of [...moments, '-', '-']) {
      tasks.push(await owner.task('HARB', moment));
    }
    const complete = async (index: number, moment: string): Promise<void> => {
      moveTo(moment);
      await send('POST', `/api/tasks/${tasks[index] ?? ''}/state`, { to: 'done' });
    };
    for (const [index, moment] of moments.entries()) {
      await complete(index, moment);
    }
    const [saturday, early, late, monday, march, april] = tasks;
    const completed = async (value: unknown): Promise<string[]> => by({ completed: value });
    expect(await completed('today')).toEqual([monday]);
    expect(await completed('yesterday')).toEqual([late, early]);
    expect(await completed('this_week')).toEqual([monday]);
    expect(await completed('last_week')).toEqual([late, early, saturday]);
    expect(await completed({ from: '2027-03-28', to: '2027-03-28' })).toEqual([late, early]);
    expect(await completed({ to: '2027-03-27' })).toEqual([saturday]);
    expect(await completed({ from: '2027-03-29' })).toEqual([monday]);
    await complete(4, '2027-03-31T21:30:00Z');
    await complete(5, '2027-03-31T22:30:00Z');
    expect(await completed('this_month')).toEqual([april]);
    expect(await completed('last_month')).toEqual([march, monday, late, early, saturday]);
  });
});

describe('R-001: archived projects', () => {
  it('are left out, unless the filter or the query names them', async () => {
    await open();
    await send('POST', '/api/workspaces', { name: 'Port' });
    await owner.project('Harbor', 'HARB');
    await send('POST', '/api/projects', { name: 'Buoy', key: 'BUOY', workspace: 2 });
    await owner.task('HARB', 'Rope here');
    await owner.task('BUOY', 'Rope there');
    for (const [path, restore] of [
      ['/api/projects/BUOY', 'project'],
      ['/api/workspaces/2', 'workspace'],
    ] as const) {
      expect(await search('rope'), restore).toEqual(['HARB-1', 'BUOY-1']);
      await send('PATCH', path, { archived: true });
      expect(await ids(), restore).toEqual(['HARB-1']);
      expect(await search('rope')).toEqual(['HARB-1']);
      expect(await by({ workspaces: [2] })).toEqual([]);
      expect(await by({ projects: ['BUOY'] })).toEqual(['BUOY-1']);
      expect(await by({ projects: ['BUOY', 'HARB'] })).toEqual(['HARB-1', 'BUOY-1']);
      expect(await search('buoy-1')).toEqual(['BUOY-1']);
      expect((await webFound({ query: 'BUOY-1' })).opens).toBe('BUOY-1');
      expect(await search('buoy-1 rope')).toEqual([]);
      await send('PATCH', path, { archived: false });
      expect(await ids(), restore).toEqual(['HARB-1', 'BUOY-1']);
    }
  });
});

describe('R-015: many results come in parts', () => {
  async function prepare(): Promise<string[]> {
    await open();
    await owner.project('Harbor', 'HARB');
    const long = 'needle "quoted" '.repeat(12).trim();
    for (let call = 0; call < 20; call++) {
      const tasks = Array.from({ length: 50 }, () => ({ project: 'HARB', title: long }));
      expect(code(await claude.use('create_tasks', { tasks }))).toBe('ok');
    }
    return Array.from({ length: 1_000 }, (_, index) => `HARB-${index + 1}`);
  }

  it('gives each of 1,000 tasks once and in order, each answer under the limit', async () => {
    const expected = await prepare();
    for (const limit of [200, undefined]) {
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const input: Record<string, unknown> = {
          query: 'needle',
          ...(limit === undefined ? {} : { limit }),
          ...(cursor === null ? {} : { cursor }),
        };
        const page: Found = await found(claude, input);
        expect(JSON.stringify(page).length).toBeLessThanOrEqual(20_000);
        expect(page.total).toBe(1_000);
        expect(page.tasks.length).toBeGreaterThan(0);
        expect(page.tasks.length).toBeLessThanOrEqual(limit ?? 50);
        seen.push(...page.tasks.map((task) => task.id));
        expect(page.entries_left_out).toBe(1_000 - seen.length);
        cursor = page.cursor;
      } while (cursor !== null);
      expect(seen).toEqual(expected);
    }
    const web = await webFound({ query: 'needle' }, 1_000);
    expect(web.tasks.map((task) => task.id)).toEqual(expected);
    expect((await webFound({ query: 'needle' })).tasks).toHaveLength(50);
    expect((await webFound({ query: 'needle' })).total).toBe(1_000);
    const few = await found(claude, { limit: 10 });
    expect([few.tasks.length, few.total, few.entries_left_out]).toEqual([10, 1_000, 990]);
  }, 120_000);

  it('refuses a cursor of another result', async () => {
    await open();
    await owner.project('Harbor', 'HARB');
    for (const title of ['needle one', 'needle two', 'needle three']) {
      await owner.task('HARB', title);
    }
    const first = await found(claude, { query: 'needle', limit: 2 });
    expect(first.tasks.map((task) => task.id)).toEqual(['HARB-1', 'HARB-2']);
    const { cursor } = first;
    const again = await found(claude, { query: 'needle', limit: 2, cursor });
    expect(again.tasks.map((task) => task.id)).toEqual(['HARB-3']);
    expect(again.cursor).toBeNull();
    // A changed place in a valid cursor is after the end.
    const after = String(cursor).replace(/^\d+/, '900');
    const beyond = await found(claude, { query: 'needle', limit: 2, cursor: after });
    expect([beyond.tasks, beyond.entries_left_out, beyond.cursor]).toEqual([[], 0, null]);
    const refused = async (input: Record<string, unknown>): Promise<void> => {
      const [refusal, message] = error(await claude.use('find', input));
      expect(refusal).toBe('invalid_input');
      expect(message).toMatch(/^cursor:/);
    };
    await refused({ query: 'need', limit: 2, cursor });
    await refused({ filter: { projects: ['HARB'] }, limit: 2, cursor });
    await refused({ query: 'needle', limit: 2, cursor: '2.0.0123456789abcdef' });
    await refused({ query: 'needle', limit: 2, cursor: 'nonsense' });
    await owner.task('HARB', 'needle four');
    await refused({ query: 'needle', limit: 2, cursor });
  });
});

describe('AC-011 in part: next_task for a project or a label', () => {
  async function prepare(): Promise<void> {
    await open();
    await owner.project('Anchor', 'ANCH');
    await owner.project('Harbor', 'HARB');
  }

  async function labelled(project: string, title: string, labels: string[]): Promise<string> {
    const id = await owner.task(project, title);
    await send('PATCH', `/api/tasks/${id}`, { changes: { labels } });
    return id;
  }

  const next = async (input: Record<string, unknown>): Promise<string | undefined> => {
    const result = await codex.use('next_task', input);
    expect(result.ok, JSON.stringify(result.data)).toBe(true);
    return result.data.task?.id;
  };

  it('takes only from the project, the label or both', async () => {
    await prepare();
    await owner.task('ANCH', 'A', '', { priority: 'urgent' });
    await labelled('HARB', 'B', ['Paint']);
    await labelled('ANCH', 'C', ['paint']);
    await owner.task('HARB', 'D', '', { priority: 'high' });
    await labelled('HARB', 'E', ['Údržba']);
    expect(await next({ project: 'HARB', label: 'PAINT' })).toBe('HARB-1');
    expect(await next({ label: 'paint' })).toBe('ANCH-2');
    expect(await next({ project: 'HARB' })).toBe('HARB-2');
    expect(await next({ label: 'údržba' })).toBe('HARB-3');
    expect(await next({ label: 'nothing' })).toBeUndefined();
    const empty = (await codex.use('next_task', { project: 'HARB' })).data;
    expect(empty.task).toBeNull();
    expect(empty.next).toMatch(/selection/i);
    expect(empty.next).toMatch(/without/i);
    expect(await next({})).toBe('ANCH-1');
  });

  it('keeps the order inside the limit, also of a returned one, and leaves a blocked one out', async () => {
    await prepare();
    await labelled('HARB', 'Blocker', []);
    await labelled('HARB', 'Returned', ['x']);
    await labelled('HARB', 'Plain', ['x']);
    await labelled('HARB', 'Blocked', ['x']);
    await send('PATCH', '/api/tasks/HARB-4', { changes: { blocked_by: ['HARB-1'] } });
    await send('PATCH', '/api/tasks/HARB-3', { changes: { priority: 'urgent' } });
    const claim = (await claude.use('start_task', { task: 'HARB-2' })).data.claim_id;
    await claude.use('release_task', { claim_id: claim, note: 'Not me' });
    expect(await next({ label: 'x' })).toBe('HARB-3');
    expect(await next({ label: 'x' })).toBe('HARB-2');
    expect(await next({ label: 'x' })).toBeUndefined();
  });

  it('gives no task of an archived project, and names an unknown one', async () => {
    await prepare();
    await labelled('HARB', 'A', ['x']);
    await send('PATCH', '/api/projects/HARB', { archived: true });
    expect(await next({ project: 'HARB' })).toBeUndefined();
    expect(await next({ label: 'x' })).toBeUndefined();
    const [refused, message] = error(await codex.use('next_task', { project: 'NOPE' }));
    expect(refused).toBe('not_found');
    expect(message).toContain('NOPE');
    await send('PATCH', '/api/projects/HARB', { archived: false });
    expect(await next({ project: 'HARB', label: 'x' })).toBe('HARB-1');
  });

  it('AC-011: 20 calls at once on 10 tasks of a label give 10 different ones', async () => {
    await prepare();
    for (let count = 0; count < 10; count++) {
      await labelled('HARB', 'Other', ['other']);
      await labelled('HARB', 'Mine', ['mine']);
    }
    const answers = await Promise.all(
      Array.from({ length: 20 }, async () => codex.use('next_task', { label: 'mine' })),
    );
    expect(answers.every((answer) => answer.ok)).toBe(true);
    const claimed = answers.flatMap((answer) =>
      answer.data.task === null ? [] : [answer.data.task.id],
    );
    expect(claimed.sort()).toEqual(
      Array.from({ length: 10 }, (_, index) => `HARB-${(index + 1) * 2}`).sort(),
    );
  });

  it('lists the stale tasks of the selection only, and says where all are', async () => {
    await prepare();
    for (let count = 0; count < 11; count++) {
      await labelled('HARB', `Old ${count}`, ['mine']);
    }
    await labelled('ANCH', 'Other', ['other']);
    for (let count = 0; count < 12; count++) {
      expect(code(await claude.use('next_task'))).toBe('ok');
    }
    docket.advance(120);
    const mine = (await codex.use('next_task', { label: 'mine' })).data;
    expect([mine.task, mine.stale.length, mine.stale_total]).toEqual([null, 10, 11]);
    expect(mine.stale.every((task) => task.id.startsWith('HARB-'))).toBe(true);
    expect(mine.next).toMatch(/selection/i);
    expect(mine.next).toContain('find');
    expect(mine.next).toContain('stale');
    const other = (await codex.use('next_task', { project: 'ANCH' })).data;
    expect([other.stale.map((task) => task.id), other.stale_total]).toEqual([['ANCH-1'], 1]);
    expect(other.next).not.toContain('find');
    const all = (await codex.use('next_task')).data;
    expect(all.stale_total).toBe(12);
    expect(all.next).toContain('find');
  });
});

it('a database of version 19 opens with all its rows', async () => {
  docket = await Docket.start({ database: 'version-19.sql' });
  const before = new Database(':memory:');
  before.pragma('foreign_keys = OFF');
  before.exec(readFileSync(join(import.meta.dirname, '../fixtures/version-19.sql'), 'utf8'));
  const after = new Database(join(docket.data, 'docket.db'), { readonly: true });
  expectSameRows(before, after, { without: "AND name NOT LIKE '%search%'" });
  expect(after.pragma('foreign_key_check')).toEqual([]);
  expect(after.pragma('integrity_check', { simple: true })).toBe('ok');
  before.close();
  after.close();
});

describe('a database of version 9', () => {
  it('opens, and finds the old titles, comments and file names', async () => {
    docket = await Docket.start({ database: 'version-9.sql' });
    owner = await docket.login();
    claude = await Agent.connect(docket, (await owner.key('Later')).key);
    for (const [query, expected] of [
      ['pristavni', ['HARB-1']],
      ['zarovka', ['HARB-1']],
      ['kabelaz majaku', ['HARB-1']],
      ['pojistka', ['HARB-1']],
      ['nacrt', ['HARB-1']],
      ['roztrepene', ['ANCH-1']],
      ['objednam', ['ANCH-1']],
      ['bronze', ['ANCH-2']],
      ['fuel', ['HARB-2']],
    ] as const) {
      expect(await search(query), query).toEqual(expected);
    }
    expect(await by({ labels: ['ÚDRŽBA'] })).toEqual(['HARB-1', 'ANCH-2']);
    expect(await by({ completed: 'today' })).toEqual(['HARB-2']);

    const before = new Database(':memory:');
    before.pragma('foreign_keys = OFF');
    before.exec(readFileSync(join(import.meta.dirname, '../fixtures/version-9.sql'), 'utf8'));
    const after = new Database(join(docket.data, 'docket.db'), { readonly: true });
    expectSameRows(before, after);
    expect(after.pragma('foreign_key_check')).toEqual([]);
    expect(after.pragma('integrity_check', { simple: true })).toBe('ok');
    before.close();
    after.close();

    const changes = { title: 'Lighthouse' };
    await claude.use('update_task', { task: 'HARB-1', version: 1, changes });
    expect(await search('pristavni')).toEqual([]);
    expect(await search('lighthouse')).toEqual(['HARB-1']);
    await send('POST', '/api/tasks/ANCH-1/comments', { text: 'Beacon' });
    expect(await search('beacon')).toEqual(['ANCH-1']);
  });
});

describe('R-068: the log', () => {
  it('has no text of a query or a filter', async () => {
    await open();
    await owner.project('Harbor', 'HARB');
    await owner.task('HARB', 'zzmarker title');
    expect((await found(claude, { query: 'zzmarker' })).total).toBe(1);
    expect((await webFound({ query: 'zzmarker', filter: { text: 'zzmarker' } })).total).toBe(1);
    await claude.use('find', { filter: { created_by: [{ kind: 'agent', name: 'zzmarker' }] } });
    await claude.use('find', { query: 'zzmarker', cursor: 'zzmarker' });
    await claude.use('find', { zzmarker: 1 });
    await owner.get(webPath({ filter: { labels: ['zzmarker'], projects: ['NOPE'] } }));
    await owner.get('/api/find?filter=zzmarker');
    await owner.get('/api/find?query=zzmarker&limit=zzmarker');
    await claude.use('next_task', { label: 'zzmarker' });
    await expect.poll(() => docket.log).toContain('GET /api/find');
    expect(docket.log).toMatch(/"action":"find","result":"not_found"/);
    expect(docket.log).not.toContain('zzmarker');
  });
});
