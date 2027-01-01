// Agents change and reopen finished tasks.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Agent, Docket, type Owner } from '../support/docket.ts';
import { code, finish } from '../support/steps.ts';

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

/** Creates a task that is finished in one of the two ways. */
async function finished(end: string): Promise<string> {
  const id = await owner.task('HARB', `Is ${end}`, 'Text');
  if (end === 'Done') {
    expect(code(await finish(claude, id))).toBe('ok');
  } else {
    await owner.post(`/api/tasks/${id}/cancel`, { reason: 'No use' });
  }
  return id;
}

describe('AC-064 in part: a task in', () => {
  it.each(['Done', 'Cancelled'])('%s', async (end) => {
    const id = await finished(end);
    const state = { state: 'done', cancelled: end === 'Cancelled' };
    const before = (await read(`/api/tasks/${id}`)) as Record<string, unknown>;
    docket.advance(1);
    const update = { task: id, version: 1, changes: { title: 'Changed', labels: ['map'] } };
    expect((await codex.use('update_task', update)).data).toMatchObject({ version: 2, ...state });
    expect((await codex.use('update_task', update)).data.error.code).toBe('version_conflict');
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      title: 'Changed',
      ...state,
      notes: before['notes'],
    });
    const { claim_id: claim } = (await claude.use('next_task')).data;
    expect(claim).toBeUndefined();
    expect(code(await codex.use('cancel_task', { task: id, reason: 'R' }))).toBe('not_allowed');
    expect(code(await finish(codex, id))).toBe('not_allowed');
    expect(code(await codex.use('comment', { task: id, text: 'Late' }))).toBe('ok');
    const upload = { task: id, name: 'a.png', size: 10 };
    expect(code(await codex.use('prepare_upload', upload))).toBe('ok');
    expect(code(await codex.use('start_task', { task: id }))).toBe('not_startable');

    const move = { task: id, to: 'next' };
    const refused = await codex.use('move_task', move);
    expect(code(refused)).toBe('invalid_input');
    expect(refused.data.error.message).toContain('reason');
    expect(code(await codex.use('move_task', { ...move, reason: ' ' }))).toBe('invalid_input');
    expect(await read(`/api/tasks/${id}`)).toMatchObject(state);

    docket.advance(1);
    const moved = await codex.use('move_task', { ...move, reason: 'It fails at night' });
    expect(moved.data).toMatchObject({ task: id, state: 'next' });
    const reopening = { by: CODEX, at: '2027-01-04T09:02:00.000Z', reason: 'It fails at night' };
    expect((await codex.use('get_task', { task: id })).data).toMatchObject({ reopening });
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      state: 'next',
      activity: [
        {
          by: CODEX,
          text: 'Reopened the task',
          details: ['It fails at night'],
          change: { field: 'state', old: end === 'Done' ? 'done' : 'cancelled', new: 'next' },
        },
        // The comment and the two edits came after this.
        ...Array.from({ length: 3 }, () => ({})),
        ...(before['activity'] as unknown[]),
      ],
    });

    const next = (await claude.use('next_task')).data;
    expect(next).toMatchObject({ task: { id }, reopening });
    expect(code(await finish(claude, id, next.claim_id))).toBe('ok');

    // It can go back to Later too.
    const back = { task: id, to: 'later', reason: 'Not now' };
    expect((await codex.use('move_task', back)).data).toMatchObject({ state: 'later' });
  });
});

describe('a reopening', () => {
  it('keeps the reason of a move from Later in the history too', async () => {
    const created = await codex.use('create_tasks', { tasks: [{ project: 'HARB', title: 'T' }] });
    const { id } = created.data.tasks[0];
    await codex.use('move_task', { task: id, to: 'next', reason: 'It is clear now' });
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      reopening: null,
      activity: [{ text: 'Moved to Next', details: ['It is clear now'] }, {}],
    });
  });
});

it('AC-060 in part: updates a database of version 4 and keeps its data', async () => {
  await docket.stop();
  await open({ database: 'version-4.sql' });
  codex = await Agent.connect(docket, (await owner.key('New agent')).key);
  expect(await read('/api/tasks/HARB-1')).toMatchObject({
    state: 'doing',
    comments: [],
    images: [],
  });
  expect(JSON.stringify(await read('/api/tasks/HARB-1'))).toContain('It works.');
  expect(await read('/api/tasks/HARB-2')).toMatchObject({ state: 'done' });
  expect(await read('/api/projects/HARB')).toMatchObject({ deleted: [{ kind: 'task' }] });
  expect(await read('/api/tasks/HARB-4')).toMatchObject({ labels: ['map'], blocked: false });
  const change = { task: 'HARB-1', version: 2, changes: { title: 'Later' } };
  expect(code(await codex.use('update_task', change))).toBe('ok');
  const reopened = { task: 'HARB-3', to: 'next', reason: 'Of use' };
  expect(code(await codex.use('move_task', reopened))).toBe('ok');
  expect(code(await codex.use('comment', { task: 'HARB-3', text: 'x' }))).toBe('ok');
  expect((await owner.send('DELETE', '/api/tasks/HARB-1')).status).toBe(200);
});
