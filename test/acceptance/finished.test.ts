// Slice 6: agents change and reopen finished tasks, and what was handed over stays.
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Agent, Docket, type Owner } from '../support/docket.ts';
import { approve, code, finish, submit } from '../support/steps.ts';

let docket: Docket;
let owner: Owner;
let claude: Agent;
let codex: Agent;

const CODEX = { kind: 'agent', name: 'Codex' };

async function open(options: { database?: string } = {}): Promise<void> {
  docket = await Docket.start(options);
  owner = await docket.login();
}

beforeEach(async () => {
  await open();
  claude = await Agent.connect(docket, (await owner.key('Claude')).key);
  codex = await Agent.connect(docket, (await owner.key('Codex')).key);
  await owner.project('Harbor', 'HARB');
});

afterEach(async () => {
  await docket.stop();
});

async function read(path: string): Promise<unknown> {
  return (await owner.get(path)).json();
}

/** Creates a task in one of the three finished categories. */
async function finished(category: string): Promise<string> {
  const id = await owner.task('HARB', `Is ${category}`, 'Text');
  const { claim_id: claim } = (await claude.use('start_task', { task: id })).data;
  await submit(claude, claim);
  await approve(codex, id);
  await finish(claude, claim);
  if (category === 'completed') {
    await owner.post(`/api/tasks/${id}/complete`);
  }
  if (category === 'cancelled') {
    await owner.post(`/api/tasks/${id}/cancel`, { reason: 'No use' });
  }
  return id;
}

describe('AC-064 in part: a task in', () => {
  it.each(['done', 'completed', 'cancelled'])('%s', async (category) => {
    const id = await finished(category);
    const before = (await read(`/api/tasks/${id}`)) as Record<string, unknown>;
    const update = { task: id, version: 1, changes: { title: 'Changed', labels: ['map'] } };
    expect((await codex.use('update_task', update)).data).toMatchObject({ version: 2, category });
    expect((await codex.use('update_task', update)).data.error.code).toBe('version_conflict');
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      title: 'Changed',
      category,
      handover: before['handover'],
      submissions: before['submissions'],
      reviews: before['reviews'],
    });
    const { claim_id: claim } = (await claude.use('next_task')).data;
    expect(claim).toBeUndefined();
    expect(code(await codex.use('cancel_task', { task: id, reason: 'R' }))).toBe('not_allowed');

    const move = { task: id, to: 'ready' };
    const refused = await codex.use('move_task', move);
    expect(code(refused)).toBe('invalid_input');
    expect(refused.data.error.message).toContain('reason');
    expect(code(await codex.use('move_task', { ...move, reason: ' ' }))).toBe('invalid_input');
    expect(code(await codex.use('move_task', { ...move, to: 'backlog', reason: 'R' }))).toBe(
      'not_allowed',
    );
    expect(await read(`/api/tasks/${id}`)).toMatchObject({ category });

    docket.advance(1);
    const moved = await codex.use('move_task', { ...move, reason: 'It fails at night' });
    expect(moved.data).toMatchObject({ task: id, category: 'ready' });
    const reopening = { by: CODEX, at: '2027-01-04T09:01:00.000Z', reason: 'It fails at night' };
    expect((await codex.use('get_task', { task: id })).data).toMatchObject({ reopening });
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      category: 'ready',
      handover: before['handover'],
      activity: [
        {
          by: CODEX,
          text: 'Reopened the task',
          details: ['It fails at night'],
          change: { field: 'category', old: category, new: 'ready' },
        },
        ...Array.from(before['activity'] as unknown[], () => ({})),
        {},
        {},
      ],
    });

    // The task that the owner sent back comes first, also with a lower priority.
    const returned = await owner.task('HARB', 'Returned', '', { priority: 'low' });
    const start = (await claude.use('start_task', { task: returned })).data;
    await claude.use('ask_owner', { claim_id: start.claim_id, question: 'Which?' });
    await owner.post(`/api/tasks/${returned}/answer`, { question: 1, text: 'This' });
    expect((await claude.use('next_task')).data.task?.id).toBe(returned);
    const next = (await claude.use('next_task')).data;
    expect(next).toMatchObject({ task: { id }, reopening });
    // The earlier approval does not count any more.
    expect(code(await finish(claude, next.claim_id))).toBe('not_ready_to_finish');
    await submit(claude, next.claim_id);
    expect(code(await finish(claude, next.claim_id))).toBe('not_ready_to_finish');
    await approve(codex, id, 2);
    expect(code(await finish(claude, next.claim_id))).toBe('ok');
  });
});

describe('a reopening', () => {
  it('is on the home page for seven days, with its agent and its reason', async () => {
    const id = await finished('completed');
    await codex.use('move_task', { task: id, to: 'ready', reason: 'It fails' });
    const own = await finished('completed');
    await owner.post(`/api/tasks/${own}/cancel`);
    expect(await read('/api/home')).toMatchObject({
      waiting: 0,
      reopened: [{ id, reopening: { by: CODEX, reason: 'It fails' } }],
    });
    await claude.use('start_task', { task: id });
    expect(await read('/api/home')).toMatchObject({ reopened: [{ id }] });
    docket.advance(7 * 24 * 60 + 1);
    expect(await read('/api/home')).toMatchObject({ reopened: [] });
  });

  it('and a cancellation are in lists with the oldest first', async () => {
    const [first, second] = [await finished('done'), await finished('done')];
    const [third, fourth] = [await owner.task('HARB', '3'), await owner.task('HARB', '4')];
    for (const id of [second, first]) {
      docket.advance(1);
      await codex.use('move_task', { task: id, to: 'ready', reason: 'R' });
    }
    for (const id of [fourth, third]) {
      docket.advance(1);
      await codex.use('cancel_task', { task: id, reason: 'R' });
    }
    // A later move that reopens nothing does not change the order.
    docket.advance(1);
    await codex.use('move_task', { task: second, to: 'backlog' });
    await codex.use('move_task', { task: second, to: 'ready' });
    expect(await read('/api/home')).toMatchObject({
      reopened: [{ id: second }, { id: first }],
      cancelled: [{ id: fourth }, { id: third }],
    });
  });

  it('at the same moment as another one keeps its place after a later move', async () => {
    const [first, second] = [await finished('done'), await finished('done')];
    for (const id of [first, second]) {
      await codex.use('move_task', { task: id, to: 'ready', reason: 'R' });
    }
    await codex.use('move_task', { task: first, to: 'backlog' });
    await codex.use('move_task', { task: first, to: 'ready' });
    expect(await read('/api/home')).toMatchObject({ reopened: [{ id: first }, { id: second }] });
  });

  it('keeps the reason of a move from Backlog in the history too', async () => {
    const created = await codex.use('create_tasks', { tasks: [{ project: 'HARB', title: 'T' }] });
    const { id } = created.data.tasks[0];
    await codex.use('move_task', { task: id, to: 'ready', reason: 'It is clear now' });
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      reopening: null,
      activity: [{ text: 'Moved to Ready', details: ['It is clear now'] }, {}],
    });
  });

  it('is refused for a task with an open question', async () => {
    const id = await owner.task('HARB', 'A task');
    const { claim_id: claim } = (await claude.use('start_task', { task: id })).data;
    await claude.use('ask_owner', { claim_id: claim, question: 'Which?' });
    const move = { task: id, to: 'backlog', reason: 'R' };
    expect(code(await codex.use('move_task', move))).toBe('not_allowed');
  });
});

describe('C-009: a finished task shows that an agent changed its text', () => {
  it('before and after the hand-over', async () => {
    const id = await owner.task('HARB', 'A task', 'Text');
    const { claim_id: claim } = (await claude.use('start_task', { task: id })).data;
    const update = async (version: number, changes: object): Promise<void> => {
      expect(code(await claude.use('update_task', { task: id, version, changes }))).toBe('ok');
    };
    await update(1, { description: 'Changed' });
    // Only a finished task shows it.
    expect(await read(`/api/tasks/${id}`)).toMatchObject({ text_changed: null });
    await submit(claude, claim);
    await approve(codex, id);
    await finish(claude, claim);
    expect(await read('/api/home')).toMatchObject({
      done: [{ id, text_changed: 'before_handover' }],
    });
    // The clock does not move: the order alone decides.
    await update(2, { title: 'Changed too' });
    expect(await read('/api/home')).toMatchObject({
      done: [{ id, text_changed: 'after_handover' }],
    });
    await owner.post(`/api/tasks/${id}/complete`);
    expect(await read(`/api/tasks/${id}`)).toMatchObject({ text_changed: 'after_handover' });
  });

  it('and not a change of another field or by the owner', async () => {
    const id = await finished('done');
    await codex.use('update_task', { task: id, changes: { priority: 'high' } });
    const edit = { version: 1, changes: { description: 'By the owner' } };
    expect((await owner.send('PATCH', `/api/tasks/${id}`, edit)).status).toBe(200);
    expect(await read(`/api/tasks/${id}`)).toMatchObject({ text_changed: null });
  });
});

it('R-040: the home page stays fast after thousands of tasks that the owner finished', async () => {
  const own = await owner.task('HARB', 'By the owner');
  await owner.post(`/api/tasks/${own}/cancel`);
  const other = await owner.task('HARB', 'By an agent');
  await codex.use('cancel_task', { task: other, reason: 'R' });
  const { tasks } = (await codex.use('create_tasks', { tasks: [{ project: 'HARB', title: 'T' }] }))
    .data;
  const planned = tasks[0].id;
  await codex.use('move_task', { task: planned, to: 'ready' });

  await docket.crash();
  const db = new Database(join(docket.data, 'docket.db'));
  const copy = (table: string, id: string, from: string): void => {
    const columns = db
      .prepare<[string], string>("SELECT name FROM pragma_table_info(?) WHERE name <> 'row'")
      .pluck()
      .all(table);
    const values = columns.map((name) => (name === id ? '?' : name));
    const insert = db.prepare(
      `INSERT INTO ${table} (${columns.join()})
       SELECT ${values.join()} FROM ${table} WHERE ${id} = ?`,
    );
    for (let count = 0; count < 1_750; count++) {
      insert.run(`${from}-${count}`, from);
    }
  };
  db.transaction(() => {
    for (const from of [own, planned]) {
      copy('tasks', 'id', from);
      copy('moves', 'task', from);
    }
  })();
  db.close();
  await docket.resume();
  owner = await docket.login();

  const times: number[] = [];
  for (let count = 0; count < 3; count++) {
    const start = performance.now();
    expect(await read('/api/home')).toMatchObject({ cancelled: [{ id: other }], reopened: [] });
    times.push(performance.now() - start);
  }
  // Reading each of them alone took more than 2 seconds.
  expect(Math.min(...times)).toBeLessThan(1_000);
});

it('AC-060 in part: updates a database of version 4 and keeps its data', async () => {
  await docket.stop();
  await open({ database: 'version-4.sql' });
  codex = await Agent.connect(docket, (await owner.key('New agent')).key);
  expect(await read('/api/tasks/HARB-1')).toMatchObject({
    category: 'done',
    text_changed: 'before_handover',
    comments: [],
    images: [],
    handover: { summary: 'It works.' },
  });
  expect(await read('/api/tasks/HARB-2')).toMatchObject({
    category: 'completed',
    text_changed: null,
  });
  expect(await read('/api/projects/HARB')).toMatchObject({ deleted: [{ kind: 'task' }] });
  expect(await read('/api/tasks/HARB-4')).toMatchObject({ labels: ['map'], blocked: false });
  const change = { task: 'HARB-1', version: 2, changes: { title: 'Later' } };
  expect(code(await codex.use('update_task', change))).toBe('ok');
  expect(await read('/api/tasks/HARB-1')).toMatchObject({ text_changed: 'after_handover' });
  const reopened = { task: 'HARB-3', to: 'ready', reason: 'Of use' };
  expect(code(await codex.use('move_task', reopened))).toBe('ok');
  expect(code(await codex.use('comment', { task: 'HARB-3', text: 'x' }))).toBe('ok');
  expect((await owner.send('DELETE', '/api/tasks/HARB-1')).status).toBe(200);
});
