// Slice 16, part B: tasks by milestone in the filter, views, boards and lists
// (R-006, R-015, R-034 to R-036, AC-034 to AC-036).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Agent, Docket, type Owner, type ToolResult } from '../support/docket.ts';

interface Mini {
  milestone: number;
  name: string;
}

interface Row {
  id: string;
  milestone: Mini | null;
}

interface Card {
  id: string;
  moves: { column: string; comment: boolean }[];
}

interface Column {
  column: string;
  name: string;
  total: number;
  cards: Card[];
}

interface ViewPage {
  filter: { milestones?: (number | 'none')[] };
  filter_milestones: { milestone: number; name: string; project: string }[];
  by: string;
  columns: Column[];
  tasks: Row[];
}

interface WebTask {
  milestone: Mini | null;
  activity: { by: { kind: string }; change: { field: string; old: string; new: string } | null }[];
}

let docket: Docket;
let owner: Owner;
let claude: Agent;

beforeEach(async () => {
  docket = await Docket.start();
  owner = await docket.login();
  claude = await Agent.connect(docket, (await owner.key('Claude')).key);
  await owner.project('Harbor', 'HARB');
  await owner.project('Anchor', 'ANCH');
});

afterEach(async () => {
  await docket.stop();
});

async function ok(method: string, path: string, body: unknown = {}): Promise<unknown> {
  const { status, text, json } = await owner.send(method, path, body);
  expect(status, text).toBeLessThan(300);
  return json();
}

async function read(path: string): Promise<unknown> {
  const { status, text, json } = await owner.get(path);
  expect(status, text).toBe(200);
  return json();
}

/** The status, the code and the message of a refused request of the owner. */
async function refusedWeb(
  method: string,
  path: string,
  body: unknown = {},
): Promise<[number, string, string]> {
  const { status, json } = await owner.send(method, path, body);
  const { error } = json() as { error: { code: string; message: string } };
  return [status, error.code, error.message];
}

async function use<Data>(name: string, input: Record<string, unknown> = {}): Promise<Data> {
  const result: ToolResult = await claude.use(name, input);
  const text = JSON.stringify(result.data);
  expect(result.ok, text).toBe(true);
  expect(text.length).toBeLessThanOrEqual(20_000);
  return result.data as unknown as Data;
}

async function refusal(name: string, input: Record<string, unknown>): Promise<[string, string]> {
  const result = await claude.use(name, input);
  expect(result.ok, JSON.stringify(result.data)).toBe(false);
  return [result.data.error.code, result.data.error.message];
}

async function milestone(project: string, name: string, horizon = 'now'): Promise<number> {
  return (await use<{ milestone: number }>('save_milestone', { project, name, horizon })).milestone;
}

const assign = async (id: string, number: number | null): Promise<unknown> =>
  ok('PATCH', `/api/tasks/${id}`, { changes: { milestone: number ?? '' } });

async function add(project: string, title: string, number?: number): Promise<string> {
  const id = await owner.task(project, title);
  if (number !== undefined) {
    await assign(id, number);
  }
  return id;
}

/** Two projects with a milestone of the same name, and tasks with and without one. */
async function prepare(): Promise<{
  pier: number;
  dock: number;
  other: number;
  a: string;
  b: string;
  c: string;
  d: string;
  e: string;
}> {
  const pier = await milestone('HARB', 'Pier');
  const dock = await milestone('HARB', 'Dock', 'next');
  const other = await milestone('ANCH', 'Pier');
  const a = await add('HARB', 'Alpha', pier);
  const b = await add('HARB', 'Bravo', dock);
  const c = await add('HARB', 'Charlie');
  const d = await add('ANCH', 'Delta', other);
  const e = await add('ANCH', 'Echo');
  return { pier, dock, other, a, b, c, d, e };
}

const sorted = (ids: string[]): string[] => ids.toSorted();

async function found(input: Record<string, unknown>): Promise<string[]> {
  const data = await use<{ tasks: Row[] }>('find', { limit: 200, ...input });
  return data.tasks.map(({ id }) => id);
}

const by = async (milestones: (number | string)[]): Promise<string[]> =>
  sorted(await found({ filter: { milestones } }));

async function webFound(params: Record<string, string>): Promise<Row[]> {
  const query = new URLSearchParams(params).toString();
  return ((await read(`/api/find?${query}`)) as { tasks: Row[] }).tasks;
}

async function save(input: Record<string, unknown> = {}): Promise<number> {
  const data = await use<{ view: number }>('save_view', {
    name: 'A view',
    scope: 'all',
    layout: 'list',
    ...input,
  });
  return data.view;
}

const page = async (view: number): Promise<ViewPage> =>
  (await read(`/api/views/${view}`)) as ViewPage;
const shown = async (view: number): Promise<string[]> =>
  (await page(view)).tasks.map(({ id }) => id);
const task = async (id: string): Promise<WebTask> => (await read(`/api/tasks/${id}`)) as WebTask;
const of = async (id: string): Promise<number | null> =>
  (await task(id)).milestone?.milestone ?? null;

async function changes(id: string): Promise<[string, string, string][]> {
  return (await task(id)).activity
    .filter((entry) => entry.change?.field === 'milestone')
    .map(({ by: actor, change }): [string, string, string] => [
      actor.kind,
      change?.old ?? '',
      change?.new ?? '',
    ])
    .toReversed();
}

describe('AC-034: the filter by milestone', () => {
  it('selects exactly the expected tasks, through find, the API and a view', async () => {
    const { pier, dock, other, a, b, c, d, e } = await prepare();
    const cases: [(number | string)[], string[]][] = [
      [[pier], [a]],
      [
        [pier, other],
        [a, d],
      ],
      [['none'], [c, e]],
      [
        [dock, 'none'],
        [b, c, e],
      ],
    ];
    for (const [milestones, expected] of cases) {
      const label = JSON.stringify(milestones);
      expect(await by(milestones), label).toEqual(sorted(expected));
      const web = await webFound({ filter: JSON.stringify({ milestones }) });
      expect(sorted(web.map(({ id }) => id)), label).toEqual(sorted(expected));
      const view = await save({ filter: { milestones } });
      expect(sorted(await shown(view)), label).toEqual(sorted(expected));
      expect(sorted(await found({ view })), label).toEqual(sorted(expected));
      expect((await page(view)).filter, label).toEqual({ milestones });
    }
    expect(await found({ filter: { milestones: [pier, 'none'], projects: ['ANCH'] } })).toEqual([
      e,
    ]);
  });

  it('is made by the owner too, and names its milestones with their projects', async () => {
    const { pier, other, a, d } = await prepare();
    const { view } = (await ok('POST', '/api/views', {
      name: 'Mine',
      scope: 'all',
      layout: 'list',
      filter: { milestones: [pier, other] },
    })) as { view: number };
    expect(sorted(await shown(view))).toEqual(sorted([a, d]));
    expect((await page(view)).filter_milestones).toEqual([
      { milestone: pier, name: 'Pier', project: 'Harbor' },
      { milestone: other, name: 'Pier', project: 'Anchor' },
    ]);
  });

  it('refuses an unknown number and a wrong value', async () => {
    await prepare();
    const view = await save();
    for (const [tool, input] of [
      ['find', { filter: { milestones: [99] } }],
      ['save_view', { view, filter: { milestones: [99] } }],
    ] as const) {
      const [code, message] = await refusal(tool, input);
      expect(code).toBe('not_found');
      expect(message).toContain('filter.milestones: there is no milestone 99');
    }
    for (const milestones of [[], ['Pier'], [0], 'none']) {
      const [code, message] = await refusal('find', { filter: { milestones } });
      expect(code, JSON.stringify(milestones)).toBe('invalid_input');
      expect(message).toContain('milestones');
    }
    const filter = JSON.stringify({ milestones: [99] });
    const web = await refusedWeb('GET', `/api/find?${new URLSearchParams({ filter }).toString()}`);
    expect(web.slice(0, 2)).toEqual([404, 'not_found']);
    expect((await page(view)).filter).toEqual({});
  });

  it('limits next_task through a view', async () => {
    const { dock, b } = await prepare();
    const view = await save({ filter: { milestones: [dock] } });
    const next = await use<{ task: Row }>('next_task', { view });
    expect(next.task.id).toBe(b);
    expect(next.task.milestone).toMatchObject({ milestone: dock, name: 'Dock' });
  });

  it('keeps the number, so a new name changes nothing', async () => {
    const { pier, a } = await prepare();
    const view = await save({ filter: { milestones: [pier] } });
    await use('save_milestone', { milestone: pier, name: 'Quay' });
    expect(await shown(view)).toEqual([a]);
    expect((await page(view)).tasks[0]?.milestone).toEqual({ milestone: pier, name: 'Quay' });
    expect((await page(view)).filter_milestones).toEqual([
      { milestone: pier, name: 'Quay', project: 'Harbor' },
    ]);
  });

  it('leaves out the tasks of an archived project, and keeps its milestone', async () => {
    const { other, d } = await prepare();
    const view = await save({ filter: { milestones: [other] } });
    const named = await save({ scope: { projects: ['ANCH'] }, filter: { milestones: [other] } });
    await ok('PATCH', '/api/projects/ANCH', { archived: true });
    expect(await shown(view)).toEqual([]);
    expect((await page(view)).filter).toEqual({ milestones: [other] });
    expect(await shown(named)).toEqual([d]);
    expect(await by([other])).toEqual([]);
  });
});

describe('R-006: a view with a deleted milestone', () => {
  it('selects nothing then, never more, and keeps no word of it', async () => {
    const { pier, a, c, e } = await prepare();
    await use('save_milestone', { milestone: pier, name: 'Zyzzyva' });
    const only = await save({ filter: { milestones: [pier] } });
    const both = await save({ filter: { milestones: [pier, 'none'] } });
    const before = sorted(await shown(both));
    expect(before).toEqual(sorted([a, c, e]));
    await ok('DELETE', `/api/projects/HARB/milestones/${pier}`);

    expect(await shown(only)).toEqual([]);
    expect(await found({ view: only })).toEqual([]);
    expect(await page(only)).toMatchObject({ filter: { milestones: [] }, filter_milestones: [] });
    const listed = await use<{ views: { view: number; filter: object }[] }>('list_projects');
    expect(listed.views.find(({ view }) => view === only)?.filter).toEqual({ milestones: [] });
    expect((await use<{ task: Row | null }>('next_task', { view: only })).task).toBeNull();
    // An edit of the name keeps the filter, and so does one that sends it back.
    await ok('PATCH', `/api/views/${only}`, { name: 'Still nothing' });
    await ok('PATCH', `/api/views/${only}`, { filter: { milestones: [] } });
    expect(await shown(only)).toEqual([]);
    expect(sorted(await shown(both))).toEqual(before);
    expect((await page(both)).filter).toEqual({ milestones: ['none'] });
    expect(docket.storedBytes()).not.toContain('Zyzzyva');
    expect(docket.storedBytes()).not.toContain('zyzzyva');
  });
});

describe('the short rows', () => {
  it('give the milestone with its number and name only', async () => {
    const { pier, a, c } = await prepare();
    const rows = (await use<{ tasks: Row[] }>('find', { limit: 200 })).tasks;
    const rowOf = (list: Row[], id: string): Row | undefined => list.find((row) => row.id === id);
    expect(rowOf(rows, a)?.milestone).toEqual({ milestone: pier, name: 'Pier' });
    expect(rowOf(rows, c)?.milestone).toBeNull();
    const project = (await read('/api/projects/HARB')) as { tasks: Row[] };
    expect(rowOf(project.tasks, a)?.milestone).toEqual({ milestone: pier, name: 'Pier' });
    expect(rowOf(await webFound({}), a)?.milestone).toEqual({ milestone: pier, name: 'Pier' });
  });

  it('R-015: keeps each answer below the limit with long names', async () => {
    const number = await milestone('HARB', 'n'.repeat(100));
    const ids: string[] = [];
    for (let batch = 0; batch < 6; batch += 1) {
      const tasks = Array.from({ length: 20 }, (_, index) => ({
        project: 'HARB',
        title: `Task ${batch}-${index}`,
        milestone: number,
      }));
      const made = await use<{ tasks: Row[] }>('create_tasks', { tasks });
      ids.push(...made.tasks.map(({ id }) => id));
    }
    const all: string[] = [];
    let cursor: string | null = null;
    do {
      const data: { tasks: Row[]; cursor: string | null } = await use('find', {
        limit: 200,
        filter: { milestones: [number] },
        ...(cursor === null ? {} : { cursor }),
      });
      all.push(...data.tasks.map(({ id }) => id));
      cursor = data.cursor;
    } while (cursor !== null);
    expect(sorted(all)).toEqual(sorted(ids));
  });
});

describe('the sort by milestone', () => {
  it('has the order of the lists, and the tasks without one last in both directions', async () => {
    const { pier, a, b, c, d, e } = await prepare();
    const order = async (descending: boolean): Promise<string[]> => {
      const view = await save({ sort: { by: 'milestone', descending } });
      return shown(view);
    };
    const without = [c, e];
    expect((await order(false)).slice(0, 3)).toEqual([a, d, b]);
    expect(sorted((await order(false)).slice(3))).toEqual(sorted(without));
    expect((await order(true)).slice(0, 3)).toEqual([b, d, a]);
    expect(sorted((await order(true)).slice(3))).toEqual(sorted(without));
    // A reached milestone comes after the open ones.
    await use('save_milestone', { milestone: pier, state: 'reached' });
    expect((await webFound({ sort: 'milestone' })).map(({ id }) => id).slice(0, 3)).toEqual([
      d,
      b,
      a,
    ]);
  });
});

const columnNames = (columns: Column[]): [string, string][] =>
  columns.map(({ column, name }) => [column, name]);

function cardIn(columns: Column[], column: number | '', id: string): Card {
  const card = columns
    .find((other) => other.column === String(column))
    ?.cards.find((other) => other.id === id);
  if (card === undefined) {
    throw new Error(`There is no card ${id} in ${column}.`);
  }
  return card;
}

const targets = (card: Card): string[] => card.moves.map(({ column }) => column);

describe('AC-035: the board by milestone', () => {
  it('has a column for each milestone of the scope, and one for tasks without', async () => {
    const { pier, dock, other, a, c } = await prepare();
    const view = await save({ layout: 'board', group: 'milestone' });
    const board = await page(view);
    expect(board.by).toBe('milestone');
    expect(columnNames(board.columns)).toEqual([
      [String(pier), 'Harbor: Pier'],
      [String(other), 'Anchor: Pier'],
      [String(dock), 'Harbor: Dock'],
      ['', 'No milestone'],
    ]);
    expect(board.columns.map(({ total }) => total)).toEqual([1, 1, 1, 2]);
    expect(targets(cardIn(board.columns, pier, a))).toEqual([String(dock), '']);
    expect(targets(cardIn(board.columns, '', c))).toEqual([String(pier), String(dock)]);

    const one = await save({ layout: 'board', group: 'milestone', scope: { projects: ['HARB'] } });
    expect(columnNames((await page(one)).columns)).toEqual([
      [String(pier), 'Pier'],
      [String(dock), 'Dock'],
      ['', 'No milestone'],
    ]);
  });

  it('has a reached milestone only with a shown task, and none of an archived project', async () => {
    const { pier, dock, a, b } = await prepare();
    const empty = await milestone('HARB', 'Empty', 'later');
    const reached = await milestone('HARB', 'Old', 'later');
    await use('save_milestone', { milestone: reached, state: 'reached' });
    await use('save_milestone', { milestone: pier, state: 'reached' });
    await ok('PATCH', '/api/projects/ANCH', { archived: true });
    const view = await save({ layout: 'board', group: 'milestone' });
    expect((await page(view)).columns.map(({ column }) => column)).toEqual(
      [dock, empty, pier].map(String).toSpliced(3, 0, ''),
    );
    expect(cardIn((await page(view)).columns, pier, a).id).toBe(a);
    await use('save_view', { view, filter: { milestones: [dock] } });
    expect((await page(view)).columns.map(({ column }) => column)).toEqual([
      String(dock),
      String(empty),
      '',
    ]);
    expect(cardIn((await page(view)).columns, dock, b).id).toBe(b);
  });

  it('changes the milestone with a move, and records it', async () => {
    const { pier, dock, a } = await prepare();
    await ok('POST', `/api/tasks/${a}/group`, { group: 'milestone', to: String(dock) });
    expect(await of(a)).toBe(dock);
    await ok('POST', `/api/tasks/${a}/group`, { group: 'milestone', to: '' });
    expect(await of(a)).toBeNull();
    await docket.restart();
    expect(await of(a)).toBeNull();
    expect((await changes(a)).slice(-2)).toEqual([
      ['owner', `#${pier} Pier`, `#${dock} Dock`],
      ['owner', `#${dock} Dock`, ''],
    ]);
    expect(pier).not.toBe(dock);
  });

  it('refuses a milestone of another project and an unknown one, and changes nothing', async () => {
    const { pier, other, a } = await prepare();
    const path = `/api/tasks/${a}/group`;
    const refused = await refusedWeb('POST', path, { group: 'milestone', to: String(other) });
    expect(refused[1]).toBe('not_allowed');
    expect(refused[2]).toContain('cannot be moved to another project');
    const unknown = await refusedWeb('POST', path, { group: 'milestone', to: '99' });
    expect(unknown.slice(0, 2)).toEqual([404, 'not_found']);
    expect(await of(a)).toBe(pier);
  });
});

interface Choices {
  milestones: { milestone: number | null; name: string }[];
}

const NONE = { milestone: null, name: 'None' };

const choices = async (tasks: string[]): Promise<Choices['milestones']> =>
  ((await ok('POST', '/api/tasks/choices', { tasks })) as Choices).milestones;

const change = async (tasks: string[], number: number | null): Promise<string[]> =>
  (
    (await ok('POST', '/api/tasks/changes', { tasks, changes: { milestone: number } })) as {
      changed: string[];
    }
  ).changed;

describe('AC-036: the milestone of several tasks', () => {
  it('offers what the tasks can all get', async () => {
    const { pier, dock, a, b, c, d, e } = await prepare();
    const harbor = [
      { milestone: pier, name: 'Pier' },
      { milestone: dock, name: 'Dock' },
    ];
    expect(await choices([a, b])).toEqual([...harbor, NONE]);
    expect(await choices([c])).toEqual(harbor);
    expect(await choices([a])).toEqual([harbor[1], NONE]);
    expect(await choices([a, d])).toEqual([NONE]);
    expect(await choices([c, e])).toEqual([]);
  });

  it('changes each, and records each', async () => {
    const { pier, dock, a, c } = await prepare();
    const ids = [a, c];
    for (let number = 0; number < 8; number += 1) {
      ids.push(await add('HARB', `More ${number}`));
    }
    expect(await change(ids, dock)).toEqual(ids);
    for (const id of ids) {
      expect(await of(id), id).toBe(dock);
      expect((await changes(id)).at(-1)?.[2], id).toBe(`#${dock} Dock`);
    }
    expect(await change([a], dock)).toEqual([]);
    const logged = docket.log.split('\n').filter((line) => line.includes('"update_task"'));
    expect(logged.some((line) => line.includes(`"${c}"`))).toBe(true);
    expect(await change(ids, null)).toEqual(ids);
    expect(await of(a)).toBeNull();
    expect(pier).not.toBe(dock);
  });

  it('takes None from tasks of several projects', async () => {
    const { a, d } = await prepare();
    expect(await change([a, d], null)).toEqual([a, d]);
    expect([await of(a), await of(d)]).toEqual([null, null]);
  });

  it('changes all or none', async () => {
    const { pier, dock, b, d, other } = await prepare();
    const refused = await refusedWeb('POST', '/api/tasks/changes', {
      tasks: [b, d],
      changes: { milestone: pier },
    });
    expect(refused.slice(0, 2)).toEqual([400, 'invalid_input']);
    expect(refused[2]).toContain(d);
    expect([await of(b), await of(d)]).toEqual([dock, other]);
  });
});
