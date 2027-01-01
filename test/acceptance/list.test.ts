// Slice 12, part C: changes of several tasks at once, and the sort of lists
// (R-004, R-015, R-027, R-031, R-036, AC-004, AC-036).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Agent, Docket, type Answer, type Owner } from '../support/docket.ts';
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
const NAMES: Record<Category, string> = {
  backlog: 'Backlog',
  ready: 'Ready',
  active: 'Active',
  review: 'Review',
  done: 'Done',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

type Column = Category | number;

interface Choice {
  column: Column;
  name: string;
  category: Category;
  comment: boolean;
}

interface Sort {
  by: string;
  descending: boolean;
}

interface WebTask {
  category: Category;
  status: { status: number; name: string };
  priority: string;
  due: string | null;
  holder: unknown;
  question: unknown;
  owner_reply: { kind: string; text: string } | null;
  time: { waiting: number; working: number };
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

const task = async (id: string): Promise<WebTask> => (await read(`/api/tasks/${id}`)) as WebTask;
const tasks = async (ids: string[]): Promise<WebTask[]> => Promise.all(ids.map(task));

async function ok(path: string, body: unknown = {}): Promise<void> {
  const { status, text } = await owner.post(path, body);
  expect(status, text).toBeLessThan(300);
}

async function change(ids: string[], changes: Record<string, unknown>): Promise<Answer> {
  return owner.post('/api/tasks/changes', { tasks: ids, changes });
}

/** The IDs of the tasks that changed. */
async function changed(ids: string[], changes: Record<string, unknown>): Promise<string[]> {
  const { status, text, json } = await change(ids, changes);
  expect(status, text).toBe(200);
  return (json() as { changed: string[] }).changed;
}

interface Refused {
  status: number;
  code: string;
  message: string;
  task?: string;
}

async function refused(answer: Promise<Answer>): Promise<Refused> {
  const { status, text, json } = await answer;
  expect(status, text).toBeGreaterThanOrEqual(400);
  return { status, ...(json() as { error: Omit<Refused, 'status'> }).error };
}

async function choices(ids: string[]): Promise<Choice[]> {
  const { status, text, json } = await owner.post('/api/tasks/choices', { tasks: ids });
  expect(status, text).toBe(200);
  return (json() as { columns: Choice[] }).columns;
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

async function many(count: number, project = 'HARB'): Promise<string[]> {
  const ids: string[] = [];
  for (let number = 0; number < count; number++) {
    ids.push(await owner.task(project, `Task ${number}`));
  }
  return ids;
}

async function taskIn(category: Category, project = 'HARB'): Promise<string> {
  const id = await owner.task(project, `A task in ${category}`);
  if (category === 'backlog') {
    await ok(`/api/tasks/${id}/state`, { to: 'later' });
  } else if (category === 'completed') {
    await ok(`/api/tasks/${id}/state`, { to: 'done' });
  } else if (category === 'cancelled') {
    await ok(`/api/tasks/${id}/cancel`);
  } else if (category !== 'ready') {
    const claim = await claimed(id);
    if (category !== 'active') {
      await submit(claude, claim);
    }
    if (category === 'done') {
      await approve(claude, id);
      expect(code(await finish(claude, claim))).toBe('ok');
    }
  }
  expect((await task(id)).category).toBe(category);
  return id;
}

/** What a refused change must leave as it was. */
const snapshot = async (ids: string[]): Promise<unknown[]> =>
  (await tasks(ids)).map(({ category, status, priority, due, holder, question, activity }) => ({
    category,
    status,
    priority,
    due,
    holder,
    question,
    activity,
  }));

const ownChanges = (one: WebTask): string[] =>
  one.activity.flatMap(({ by, change: entry }) =>
    by.kind === 'owner' && entry !== null ? [`${entry.field}:${entry.new}`] : [],
  );

describe('AC-036: a change of ten tasks', () => {
  it('changes status, priority and due date of all, each in its history', async () => {
    const ids = await many(10);
    const done = await changed(ids, { column: 'backlog', priority: 'high', due: '2027-02-01' });
    expect(done).toEqual(ids);
    for (const one of await tasks(ids)) {
      expect(one).toMatchObject({ category: 'backlog', priority: 'high', due: '2027-02-01' });
      expect(ownChanges(one)).toEqual(
        expect.arrayContaining(['category:backlog', 'priority:high', 'due:2027-02-01']),
      );
    }
  });

  it('clears the due date with null or an empty text', async () => {
    const ids = await many(2);
    await changed(ids, { due: '2027-02-01' });
    expect(await changed([ids[0] ?? ''], { due: null })).toEqual([ids[0]]);
    expect(await changed([ids[1] ?? ''], { due: '' })).toEqual([ids[1]]);
    expect((await tasks(ids)).map(({ due }) => due)).toEqual([null, null]);
  });

  it('gives no history to a task that has the value already', async () => {
    const [same = '', other = ''] = await many(2);
    await changed([same], { priority: 'high' });
    const before = await task(same);
    expect(await changed([same, other], { column: 'ready', priority: 'high' })).toEqual([other]);
    expect((await task(same)).activity).toEqual(before.activity);
  });

  it('changes 200 tasks in less than 2 seconds', async () => {
    const ids = await many(200);
    const start = performance.now();
    await changed(ids, { column: 'backlog', priority: 'low', due: '2027-03-01' });
    expect(performance.now() - start).toBeLessThan(2_000);
    expect((await task(ids.at(-1) ?? '')).category).toBe('backlog');
  });
});

describe('AC-004: Table 2 for several tasks', () => {
  /** Where the owner can move one task from this category (SPEC.md, Table 2). */
  const allowed = (from: Category): Category[] =>
    CATEGORIES.filter((to) => to !== from && to !== 'done');

  it('offers for one task what Table 2 says, with the comment for Done to Ready', async () => {
    await owner.project('Lantern', 'LANT');
    for (const from of CATEGORIES) {
      const id = await taskIn(from);
      const offered = await choices([id]);
      // One project, so the targets are its statuses, which have the names of the categories.
      expect(offered.map(({ category }) => category)).toEqual(allowed(from));
      expect(offered.map(({ name }) => name)).toEqual(allowed(from).map((to) => NAMES[to]));
      expect(offered.map(({ comment }) => comment)).toEqual(
        allowed(from).map((to) => from === 'done' && to === 'ready'),
      );
    }
  });

  it.each(CATEGORIES)('moves tasks of all categories to %s, or none', async (to) => {
    await owner.project('Lantern', 'LANT');
    const ids: string[] = [];
    for (const from of CATEGORIES) {
      ids.push(await taskIn(from, from === 'ready' ? 'LANT' : 'HARB'));
    }
    const done = ids[CATEGORIES.indexOf('done')] ?? '';
    const offered = await choices(ids);
    expect(offered.map(({ column }) => column)).toEqual(CATEGORIES.filter((c) => c !== 'done'));
    expect(offered.filter(({ comment }) => comment).map(({ column }) => column)).toEqual(['ready']);
    const before = await snapshot(ids);
    if (to === 'done') {
      const problem = await refused(change(ids, { column: to }));
      expect([problem.status, problem.code]).toEqual([403, 'not_allowed']);
      expect(ids).toContain(problem.task);
      expect(await snapshot(ids)).toEqual(before);
      return;
    }
    if (to === 'ready') {
      const problem = await refused(change(ids, { column: to }));
      expect([problem.status, problem.code, problem.task]).toEqual([400, 'invalid_input', done]);
      expect(problem.message).toContain('comment');
      expect(await snapshot(ids)).toEqual(before);
    } else {
      const problem = await refused(change(ids, { column: to, comment: 'Not needed' }));
      expect([problem.status, problem.code]).toEqual([400, 'invalid_input']);
      expect(await snapshot(ids)).toEqual(before);
    }
    const comment = to === 'ready' ? 'The button is missing' : undefined;
    const moved = await changed(ids, { column: to, ...(comment === undefined ? {} : { comment }) });
    expect(moved.toSorted()).toEqual(ids.filter((_, index) => CATEGORIES[index] !== to).toSorted());
    for (const [index, one] of (await tasks(ids)).entries()) {
      expect(one.category).toBe(to);
      const isSentBack = to === 'ready' && CATEGORIES[index] === 'done';
      expect(one.owner_reply?.text ?? null).toBe(isSentBack ? 'The button is missing' : null);
    }
  });

  it('has no Done target unless all tasks are in Done, and none that all have', async () => {
    const shipped = await addStatus('done', 'Shipped');
    const first = await taskIn('done');
    const second = await taskIn('done');
    const offered = await choices([first, second]);
    expect(offered.map(({ column }) => column)).toContain(shipped);
    expect(await changed([first, second], { column: shipped })).toEqual([first, second]);
    expect((await tasks([first, second])).map(({ status }) => status.status)).toEqual([
      shipped,
      shipped,
    ]);
    const after = await choices([first, second]);
    expect(after.map(({ column }) => column)).not.toContain(shipped);
    const ready = await owner.task('HARB', 'Ready one');
    expect((await choices([first, ready])).map(({ category }) => category)).not.toContain('done');
  });

  it('refuses a comment that no move needs, also without a column', async () => {
    const ids = await many(2);
    const problem = await refused(change(ids, { priority: 'high', comment: 'Why' }));
    expect([problem.status, problem.code]).toEqual([400, 'invalid_input']);
    expect((await tasks(ids)).map(({ priority }) => priority)).toEqual(['normal', 'normal']);
  });
});

describe('all or nothing', () => {
  it('changes nothing when one of ten refuses, and names it', async () => {
    const done = [await taskIn('done'), await taskIn('done')];
    const ready = await owner.task('HARB', 'The one');
    const ids = [done[0] ?? '', ready, done[1] ?? ''];
    const before = await snapshot(ids);
    const problem = await refused(change(ids, { column: 'done', priority: 'high' }));
    expect([problem.status, problem.code, problem.task]).toEqual([403, 'not_allowed', ready]);
    expect(problem.message).toContain(ready);
    expect(await snapshot(ids)).toEqual(before);
    expect(docket.log).toContain(`"id":"${ready}","result":"not_allowed"`);
  });

  it('changes none of nine Ready tasks when the tenth needs a comment', async () => {
    const done = await taskIn('done');
    const ids = [...(await many(9)), done];
    const before = await snapshot(ids);
    const problem = await refused(change(ids, { column: 'backlog', comment: 'x' }));
    expect([problem.status, problem.code]).toEqual([400, 'invalid_input']);
    const missing = await refused(change(ids, { column: 'ready', priority: 'high' }));
    expect([missing.status, missing.code, missing.task]).toEqual([400, 'invalid_input', done]);
    expect(await snapshot(ids)).toEqual(before);
  });

  it('changes nothing when one of ten is unknown', async () => {
    const ids = await many(9);
    const before = await snapshot(ids);
    const problem = await refused(change([...ids, 'HARB-99'], { priority: 'high' }));
    expect([problem.status, problem.code, problem.task]).toEqual([404, 'not_found', 'HARB-99']);
    expect(await snapshot(ids)).toEqual(before);
    expect((await refused(owner.post('/api/tasks/choices', { tasks: ['HARB-99'] }))).status).toBe(
      404,
    );
  });

  it('refuses a status of another project, or an unknown one, and names the task', async () => {
    await owner.project('Lantern', 'LANT');
    const soon = await addStatus('ready', 'Soon');
    const here = await owner.task('HARB', 'Here');
    const there = await owner.task('LANT', 'There');
    const before = await snapshot([here, there]);
    const foreign = await refused(change([here, there], { column: soon }));
    expect([foreign.status, foreign.code, foreign.task]).toEqual([400, 'invalid_input', there]);
    expect(foreign.message).toContain(there);
    const unknown = await refused(change([here, there], { column: 9_999 }));
    expect([unknown.status, unknown.code, unknown.task]).toEqual([400, 'invalid_input', here]);
    expect(await snapshot([here, there])).toEqual(before);
  });

  const ID = 'HARB-1';
  it.each([
    ['no tasks', { tasks: [], changes: { priority: 'high' } }],
    ['a double ID', { tasks: [ID, ID], changes: { priority: 'high' } }],
    [
      '201 IDs',
      {
        tasks: Array.from({ length: 201 }, (_, i) => `HARB-${i + 1}`),
        changes: { priority: 'high' },
      },
    ],
    ['an unknown field', { tasks: [ID], changes: { priority: 'high' }, more: 1 }],
    ['an unknown change', { tasks: [ID], changes: { priority: 'high', title: 'x' } }],
    ['no change', { tasks: [ID], changes: {} }],
    ['only a comment', { tasks: [ID], changes: { comment: 'x' } }],
    ['no changes at all', { tasks: [ID] }],
    ['no priority', { tasks: [ID], changes: { priority: null } }],
    ['a wrong day', { tasks: [ID], changes: { due: '2027-13-01' } }],
    ['a wrong column', { tasks: [ID], changes: { column: 'nowhere' } }],
  ])('refuses %s', async (_name, body) => {
    await owner.task('HARB', 'Only');
    const problem = await refused(owner.post('/api/tasks/changes', body));
    expect([problem.status, problem.code]).toEqual([400, 'invalid_input']);
    expect((await task(ID)).priority).toBe('normal');
  });

  it.each([
    ['no tasks', { tasks: [] }],
    ['a double ID', { tasks: [ID, ID] }],
    ['201 IDs', { tasks: Array.from({ length: 201 }, (_, i) => `HARB-${i + 1}`) }],
    ['an unknown field', { tasks: [ID], more: 1 }],
  ])('has no choices for %s', async (_name, body) => {
    await owner.task('HARB', 'Only');
    const problem = await refused(owner.post('/api/tasks/choices', body));
    expect([problem.status, problem.code]).toEqual([400, 'invalid_input']);
  });
});

describe('the rules of one move, for several', () => {
  it('ends claims and questions, and counts the waiting time', async () => {
    const [working = '', asked = ''] = await many(2);
    const claim = await claimed(working);
    const other = await claimed(asked);
    await claude.use('ask_owner', { claim_id: other, question: 'Which map?' });
    docket.advance(25);
    await changed([working, asked], { column: 'backlog' });
    for (const one of await tasks([working, asked])) {
      expect(one).toMatchObject({ category: 'backlog', holder: null, question: null });
    }
    expect((await task(asked)).time.waiting).toBe(25);
    expect(code(await claude.use('log_progress', { claim_id: claim }))).toBe('claim_ended');
    expect(
      (await owner.post(`/api/tasks/${asked}/answer`, { question: 1, text: 'x' })).status,
    ).toBe(409);
  });

  it('puts sent-back tasks at the end of Ready, as the change has them', async () => {
    const first = await taskIn('done');
    const second = await taskIn('done');
    const before = await owner.task('HARB', 'Before');
    await changed([second, first], { column: 'ready', comment: 'Not yet' });
    expect((await claude.use('next_task')).data.task?.id).toBe(before);
    expect((await claude.use('next_task')).data.task?.id).toBe(second);
    expect((await claude.use('next_task')).data.task?.id).toBe(first);
  });

  it('gives each project its default status for a category', async () => {
    await owner.project('Lantern', 'LANT');
    const early = await addStatus('backlog', 'Ideas');
    await owner.send('PATCH', `/api/projects/HARB/statuses/${early}`, { position: 1 });
    const late = await addStatus('backlog', 'Later', 'LANT');
    await owner.send('PATCH', `/api/projects/LANT/statuses/${late}`, { position: 1 });
    const here = await owner.task('HARB', 'Here');
    const there = await owner.task('LANT', 'There');
    expect((await choices([here, there])).map(({ column }) => column)).toEqual(
      CATEGORIES.filter((c) => c !== 'done' && c !== 'ready'),
    );
    await changed([here, there], { column: 'backlog' });
    expect((await task(here)).status).toEqual({ status: early, name: 'Ideas' });
    expect((await task(there)).status).toEqual({ status: late, name: 'Later' });
  });

  it('takes a status of the one project', async () => {
    const playtest = await addStatus('review', 'Playtest');
    const ids = await many(2);
    expect((await choices(ids)).map(({ name }) => name)).toEqual([
      'Backlog',
      'Active',
      'Review',
      'Playtest',
      'Completed',
      'Cancelled',
    ]);
    await changed(ids, { column: playtest });
    for (const one of await tasks(ids)) {
      expect(one).toMatchObject({ category: 'review', status: { status: playtest } });
    }
  });

  it('gives no choices that change something: choices only reads', async () => {
    const ids = await many(2);
    const before = await snapshot(ids);
    await choices(ids);
    expect(await snapshot(ids)).toEqual(before);
  });
});

describe('the open pages and the log', () => {
  it('sends one event for one change of several tasks', async () => {
    const ids = await many(3);
    const live = await owner.live();
    const count = (): number => live.text().split('data: changed').length - 1;
    await changed(ids, { priority: 'high', column: 'backlog' });
    await expect.poll(count, { timeout: 2_000 }).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(count()).toBe(1);
    live.close();
  });

  it('has a line for each changed task, without texts', async () => {
    const done = [await taskIn('done'), await taskIn('done')];
    await changed(done, { column: 'ready', comment: 'A secret comment' });
    await changed(done, { priority: 'high' });
    for (const id of done) {
      expect(docket.log).toContain(
        `"actor":"owner","action":"move_task","id":"${id}","result":"ok"`,
      );
      expect(docket.log).toContain(
        `"actor":"owner","action":"update_task","id":"${id}","result":"ok"`,
      );
    }
    expect(docket.log).not.toContain('secret comment');
  });
});

describe('R-036: the sort of find and of a list view', () => {
  interface List {
    tasks: { id: string }[];
    sort: Sort | null;
    saved_sort?: Sort | null;
    opens?: string | null;
  }

  const list = async (path: string): Promise<List> => (await read(path)) as List;
  const idsOf = async (path: string): Promise<string[]> =>
    (await list(path)).tasks.map(({ id }) => id);

  async function prepare(): Promise<string[]> {
    const ids = [
      await owner.task('HARB', 'Cove', '', { priority: 'low', due: '2027-02-02' }),
      await owner.task('HARB', 'anchor', '', { priority: 'urgent' }),
      await owner.task('HARB', 'Bay', '', { priority: 'high', due: '2027-01-30' }),
    ];
    const view = await owner.post('/api/views', {
      name: 'List',
      scope: 'all',
      layout: 'list',
      sort: { by: 'priority', descending: false },
    });
    expect(view.status, view.text).toBe(201);
    return ids;
  }

  it('sorts by each field in both directions, and stores nothing', async () => {
    const [one = '', two = '', three = ''] = await prepare();
    const orders: [string, string[], string[]][] = [
      ['title', [two, three, one], [one, three, two]],
      ['priority', [two, three, one], [one, three, two]],
      ['due', [three, one, two], [one, three, two]],
    ];
    for (const [by, up, down] of orders) {
      for (const [descending, expected] of [
        [false, up],
        [true, down],
      ] as const) {
        const query = `sort=${by}${descending ? '&descending=true' : ''}`;
        for (const path of [`/api/find?${query}`, `/api/views/1?${query}`]) {
          expect(await idsOf(path), path).toEqual(expected);
          expect((await list(path)).sort, path).toEqual({ by, descending });
        }
      }
    }
    expect((await list('/api/views/1?sort=title')).saved_sort).toEqual({
      by: 'priority',
      descending: false,
    });
    expect((await list('/api/views/1')).sort).toEqual({ by: 'priority', descending: false });
    expect(await idsOf('/api/views/1')).toEqual([two, three, one]);
    expect((await list('/api/find')).sort).toBeNull();
  });

  it('keeps the named task known when find sorts', async () => {
    const [, two = ''] = await prepare();
    expect((await list(`/api/find?query=${two}&sort=title&descending=true`)).opens).toBe(two);
  });

  it('keeps the limit and the total', async () => {
    await prepare();
    for (const path of ['/api/find?sort=title&limit=2', '/api/views/1?sort=title&limit=2']) {
      expect(await read(path)).toMatchObject({ total: 3 });
      expect(await idsOf(path)).toHaveLength(2);
    }
  });

  it.each([
    'sort=nothing',
    'sort=',
    'sort=due&descending=yes',
    'descending=true',
    'sort=due&order=1',
  ])('refuses %s', async (query) => {
    await prepare();
    for (const path of [`/api/find?${query}`, `/api/views/1?${query}`]) {
      const problem = await refused(owner.get(path));
      expect([problem.status, problem.code], path).toEqual([400, 'invalid_input']);
    }
  });
});
