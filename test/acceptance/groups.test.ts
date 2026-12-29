// Slice 12, part D: the grouping of the board of a saved view (R-034, R-035, AC-035).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Agent, Docket, type Owner, type ToolResult } from '../support/docket.ts';
import { approve, code, finish, submit } from '../support/steps.ts';

const PRIORITIES = ['urgent', 'high', 'normal', 'low'] as const;
const CATEGORIES = [
  'backlog',
  'ready',
  'active',
  'review',
  'done',
  'completed',
  'cancelled',
] as const;
type Category = (typeof CATEGORIES)[number];
type Group = 'priority' | 'label' | 'project';

interface Card {
  id: string;
  status: { name: string; category: Category } | null;
  moves: { column: string; comment: boolean }[];
}

interface Column {
  column: string;
  name: string;
  category: Category | null;
  total: number;
  cards: Card[];
}

interface ViewPage {
  group: Group | null;
  layout: string;
  by: string;
  columns: Column[];
}

interface WebTask {
  priority: string;
  labels: string[];
  category: Category;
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
});

afterEach(async () => {
  await docket.stop();
});

async function read(path: string): Promise<unknown> {
  const { status, text, json } = await owner.get(path);
  expect(status, text).toBe(200);
  return json();
}

async function ok(method: string, path: string, body: unknown = {}): Promise<unknown> {
  const { status, text, json } = await owner.send(method, path, body);
  expect(status, text).toBeLessThan(300);
  return json();
}

async function good(call: Promise<ToolResult>): Promise<Record<string, unknown>> {
  const result = await call;
  expect(result.ok, JSON.stringify(result.data)).toBe(true);
  return result.data as unknown as Record<string, unknown>;
}

async function save(input: Record<string, unknown>): Promise<number> {
  const data = await good(
    claude.use('save_view', { name: 'A view', scope: 'all', layout: 'board', ...input }),
  );
  return data['view'] as number;
}

const page = async (view: number): Promise<ViewPage> =>
  (await read(`/api/views/${view}`)) as ViewPage;
const task = async (id: string): Promise<WebTask> => (await read(`/api/tasks/${id}`)) as WebTask;

async function found(view: number): Promise<string[]> {
  const data = await good(claude.use('find', { view, limit: 200 }));
  return (data['tasks'] as { id: string }[]).map(({ id }) => id);
}

const columnIds = (columns: Column[]): string[] => columns.map(({ column }) => column);
const columnOf = (columns: Column[], id: string): Column => {
  const column = columns.find((other) => other.column === id);
  if (column === undefined) {
    throw new Error(`There is no column ${id}.`);
  }
  return column;
};
const cardIds = (column: Column): string[] => column.cards.map(({ id }) => id);
const byColumn = (columns: Column[]): [string, string[]][] =>
  columns.map((column) => [column.column, cardIds(column)]);

function cardIn(columns: Column[], column: string, id: string): Card {
  const card = columnOf(columns, column).cards.find((other) => other.id === id);
  if (card === undefined) {
    throw new Error(`There is no card ${id} in ${column}.`);
  }
  return card;
}

const targets = (card: Card): string[] => card.moves.map(({ column }) => column);

const label = async (id: string, labels: string[]): Promise<unknown> =>
  ok('PATCH', `/api/tasks/${id}`, { changes: { labels } });

async function labelled(title: string, labels: string[], project = 'HARB'): Promise<string> {
  const id = await owner.task(project, title);
  await label(id, labels);
  return id;
}

/** A move of the grouped board. Returns the status and the code of the answer. */
async function move(id: string, body: Record<string, unknown>): Promise<[number, string]> {
  const { status, json } = await owner.post(`/api/tasks/${id}/group`, body);
  const answer = json() as { error?: { code: string } };
  return [status, answer.error?.code ?? 'ok'];
}

async function moved(id: string, body: Record<string, unknown>): Promise<void> {
  expect(await move(id, body)).toEqual([200, 'ok']);
}

/** A task of HARB in each category. */
async function taskIn(category: Category): Promise<string> {
  const id = await owner.task('HARB', `In ${category}`);
  if (category === 'backlog') {
    await ok('POST', `/api/tasks/${id}/move`, { to: 'backlog' });
  }
  if (category === 'completed') {
    await ok('POST', `/api/tasks/${id}/complete`);
  }
  if (category === 'cancelled') {
    await ok('POST', `/api/tasks/${id}/cancel`);
  }
  if (category === 'active' || category === 'review' || category === 'done') {
    const claim = (await claude.use('start_task', { task: id })).data.claim_id;
    if (category !== 'active') {
      expect(code(await submit(claude, claim))).toBe('ok');
    }
    if (category === 'done') {
      expect(code(await approve(claude, id))).toBe('ok');
      expect(code(await finish(claude, claim))).toBe('ok');
    }
  }
  expect((await task(id)).category).toBe(category);
  return id;
}

describe('R-034: a view stores its group', () => {
  it('saves each group, keeps it on an edit, clears it, and survives a restart', async () => {
    const view = await save({});
    expect((await page(view)).group).toBeNull();
    for (const group of ['priority', 'label', 'project'] as const) {
      await good(claude.use('save_view', { view, group }));
      await good(claude.use('save_view', { view, name: `By ${group}` }));
      await docket.restart();
      expect((await page(view)).group).toBe(group);
      const listed = await good(claude.use('list_projects'));
      expect(listed['views']).toMatchObject([{ view, group }]);
    }
    await ok('PATCH', `/api/views/${view}`, { name: 'Renamed' });
    expect((await page(view)).group).toBe('project');
    await good(claude.use('save_view', { view, group: null }));
    expect((await page(view)).group).toBeNull();
    await ok('PATCH', `/api/views/${view}`, { group: 'label' });
    await ok('PATCH', `/api/views/${view}`, { group: null });
    expect(await good(claude.use('list_projects'))).toMatchObject({ views: [{ group: null }] });
  });

  it('is stored by a list too, which stays a list', async () => {
    const view = await save({ layout: 'list', group: 'label' });
    const answer = await page(view);
    expect([answer.group, answer.layout]).toEqual(['label', 'list']);
    expect(answer).toHaveProperty('tasks');
    await good(claude.use('save_view', { view, layout: 'board' }));
    expect((await page(view)).by).toBe('label');
  });

  it('is made by the owner', async () => {
    const answer = (await ok('POST', '/api/views', {
      name: 'Mine',
      scope: 'all',
      layout: 'board',
      group: 'priority',
    })) as { view: number };
    expect((await page(answer.view)).by).toBe('priority');
  });

  it('refuses an unknown group, and changes nothing', async () => {
    const view = await save({ group: 'priority' });
    for (const group of ['calendar', 'status', '1']) {
      const result = await claude.use('save_view', { view, group });
      expect(code(result)).toBe('invalid_input');
      expect(result.data.error.message).toContain('group');
      const web = await owner.send('PATCH', `/api/views/${view}`, { group });
      expect(web.status).toBe(400);
    }
    expect((await page(view)).group).toBe('priority');
    expect(code(await claude.use('find', { group: 'priority' }))).toBe('invalid_input');
  });

  it('does not group the fixed boards', async () => {
    await owner.task('HARB', 'A task');
    await save({ group: 'priority' });
    for (const [path, by] of [
      ['/api/board', 'category'],
      ['/api/projects/HARB/board', 'status'],
    ] as const) {
      const board = (await read(path)) as { by: string; columns: Column[] };
      expect(board.by).toBe(by);
      expect(board.columns.filter(({ category }) => category === null)).toMatchObject([
        { column: 'waiting', name: 'Needs you' },
      ]);
      expect(board.columns.flatMap(({ cards }) => cards)).toMatchObject([{ status: null }]);
    }
  });

  it('keeps the columns of a view without a group', async () => {
    const all = await page(await save({}));
    expect(all.by).toBe('category');
    const one = await page(await save({ scope: { projects: ['HARB'] } }));
    expect(one.by).toBe('status');
  });
});

describe('the board by priority', () => {
  it('has all four columns, Urgent first, with no category, and the status on each card', async () => {
    const view = await save({ group: 'priority' });
    const empty = await page(view);
    expect(empty.by).toBe('priority');
    expect(
      empty.columns.map(({ column, name, category, total }) => [column, name, category, total]),
    ).toEqual([
      ['urgent', 'Urgent', null, 0],
      ['high', 'High', null, 0],
      ['normal', 'Normal', null, 0],
      ['low', 'Low', null, 0],
    ]);
    const low = await owner.task('HARB', 'Low one', '', { priority: 'low' });
    await ok('POST', `/api/tasks/${low}/complete`);
    expect(cardIn((await page(view)).columns, 'low', low)).toMatchObject({
      status: { name: 'Completed', category: 'completed' },
    });
  });

  it('has the cards by due date, the finished ones last, or in the order of the sort of the view', async () => {
    const zebra = await owner.task('HARB', 'Zebra');
    docket.advance(1);
    const apple = await owner.task('HARB', 'Apple');
    const soon = await owner.task('HARB', 'Mango', '', { due: '2027-01-05' });
    const done = await taskIn('done');
    docket.advance(1);
    const early = await taskIn('completed');
    docket.advance(1);
    const late = await taskIn('cancelled');
    const view = await save({ group: 'priority' });
    const cards = cardIds(columnOf((await page(view)).columns, 'normal'));
    expect(cards).toEqual([soon, zebra, apple, done, late, early]);
    await good(claude.use('save_view', { view, sort: { by: 'title' } }));
    const sorted = cardIds(columnOf((await page(view)).columns, 'normal'));
    expect(sorted).toEqual(await found(view));
    expect(sorted[0]).toBe(apple);
  });

  it('shows all unfinished cards and 100 finished ones, the newest first', async () => {
    const make = async (from: number, count: number): Promise<string[]> => {
      const tasks = Array.from({ length: count }, (_, index) => ({
        project: 'HARB',
        title: `Task ${from + index}`,
      }));
      const data = await good(claude.use('create_tasks', { tasks }));
      return (data['tasks'] as { id: string }[]).map(({ id }) => id);
    };
    const first = [...(await make(0, 50)), ...(await make(50, 50)), ...(await make(100, 1))];
    for (const id of first) {
      docket.advance(1);
      await ok('POST', `/api/tasks/${id}/complete`);
    }
    const open = [...(await make(200, 50)), ...(await make(250, 50)), ...(await make(300, 20))];
    const view = await save({ group: 'priority' });
    const column = columnOf((await page(view)).columns, 'normal');
    expect(column.total).toBe(221);
    const cards = cardIds(column);
    expect(cards).toHaveLength(220);
    expect(cards.slice(0, 120).toSorted()).toEqual(open.toSorted());
    expect(cards.slice(120)).toEqual(first.slice(1).toReversed());

    const all = [...open, ...first].toSorted();
    const ungrouped = await save({ name: 'By category' });
    for (const path of [`/api/views/${view}`, '/api/board?group=priority']) {
      const { columns } = (await read(
        `${path}${path.includes('?') ? '&' : '?'}more=100`,
      )) as ViewPage;
      expect(cardIds(columnOf(columns, 'normal')).toSorted(), path).toEqual(all);
    }
    for (const path of ['/api/board', '/api/projects/HARB/board', `/api/views/${ungrouped}`]) {
      const finished = async (search: string): Promise<string[]> => {
        const { columns } = (await read(`${path}${search}`)) as ViewPage;
        const completed = columns.find(({ category }) => category === 'completed');
        expect(completed?.total, path).toBe(101);
        return completed?.cards.map(({ id }) => id) ?? [];
      };
      expect(await finished(''), path).toEqual(first.slice(1).toReversed());
      expect(await finished('?more=100'), path).toEqual(first.toReversed());
    }
    expect((await owner.get('/api/board?more=-1')).status).toBe(400);
  });
});

describe('a grouped list', () => {
  interface ListPage {
    tasks: { id: string }[];
    groups: { column: string; name: string; total: number }[] | null;
    total: number;
  }
  const list = async (view: number, search = ''): Promise<ListPage> =>
    (await read(`/api/views/${view}${search}`)) as ListPage;
  const ids = ({ tasks }: ListPage): string[] => tasks.map(({ id }) => id);

  it('has the tasks of each group together, and only the groups with tasks', async () => {
    const low = await owner.task('HARB', 'Apple', '', { priority: 'low' });
    const second = await owner.task('HARB', 'Zebra', '', { priority: 'high' });
    const third = await owner.task('HARB', 'Mango', '', { priority: 'high' });
    const plain = await save({ layout: 'list' });
    expect(await list(plain)).toMatchObject({ groups: null, total: 3 });
    const view = await save({ name: 'Grouped', layout: 'list', group: 'priority' });
    const page = await list(view);
    expect(ids(page)).toEqual([second, third, low]);
    expect(page).toMatchObject({
      groups: [
        { column: 'high', name: 'High', total: 2 },
        { column: 'low', name: 'Low', total: 1 },
      ],
      total: 3,
    });
    // The sort counts inside a group.
    expect(ids(await list(view, '?sort=title'))).toEqual([third, second, low]);
    // A part of a group still says how many tasks the group has.
    const part = await list(view, '?limit=1');
    expect(ids(part)).toEqual([second]);
    expect(part.groups).toEqual(page.groups);
  });

  it('has a task with several labels once, in the first of their groups', async () => {
    const both = await labelled('Both', ['Zulu', 'alpha']);
    const zulu = await labelled('Zulu one', ['zulu']);
    const none = await owner.task('HARB', 'None');
    const page = await list(await save({ layout: 'list', group: 'label' }));
    expect(ids(page)).toEqual([both, zulu, none]);
    expect(page.groups).toEqual([
      { column: 'alpha', name: 'alpha', total: 1 },
      { column: 'Zulu', name: 'Zulu', total: 1 },
      { column: '', name: 'No label', total: 1 },
    ]);
  });

  it('has the projects in their order, and the milestones', async () => {
    await owner.project('Lighthouse', 'LIGHT');
    const light = await owner.task('LIGHT', 'Lamp', '', { priority: 'urgent' });
    const harbor = await owner.task('HARB', 'Pier');
    const byProject = await list(await save({ layout: 'list', group: 'project' }));
    expect(ids(byProject)).toEqual([harbor, light]);
    expect(byProject.groups?.map(({ name }) => name)).toEqual(['Harbor', 'Lighthouse']);
    const byMilestone = await list(
      await save({ name: 'Goals', layout: 'list', group: 'milestone' }),
    );
    expect(byMilestone.groups).toEqual([{ column: '', name: 'No milestone', total: 2 }]);
  });
});

describe('the board by label', () => {
  it('has a column for each label of a selected task, in order, and No label', async () => {
    const view = await save({ group: 'label' });
    const empty = await page(view);
    expect(empty.by).toBe('label');
    expect(empty.columns).toEqual([
      {
        column: '',
        name: 'No label',
        category: null,
        waits: false,
        total: 0,
        more: false,
        cards: [],
      },
    ]);
    const both = await labelled('Both', ['Zulu', 'alpha']);
    const beta = await labelled('Beta one', ['Beta']);
    const czech = await labelled('Czech', ['údržba']);
    const none = await owner.task('HARB', 'None');
    const columns = (await page(view)).columns;
    expect(columnIds(columns)).toEqual(['alpha', 'Beta', 'údržba', 'Zulu', '']);
    expect(columns.map(({ name }) => name)).toEqual([
      'alpha',
      'Beta',
      'údržba',
      'Zulu',
      'No label',
    ]);
    expect(columns.map(({ total }) => total)).toEqual([1, 1, 1, 1, 1]);
    expect(byColumn(columns)).toEqual([
      ['alpha', [both]],
      ['Beta', [beta]],
      ['údržba', [czech]],
      ['Zulu', [both]],
      ['', [none]],
    ]);
    // Only the labels of the selected tasks.
    await good(claude.use('save_view', { view, filter: { labels: ['beta'] } }));
    expect(columnIds((await page(view)).columns)).toEqual(['Beta', '']);
  });

  it('has one column for a label that projects spell in another way', async () => {
    await owner.project('Pier', 'PIER');
    const harbor = await labelled('Harbor one', ['Údržba']);
    const pier = await labelled('Pier one', ['údržba'], 'PIER');
    const other = await labelled('Pier two', ['night'], 'PIER');
    const view = await save({ group: 'label' });
    const columns = (await page(view)).columns;
    expect(columnIds(columns)).toEqual(['night', 'Údržba', '']);
    expect(cardIds(columnOf(columns, 'Údržba'))).toEqual([harbor, pier]);
    expect(targets(cardIn(columns, 'Údržba', pier))).toEqual(['night', '']);
    await moved(other, { group: 'label', from: 'night', to: 'Údržba' });
    expect((await task(other)).labels).toEqual(['údržba']);
    await moved(pier, { group: 'label', from: 'ÚDRŽBA', to: '' });
    expect((await task(pier)).labels).toEqual([]);
  });

  it('keeps the order of find in each column', async () => {
    const ids = [
      await labelled('One', ['a']),
      await labelled('Two', ['a', 'b']),
      await labelled('Three', ['b']),
    ];
    await ok('POST', `/api/tasks/${ids[0] ?? ''}/complete`);
    const view = await save({ group: 'label' });
    const order = await found(view);
    for (const column of (await page(view)).columns) {
      const expected = order.filter((id) => cardIds(column).includes(id));
      expect(cardIds(column)).toEqual(expected);
      expect(column.total).toBe(expected.length);
    }
  });
});

describe('the board by project', () => {
  it('has each project of the scope in the order of the lists, also when empty', async () => {
    await owner.project('Anchor', 'ANCH');
    await owner.project('Pier', 'PIER');
    await ok('PATCH', '/api/projects/PIER', { position: 1 });
    const id = await owner.task('ANCH', 'Anchor one');
    const view = await save({ group: 'project' });
    const columns = (await page(view)).columns;
    expect(
      columns.map(({ column, name, category, total }) => [column, name, category, total]),
    ).toEqual([
      ['PIER', 'Pier', null, 0],
      ['HARB', 'Harbor', null, 0],
      ['ANCH', 'Anchor', null, 1],
    ]);
    expect(cardIn(columns, 'ANCH', id)).toMatchObject({
      moves: [],
      status: { name: 'Ready', category: 'ready' },
    });
  });

  it('has an archived project only when the scope names it, and no deleted one', async () => {
    await owner.project('Anchor', 'ANCH');
    await owner.project('Gone', 'GONE');
    const { workspace } = (await ok('POST', '/api/workspaces', { name: 'Old' })) as {
      workspace: number;
    };
    await ok('POST', '/api/projects', { name: 'Quay', key: 'QUAY', workspace });
    const all = await save({ group: 'project' });
    const named = await save({ group: 'project', scope: { projects: ['ANCH', 'GONE', 'QUAY'] } });
    const spaces = await save({ group: 'project', scope: { workspaces: [1, workspace] } });
    const kept = await owner.task('ANCH', 'In the archive');
    await ok('PATCH', '/api/projects/ANCH', { archived: true });
    await ok('PATCH', `/api/workspaces/${workspace}`, { archived: true });
    await ok('DELETE', '/api/projects/GONE');
    expect(columnIds((await page(all)).columns)).toEqual(['HARB']);
    expect(columnIds((await page(spaces)).columns)).toEqual(['HARB']);
    const columns = (await page(named)).columns;
    expect(columnIds(columns)).toEqual(['ANCH', 'QUAY']);
    expect(cardIds(columnOf(columns, 'ANCH'))).toEqual([kept]);
  });

  it('refuses a move, and changes nothing', async () => {
    await owner.project('Anchor', 'ANCH');
    const id = await owner.task('HARB', 'Stays');
    const before = await task(id);
    const answer = await owner.post(`/api/tasks/${id}/group`, { group: 'project', to: 'ANCH' });
    expect(answer.status).toBe(403);
    const { error } = answer.json() as { error: { code: string; message: string } };
    expect(error.code).toBe('not_allowed');
    expect(error.message).toContain('project');
    expect(await task(id)).toEqual(before);
  });
});

describe('AC-035: a move by priority', () => {
  it('sets the priority with the history of the owner and the log line', async () => {
    const id = await owner.task('HARB', 'Secret title');
    const view = await save({ group: 'priority' });
    await moved(id, { group: 'priority', to: 'urgent' });
    const after = await task(id);
    expect(after.priority).toBe('urgent');
    expect(after.activity[0]).toMatchObject({
      by: { kind: 'owner' },
      change: { field: 'priority', old: 'normal', new: 'urgent' },
    });
    expect(cardIds(columnOf((await page(view)).columns, 'urgent'))).toEqual([id]);
    await expect
      .poll(() => docket.log)
      .toContain(`"actor":"owner","action":"update_task","id":"${id}"`);
    expect(docket.log).not.toContain('Secret title');
  });

  it.each(CATEGORIES)('offers each other priority for a task in %s', async (category) => {
    const id = await taskIn(category);
    const view = await save({ group: 'priority' });
    let from: (typeof PRIORITIES)[number] = 'normal';
    for (const to of ['urgent', 'high', 'low', 'normal'] as const) {
      const card = cardIn((await page(view)).columns, from, id);
      expect(card.moves).toEqual(
        PRIORITIES.filter((priority) => priority !== from).map((column) => ({
          column,
          comment: false,
        })),
      );
      await moved(id, { group: 'priority', to });
      expect(await task(id)).toMatchObject({ priority: to, category });
      from = to;
    }
  });

  it('refuses a wrong value and an unknown task, and changes nothing', async () => {
    const id = await owner.task('HARB', 'A task');
    const before = await task(id);
    for (const body of [
      {},
      { group: 'priority' },
      { group: 'priority', to: 'first' },
      { group: 'priority', to: '' },
      { group: 'priority', to: 'high', from: 'low' },
      { group: 'status', to: 'high' },
      { group: 'label', to: 'a' },
      { group: 'label', from: '', to: 'a,b' },
      { group: 'label', from: '', to: 'x'.repeat(41) },
    ]) {
      expect(await move(id, body), JSON.stringify(body)).toEqual([400, 'invalid_input']);
    }
    expect(await move('HARB-99', { group: 'priority', to: 'high' })).toEqual([404, 'not_found']);
    expect(await task(id)).toEqual(before);
  });

  it('takes no key', async () => {
    const id = await owner.task('HARB', 'A task');
    const { key } = await owner.key('Mover');
    const answer = await docket.call(`/api/tasks/${id}/group`, {
      method: 'POST',
      body: { group: 'priority', to: 'high' },
      headers: { origin: docket.origin, authorization: `Bearer ${key}` },
    });
    expect(answer.status).toBe(401);
    expect((await task(id)).priority).toBe('normal');
  });
});

describe('AC-035: a move by label', () => {
  it('takes one label away, adds the other and keeps the rest', async () => {
    const id = await labelled('A task', ['keep', 'old']);
    await labelled('Another', ['new']);
    await moved(id, { group: 'label', from: 'old', to: 'new' });
    const after = await task(id);
    expect(after.labels).toEqual(['keep', 'new']);
    expect(after.activity[0]).toMatchObject({
      by: { kind: 'owner' },
      change: { field: 'labels', old: 'keep, old', new: 'keep, new' },
    });
    await expect
      .poll(() => docket.log)
      .toContain(`"actor":"owner","action":"update_task","id":"${id}"`);
    for (const text of ['keep', '"new"']) {
      expect(docket.log).not.toContain(text);
    }
  });

  it('only adds from No label, and takes all away to No label', async () => {
    const id = await owner.task('HARB', 'A task');
    await moved(id, { group: 'label', from: '', to: 'first' });
    expect((await task(id)).labels).toEqual(['first']);
    await label(id, ['first', 'second']);
    await moved(id, { group: 'label', from: 'second', to: '' });
    expect((await task(id)).labels).toEqual([]);
  });

  it('refuses what the board does not offer, and changes nothing', async () => {
    const id = await labelled('A task', ['one', 'two']);
    const bare = await owner.task('HARB', 'Bare');
    const before = [await task(id), await task(bare)];
    expect(await move(id, { group: 'label', from: 'three', to: 'four' })).toEqual([
      409,
      'conflict',
    ]);
    expect(await move(id, { group: 'label', from: '', to: 'four' })).toEqual([409, 'conflict']);
    expect(await move(bare, { group: 'label', from: 'one', to: '' })).toEqual([409, 'conflict']);
    expect(await move(id, { group: 'label', from: 'one', to: 'two' })).toEqual([
      403,
      'not_allowed',
    ]);
    expect([await task(id), await task(bare)]).toEqual(before);
  });

  it.each(CATEGORIES)('accepts exactly the moves of a card in %s', async (category) => {
    const id = await taskIn(category);
    await label(id, ['a', 'b']);
    await labelled('Another', ['c']);
    const view = await save({ group: 'label' });
    const columns = (await page(view)).columns;
    expect(columnIds(columns)).toEqual(['a', 'b', 'c', '']);
    expect(targets(cardIn(columns, 'a', id))).toEqual(['c', '']);
    expect(targets(cardIn(columns, 'b', id))).toEqual(['c', '']);
    for (const from of ['a', 'b']) {
      for (const to of ['a', 'b', 'c', ''].filter((other) => other !== from)) {
        const offered = targets(cardIn(columns, from, id)).includes(to);
        const [status] = await move(id, { group: 'label', from, to });
        expect(status === 200, `${from} to ${to}`).toBe(offered);
        await label(id, ['a', 'b']);
      }
    }
    expect((await task(id)).category).toBe(category);
  });

  it('offers each label from No label', async () => {
    await labelled('Labelled', ['a', 'b']);
    const bare = await owner.task('HARB', 'Bare');
    const view = await save({ group: 'label' });
    expect(cardIn((await page(view)).columns, '', bare).moves).toEqual([
      { column: 'a', comment: false },
      { column: 'b', comment: false },
    ]);
  });
});
