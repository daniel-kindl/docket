// Slice 39: what a board says about its tasks, and their order (R-035, R-084, AC-035).
import { afterEach, beforeEach, expect, it } from 'vitest';
import { Agent, Docket, type Owner } from '../support/docket.ts';

interface Card {
  id: string;
  late: number | null;
  silent: number | null;
  blocked_by: string[];
  rank: number;
}

interface Board {
  columns: { column: string | number; name: string; cards: Card[] }[];
  total: number;
  all: number;
  filtered: boolean;
  waiting: number;
  late: number;
}

const HOUR = 60;

let docket: Docket;
let owner: Owner;
let claude: Agent;

beforeEach(async () => {
  // It is 4 January in Prague already.
  docket = await Docket.start({ time: new Date('2027-01-03T23:30:00Z') });
  owner = await docket.login();
  claude = await Agent.connect(docket, (await owner.key('Claude')).key);
  await owner.project('Harbor', 'HARB');
});

afterEach(async () => {
  await docket.stop();
});

async function read<Answer>(path: string): Promise<Answer> {
  const { status, text, json } = await owner.get(path);
  expect(status, text).toBe(200);
  return json() as Answer;
}

const board = async (search = ''): Promise<Board> => read(`/api/board${search}`);
const cardOf = async (id: string, search?: string): Promise<Card | undefined> =>
  (await board(search)).columns.flatMap(({ cards }) => cards).find((card) => card.id === id);
const idsIn = ({ columns }: Board, name: string): string[] =>
  columns.find((column) => column.name === name)?.cards.map(({ id }) => id) ?? [];

async function act(path: string, body: unknown = {}): Promise<void> {
  const { status, text } = await owner.post(path, body);
  expect(status, text).toBeLessThan(300);
}

async function claimed(id: string): Promise<string> {
  return (await claude.use('start_task', { task: id })).data.claim_id;
}

it('AC-035: says how many days a live task is late', async () => {
  const late = await owner.task('HARB', 'Late', '', { due: '2027-01-02' });
  const today = await owner.task('HARB', 'Today', '', { due: '2027-01-04' });
  const finished = await owner.task('HARB', 'Finished', '', { due: '2027-01-02' });
  await act(`/api/tasks/${finished}/state`, { to: 'done' });
  const undated = await owner.task('HARB', 'Undated');
  for (const search of ['', '?group=priority']) {
    expect(await cardOf(late, search)).toMatchObject({ late: 2 });
    for (const id of [today, finished, undated]) {
      expect(await cardOf(id, search), id).toMatchObject({ late: null });
    }
  }
  // The filter means the same, also for a task that the owner must decide.
  await claude.use('ask_owner', { claim_id: await claimed(late), question: 'Which map?' });
  expect(await read('/api/home')).toMatchObject({ questions: [{ id: late, late: 2 }] });
  expect(await board('?due=overdue')).toMatchObject({ total: 1, late: 1, waiting: 1 });
});

it('AC-035: says for how long a stale claim is silent', async () => {
  const id = await owner.task('HARB', 'A task');
  await claimed(id);
  docket.advance(2 * HOUR - 1);
  expect(await cardOf(id)).toMatchObject({ silent: null });
  docket.advance(3 * HOUR + 1);
  for (const search of ['', '?group=label', '?claim=stale']) {
    expect(await cardOf(id, search)).toMatchObject({ silent: 5 * HOUR });
  }
});

it('names the open blockers of a card', async () => {
  const [first, second, id] = [
    await owner.task('HARB', 'First'),
    await owner.task('HARB', 'Second'),
    await owner.task('HARB', 'Blocked'),
  ];
  const changes = { blocked_by: [second, first] };
  await owner.send('PATCH', `/api/tasks/${id}`, { version: 1, changes });
  expect((await cardOf(id))?.blocked_by).toEqual([first, second]);
  await act(`/api/tasks/${first}/state`, { to: 'done' });
  expect((await cardOf(id))?.blocked_by).toEqual([second]);
  await act(`/api/tasks/${id}/cancel`);
  expect((await cardOf(id))?.blocked_by).toEqual([]);
});

it('AC-084: counts what waits, what is late, and all tasks beside a filter', async () => {
  expect(await board()).toMatchObject({ total: 0, all: 0, filtered: false, waiting: 0, late: 0 });
  await owner.task('HARB', 'Late', '', { due: '2027-01-02', priority: 'high' });
  await owner.task('HARB', 'High', '', { priority: 'high' });
  const asked = await owner.task('HARB', 'Asked');
  await claude.use('ask_owner', { claim_id: await claimed(asked), question: 'Which map?' });
  expect(await board()).toMatchObject({ total: 3, all: 3, filtered: false, waiting: 1, late: 1 });
  // What the columns are and their order leave no task out.
  expect(await board('?group=priority&sort=title')).toMatchObject({ filtered: false });
  expect(await board('?priorities=high')).toMatchObject({
    total: 2,
    all: 3,
    filtered: true,
    waiting: 0,
    late: 1,
  });
  await owner.project('Lantern', 'LANT');
  expect(await read<Board>('/api/projects/LANT/board')).toMatchObject({ all: 0 });
});

it('AC-035: each column is in the order of priority, then due date, with no date last', async () => {
  const make = async (title: string, more: object): Promise<string> =>
    owner.task('HARB', title, '', more);
  const low = await make('Low', { priority: 'low', due: '2027-01-05' });
  const plain = await make('Plain', {});
  const soon = await make('Soon', { due: '2027-01-06' });
  const later = await make('Later', { due: '2027-01-07' });
  const high = await make('High', { priority: 'high' });
  const order = [high, soon, later, plain, low];
  expect(idsIn(await board(), 'Ready')).toEqual(order);
  for (const column of ['backlog', 'active', 'review', 'completed', 'cancelled']) {
    for (const id of [plain, low, high, later, soon]) {
      docket.advance(1);
      await act(`/api/tasks/${id}/column`, { column });
    }
    const name = `${column.charAt(0).toUpperCase()}${column.slice(1)}`;
    expect(idsIn(await board(), name), name).toEqual(order);
  }
});

it('AC-035: a grouped board has that order too, also with finished tasks', async () => {
  const low = await owner.task('HARB', 'Low', '', { priority: 'low' });
  const soon = await owner.task('HARB', 'Soon', '', { due: '2027-01-06' });
  const urgent = await owner.task('HARB', 'Urgent', '', { priority: 'urgent' });
  await act(`/api/tasks/${urgent}/state`, { to: 'done' });
  for (const group of ['project', 'label', 'milestone']) {
    expect(
      (await board(`?group=${group}`)).columns[0]?.cards.map(({ id }) => id),
      group,
    ).toEqual([urgent, soon, low]);
  }
});

it('AC-035: the rank says where a card belongs in another column', async () => {
  const first = await owner.task('HARB', 'First', '', { due: '2027-01-05' });
  const last = await owner.task('HARB', 'Last');
  const card = await owner.task('HARB', 'A card', '', { due: '2027-01-06' });
  await act(`/api/tasks/${card}/column`, { column: 'backlog' });
  const ranks = async (search = ''): Promise<string[]> =>
    (await board(search)).columns
      .flatMap(({ cards }) => cards)
      .toSorted((a, b) => a.rank - b.rank)
      .map(({ id }) => id);
  expect(await ranks()).toEqual([first, card, last]);
  // By priority, a move changes the priority, so the due date is what counts.
  await act(`/api/tasks/${card}/group`, { group: 'priority', to: 'urgent' });
  expect(await ranks('?group=priority')).toEqual([first, card, last]);
  expect(await ranks()).toEqual([card, first, last]);
});
