// Slice 11: the boards and the moves of the owner on them (R-003, R-004, R-035, R-042, AC-035).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Agent, Docket, type Owner } from '../support/docket.ts';
import { address, FakeGitHub } from '../support/github.ts';
import { code, finish } from '../support/steps.ts';

const CATEGORIES = ['backlog', 'ready', 'active', 'completed', 'cancelled'] as const;
type Category = (typeof CATEGORIES)[number];
const NAMES = ['Backlog', 'Ready', 'Active', 'Completed', 'Cancelled'];
const BOARDS = ['all projects', 'one project'] as const;

/** A column is a category on the board of all projects, and a status on the board of one. */
type ColumnId = Category | number;

interface Card {
  id: string;
  title: string;
  holder: { kind: string; name?: string; claim?: number } | null;
  minutes: number | null;
  priority: string | null;
  due: string | null;
  blocked_by: string[];
  waits_for_merge: boolean;
  project: string;
  milestone: string | null;
  checked: { done: number; total: number } | null;
  status: { name: string; category: Category } | null;
  moves: { column: ColumnId; name: string; category: Category | null }[];
}

interface Column {
  column: ColumnId;
  name: string;
  category: Category | null;
  total: number;
  cards: Card[];
}

interface Board {
  project: { key: string; name: string; archived: boolean } | null;
  columns: Column[];
}

interface WebTask {
  category: Category;
  status: { status: number; name: string };
  since: string;
  holder: unknown;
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

const board = async (key?: string): Promise<Board> =>
  (await read(key === undefined ? '/api/board' : `/api/projects/${key}/board`)) as Board;
const task = async (id: string): Promise<WebTask> => (await read(`/api/tasks/${id}`)) as WebTask;

async function columnNamed(name: string, key?: string): Promise<Column> {
  const found = (await board(key)).columns.find((column) => column.name === name);
  if (found === undefined) {
    throw new Error(`There is no column ${name}.`);
  }
  return found;
}

const ids = async (name: string, key?: string): Promise<string[]> =>
  (await columnNamed(name, key)).cards.map((card) => card.id);

async function cardOf(id: string, key?: string): Promise<Card> {
  const found = (await board(key)).columns
    .flatMap((column) => column.cards)
    .find((card) => card.id === id);
  if (found === undefined) {
    throw new Error(`There is no card ${id}.`);
  }
  return found;
}

async function ok(path: string, body: unknown = {}): Promise<void> {
  const { status, text } = await owner.post(path, body);
  expect(status, text).toBeLessThan(300);
}

async function move(id: string, column: ColumnId): Promise<[number, string]> {
  const { status, text } = await owner.post(`/api/tasks/${id}/column`, { column });
  return [status, text];
}

async function moved(id: string, column: ColumnId): Promise<void> {
  const [status, text] = await move(id, column);
  expect(status, text).toBe(200);
}

async function claimed(id: string): Promise<string> {
  const answer = await claude.use('start_task', { task: id });
  expect(code(answer)).toBe('ok');
  return answer.data.claim_id;
}

async function addStatus(category: Category, name: string, key = 'HARB'): Promise<number> {
  const answer = await owner.post(`/api/projects/${key}/statuses`, { category, name });
  expect(answer.status, answer.text).toBe(201);
  return (answer.json() as { status: number }).status;
}

/** A task in this category, with the claim of an agent where it can have one. */
async function taskIn(
  category: Category,
  project = 'HARB',
): Promise<{ id: string; claim: string | null }> {
  const id = await owner.task(project, `A task in ${category}`);
  let claim: string | null = null;
  if (category === 'backlog') {
    await ok(`/api/tasks/${id}/state`, { to: 'later' });
  } else if (category === 'completed') {
    await ok(`/api/tasks/${id}/state`, { to: 'done' });
  } else if (category === 'cancelled') {
    await ok(`/api/tasks/${id}/cancel`);
  } else if (category === 'active') {
    claim = await claimed(id);
  }
  expect((await task(id)).category).toBe(category);
  return { id, claim };
}

describe('R-035: the columns of a board', () => {
  it('has one column for each category over all projects, also when empty', async () => {
    await owner.project('Lantern', 'LANT');
    const first = await owner.task('HARB', 'Tides');
    const second = await owner.task('LANT', 'Sound');
    const { project, columns } = await board();
    expect(project).toBeNull();
    expect(columns.map(({ column }) => column)).toEqual(CATEGORIES);
    expect(columns.map(({ name }) => name)).toEqual(NAMES);
    expect(columns.map(({ category }) => category)).toEqual(CATEGORIES);
    expect(columns.map(({ total }) => total)).toEqual([0, 2, 0, 0, 0]);
    expect(await ids('Ready')).toEqual([first, second]);
  });

  it('has one column for each status of a project, by category and then by place', async () => {
    await owner.project('Lantern', 'LANT');
    const playtest = await addStatus('active', 'Playtest');
    const early = await addStatus('ready', 'Soon');
    await owner.send('PATCH', `/api/projects/HARB/statuses/${early}`, { position: 1 });
    await owner.task('LANT', 'Sound');
    const { project, columns } = await board('HARB');
    expect(project).toEqual({ key: 'HARB', name: 'Harbor', archived: false });
    expect(columns.map(({ name }) => name)).toEqual([
      'Backlog',
      'Soon',
      'Ready',
      'Active',
      'Playtest',
      'Completed',
      'Cancelled',
    ]);
    expect(columns.find(({ name }) => name === 'Playtest')).toMatchObject({
      column: playtest,
      category: 'active',
      total: 0,
      cards: [],
    });
    expect(columns.flatMap(({ cards }) => cards)).toEqual([]);
  });

  it('refuses a project that does not exist', async () => {
    expect((await owner.get('/api/projects/NONE/board')).status).toBe(404);
  });

  it('leaves archived projects out of all, and keeps their own board', async () => {
    await owner.project('Lantern', 'LANT');
    const gone = await owner.task('LANT', 'Sound');
    await owner.send('PATCH', '/api/projects/LANT', { archived: true });
    expect((await board()).columns.flatMap(({ cards }) => cards)).toEqual([]);
    expect((await board()).columns.map(({ total }) => total)).toEqual([0, 0, 0, 0, 0]);
    expect((await board('LANT')).project).toMatchObject({ archived: true });
    expect(await ids('Ready', 'LANT')).toEqual([gone]);
    await owner.send('PATCH', '/api/projects/LANT', { archived: false });
    expect(await ids('Ready')).toEqual([gone]);
    const answer = await owner.post('/api/workspaces', { name: 'Old' });
    const { workspace } = answer.json() as { workspace: number };
    await owner.post('/api/projects', { name: 'Field', key: 'FIEL', workspace });
    const inside = await owner.task('FIEL', 'Notes');
    await owner.send('PATCH', `/api/workspaces/${workspace}`, { archived: true });
    expect(await ids('Ready')).toEqual([gone]);
    expect(await ids('Ready', 'FIEL')).toEqual([inside]);
  });
});

describe('what a card has', () => {
  it('shows ID, title, holder, time, priority, due date and marks', async () => {
    const plain = await owner.task('HARB', 'Plain');
    const blocker = await owner.task('HARB', 'Blocker');
    const urgent = await owner.task('HARB', 'Urgent one', '', {
      priority: 'urgent',
      due: '2027-02-01',
    });
    await owner.send('PATCH', `/api/tasks/${urgent}`, { changes: { blocked_by: [blocker] } });
    expect(await cardOf(plain)).toMatchObject({
      id: plain,
      title: 'Plain',
      holder: null,
      minutes: null,
      priority: null,
      due: null,
      blocked_by: [],
      waits_for_merge: false,
    });
    expect(await cardOf(urgent)).toMatchObject({
      priority: 'urgent',
      due: '2027-02-01',
      blocked_by: [blocker],
    });

    await claimed(plain);
    docket.advance(42);
    expect(await cardOf(plain)).toMatchObject({
      holder: { kind: 'agent', name: 'Claude', claim: 1 },
      minutes: 42,
    });
  });

  it('marks what waits for its merge', async () => {
    const github = await FakeGitHub.start();
    github.set('octo/harbor#1');
    await docket.stop();
    docket = await Docket.start({ env: github.env });
    owner = await docket.login();
    claude = await Agent.connect(docket, (await owner.key('Claude')).key);
    await owner.project('Harbor', 'HARB');
    const { id, claim } = await taskIn('active');
    const pulls = [address('octo/harbor#1')];
    expect(code(await finish(claude, id, claim ?? '', pulls))).toBe('ok');
    expect(await cardOf(id)).toMatchObject({ waits_for_merge: true, holder: null });
    expect(await ids('Active', 'HARB')).toEqual([id]);
    await github.stop();
  });
});

describe('the project and the work of a card', () => {
  it('names the project, the milestone and the checklist', async () => {
    await owner.project('Lantern', 'LANT');
    const made = await owner.post('/api/projects/LANT/milestones', {
      name: 'Launch',
      target: '2027-02-01',
    });
    expect(made.status, made.text).toBe(201);
    const { milestone } = made.json() as { milestone: number };
    const id = await owner.task('LANT', 'A task');
    const checklist = ['One', 'Two', 'Three'].map((text) => ({ text }));
    const edited = await owner.send('PATCH', `/api/tasks/${id}`, {
      version: 1,
      changes: { milestone, checklist },
    });
    expect(edited.status, edited.text).toBe(200);
    const plain = await owner.task('HARB', 'Plain');
    const claim = await claimed(id);
    expect(code(await claude.use('log_progress', { claim_id: claim, tick: [1, 3] }))).toBe('ok');
    for (const whole of [true, false]) {
      expect(await cardOf(id, whole ? undefined : 'LANT')).toMatchObject({
        project: 'Lantern',
        milestone: 'Launch',
        checked: { done: 2, total: 3 },
      });
      expect(await cardOf(plain, whole ? undefined : 'HARB')).toMatchObject({
        project: 'Harbor',
        milestone: null,
        checked: null,
      });
    }
  });
});

describe('the status of a card', () => {
  it('is named when its category has several', async () => {
    await addStatus('ready', 'Later');
    const first = await owner.task('HARB', 'First');
    const active = await taskIn('active');
    expect((await cardOf(first, 'HARB')).status).toBeNull();
    // Over all projects, each task has the statuses of its own project.
    await owner.project('Lantern', 'LANT');
    const other = await owner.task('LANT', 'Other');
    expect((await cardOf(first)).status).toEqual({ name: 'Ready', category: 'ready' });
    expect((await cardOf(active.id)).status).toBeNull();
    expect((await cardOf(other)).status).toBeNull();
  });
});

describe('the order of the cards', () => {
  it('is by priority and due date in Backlog and Ready, also for a returned task', async () => {
    const low = await owner.task('HARB', 'Low', '', { priority: 'low' });
    const normal = await owner.task('HARB', 'Normal');
    const dated = await owner.task('HARB', 'Dated', '', { due: '2027-03-01' });
    const high = await owner.task('HARB', 'High', '', { priority: 'high' });
    const returned = await owner.task('HARB', 'Returned', '', { priority: 'low' });
    const claim = await claimed(returned);
    await claude.use('release_task', { claim_id: claim, note: 'Not me' });
    const expected = [high, dated, normal, low, returned];
    expect(await ids('Ready')).toEqual(expected);
    expect(await ids('Ready', 'HARB')).toEqual(expected);
    // An agent gets them in the order of the owner, which is not the one of the board.
    for (const id of [low, normal, dated, high, returned]) {
      const next = await claude.use('next_task');
      expect(next.data.task?.id).toBe(id);
    }
    for (const id of [low, normal, high]) {
      await ok(`/api/tasks/${id}/state`, { to: 'later' });
    }
    expect(await ids('Backlog')).toEqual([high, normal, low]);
  });

  it('has the longest in the step first in Active', async () => {
    const tasks: string[] = [];
    for (const title of ['One', 'Two', 'Three']) {
      tasks.push(await owner.task('HARB', title));
    }
    const [one = '', two = '', three = ''] = tasks;
    for (const id of [three, one, two]) {
      docket.advance(10);
      await claimed(id);
    }
    expect(await ids('Active')).toEqual([three, one, two]);
  });

  it('has the newest first in Completed and Cancelled, at most 100, and counts all', async () => {
    const tasks: string[] = [];
    for (let number = 0; number < 103; number++) {
      tasks.push(await owner.task('HARB', `Task ${number}`));
    }
    const newest = tasks.toReversed();
    for (const [index, id] of tasks.entries()) {
      docket.advance(1);
      await (index < 101
        ? ok(`/api/tasks/${id}/state`, { to: 'done' })
        : ok(`/api/tasks/${id}/cancel`));
    }
    for (const key of [undefined, 'HARB']) {
      const completed = await columnNamed('Completed', key);
      expect(completed.total).toBe(101);
      expect(completed.cards.map(({ id }) => id)).toEqual(newest.slice(2, 102));
      const cancelled = await columnNamed('Cancelled', key);
      expect(cancelled.total).toBe(2);
      expect(cancelled.cards.map(({ id }) => id)).toEqual(newest.slice(0, 2));
    }
  });

  it('shows each task of the other columns, also more than 100', async () => {
    const first = await owner.task('HARB', 'First');
    for (let number = 0; number < 104; number++) {
      await owner.task('HARB', `Task ${number}`);
    }
    const ready = await columnNamed('Ready');
    expect(ready.total).toBe(105);
    expect(ready.cards).toHaveLength(105);
    expect(ready.cards[0]?.id).toBe(first);
  });
});

describe.each(BOARDS)('R-004 and Table 2 on the board of %s', (kind) => {
  it.each(CATEGORIES)('moves a task from %s to each column', async (from) => {
    const key = kind === 'one project' ? 'HARB' : undefined;
    const columns = (await board(key)).columns;
    const columnOf = (category: Category): ColumnId =>
      columns.find((column) => column.category === category)?.column ?? 0;

    for (const to of CATEGORIES) {
      const { id, claim } = await taskIn(from);
      const card = await cardOf(id, key);
      expect(card.moves).toEqual(
        CATEGORIES.filter((column) => column !== from).map((column) => ({
          column: columnOf(column),
          name: `${column.charAt(0).toUpperCase()}${column.slice(1)}`,
          category: column,
        })),
      );
      const before = await task(id);
      docket.advance(1);
      const [status, text] = await move(id, columnOf(to));
      const after = await task(id);
      if (to === from) {
        expect(status, text).toBe(200);
        expect(after.since).toBe(before.since);
        expect(after.activity).toEqual(before.activity);
      } else {
        expect(status, `${from} to ${to}: ${text}`).toBe(200);
        expect(after.category).toBe(to);
        expect(after.holder).toBeNull();
        expect(after.activity[0]).toMatchObject({
          by: { kind: 'owner' },
          change: { field: 'category', new: to },
        });
        if (claim !== null) {
          expect(code(await claude.use('log_progress', { claim_id: claim }))).toBe('claim_ended');
        }
      }
    }
  });
});

describe('the effect of a move on a board', () => {
  it('puts a reopened task at the end of Ready', async () => {
    const done = await taskIn('completed');
    const before = await owner.task('HARB', 'Before');
    await moved(done.id, 'ready');
    await owner.task('HARB', 'Urgent', '', { priority: 'urgent' });
    expect((await claude.use('next_task')).data.task?.id).toBe(before);
    expect((await claude.use('next_task')).data.task?.id).toBe(done.id);
  });

  it('refuses a column that does not exist, and a status of another project', async () => {
    await owner.project('Lantern', 'LANT');
    const foreign = (await board('LANT')).columns[1]?.column ?? 0;
    const id = await owner.task('HARB', 'A task');
    const before = await task(id);
    for (const column of [foreign, 9999]) {
      const [status, text] = await move(id, column);
      expect(status, text).toBe(400);
    }
    expect((await owner.post(`/api/tasks/${id}/column`, { column: 'waiting' })).status).toBe(400);
    expect((await owner.post(`/api/tasks/${id}/column`, {})).status).toBe(400);
    expect((await move('HARB-99', 'backlog'))[0]).toBe(404);
    expect(await task(id)).toEqual(before);
  });

  it('reaches a status that is not the default in one step, with its history', async () => {
    const playtest = await addStatus('active', 'Playtest');
    const { id } = await taskIn('ready');
    await moved(id, playtest);
    const after = await task(id);
    expect(after).toMatchObject({
      category: 'active',
      status: { status: playtest, name: 'Playtest' },
      holder: null,
    });
    expect(after.activity.slice(0, 2).map(({ by, change }) => [by.kind, change])).toEqual([
      ['owner', { field: 'status', old: 'Active', new: 'Playtest' }],
      ['owner', { field: 'category', old: 'ready', new: 'active' }],
    ]);
    expect(await ids('Playtest', 'HARB')).toEqual([id]);
  });

  it('changes the status inside a category without a move', async () => {
    const playtest = await addStatus('active', 'Playtest');
    const { id, claim } = await taskIn('active');
    const before = await task(id);
    docket.advance(5);
    await moved(id, playtest);
    const after = await task(id);
    expect([after.category, after.since, after.holder]).toEqual([
      'active',
      before.since,
      before.holder,
    ]);
    expect(after.activity[0]).toMatchObject({
      change: { field: 'status', old: 'Active', new: 'Playtest' },
    });
    expect(after.activity).toHaveLength(before.activity.length + 1);
    expect(code(await claude.use('log_progress', { claim_id: claim }))).toBe('ok');
  });

  it('offers the other statuses of the same category', async () => {
    await addStatus('ready', 'Later');
    const columns = (await board('HARB')).columns;
    const numberOf = (name: string): ColumnId =>
      columns.find((column) => column.name === name)?.column ?? 0;
    const ready = await owner.task('HARB', 'Ready one');
    expect((await cardOf(ready, 'HARB')).moves.map(({ column }) => column)).toEqual(
      ['Backlog', 'Later', 'Active', 'Completed', 'Cancelled'].map(numberOf),
    );
  });

  it('moves a task of an archived project', async () => {
    const id = await owner.task('HARB', 'A task');
    await owner.send('PATCH', '/api/projects/HARB', { archived: true });
    await moved(id, 'backlog');
    expect(await ids('Backlog', 'HARB')).toEqual([id]);
  });

  it('survives a restart', async () => {
    const playtest = await addStatus('active', 'Playtest');
    const first = await owner.task('HARB', 'First');
    const second = await owner.task('HARB', 'Second');
    await moved(first, playtest);
    await moved(second, 'completed');
    const before = await board('HARB');
    await docket.restart();
    expect(await board('HARB')).toEqual(before);
    expect(await ids('Playtest', 'HARB')).toEqual([first]);
    expect(await ids('Completed')).toEqual([second]);
  });

  it('writes the owner and the task to the log', async () => {
    const { id } = await taskIn('ready');
    await moved(id, 'backlog');
    expect(docket.log).toContain(`"actor":"owner","action":"move_task","id":"${id}"`);
  });
});
