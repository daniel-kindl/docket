// Slice 22: the filter of a board and what its columns are (R-034, R-035).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Agent, Docket, type Owner } from '../support/docket.ts';

interface Board {
  project: { key: string } | null;
  by: string;
  columns: { column: string | number; name: string; total: number; cards: { id: string }[] }[];
  total: number;
}

let docket: Docket;
let owner: Owner;

beforeEach(async () => {
  docket = await Docket.start();
  owner = await docket.login();
  await owner.project('Harbor', 'HARB');
  await owner.project('Lantern', 'LANT');
});

afterEach(async () => {
  await docket.stop();
});

async function board(search: string, key?: string): Promise<Board> {
  const path = key === undefined ? '/api/board' : `/api/projects/${key}/board`;
  const { status, text, json } = await owner.get(`${path}?${search}`);
  expect(status, text).toBe(200);
  return json() as Board;
}

const idsOf = ({ columns }: Board): string[] =>
  columns.flatMap(({ cards }) => cards.map(({ id }) => id)).sort();

/** The days are around the day of the test, which the clock of the server says. */
async function tasks(): Promise<void> {
  await owner.task('HARB', 'Urgent and late', '', { priority: 'urgent', due: '2020-01-01' });
  await owner.task('HARB', 'High', '', { priority: 'high' });
  await owner.task('HARB', 'Plain');
  await owner.task('LANT', 'High too', '', { priority: 'high', due: '2020-02-01' });
  const answer = await owner.post('/api/tasks/HARB-3/move', { to: 'backlog' });
  expect(answer.status, answer.text).toBe(200);
}

describe('the filter of a board', () => {
  it.each([
    ['', ['HARB-1', 'HARB-2', 'HARB-3', 'LANT-1']],
    ['priorities=high', ['HARB-2', 'LANT-1']],
    ['priorities=urgent,high', ['HARB-1', 'HARB-2', 'LANT-1']],
    ['categories=backlog', ['HARB-3']],
    ['categories=backlog,ready', ['HARB-1', 'HARB-2', 'HARB-3', 'LANT-1']],
    ['due=overdue', ['HARB-1', 'LANT-1']],
    ['due=none', ['HARB-2', 'HARB-3']],
    ['due=none&priorities=high', ['HARB-2']],
    ['claim=held', []],
  ])('%s', async (search, expected) => {
    await tasks();
    const all = await board(search);
    expect(idsOf(all)).toEqual(expected);
    expect(all.total).toBe(expected.length);
    expect(all.columns).toHaveLength(7);
    const own = await board(search, 'HARB');
    const mine = expected.filter((id) => id.startsWith('HARB'));
    expect(idsOf(own)).toEqual(mine);
    expect(own.total).toBe(mine.length);
  });

  it('finds the tasks that an agent holds, and those that nobody does', async () => {
    await tasks();
    const claude = await Agent.connect(docket, (await owner.key('Claude')).key);
    await claude.use('start_task', { task: 'HARB-2' });
    expect(idsOf(await board('claim=held'))).toEqual(['HARB-2']);
    expect(idsOf(await board('claim=none', 'HARB'))).toEqual(['HARB-1', 'HARB-3']);
    docket.advance(121);
    expect(idsOf(await board('claim=stale'))).toEqual(['HARB-2']);
  });

  it('finds what waits for the owner, alone and with a category', async () => {
    await tasks();
    const claude = await Agent.connect(docket, (await owner.key('Claude')).key);
    const { claim_id } = (await claude.use('start_task', { task: 'HARB-2' })).data;
    await claude.use('ask_owner', { claim_id, question: 'Which one?' });
    const waiting = await board('categories=waiting');
    expect(idsOf(waiting)).toEqual(['HARB-2']);
    expect(waiting).toMatchObject({ total: 1, waiting: 1, filtered: true });
    expect(idsOf(await board('categories=waiting,backlog'))).toEqual(['HARB-2', 'HARB-3']);
  });

  it('leaves the tasks of an archived project out, except on its own board', async () => {
    await tasks();
    await owner.send('PATCH', '/api/projects/LANT', { archived: true });
    for (const search of ['priorities=high', 'priorities=high&group=priority']) {
      expect(idsOf(await board(search))).toEqual(['HARB-2']);
      expect(idsOf(await board(search, 'LANT'))).toEqual(['LANT-1']);
    }
  });

  it.each([
    'priorities=highest',
    'categories=needs_you',
    'due=soon',
    'claim=me',
    'group=due',
    'sort=color',
    'descending=true',
    'x=1',
  ])('refuses %s', async (search) => {
    expect((await owner.get(`/api/board?${search}`)).status).toBe(400);
    expect((await owner.get(`/api/projects/HARB/board?${search}`)).status).toBe(400);
  });
});

describe('the group of a board', () => {
  it('has the columns of the group, also for one project and with a filter', async () => {
    await tasks();
    const all = await board('group=priority');
    expect(all.by).toBe('priority');
    expect(all.columns.map(({ name, total }) => [name, total])).toEqual([
      ['Urgent', 1],
      ['High', 2],
      ['Normal', 1],
      ['Low', 0],
    ]);
    const own = await board('group=project&priorities=high', 'HARB');
    expect(own.project?.key).toBe('HARB');
    expect(own.columns.map(({ name, total }) => [name, total])).toEqual([['Harbor', 1]]);
  });

  it('counts a task with two labels once', async () => {
    await tasks();
    await owner.send('PATCH', '/api/tasks/HARB-2', { changes: { labels: ['map', 'night'] } });
    const grouped = await board('group=label&priorities=high', 'HARB');
    expect(idsOf(grouped)).toEqual(['HARB-2', 'HARB-2']);
    expect(grouped.total).toBe(1);
  });
});

describe('the sort of a board', () => {
  it('is the order of the cards in each column', async () => {
    await owner.task('HARB', 'Bay', '', { due: '2027-02-02' });
    await owner.task('HARB', 'Anchor', '', { due: '2027-02-03' });
    await owner.task('HARB', 'Cove', '', { priority: 'urgent' });
    const order = async (search: string): Promise<string[]> =>
      (await board(search, 'HARB')).columns.flatMap(({ cards }) => cards.map(({ id }) => id));
    expect(await order('')).toEqual(['HARB-3', 'HARB-1', 'HARB-2']);
    expect(await order('sort=title')).toEqual(['HARB-2', 'HARB-1', 'HARB-3']);
    expect(await order('sort=title&descending=true')).toEqual(['HARB-3', 'HARB-1', 'HARB-2']);
    expect(await order('sort=due')).toEqual(['HARB-1', 'HARB-2', 'HARB-3']);
    expect(await order('sort=title&group=priority')).toEqual(['HARB-3', 'HARB-2', 'HARB-1']);
  });
});
