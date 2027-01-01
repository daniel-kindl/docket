// Slice 11: the boards and the moves of the owner on them (R-003, R-004, R-035, R-042, AC-035).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Agent, Docket, type Owner } from '../support/docket.ts';
import { approve, code, finish, submit } from '../support/steps.ts';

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
/** The Done tasks and those with a question have a column together. */
const COLUMNS = ['waiting', ...CATEGORIES.filter((category) => category !== 'done')];
const NAMES = ['Needs you', 'Backlog', 'Ready', 'Active', 'Review', 'Completed', 'Cancelled'];
const BOARDS = ['all projects', 'one project'] as const;

/** A column is a category on the board of all projects, and a status on the board of one. */
type ColumnId = Category | 'waiting' | number;

interface Card {
  id: string;
  title: string;
  holder: { kind: string; name?: string; claim?: number } | null;
  handed_by: { kind: string; name?: string; claim?: number } | null;
  minutes: number | null;
  priority: string | null;
  due: string | null;
  blocked_by: string[];
  needs_you: boolean;
  waiting: boolean;
  project: string;
  milestone: string | null;
  checked: { done: number; total: number } | null;
  status: { name: string; category: Category } | null;
  moves: { column: ColumnId; name: string; category: Category | null; comment: boolean }[];
}

interface Column {
  column: ColumnId;
  name: string;
  category: Category | null;
  waits: boolean;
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
  question: unknown;
  owner_reply: { kind: string; text: string } | null;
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

async function move(id: string, column: ColumnId, comment?: string): Promise<[number, string]> {
  const { status, text } = await owner.post(`/api/tasks/${id}/column`, {
    column,
    ...(comment === undefined ? {} : { comment }),
  });
  return [status, text];
}

async function moved(id: string, column: ColumnId, comment?: string): Promise<void> {
  const [status, text] = await move(id, column, comment);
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
  } else if (category !== 'ready') {
    claim = await claimed(id);
    if (category !== 'active') {
      await submit(claude, claim);
    }
    if (category === 'done') {
      await approve(claude, id);
      expect(code(await finish(claude, claim))).toBe('ok');
      claim = null;
    }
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
    expect(columns.map(({ column }) => column)).toEqual(COLUMNS);
    expect(columns.map(({ name }) => name)).toEqual(NAMES);
    expect(columns.map(({ category }) => category)).toEqual([
      null,
      ...CATEGORIES.filter((category) => category !== 'done'),
    ]);
    expect(columns.filter(({ waits }) => waits).map(({ name }) => name)).toEqual(['Needs you']);
    expect(columns.map(({ total }) => total)).toEqual([0, 0, 2, 0, 0, 0, 0]);
    expect(await ids('Ready')).toEqual([first, second]);
  });

  it('has one column for each status of a project, by category and then by place', async () => {
    await owner.project('Lantern', 'LANT');
    const playtest = await addStatus('review', 'Playtest');
    const early = await addStatus('ready', 'Soon');
    await owner.send('PATCH', `/api/projects/HARB/statuses/${early}`, { position: 1 });
    await owner.task('LANT', 'Sound');
    const { project, columns } = await board('HARB');
    expect(project).toEqual({ key: 'HARB', name: 'Harbor', archived: false });
    expect(columns.map(({ name }) => name)).toEqual([
      'Needs you',
      'Backlog',
      'Soon',
      'Ready',
      'Active',
      'Review',
      'Playtest',
      'Completed',
      'Cancelled',
    ]);
    expect(columns.find(({ name }) => name === 'Playtest')).toMatchObject({
      column: playtest,
      category: 'review',
      total: 0,
      cards: [],
    });
    expect(columns.filter(({ column }) => typeof column !== 'number')).toMatchObject([
      { column: 'waiting', category: null, waits: true, total: 0 },
    ]);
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
    expect((await board()).columns.map(({ total }) => total)).toEqual([0, 0, 0, 0, 0, 0, 0]);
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
      handed_by: null,
      minutes: null,
      priority: null,
      due: null,
      blocked_by: [],
      needs_you: false,
      waiting: false,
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
      waiting: false,
    });
  });

  it('marks what waits for the owner: a question and a Done task', async () => {
    const asked = await taskIn('active');
    await claude.use('ask_owner', { claim_id: asked.claim, question: 'Which map?' });
    const done = await taskIn('done');
    expect(await cardOf(asked.id)).toMatchObject({
      needs_you: true,
      waiting: true,
      state: 'Question',
    });
    expect(await cardOf(done.id)).toMatchObject({
      needs_you: false,
      waiting: true,
      state: 'Done',
      holder: null,
      handed_by: { kind: 'agent', name: 'Claude', claim: 1 },
      minutes: 0,
    });
    expect(await cardOf(asked.id, 'HARB')).toMatchObject({
      needs_you: true,
      waiting: true,
      state: 'Question',
    });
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

describe('the column Needs you', () => {
  /** Two questions, one from Active and one from Review, and a Done task, in this order. */
  async function waiting(): Promise<[string, string, string]> {
    const first = await taskIn('active');
    await claude.use('ask_owner', { claim_id: first.claim, question: 'Which map?' });
    docket.advance(1);
    const done = await taskIn('done');
    docket.advance(1);
    const second = await taskIn('review');
    await claude.use('ask_owner', { claim_id: second.claim, question: 'Which color?' });
    return [first.id, done.id, second.id];
  }

  it('has the Done tasks and those with a question, the longest wait first', async () => {
    const waits = await waiting();
    const ready = await owner.task('HARB', 'Ready one');
    for (const key of [undefined, 'HARB']) {
      expect(await ids('Needs you', key)).toEqual(waits);
      expect((await columnNamed('Needs you', key)).total).toBe(3);
      expect(await ids('Ready', key)).toEqual([ready]);
      expect((await columnNamed('Ready', key)).total).toBe(1);
      const cards = (await board(key)).columns.flatMap((column) => column.cards);
      expect(cards.every(({ status }) => status === null)).toBe(true);
    }
  });

  it('gives a task back to its column when the question is answered', async () => {
    const [first] = await waiting();
    await ok(`/api/tasks/${first}/answer`, { question: 1, text: 'The new one' });
    expect(await ids('Ready')).toEqual([first]);
    expect(await ids('Needs you')).not.toContain(first);
  });

  it('names the status of a card when its category has several', async () => {
    await addStatus('ready', 'Later');
    const [first, done] = await waiting();
    expect((await cardOf(first, 'HARB')).status).toEqual({ name: 'Ready', category: 'ready' });
    expect((await cardOf(done, 'HARB')).status).toBeNull();
    // Also over all projects, each task with the statuses of its own project.
    await owner.project('Lantern', 'LANT');
    const other = await taskIn('active', 'LANT');
    await claude.use('ask_owner', { claim_id: other.claim, question: 'Which lamp?' });
    expect((await cardOf(first)).status).toEqual({ name: 'Ready', category: 'ready' });
    expect((await cardOf(done)).status).toBeNull();
    expect((await cardOf(other.id)).status).toBeNull();
  });

  it('offers the other categories for a task with a question', async () => {
    const [first] = await waiting();
    expect((await cardOf(first)).moves).toEqual(
      ['backlog', 'active', 'review', 'completed', 'cancelled'].map((column) => ({
        column,
        name: `${column.charAt(0).toUpperCase()}${column.slice(1)}`,
        category: column,
        comment: false,
      })),
    );
  });

  it('takes no other task, and keeps the ones that wait already', async () => {
    const [first, done] = await waiting();
    const ready = await owner.task('HARB', 'Ready one');
    const before = await task(ready);
    const [status, text] = await move(ready, 'waiting');
    expect(status, text).toBe(403);
    expect(text).toContain('Needs you');
    expect(await task(ready)).toEqual(before);
    for (const id of [first, done]) {
      const old = await task(id);
      await moved(id, 'waiting');
      expect(await task(id)).toEqual(old);
      expect((await move(id, 'waiting', 'Why'))[0]).toBe(400);
    }
    expect((await move('HARB-99', 'waiting'))[0]).toBe(404);
  });

  it('has the sort of a saved view, as each column has', async () => {
    const [first, done, second] = await waiting();
    const made = await owner.post('/api/views', {
      name: 'By title',
      scope: 'all',
      layout: 'board',
      sort: { by: 'title', descending: true },
    });
    expect(made.status, made.text).toBe(201);
    const { columns } = (await read('/api/views/1')) as Board;
    const waits = columns.find((column) => column.waits);
    // "A task in review", "A task in done" and "A task in active".
    expect(waits?.cards.map(({ id }) => id)).toEqual([second, done, first]);
  });

  it('keeps a task with a question when it is dragged to its own category', async () => {
    const [first] = await waiting();
    const later = await addStatus('ready', 'Later');
    const before = await task(first);
    for (const column of ['ready', later]) {
      const answer = await owner.post(`/api/tasks/${first}/column`, { column, from: 'waiting' });
      expect(answer.status, answer.text).toBe(403);
      expect(answer.text).toContain('answer');
      expect(await task(first)).toEqual(before);
    }
    const away = await owner.post(`/api/tasks/${first}/column`, {
      column: 'backlog',
      from: 'waiting',
    });
    expect(away.status, away.text).toBe(200);
    expect(await ids('Backlog')).toEqual([first]);
  });

  it('is not a target for several tasks at once', async () => {
    const [first] = await waiting();
    const { status } = await owner.post('/api/tasks/changes', {
      tasks: [first],
      changes: { column: 'waiting' },
    });
    expect(status).toBe(400);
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
    await claude.use('ask_owner', { claim_id: claim, question: 'Which?' });
    await ok(`/api/tasks/${returned}/answer`, { question: 1, text: 'That' });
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

  it('has the longest in the step first in Active and Review, and the oldest first in Needs you', async () => {
    const tasks: string[] = [];
    for (const title of ['One', 'Two', 'Three']) {
      tasks.push(await owner.task('HARB', title));
    }
    const [one = '', two = '', three = ''] = tasks;
    const claims = new Map<string, string>();
    for (const id of [three, one, two]) {
      docket.advance(10);
      claims.set(id, await claimed(id));
    }
    expect(await ids('Active')).toEqual([three, one, two]);
    for (const id of [two, three, one]) {
      docket.advance(10);
      await submit(claude, claims.get(id) ?? '');
    }
    expect(await ids('Review')).toEqual([two, three, one]);
    for (const id of [one, two, three]) {
      docket.advance(10);
      await approve(claude, id);
      expect(code(await finish(claude, claims.get(id) ?? ''))).toBe('ok');
    }
    expect(await ids('Needs you')).toEqual([one, two, three]);
  });

  it('has the newest first in Completed and Cancelled, at most 100, and counts all', async () => {
    const tasks: string[] = [];
    for (let number = 0; number < 103; number++) {
      tasks.push(await owner.task('HARB', `Task ${number}`));
    }
    const newest = tasks.toReversed();
    for (const [index, id] of tasks.entries()) {
      docket.advance(1);
      await ok(`/api/tasks/${id}/${index < 101 ? 'complete' : 'cancel'}`);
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

/** The columns that Table 2 allows to the owner from this category, without the category itself. */
function allowed(from: Category): { column: Category; comment: boolean }[] {
  return CATEGORIES.filter((to) => to !== from && to !== 'done').map((to) => ({
    column: to,
    comment: from === 'done' && to === 'ready',
  }));
}

describe.each(BOARDS)('R-004 and Table 2 on the board of %s', (kind) => {
  it.each(CATEGORIES)('moves a task from %s to each column, except into Done', async (from) => {
    const key = kind === 'one project' ? 'HARB' : undefined;
    const columns = (await board(key)).columns;
    const columnOf = (category: Category): ColumnId =>
      category === 'done'
        ? 'waiting'
        : (columns.find((column) => column.category === category)?.column ?? 0);

    for (const to of CATEGORIES) {
      const { id, claim } = await taskIn(from);
      const card = await cardOf(id, key);
      expect(card.moves).toEqual(
        allowed(from).map(({ column, comment }) => ({
          column: columnOf(column),
          name: `${column.charAt(0).toUpperCase()}${column.slice(1)}`,
          category: column,
          comment,
        })),
      );
      const before = await task(id);
      docket.advance(1);
      const needsComment = from === 'done' && to === 'ready';
      if (needsComment) {
        const [status, text] = await move(id, columnOf(to));
        expect(status, text).toBe(400);
        expect(text).toContain('comment');
        const unchanged = await task(id);
        expect([unchanged.category, unchanged.since, unchanged.activity]).toEqual([
          before.category,
          before.since,
          before.activity,
        ]);
      }
      const [status, text] = await move(id, columnOf(to), needsComment ? 'Not yet' : undefined);
      const after = await task(id);
      if (to === from) {
        expect(status, text).toBe(200);
        expect(after.since).toBe(before.since);
        expect(after.activity).toEqual(before.activity);
      } else if (to === 'done') {
        expect(status, text).toBe(403);
        expect(text).toContain('Done');
        const [refused, words] = await move(id, 'done');
        expect(refused, words).toBe(403);
        expect(words).toContain('Done');
        const last = await task(id);
        expect(last).toEqual(after);
        expect([last.category, last.since, last.activity]).toEqual([
          before.category,
          before.since,
          before.activity,
        ]);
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
      if (needsComment) {
        expect(after.owner_reply).toMatchObject({ kind: 'send_back', text: 'Not yet' });
      }
    }
  });
});

describe('the effect of a move on a board', () => {
  it('ends an open question, and the answer is not possible any more', async () => {
    const { id, claim } = await taskIn('active');
    await claude.use('ask_owner', { claim_id: claim, question: 'Which?' });
    await moved(id, 'backlog');
    expect(await task(id)).toMatchObject({ category: 'backlog', question: null });
    expect((await owner.post(`/api/tasks/${id}/answer`, { question: 1, text: 'x' })).status).toBe(
      409,
    );
  });

  it('keeps an open question when only the status changes', async () => {
    const waiting = await addStatus('ready', 'Waiting');
    const { id, claim } = await taskIn('active');
    await claude.use('ask_owner', { claim_id: claim, question: 'Which?' });
    await moved(id, waiting);
    expect(await task(id)).toMatchObject({
      category: 'ready',
      status: { status: waiting },
      question: { text: 'Which?' },
    });
  });

  it('puts a sent-back task at the end of Ready', async () => {
    const done = await taskIn('done');
    const before = await owner.task('HARB', 'Before');
    await moved(done.id, 'ready', 'The button is missing');
    await owner.task('HARB', 'Urgent', '', { priority: 'urgent' });
    expect((await claude.use('next_task')).data.task?.id).toBe(before);
    expect((await claude.use('next_task')).data.task?.id).toBe(done.id);
  });

  it('refuses a comment that no move needs', async () => {
    const id = await owner.task('HARB', 'A task');
    const [status, text] = await move(id, 'backlog', 'Why');
    expect(status, text).toBe(400);
    expect(await task(id)).toMatchObject({ category: 'ready' });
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
    expect((await owner.post(`/api/tasks/${id}/column`, { column: 'nowhere' })).status).toBe(400);
    expect((await owner.post(`/api/tasks/${id}/column`, {})).status).toBe(400);
    expect((await move('HARB-99', 'backlog'))[0]).toBe(404);
    expect(await task(id)).toEqual(before);
  });

  it('reaches a status that is not the default in one step, with its history', async () => {
    const playtest = await addStatus('review', 'Playtest');
    const { id, claim } = await taskIn('active');
    await moved(id, playtest);
    const after = await task(id);
    expect(after).toMatchObject({
      category: 'review',
      status: { status: playtest, name: 'Playtest' },
      holder: null,
    });
    expect(after.activity.slice(0, 2).map(({ by, change }) => [by.kind, change])).toEqual([
      ['owner', { field: 'status', old: 'Review', new: 'Playtest' }],
      ['owner', { field: 'category', old: 'active', new: 'review' }],
    ]);
    expect(code(await claude.use('log_progress', { claim_id: claim }))).toBe('claim_ended');
    expect(await ids('Playtest', 'HARB')).toEqual([id]);
  });

  it('changes the status inside a category without a move', async () => {
    const playtest = await addStatus('review', 'Playtest');
    const { id, claim } = await taskIn('review');
    const before = await task(id);
    docket.advance(5);
    await moved(id, playtest);
    const after = await task(id);
    expect([after.category, after.since, after.holder]).toEqual([
      'review',
      before.since,
      before.holder,
    ]);
    expect(after.activity[0]).toMatchObject({
      change: { field: 'status', old: 'Review', new: 'Playtest' },
    });
    expect(after.activity).toHaveLength(before.activity.length + 1);
    expect(code(await claude.use('log_progress', { claim_id: claim }))).toBe('ok');
  });

  it('offers the other statuses of the same category, but never one of Done', async () => {
    const shipped = await addStatus('done', 'Shipped');
    await addStatus('review', 'Playtest');
    const columns = (await board('HARB')).columns;
    const numberOf = (name: string): ColumnId =>
      columns.find((column) => column.name === name)?.column ?? 0;
    const ready = await owner.task('HARB', 'Ready one');
    const offered = (await cardOf(ready, 'HARB')).moves.map(({ column }) => column);
    expect(offered).toEqual(
      ['Backlog', 'Active', 'Review', 'Playtest', 'Completed', 'Cancelled'].map(numberOf),
    );
    const [refusedStatus] = await move(ready, shipped);
    expect(refusedStatus).toBe(403);
    const done = await taskIn('done');
    expect(
      (await cardOf(done.id, 'HARB')).moves.map(({ column, comment }) => ({ column, comment })),
    ).toEqual(
      ['Backlog', 'Ready', 'Active', 'Review', 'Playtest', 'Completed', 'Cancelled'].map(
        (name) => ({ column: numberOf(name), comment: name === 'Ready' }),
      ),
    );
    // The task page and the list change the status of a Done task.
    await moved(done.id, shipped);
    expect(await task(done.id)).toMatchObject({ category: 'done', status: { status: shipped } });
    expect(await cardOf(done.id, 'HARB')).toMatchObject({
      status: { name: 'Shipped', category: 'done' },
    });
    expect((await cardOf(done.id)).status).toEqual({ name: 'Shipped', category: 'done' });
  });

  it('moves a task of an archived project', async () => {
    const id = await owner.task('HARB', 'A task');
    await owner.send('PATCH', '/api/projects/HARB', { archived: true });
    await moved(id, 'backlog');
    expect(await ids('Backlog', 'HARB')).toEqual([id]);
  });

  it('survives a restart', async () => {
    const playtest = await addStatus('review', 'Playtest');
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

  it('writes the owner and the task to the log, without the comment', async () => {
    const done = await taskIn('done');
    await moved(done.id, 'ready', 'A secret comment');
    expect(docket.log).toContain(`"actor":"owner","action":"move_task","id":"${done.id}"`);
    expect(docket.log).not.toContain('secret comment');
  });
});
