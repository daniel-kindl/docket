// Slice 12, part B1: saved views (R-006, R-011, R-015, R-016, R-034, R-035, R-067, AC-034).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { Agent, Docket, type Answer, type Owner, type ToolResult } from '../support/docket.ts';
import { approve, code, submit } from '../support/steps.ts';

interface Actor {
  kind: string;
  name?: string;
}

interface SavedView {
  view: number;
  name: string;
  scope: unknown;
  filter: Record<string, unknown>;
  sort: { by: string; descending: boolean } | null;
  layout: 'board' | 'list';
  created_by: Actor;
}

interface Column {
  column: string | number;
  name: string;
  category: string;
  total: number;
  cards: { id: string; moves: { column: string | number }[] }[];
}

interface ViewPage extends SavedView {
  actions: string[];
  tasks?: { id: string }[];
  total?: number;
  columns?: Column[];
}

interface Found {
  tasks: { id: string }[];
  total: number;
  cursor: string | null;
}

interface Listing {
  views: SavedView[];
  entries_left_out: number;
  cursor: string | null;
}

let docket: Docket;
let owner: Owner;
let claude: Agent;
let codex: Agent;
let claudeKey: number;
let codexKey: number;

async function open(options: Parameters<typeof Docket.start>[0] = {}): Promise<void> {
  docket = await Docket.start(options);
  owner = await docket.login();
  // The database of an earlier version has keys named Claude and Codex.
  const isOld = options.database !== undefined;
  const first = await owner.key(isOld ? 'Later' : 'Claude');
  const second = await owner.key(isOld ? 'Latest' : 'Codex');
  [claudeKey, codexKey] = [first.number, second.number];
  claude = await Agent.connect(docket, first.key);
  codex = await Agent.connect(docket, second.key);
}

afterEach(async () => {
  await docket.stop();
});

async function ok(answer: Promise<Answer>): Promise<unknown> {
  const { status, text } = await answer;
  expect(status, text).toBeLessThan(300);
  return JSON.parse(text) as unknown;
}

const post = async (path: string, body: unknown = {}): Promise<unknown> =>
  ok(owner.post(path, body));
const patch = async (path: string, body: unknown): Promise<unknown> =>
  ok(owner.send('PATCH', path, body));
const remove = async (path: string, body: unknown = {}): Promise<unknown> =>
  ok(owner.send('DELETE', path, body));

async function good(call: Promise<ToolResult>): Promise<Record<string, unknown>> {
  const result = await call;
  expect(result.ok, JSON.stringify(result.data)).toBe(true);
  return result.data as unknown as Record<string, unknown>;
}

/** The code and the message of a refused call. */
async function refused(call: Promise<ToolResult>): Promise<[string, string]> {
  const result = await call;
  expect(result.ok, JSON.stringify(result.data)).toBe(false);
  return [result.data.error.code, result.data.error.message];
}

/** The status and the code of an answer of the web API. */
async function refusedWeb(answer: Promise<Answer>): Promise<[number, string, string]> {
  const { status, json } = await answer;
  const { error } = json() as { error: { code: string; message: string } };
  return [status, error.code, error.message];
}

/** A view that an agent saves. Returns its number. */
async function save(input: Record<string, unknown>, agent: Agent = claude): Promise<number> {
  const data = await good(
    agent.use('save_view', { name: 'A view', scope: 'all', layout: 'list', ...input }),
  );
  return data['view'] as number;
}

async function edit(view: number, input: Record<string, unknown>): Promise<void> {
  await good(claude.use('save_view', { view, ...input }));
}

async function page(view: number, limit = 1_000): Promise<ViewPage> {
  const { status, text, json } = await owner.get(`/api/views/${view}?limit=${limit}`);
  expect(status, text).toBe(200);
  return json() as ViewPage;
}

async function find(input: Record<string, unknown>): Promise<Found> {
  return (await good(claude.use('find', { limit: 200, ...input }))) as unknown as Found;
}

const idsOf = (tasks: { id: string }[]): string[] => tasks.map(({ id }) => id);

/** The IDs of a list view. Its page and `find` must have the same ones in the same order. */
async function shown(view: number): Promise<string[]> {
  const [web, agent] = [await page(view), await find({ view })];
  const ids = idsOf(web.tasks ?? []);
  expect(idsOf(agent.tasks)).toEqual(ids);
  expect([web.total, agent.total]).toEqual([ids.length, ids.length]);
  return ids;
}

const cards = (columns: Column[] = []): string[] =>
  columns.flatMap((column) => idsOf(column.cards));

async function listProjects(input: Record<string, unknown> = {}): Promise<SavedView[]> {
  const all: SavedView[] = [];
  let cursor: string | null | undefined;
  do {
    const data = await good(
      claude.use('list_projects', { ...input, ...(cursor === undefined ? {} : { cursor }) }),
    );
    expect(JSON.stringify(data).length).toBeLessThanOrEqual(20_000);
    const listing = data as unknown as Listing;
    all.push(...listing.views);
    cursor = listing.cursor;
  } while (cursor !== null);
  return all;
}

async function workspace(name: string): Promise<number> {
  return ((await post('/api/workspaces', { name })) as { workspace: number }).workspace;
}

async function project(name: string, key: string, in_: number): Promise<void> {
  await post('/api/projects', { name, key, workspace: in_ });
}

async function labelled(id: string, labels: string[]): Promise<void> {
  await patch(`/api/tasks/${id}`, { changes: { labels } });
}

async function proposed(agent: Agent, task: Record<string, unknown>): Promise<string> {
  const data = await good(agent.use('create_tasks', { tasks: [task] }));
  return (data['tasks'] as { id: string }[])[0]?.id ?? '';
}

async function claimed(agent: Agent, task: string): Promise<string> {
  return (await good(agent.use('start_task', { task })))['claim_id'] as string;
}

async function addStatus(key: string, category: string, name: string): Promise<number> {
  const input = { category, name };
  return ((await post(`/api/projects/${key}/statuses`, input)) as { status: number }).status;
}

/** Workspaces and projects without tasks: HARB and PIER in General, ANCH in the other one. */
async function structure(): Promise<number> {
  await open();
  const second = await workspace('Dílna');
  await project('Harbor', 'HARB', 1);
  await project('Anchor', 'ANCH', second);
  await project('Pier', 'PIER', 1);
  return second;
}

describe('AC-034: views of the owner and of an agent', () => {
  it('give the same tasks on their page and in find, also after a restart', async () => {
    const second = await structure();
    const high = await owner.task('ANCH', 'High anchor', '', { priority: 'high' });
    await owner.task('ANCH', 'Normal anchor');
    await owner.task('HARB', 'High harbor', '', { priority: 'high' });
    const done = await owner.task('HARB', 'Finished now');
    await post(`/api/tasks/${done}/state`, { to: 'done' });

    const urgent = {
      name: 'High in Dílna',
      scope: { workspaces: [second] },
      filter: { priorities: ['high'] },
      layout: 'board',
    };
    const week = {
      name: 'Completed this week',
      scope: 'all',
      filter: { completed: 'this_week' },
      layout: 'list',
    };
    const owned = [
      ((await post('/api/views', urgent)) as { view: number }).view,
      ((await post('/api/views', week)) as { view: number }).view,
    ];
    const agents = [await save(urgent), await save(week)];
    await docket.restart();

    for (const view of [owned[0] ?? 0, agents[0] ?? 0]) {
      const board = await page(view);
      expect(cards(board.columns)).toEqual([high]);
      expect(idsOf((await find({ view })).tasks)).toEqual([high]);
    }
    for (const view of [owned[1] ?? 0, agents[1] ?? 0]) {
      expect(await shown(view)).toEqual([done]);
    }
    expect(await page(owned[1] ?? 0)).toMatchObject({
      ...week,
      view: owned[1],
      sort: null,
      actions: ['delete'],
      created_by: { kind: 'owner' },
    });
    expect((await page(agents[0] ?? 0)).created_by).toEqual({ kind: 'agent', name: 'Claude' });

    // The week is relative to today, so it moves on.
    docket.advance(7 * 24 * 60);
    expect(await shown(owned[1] ?? 0)).toEqual([]);
    const later = await owner.task('HARB', 'Finished later');
    await post(`/api/tasks/${later}/state`, { to: 'done' });
    expect(await shown(owned[1] ?? 0)).toEqual([later]);
    expect(await shown(agents[1] ?? 0)).toEqual([later]);
  });

  it('answer with the number and the next step', async () => {
    await structure();
    const data = await good(claude.use('save_view', { name: 'One', scope: 'all', layout: 'list' }));
    expect(data).toEqual({ view: 1, next: expect.stringMatching(/\w/) as string });
    expect(await good(claude.use('save_view', { view: 1, name: 'Two' }))).toMatchObject({
      view: 1,
    });
  });

  it('are in the sidebar data in the order of their numbers', async () => {
    await structure();
    expect(await ok(owner.get('/api/projects'))).toMatchObject({ views: [] });
    await save({ name: 'Zulu' });
    await save({ name: 'Alpha' });
    await save({ name: 'Alpha' });
    expect(((await ok(owner.get('/api/projects'))) as { views: unknown }).views).toEqual([
      { view: 1, name: 'Zulu' },
      { view: 2, name: 'Alpha' },
      { view: 3, name: 'Alpha' },
    ]);
  });
});

/** Tasks that differ in each field of a filter. */
async function varied(): Promise<{ second: number; playtest: number; id: Record<string, string> }> {
  const second = await structure();
  const playtest = await addStatus('HARB', 'review', 'Playtest');
  const id: Record<string, string> = {};
  id['held'] = await owner.task('HARB', 'Held work');
  id['stale'] = await owner.task('HARB', 'Silent work');
  await claimed(claude, id['stale']);
  docket.advance(121);
  await claimed(codex, id['held']);
  id['alpha'] = await owner.task('HARB', 'Alpha light', '', {
    priority: 'urgent',
    due: '2027-01-02',
  });
  await labelled(id['alpha'], ['Údržba']);
  id['beta'] = await owner.task('HARB', 'Beta map', '', { priority: 'high', due: '2027-01-05' });
  id['gamma'] = await owner.task('ANCH', 'Gamma rope', '', { priority: 'high', due: '2027-01-20' });
  id['delta'] = await owner.task('ANCH', 'Delta bell', '', { priority: 'low' });
  await labelled(id['delta'], ['sklad']);
  id['claude'] = await proposed(claude, { project: 'HARB', title: 'Proposed by Claude' });
  id['codex'] = await proposed(codex, { project: 'ANCH', title: 'Proposed by Codex' });
  id['done'] = await owner.task('PIER', 'Finished work');
  await post(`/api/tasks/${id['done']}/state`, { to: 'done' });
  id['cancelled'] = await owner.task('PIER', 'Dropped work');
  await post(`/api/tasks/${id['cancelled']}/cancel`);
  id['playtest'] = await owner.task('HARB', 'In playtest');
  await submit(claude, await claimed(claude, id['playtest']));
  await post(`/api/tasks/${id['playtest']}/column`, { column: playtest });
  return { second, playtest, id };
}

describe('each scope and each filter', () => {
  it('selects the tasks of its scope', async () => {
    const { second, id } = await varied();
    const all = await shown(await save({}));
    expect(all.toSorted()).toEqual(Object.values(id).toSorted());
    expect(all).toEqual(idsOf((await find({})).tasks));
    const of = async (scope: unknown): Promise<string[]> =>
      (await shown(await save({ scope }))).toSorted();
    const pick = (...names: string[]): string[] => names.map((name) => id[name] ?? '').toSorted();
    expect(await of({ workspaces: [second] })).toEqual(pick('gamma', 'delta', 'codex'));
    expect(await of({ projects: ['PIER'] })).toEqual(pick('done', 'cancelled'));
    expect(await of({ projects: ['PIER', 'ANCH'] })).toEqual(
      pick('done', 'cancelled', 'gamma', 'delta', 'codex'),
    );
    expect(await of({ workspaces: [1, second] })).toEqual(all.toSorted());
  });

  it('selects the same as find with the same filter', async () => {
    const { playtest, id } = await varied();
    const byName = { created_by: [{ kind: 'agent', name: 'Codex' }] };
    const filters: Record<string, unknown>[] = [
      { text: 'alpha' },
      { categories: ['backlog', 'completed'] },
      { categories: ['waiting', 'backlog'] },
      { statuses: [playtest] },
      { priorities: ['high'] },
      { labels: ['údržba'] },
      { due: 'overdue' },
      { due: 'none' },
      { due: 'this_week' },
      { due: { from: '2027-01-06' } },
      { completed: 'today' },
      { completed: { from: '2027-01-04', to: '2027-01-04' } },
      { created_by: [{ kind: 'owner' }] },
      { created_by: [{ kind: 'agent' }] },
      byName,
      { claim: 'none' },
      { claim: 'held' },
      { claim: 'stale' },
      { priorities: ['high'], due: 'this_week' },
    ];
    const count = Object.keys(id).length;
    for (const filter of filters) {
      const label = JSON.stringify(filter);
      const view = await save({ filter });
      const expected = idsOf((await find({ filter })).tasks);
      expect(await shown(view), label).toEqual(expected);
      expect(expected.length, label).toBeGreaterThan(0);
      expect(expected.length, label).toBeLessThan(count);
      // The answer has the number of the key too.
      const answered =
        filter === byName
          ? { created_by: [{ kind: 'agent', name: 'Codex', key: codexKey }] }
          : filter;
      expect((await page(view)).filter, label).toEqual(answered);
    }
    expect(await shown(await save({ filter: { claim: 'stale' } }))).toEqual([id['stale']]);
    expect(await shown(await save({ filter: { statuses: [playtest] } }))).toEqual([id['playtest']]);
    const none = await save({ filter: { created_by: [{ kind: 'system' }] } });
    expect(await shown(none)).toEqual([]);
  });
});

const SORTS = [
  ['priority', false, [2, 4, 5, 1, 3]],
  ['priority', true, [3, 5, 1, 4, 2]],
  ['due', false, [3, 1, 4, 5, 2]],
  ['due', true, [1, 4, 3, 5, 2]],
  ['created', false, [1, 2, 3, 4, 5]],
  ['created', true, [5, 4, 3, 2, 1]],
  ['since', false, [2, 3, 4, 5, 1]],
  ['since', true, [1, 5, 4, 3, 2]],
  ['title', false, [2, 4, 3, 1, 5]],
  ['title', true, [5, 1, 3, 4, 2]],
  ['project', false, [3, 5, 1, 2, 4]],
  ['project', true, [2, 4, 3, 5, 1]],
] as const;

describe('the sort order', () => {
  /** Five Ready tasks. The first one came into Ready last. */
  async function prepare(): Promise<string[]> {
    const second = await workspace_and_projects();
    const tasks: [string, string, { priority?: string; due?: string }][] = [
      ['HARB', 'delta', { due: '2027-01-10' }],
      ['ANCH', 'Alpha', { priority: 'urgent' }],
      ['HARB', 'charlie', { priority: 'low', due: '2027-01-05' }],
      ['ANCH', 'Bravo', { priority: 'high', due: '2027-01-10' }],
      ['HARB', 'Echo', {}],
    ];
    expect(second).toBeGreaterThan(1);
    const ids: string[] = [];
    for (const [key, title, more] of tasks) {
      docket.advance(1);
      ids.push(await owner.task(key, title, '', more));
    }
    docket.advance(1);
    await post(`/api/tasks/${ids[0]}/state`, { to: 'later' });
    await post(`/api/tasks/${ids[0]}/state`, { to: 'next' });
    return ids;
  }

  async function workspace_and_projects(): Promise<number> {
    await open();
    const second = await workspace('Dílna');
    await project('Harbor', 'HARB', 1);
    await project('Anchor', 'ANCH', second);
    return second;
  }

  const places = (ids: string[], order: readonly number[]): string[] =>
    order.map((place) => ids[place - 1] ?? '');

  it('is the one of find without a sort', async () => {
    const ids = await prepare();
    const view = await save({});
    expect(await shown(view)).toEqual(places(ids, [3, 5, 1, 2, 4]));
    expect(await shown(view)).toEqual(idsOf((await find({})).tasks));
  });

  it('goes in each direction, with ties in the default order', async () => {
    const ids = await prepare();
    const view = await save({});
    for (const [by, descending, order] of SORTS) {
      await edit(view, { sort: { by, descending } });
      expect(await shown(view), `${by} ${descending}`).toEqual(places(ids, order));
    }
    await edit(view, { sort: { by: 'title' } });
    expect((await page(view)).sort).toEqual({ by: 'title', descending: false });
  });

  it('orders by the categories, and then by the place of the status', async () => {
    const ids = await prepare();
    const [first = '', , third = '', , fifth = ''] = ids;
    const soon = await addStatus('HARB', 'ready', 'Soon');
    await post(`/api/tasks/${first}/column`, { column: soon });
    await post(`/api/tasks/${third}/state`, { to: 'later' });
    await post(`/api/tasks/${fifth}/move`, { to: 'review' });
    const view = await save({ sort: { by: 'status' } });
    expect(await shown(view)).toEqual(places(ids, [3, 2, 4, 1, 5]));
    await edit(view, { sort: { by: 'status', descending: true } });
    expect(await shown(view)).toEqual(places(ids, [5, 1, 2, 4, 3]));
  });

  it('orders the cards of a board too, and without it the board keeps its order', async () => {
    const ids = await prepare();
    const view = await save({ layout: 'board' });
    const board = (await ok(owner.get('/api/board'))) as { columns: Column[] };
    const without = await page(view);
    expect(without.columns).toEqual(board.columns);
    expect(without.tasks).toBeUndefined();
    await edit(view, { sort: { by: 'title', descending: true } });
    expect(cards((await page(view)).columns)).toEqual(places(ids, [5, 1, 3, 4, 2]));
  });
});

describe('the columns of a board view', () => {
  it('are the statuses for exactly one project, else the categories', async () => {
    await structure();
    await addStatus('HARB', 'review', 'Playtest');
    const id = await owner.task('HARB', 'Show tide times');
    await owner.task('ANCH', 'Other');
    const one = await page(await save({ scope: { projects: ['HARB'] }, layout: 'board' }));
    const project_ = (await ok(owner.get('/api/projects/HARB/board'))) as { columns: Column[] };
    expect(one.columns).toEqual(project_.columns);
    const two = await page(await save({ scope: { projects: ['HARB', 'ANCH'] }, layout: 'board' }));
    expect(two.columns?.map(({ column }) => column)).toEqual([
      'waiting',
      'backlog',
      'ready',
      'active',
      'review',
      'completed',
      'cancelled',
    ]);
    const workspaceOne = await save({ scope: { workspaces: [1] }, layout: 'board' });
    expect((await page(workspaceOne)).columns?.map(({ column }) => column).slice(0, 2)).toEqual([
      'waiting',
      'backlog',
    ]);
    expect(cards((await page(workspaceOne)).columns)).toEqual([id]);
    const limited = await save({
      scope: { projects: ['HARB'] },
      filter: { categories: ['backlog'] },
      layout: 'board',
    });
    expect((await page(limited)).columns).toHaveLength(8);
    expect(cards((await page(limited)).columns)).toEqual([]);
  });

  it('gives a list view its total also with a limit', async () => {
    await structure();
    for (const title of ['One', 'Two', 'Three']) {
      await owner.task('HARB', title);
    }
    const view = await save({});
    const first = await page(view, 2);
    expect([first.tasks?.length, first.total]).toEqual([2, 3]);
    expect(first.columns).toBeUndefined();
  });
});

describe('the rules of an edit', () => {
  it('needs a name, a scope and a layout for a new view', async () => {
    await structure();
    const full = { name: 'N', scope: 'all', layout: 'list' };
    for (const field of ['name', 'scope', 'layout']) {
      const input = Object.fromEntries(Object.entries(full).filter(([key]) => key !== field));
      const [errorCode, message] = await refused(claude.use('save_view', input));
      expect([errorCode, message.includes(field)], message).toEqual(['invalid_input', true]);
      const [status, webCode, webMessage] = await refusedWeb(owner.post('/api/views', input));
      expect([status, webCode, webMessage.includes(field)]).toEqual([400, 'invalid_input', true]);
    }
    expect(await listProjects()).toEqual([]);
  });

  it('keeps an absent field, replaces a filter and clears with null', async () => {
    await structure();
    const view = await save({
      name: 'First',
      filter: { priorities: ['high'], text: 'light' },
      sort: { by: 'due', descending: true },
    });
    const first = await page(view);
    await edit(view, { name: 'Second' });
    expect(await page(view)).toEqual({ ...first, name: 'Second' });
    await edit(view, { filter: { claim: 'none' } });
    expect((await page(view)).filter).toEqual({ claim: 'none' });
    expect((await page(view)).sort).toEqual({ by: 'due', descending: true });
    await edit(view, { filter: null, sort: null });
    expect(await page(view)).toMatchObject({ name: 'Second', filter: {}, sort: null });
    await edit(view, { scope: { projects: ['HARB'] }, layout: 'board' });
    expect(await page(view)).toMatchObject({ scope: { projects: ['HARB'] }, layout: 'board' });
    await patch(`/api/views/${view}`, { name: 'Third', scope: 'all', layout: 'list' });
    expect(await page(view)).toMatchObject({ name: 'Third', scope: 'all', layout: 'list' });
    const [errorCode, message] = await refused(claude.use('save_view', { view }));
    expect([errorCode, message.length > 0]).toEqual(['invalid_input', true]);
    expect((await refusedWeb(owner.send('PATCH', `/api/views/${view}`, {}))).slice(0, 2)).toEqual([
      400,
      'invalid_input',
    ]);
  });

  it('refuses an unknown field, group and a wrong value, and changes nothing', async () => {
    await structure();
    const view = await save({ name: 'Kept' });
    const before = await page(view);
    const wrong: [Record<string, unknown>, string][] = [
      [{ surprise: 1 }, 'surprise'],
      [{ group: 'calendar' }, 'group'],
      [{ name: '' }, 'name'],
      [{ name: 'a\nb' }, 'name'],
      [{ name: 'x'.repeat(101) }, 'name'],
      [{ layout: 'timeline' }, 'layout'],
      [{ scope: 'none' }, 'scope'],
      [{ scope: {} }, 'scope'],
      [{ scope: { projects: [] } }, 'scope'],
      [{ scope: { workspaces: Array.from({ length: 51 }, () => 1) } }, 'scope'],
      [{ scope: { projects: ['HARB'], workspaces: [1] } }, 'scope'],
      [{ sort: { by: 'label' } }, 'sort'],
      [{ filter: { projects: ['HARB'] } }, 'projects'],
      [{ filter: { workspaces: [1] } }, 'workspaces'],
      [{ filter: { surprise: 1 } }, 'surprise'],
    ];
    for (const [input, field] of wrong) {
      const label = JSON.stringify(input);
      const [errorCode, message] = await refused(claude.use('save_view', { view, ...input }));
      expect(errorCode, label).toBe('invalid_input');
      expect(message, label).toContain(field);
      const web = await refusedWeb(owner.send('PATCH', `/api/views/${view}`, input));
      expect(web.slice(0, 2), label).toEqual([400, 'invalid_input']);
    }
    expect(await page(view)).toEqual(before);
    expect(await listProjects()).toHaveLength(1);
  });

  it('refuses an unknown view, project, workspace, status and key name', async () => {
    await structure();
    const view = await save({});
    const wrong: Record<string, unknown>[] = [
      { view: 999, name: 'N' },
      { view, scope: { projects: ['HARB', 'NOPE'] } },
      { view, scope: { workspaces: [999] } },
      { view, filter: { statuses: [999] } },
      { view, filter: { created_by: [{ kind: 'agent', name: 'Nobody' }] } },
    ];
    for (const input of wrong) {
      const label = JSON.stringify(input);
      expect((await refused(claude.use('save_view', input)))[0], label).toBe('not_found');
    }
    expect((await refused(claude.use('find', { view: 999 })))[0]).toBe('not_found');
    expect((await refused(claude.use('next_task', { view: 999 })))[0]).toBe('not_found');
    for (const answer of [
      owner.get('/api/views/999'),
      owner.send('PATCH', '/api/views/999', { name: 'N' }),
      owner.send('DELETE', '/api/views/999'),
      owner.post('/api/views', { name: 'N', scope: { projects: ['NOPE'] }, layout: 'list' }),
    ]) {
      expect((await refusedWeb(answer)).slice(0, 2)).toEqual([404, 'not_found']);
    }
    expect(await listProjects()).toHaveLength(1);
  });

  it('takes empty texts of a form as no value, and labels with commas', async () => {
    await structure();
    const { view } = (await post('/api/views', {
      name: 'Form',
      scope: 'all',
      layout: 'list',
      filter: { text: '', labels: ' a, b ', due: '', completed: '', claim: '' },
    })) as { view: number };
    expect((await page(view)).filter).toEqual({ labels: ['a', 'b'] });
    await patch(`/api/views/${view}`, {
      filter: { labels: '', due: { from: '2027-01-05', to: '' } },
    });
    expect((await page(view)).filter).toEqual({ due: { from: '2027-01-05' } });
  });
});

describe('R-067: a view for a key keeps its tasks', () => {
  it('selects by the number of the key, and shows its name of now', async () => {
    await structure();
    const byCodex = await proposed(codex, { project: 'HARB', title: 'By Codex' });
    const view = await save({ filter: { created_by: [{ kind: 'agent', name: 'Codex' }] } });
    expect(await shown(view)).toEqual([byCodex]);
    await patch(`/api/keys/${codexKey}`, { name: 'Gemini' });
    await post(`/api/keys/${codexKey}/revoke`);
    const taken = await owner.key('codex-new');
    await patch(`/api/keys/${taken.number}`, { name: 'Codex2' });
    const other = await Agent.connect(docket, taken.key);
    await proposed(other, { project: 'HARB', title: 'By another' });
    expect(await shown(view)).toEqual([byCodex]);
    const renamed = { created_by: [{ kind: 'agent', name: 'Gemini', key: codexKey }] };
    expect((await page(view)).filter).toEqual(renamed);
    expect((await listProjects())[0]?.filter).toEqual(renamed);
  });

  it('names the creator of each view, and only the owner can delete one', async () => {
    await structure();
    await save({ name: 'By Claude' });
    await save({ name: 'By Codex' }, codex);
    await post('/api/views', { name: 'By the owner', scope: 'all', layout: 'list' });
    await patch(`/api/keys/${claudeKey}`, { name: 'Renamed' });
    const creators = [
      { kind: 'agent', name: 'Renamed' },
      { kind: 'agent', name: 'Codex' },
      { kind: 'owner' },
    ];
    expect((await listProjects()).map(({ created_by }) => created_by)).toEqual(creators);
    for (const [index, creator] of creators.entries()) {
      expect((await page(index + 1)).created_by).toEqual(creator);
    }
    const { key } = await owner.key('Deleter');
    const answer = await docket.call('/api/views/1', {
      method: 'DELETE',
      headers: { origin: docket.origin, authorization: `Bearer ${key}` },
    });
    expect(answer.status).toBe(401);
    const tools = (await claude.tools()).map(({ name }) => name);
    expect(tools.filter((name) => name.endsWith('_view'))).toEqual(['save_view']);
    expect(await listProjects()).toHaveLength(3);
  });

  it('runs a repeated request_id once, and refuses it with other input', async () => {
    await structure();
    const input = { name: 'Once', scope: 'all', layout: 'list', request_id: 'r1' };
    const first = await good(claude.use('save_view', input));
    expect(await good(claude.use('save_view', input))).toEqual(first);
    expect(await listProjects()).toHaveLength(1);
    const reused = await refused(claude.use('save_view', { ...input, name: 'Twice' }));
    expect(reused[0]).toBe('request_id_reused');
    expect(await listProjects()).toHaveLength(1);
  });

  it('logs the action and the number, never the name or the filter', async () => {
    await structure();
    const view = await save({ name: 'zzname', filter: { text: 'zzfilter', labels: ['zzlabel'] } });
    await edit(view, { name: 'zzother' });
    await claude.use('save_view', { view, filter: { statuses: [999] }, name: 'zzrefused' });
    const { view: mine } = (await post('/api/views', {
      name: 'zzmine',
      scope: 'all',
      layout: 'list',
    })) as { view: number };
    await patch(`/api/views/${mine}`, { name: 'zzmine2' });
    await remove(`/api/views/${mine}`);
    const entry = (actor: string, action: string, number: number): object =>
      expect.objectContaining({ actor, action, id: String(number), result: 'ok' }) as object;
    await expect
      .poll(() =>
        docket.log
          .split('\n')
          .filter((line) => line.startsWith('{'))
          .map((line) => JSON.parse(line) as { action: string; result: string })
          .filter(({ action, result }) => action.includes('view') && result === 'ok'),
      )
      .toEqual([
        entry('agent', 'save_view', view),
        entry('agent', 'save_view', view),
        entry('owner', 'create_view', mine),
        entry('owner', 'update_view', mine),
        entry('owner', 'delete_view', mine),
      ]);
    expect(docket.log).not.toContain('zz');
  });

  it('tells the open pages about each change', async () => {
    await structure();
    const live = await owner.live();
    await expect.poll(() => live.text()).toContain('retry');
    const messages = (): number => live.text().split('data:').length;
    let count = messages();
    const grew = async (): Promise<void> => {
      await expect.poll(messages, { timeout: 2_000 }).toBeGreaterThan(count);
      count = messages();
    };
    const view = await save({});
    await grew();
    await edit(view, { name: 'Other' });
    await grew();
    await remove(`/api/views/${view}`);
    await grew();
    live.close();
  });
});

describe('find with a view', () => {
  it('limits the view by query and filter, and goes on with a cursor until it changes', async () => {
    await structure();
    for (let count = 1; count <= 6; count++) {
      await owner.task('HARB', `needle ${count}`, '', count > 2 ? { priority: 'high' } : {});
    }
    await owner.task('ANCH', 'needle elsewhere', '', { priority: 'high' });
    await owner.task('HARB', 'other', '', { priority: 'high' });
    const view = await save({
      scope: { projects: ['HARB'] },
      filter: { priorities: ['high'] },
      sort: { by: 'title', descending: true },
    });
    const ask = { view, query: 'needle', filter: { categories: ['ready'] }, limit: 2 };
    const first = await find(ask);
    expect(idsOf(first.tasks)).toEqual(['HARB-6', 'HARB-5']);
    expect(first.total).toBe(4);
    const second = await find({ ...ask, cursor: first.cursor });
    expect(idsOf(second.tasks)).toEqual(['HARB-4', 'HARB-3']);
    expect(second.cursor).toBeNull();
    expect((await find({ view, query: 'needle 3' })).total).toBe(1);
    // A project filter narrows a view and never widens it.
    expect((await find({ view, filter: { projects: ['ANCH'] } })).total).toBe(0);

    for (const change of [
      { name: 'Renamed' },
      { filter: { priorities: ['high', 'low'] } },
      { sort: null },
    ]) {
      const fresh = await find(ask);
      await edit(view, change);
      const [errorCode] = await refused(claude.use('find', { ...ask, cursor: fresh.cursor }));
      expect(errorCode, JSON.stringify(change)).toBe('invalid_input');
    }
  });
});

describe('R-011: next_task with a view', () => {
  it('takes only the tasks of the view, in the order of work and not of the view', async () => {
    await structure();
    const alpha = await owner.task('HARB', 'alpha', '', { priority: 'low' });
    const zulu = await owner.task('HARB', 'zulu', '', { priority: 'high' });
    const urgent = await owner.task('ANCH', 'urgent elsewhere', '', { priority: 'urgent' });
    const view = await save({
      scope: { projects: ['HARB'] },
      sort: { by: 'title', descending: true },
    });
    expect((await good(claude.use('next_task', { view })))['task']).toMatchObject({ id: alpha });
    expect((await good(claude.use('next_task', { view })))['task']).toMatchObject({ id: zulu });
    const none = await good(claude.use('next_task', { view }));
    expect(none['task']).toBeNull();
    expect(none['next']).toMatch(/selection/i);
    expect((await good(claude.use('next_task')))['task']).toMatchObject({ id: urgent });
  });

  it('takes a view together with a project and a label', async () => {
    await structure();
    const tasks: string[] = [];
    for (const [key, priority, label] of [
      ['HARB', 'normal', 'mine'],
      ['HARB', 'high', 'other'],
      ['ANCH', 'high', 'mine'],
      ['HARB', 'high', 'mine'],
    ] as const) {
      const id = await owner.task(key, `${key} ${priority} ${label}`, '', { priority });
      await labelled(id, [label]);
      tasks.push(id);
    }
    const view = await save({ filter: { priorities: ['high'] } });
    const ask = { view, project: 'HARB', label: 'mine' };
    expect((await good(claude.use('next_task', ask)))['task']).toMatchObject({ id: tasks[3] });
    expect((await good(claude.use('next_task', ask)))['task']).toBeNull();
  });

  it('gives 20 parallel calls on 10 startable tasks of the view 10 different tasks', async () => {
    await structure();
    const wanted: string[] = [];
    for (let count = 0; count < 15; count++) {
      const id = await owner.task('HARB', `Task ${count}`, '', {
        priority: count < 10 ? 'high' : 'urgent',
      });
      if (count < 10) {
        wanted.push(id);
      }
    }
    const view = await save({ filter: { priorities: ['high'] } });
    const answers = await Promise.all(
      Array.from({ length: 20 }, (_, index) =>
        (index % 2 === 0 ? claude : codex).use('next_task', { view }),
      ),
    );
    expect(answers.every((answer) => answer.ok)).toBe(true);
    const taken = answers.flatMap((answer) =>
      answer.data.task === null ? [] : [answer.data.task.id],
    );
    expect(taken.toSorted()).toEqual(wanted.toSorted());
  });

  it('keeps a blocked task out, and a returned one in its place', async () => {
    await structure();
    const back = await owner.task('HARB', 'Returned', '', { priority: 'low' });
    const claim = await claimed(claude, back);
    await good(claude.use('ask_owner', { claim_id: claim, question: 'Which?' }));
    await post(`/api/tasks/${back}/answer`, { question: 1, text: 'This one' });
    const first = await owner.task('HARB', 'First', '', { priority: 'urgent' });
    const blocked = await owner.task('HARB', 'Blocked', '', { priority: 'urgent' });
    await patch(`/api/tasks/${blocked}`, { changes: { blocked_by: [first] } });
    const view = await save({ scope: { projects: ['HARB'] }, sort: { by: 'created' } });
    for (const id of [back, first, null]) {
      const next = await good(claude.use('next_task', { view }));
      expect(next['task'] === null ? null : (next['task'] as { id: string }).id).toBe(id);
    }
  });

  it('lists the stale tasks of the view only', async () => {
    await structure();
    const mine = await owner.task('HARB', 'Mine', '', { priority: 'high' });
    const other = await owner.task('HARB', 'Other');
    await claimed(claude, mine);
    await claimed(claude, other);
    docket.advance(121);
    const view = await save({ filter: { priorities: ['high'] } });
    const next = await good(codex.use('next_task', { view }));
    expect([next['task'], idsOf(next['stale'] as { id: string }[]), next['stale_total']]).toEqual([
      null,
      [mine],
      1,
    ]);
    expect(next['next']).toMatch(/selection/i);
    expect(next['next']).toContain('take_over');
  });
});

describe('archived projects', () => {
  it('are in a view only when its scope names the project, and next_task gives nothing', async () => {
    const second = await structure();
    const here = await owner.task('HARB', 'Here');
    const there = await owner.task('ANCH', 'There');
    const gone = await owner.task('PIER', 'Archived one');
    await patch('/api/projects/PIER', { archived: true });
    await patch(`/api/workspaces/${second}`, { archived: true });
    const all = await save({});
    expect(await shown(all)).toEqual([here]);
    expect(await shown(await save({ scope: { workspaces: [second] } }))).toEqual([]);
    expect(await shown(await save({ scope: { workspaces: [1] } }))).toEqual([here]);
    const named = await save({ scope: { projects: ['PIER', 'ANCH'] } });
    expect((await shown(named)).toSorted()).toEqual([gone, there].toSorted());
    const board = await save({ scope: { projects: ['PIER'] }, layout: 'board' });
    expect(cards((await page(board)).columns)).toEqual([gone]);
    expect((await good(claude.use('next_task', { view: named })))['task']).toBeNull();
  });
});

/** How the database and its index keep a word, as the bytes of a file show them. */
const folded = (word: string): string => word.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const asStored = (word: string): string => Buffer.from(word).toString('latin1');

function expectGone(words: string[]): void {
  const bytes = docket.storedBytes();
  for (const word of words) {
    expect(bytes, word).not.toContain(asStored(word));
    expect(bytes, word).not.toContain(asStored(folded(word)));
  }
}

describe('what a view names can be deleted', () => {
  it('a status selects nothing then, and the view does not fail', async () => {
    await structure();
    const playtest = await addStatus('HARB', 'review', 'Playtest');
    const id = await owner.task('HARB', 'A task');
    await owner.task('HARB', 'Ready one');
    await submit(claude, await claimed(claude, id));
    await approve(codex, id);
    await post(`/api/tasks/${id}/column`, { column: playtest });
    const review = (await page(await save({ filter: { categories: ['review'] } }))).tasks;
    expect(idsOf(review ?? [])).toEqual([id]);
    const only = await save({ filter: { statuses: [playtest] } });
    const board = await save({
      scope: { projects: ['HARB'] },
      filter: { statuses: [playtest] },
      layout: 'board',
    });
    expect(await shown(only)).toEqual([id]);
    const target = (
      (await ok(owner.get('/api/projects/HARB'))) as {
        statuses: { status: number; name: string }[];
      }
    ).statuses.find(({ name }) => name === 'Review')?.status;
    await remove(`/api/projects/HARB/statuses/${playtest}`, { target });

    expect(await shown(only)).toEqual([]);
    expect(cards((await page(board)).columns)).toEqual([]);
    expect((await page(only)).filter).toEqual({ statuses: [] });
    expect((await listProjects()).find(({ view }) => view === only)?.filter).toEqual({
      statuses: [],
    });
    expect((await good(claude.use('next_task', { view: only })))['task']).toBeNull();
    // An edit of the name keeps the filter, and so does one that sends it back.
    await edit(only, { name: 'Still nothing' });
    expect(await shown(only)).toEqual([]);
    await patch(`/api/views/${only}`, { filter: { statuses: [], priorities: ['normal'] } });
    expect(await shown(only)).toEqual([]);
  });

  it('a project leaves the scopes, also from the bytes of the database', async () => {
    await structure();
    await project('Gone', 'ZZGONE', 1);
    const here = await owner.task('HARB', 'Here');
    const both = await save({ scope: { projects: ['HARB', 'ZZGONE'] } });
    const last = await save({ scope: { projects: ['ZZGONE'] } });
    const board = await save({ scope: { projects: ['ZZGONE'] }, layout: 'board' });
    expect(docket.storedBytes()).toContain('ZZGONE');
    await remove('/api/projects/ZZGONE', { key: 'ZZGONE' });
    expectGone(['ZZGONE']);
    expect((await page(both)).scope).toEqual({ projects: ['HARB'] });
    expect(await shown(both)).toEqual([here]);
    expect((await page(last)).scope).toEqual({ projects: [] });
    expect(await shown(last)).toEqual([]);
    expect(cards((await page(board)).columns)).toEqual([]);
    expect((await good(claude.use('next_task', { view: last })))['task']).toBeNull();
    // The key is free again, and the old views do not take the new project.
    await project('New', 'ZZGONE', 1);
    await owner.task('ZZGONE', 'New task');
    expect(await shown(last)).toEqual([]);
    expect(await shown(both)).toEqual([here]);
  });

  it('a workspace selects nothing then', async () => {
    await structure();
    const spare = await workspace('Spare');
    const here = await owner.task('HARB', 'Here');
    const only = await save({ scope: { workspaces: [spare] } });
    const both = await save({ scope: { workspaces: [spare, 1] } });
    await remove(`/api/workspaces/${spare}`);
    expect((await page(only)).scope).toEqual({ workspaces: [] });
    expect(await shown(only)).toEqual([]);
    expect((await page(both)).scope).toEqual({ workspaces: [1] });
    expect(await shown(both)).toEqual([here]);
    const listed = await listProjects();
    expect(listed.map(({ scope }) => scope)).toEqual([{ workspaces: [] }, { workspaces: [1] }]);
  });
});

describe('R-006: the owner deletes a view', () => {
  it('leaves only an entry, also after earlier edits', async () => {
    await structure();
    const words = ['Žlutozelený', 'Čmeláček', 'Řeřichový', 'Ďábelský'] as const;
    const view = await save({ name: words[0], filter: { text: words[1] } });
    await edit(view, { name: words[2], filter: { labels: [words[3]] } });
    expect(docket.storedBytes()).toContain(asStored(words[3]));
    await remove(`/api/views/${view}`);
    expectGone([...words]);
    expect((await refusedWeb(owner.get(`/api/views/${view}`))).slice(0, 2)).toEqual([
      404,
      'not_found',
    ]);
    expect(await ok(owner.get('/api/projects'))).toMatchObject({
      views: [],
      deleted: [{ kind: 'view', by: { kind: 'owner' } }],
    });
    // The number is never used again.
    expect(await save({})).toBe(view + 1);
  });
});

describe('list_projects', () => {
  it('has each view with all its parts', async () => {
    await structure();
    const view = await save({
      name: 'Mine',
      scope: { projects: ['HARB'] },
      filter: { priorities: ['high'] },
      sort: { by: 'due' },
      layout: 'board',
    });
    expect(await listProjects()).toEqual([
      {
        view,
        name: 'Mine',
        scope: { projects: ['HARB'] },
        filter: { priorities: ['high'] },
        sort: { by: 'due', descending: false },
        group: null,
        layout: 'board',
        created_by: { kind: 'agent', name: 'Claude' },
      },
    ]);
  });

  it('with a workspace, has the views of all and those that touch it', async () => {
    const second = await structure();
    await save({ name: 'all' });
    await save({ name: 'first workspace', scope: { workspaces: [1] } });
    await save({ name: 'second workspace', scope: { workspaces: [second] } });
    await save({ name: 'both', scope: { workspaces: [1, second] } });
    await save({ name: 'harbor', scope: { projects: ['HARB'] } });
    await save({ name: 'anchor and pier', scope: { projects: ['ANCH', 'PIER'] } });
    const names = async (input: Record<string, unknown>): Promise<string[]> =>
      (await listProjects(input)).map(({ name }) => name);
    expect(await names({ workspace: second })).toEqual([
      'all',
      'second workspace',
      'both',
      'anchor and pier',
    ]);
    expect(await names({ workspace: 1 })).toEqual([
      'all',
      'first workspace',
      'both',
      'harbor',
      'anchor and pier',
    ]);
    expect(await names({})).toHaveLength(6);
  });

  it('lists 60 of the longest views in parts, each one once', async () => {
    await open();
    const keys = Array.from({ length: 50 }, (_, index) => `ZZZZZZZZ${10 + index}`);
    for (const key of keys) {
      await owner.project('P', key);
    }
    const statuses = (
      (await ok(owner.get(`/api/projects/${keys[0]}`))) as { statuses: { status: number }[] }
    ).statuses.map(({ status }) => status);
    const quoted = '"'.repeat(40);
    await owner.key(quoted);
    const fifty = <Value>(value: (index: number) => Value): Value[] =>
      Array.from({ length: 50 }, (_, index) => value(index));
    const longest = {
      name: '"'.repeat(100),
      scope: { projects: keys },
      filter: {
        text: '\u0001'.repeat(200),
        categories: fifty(() => 'cancelled'),
        statuses: fifty((index) => statuses[index % statuses.length]),
        priorities: fifty(() => 'urgent'),
        labels: fifty((index) => `${'"'.repeat(38)}${10 + index}`),
        due: { from: '2027-01-01', to: '2027-12-31' },
        completed: { from: '2027-01-01', to: '2027-12-31' },
        created_by: fifty(() => ({ kind: 'agent', name: quoted })),
        claim: 'stale',
      },
      sort: { by: 'priority', descending: true },
      layout: 'board',
    };
    for (let count = 0; count < 60; count++) {
      await save(longest);
    }
    const listed = await listProjects();
    expect(listed.map(({ view }) => view)).toEqual(Array.from({ length: 60 }, (_, i) => i + 1));
    expect(listed[59]).toMatchObject({ filter: longest.filter, scope: longest.scope });
  }, 120_000);
});

describe('a database of version 10', () => {
  it('opens with its data, keeps its search, and takes a view', async () => {
    await open({ database: 'version-10.sql' });
    const search = async (query: string): Promise<string[]> => idsOf((await find({ query })).tasks);
    expect(await search('pojistka')).toEqual(['HARB-1']);
    expect(await search('zvon')).toEqual(['ANCH-1']);

    const before = new Database(':memory:');
    before.pragma('foreign_keys = OFF');
    before.exec(readFileSync(join(import.meta.dirname, '../fixtures/version-10.sql'), 'utf8'));
    const after = new Database(join(docket.data, 'docket.db'), { readonly: true });
    const tables = before
      .prepare<[], string>(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
         AND name NOT LIKE 'search%' AND name NOT IN ('settings', 'sessions', 'login_failures', 'keys')`,
      )
      .pluck()
      .all();
    expect(tables.length).toBeGreaterThan(15);
    for (const table of tables) {
      const columns = before
        .prepare<[string], string>('SELECT name FROM pragma_table_info(?)')
        .pluck()
        .all(table)
        // The one order of version 28 replaces these (SPEC.md, R-087).
        .filter((column) => !['projects.position', 'tasks.returned'].includes(`${table}.${column}`))
        .map((column) => `"${column}"`)
        .join(', ');
      const rows = `SELECT ${columns} FROM ${table} ORDER BY rowid`;
      expect(after.prepare(rows).all(), table).toEqual(before.prepare(rows).all());
    }
    const words = 'SELECT rowid, text, task FROM search ORDER BY rowid';
    expect(after.prepare(words).all()).toEqual(before.prepare(words).all());
    expect(after.pragma('foreign_key_check')).toEqual([]);
    expect(after.pragma('integrity_check', { simple: true })).toBe('ok');
    before.close();
    after.close();

    const view = await save({ filter: { priorities: ['urgent'] } });
    expect(await shown(view)).toEqual(['HARB-1']);
    expect(code(await claude.use('next_task', { view }))).toBe('ok');
  });
});

describe('a database of version 11', () => {
  it('opens with its data and keeps its views', async () => {
    await open({ database: 'version-11.sql' });
    const before = new Database(':memory:');
    before.pragma('foreign_keys = OFF');
    before.exec(readFileSync(join(import.meta.dirname, '../fixtures/version-11.sql'), 'utf8'));
    const after = new Database(join(docket.data, 'docket.db'), { readonly: true });
    const tables = before
      .prepare<[], string>(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
         AND name NOT LIKE 'search%' AND name NOT IN ('settings', 'sessions', 'login_failures', 'keys')`,
      )
      .pluck()
      .all();
    expect(tables).toContain('views');
    for (const table of tables) {
      const columns = before
        .prepare<[string], string>('SELECT name FROM pragma_table_info(?)')
        .pluck()
        .all(table)
        // The one order of version 28 replaces these (SPEC.md, R-087).
        .filter((column) => !['projects.position', 'tasks.returned'].includes(`${table}.${column}`))
        .map((column) => `"${column}"`)
        .join(', ');
      const rows = `SELECT ${columns} FROM ${table} ORDER BY rowid`;
      expect(after.prepare(rows).all(), table).toEqual(before.prepare(rows).all());
    }
    expect(after.pragma('foreign_key_check')).toEqual([]);
    expect(after.pragma('integrity_check', { simple: true })).toBe('ok');
    before.close();
    after.close();

    const listed = await listProjects();
    expect(listed.map(({ name }) => name)).toEqual([
      'Urgent everywhere',
      'Harbor by due',
      'Údržba',
      'All tasks',
      'Two boards',
    ]);
    expect(await ok(owner.get('/api/views/1'))).toMatchObject({ group: null, by: 'category' });
    expect(await ok(owner.get('/api/views/5'))).toMatchObject({ group: null, by: 'category' });
    for (const view of await listProjects()) {
      expect(view).toHaveProperty('group', null);
    }
    expect(await shown(2)).not.toEqual([]);
    expect(cards((await page(1)).columns)).toEqual(['HARB-1']);
  });
});

describe('a database of version 12', () => {
  it('opens with its data and keeps its grouped views', async () => {
    await open({ database: 'version-12.sql' });
    const before = new Database(':memory:');
    before.pragma('foreign_keys = OFF');
    before.exec(readFileSync(join(import.meta.dirname, '../fixtures/version-12.sql'), 'utf8'));
    const after = new Database(join(docket.data, 'docket.db'), { readonly: true });
    const tables = before
      .prepare<[], string>(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
         AND name NOT LIKE 'search%' AND name NOT IN ('settings', 'sessions', 'login_failures', 'keys')`,
      )
      .pluck()
      .all();
    expect(tables).toContain('deletions');
    for (const table of tables) {
      const columns = before
        .prepare<[string], string>('SELECT name FROM pragma_table_info(?)')
        .pluck()
        .all(table)
        // The one order of version 28 replaces these (SPEC.md, R-087).
        .filter((column) => !['projects.position', 'tasks.returned'].includes(`${table}.${column}`))
        .map((column) => `"${column}"`)
        .join(', ');
      const rows = `SELECT ${columns} FROM ${table} ORDER BY rowid`;
      expect(after.prepare(rows).all(), table).toEqual(before.prepare(rows).all());
    }
    const words = 'SELECT rowid, text, task FROM search ORDER BY rowid';
    expect(after.prepare(words).all()).toEqual(before.prepare(words).all());
    expect(after.pragma('foreign_key_check')).toEqual([]);
    expect(after.pragma('integrity_check', { simple: true })).toBe('ok');
    before.close();
    after.close();

    expect(await ok(owner.get('/api/views/1'))).toMatchObject({ group: 'priority' });
    expect(await ok(owner.get('/api/views/6'))).toMatchObject({ name: 'By label', group: 'label' });
  });
});

describe('R-067: a filter that is sent back keeps its key', () => {
  it('after the key was renamed and another key has its old name', async () => {
    await structure();
    const byCodex = await proposed(codex, { project: 'HARB', title: 'By Codex' });
    const view = await save({ filter: { created_by: [{ kind: 'agent', name: 'Codex' }] } });
    const before = (await page(view)).filter;

    await patch(`/api/keys/${codexKey}`, { name: 'Codex2' });
    const taken = await owner.key('Codex');
    const other = await Agent.connect(docket, taken.key);
    await proposed(other, { project: 'HARB', title: 'By the new Codex' });

    const now = { created_by: [{ kind: 'agent', name: 'Codex2', key: codexKey }] };
    await edit(view, { filter: before });
    expect((await page(view)).filter).toEqual(now);
    expect(await shown(view)).toEqual([byCodex]);
    await patch(`/api/views/${view}`, { filter: before });
    expect((await listProjects())[0]?.filter).toEqual(now);
    expect(await shown(view)).toEqual([byCodex]);
    expect(idsOf((await find({ filter: before })).tasks)).toEqual([byCodex]);
  });

  it('takes a key number alone, and refuses an unknown one', async () => {
    await structure();
    const byCodex = await proposed(codex, { project: 'HARB', title: 'By Codex' });
    const view = await save({ filter: { created_by: [{ kind: 'agent', key: codexKey }] } });
    expect(await shown(view)).toEqual([byCodex]);
    expect((await page(view)).filter).toEqual({
      created_by: [{ kind: 'agent', name: 'Codex', key: codexKey }],
    });

    const filter = { created_by: [{ kind: 'agent', name: 'Codex', key: 999 }] };
    for (const call of [
      claude.use('save_view', { view, filter }),
      claude.use('find', { filter }),
    ]) {
      const [error, message] = await refused(call);
      expect(error).toBe('not_found');
      expect(message).toContain('filter.created_by');
    }
    const web = await refusedWeb(owner.send('PATCH', `/api/views/${view}`, { filter }));
    expect(web.slice(0, 2)).toEqual([404, 'not_found']);
    expect(web[2]).toContain('filter.created_by');
    expect(await shown(view)).toEqual([byCodex]);
  });
});
