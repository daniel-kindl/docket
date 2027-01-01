// Slice 5: an agent turns a goal into linked tasks, and a blocked task waits.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Agent, Docket, type Owner, type ToolResult } from '../support/docket.ts';
import { approve, code, submit, takeOver } from '../support/steps.ts';

let docket: Docket;
let owner: Owner;
let claude: Agent;
let codex: Agent;

beforeEach(async () => {
  docket = await Docket.start();
  owner = await docket.login();
  claude = await Agent.connect(docket, (await owner.key('Claude')).key);
  codex = await Agent.connect(docket, (await owner.key('Codex')).key);
  await owner.project('Harbor', 'HARB');
  await owner.project('Dock', 'DOCK');
});

afterEach(async () => {
  await docket.stop();
});

async function read(path: string): Promise<unknown> {
  return (await owner.get(path)).json();
}

async function create(tasks: Record<string, unknown>[], more = {}): Promise<ToolResult> {
  const complete = tasks.map((task) => ({ project: 'HARB', title: 'T', ...task }));
  return claude.use('create_tasks', { tasks: complete, ...more });
}

async function update(task: string, changes: Record<string, unknown>): Promise<ToolResult> {
  return claude.use('update_task', { task, changes });
}

describe('AC-018: one call creates linked tasks', () => {
  it('with blockers by ref and by ID, and returns the ID of each ref', async () => {
    const existing = await owner.task('DOCK', 'Exists');
    const created = await create([
      { ref: 'c', title: 'C', blocked_by: ['ref:b', existing] },
      { ref: 'a', title: 'A' },
      { ref: 'b', title: 'B', blocked_by: ['ref:a'] },
    ]);
    expect(created.data.tasks).toMatchObject([
      { ref: 'c', id: 'HARB-1', category: 'backlog' },
      { ref: 'a', id: 'HARB-2', category: 'backlog' },
      { ref: 'b', id: 'HARB-3', category: 'backlog' },
    ]);
    expect((await codex.use('get_task', { task: 'HARB-1' })).data.blocked_by).toEqual([
      { id: existing, title: 'Exists', category: 'ready' },
      { id: 'HARB-3', title: 'B', category: 'backlog' },
    ]);
    expect((await codex.use('get_task', { task: 'HARB-3' })).data.blocked_by).toEqual([
      { id: 'HARB-2', title: 'A', category: 'backlog' },
    ]);
  });

  it('with all fields', async () => {
    await create([
      {
        title: 'Complete',
        description: 'Text',
        priority: 'high',
        due: '2027-01-31',
        checklist: [{ text: 'First' }, { text: 'Second', done: true }],
        labels: ['map', 'Night'],
        links: [{ url: 'https://example.com/a', label: 'Chart' }, { url: 'http://example.com' }],
      },
    ]);
    const { data } = await codex.use('get_task', { task: 'HARB-1' });
    expect(data).toMatchObject({
      task: { version: 1, priority: 'high', due: '2027-01-31' },
      checklist: [
        { id: 1, text: 'First', done: false },
        { id: 2, text: 'Second', done: true },
      ],
      labels: ['map', 'Night'],
      links: [
        { url: 'https://example.com/a', label: 'Chart' },
        { url: 'http://example.com', label: '' },
      ],
      blocked_by: [],
      cursor: null,
    });
  });

  it('all or none, and names the wrong ref', async () => {
    const wrong: [Record<string, unknown>[], string, string][] = [
      [[{ ref: 'a' }, { blocked_by: ['ref:missing'] }], 'invalid_input', 'missing'],
      [[{ ref: 'same' }, { ref: 'same' }], 'invalid_input', 'same'],
      [[{ ref: 'Not Valid' }], 'invalid_input', 'ref'],
      [[{}, { blocked_by: ['a'] }], 'invalid_input', 'blocked_by'],
      [[{}, { blocked_by: ['HARB-99'] }], 'not_found', 'HARB-99'],
      [
        [
          { ref: 'a', blocked_by: ['ref:b'] },
          { ref: 'b', blocked_by: ['ref:a'] },
        ],
        'cycle',
        'ref:b',
      ],
      [[{ ref: 'self', blocked_by: ['ref:self'] }], 'cycle', 'ref:self'],
      [[{ links: [{ url: 'javascript:alert(1)' }] }], 'invalid_input', 'links'],
      [[{ checklist: [{ text: 'a', id: 4 }] }], 'invalid_input', 'id'],
    ];
    for (const [tasks, expected, name] of wrong) {
      const refused = await create(tasks);
      expect(refused.data.error, name).toMatchObject({ code: expected });
      expect(refused.data.error.message).toContain(name);
    }
    expect(await read('/api/projects/HARB')).toMatchObject({ tasks: [] });
  });

  it('and keeps one spelling of a label in a project', async () => {
    await create([{ labels: ['Map', 'map', 'New'] }, { labels: ['MAP'] }]);
    await create([{ project: 'DOCK', labels: ['map'] }]);
    const labels = async (task: string): Promise<string[]> =>
      (await claude.use('get_task', { task })).data.labels;
    expect(await labels('HARB-1')).toEqual(['Map', 'New']);
    expect(await labels('HARB-2')).toEqual(['Map']);
    expect(await labels('DOCK-1')).toEqual(['map']);
  });
});

describe('AC-005: blockers', () => {
  it('keep a task from the start until each one is Completed or Cancelled', async () => {
    const first = await owner.task('HARB', 'First', '', { priority: 'low' });
    const second = await owner.task('DOCK', 'Second', '', { priority: 'low' });
    const blocked = await owner.task('HARB', 'Blocked', '', { priority: 'urgent' });
    expect(code(await update(blocked, { blocked_by: [first, second] }))).toBe('ok');
    expect(await read(`/api/tasks/${blocked}`)).toMatchObject({ blocked: true });
    expect(await read(`/api/tasks/${first}`)).toMatchObject({
      blocked: false,
      blocks: [{ id: blocked }],
    });

    const refused = await claude.use('start_task', { task: blocked });
    expect(code(refused)).toBe('not_startable');
    expect(refused.data.error.message).toContain(first);
    expect(refused.data.error.message).toContain(second);
    expect((await claude.use('next_task')).data.task?.id).toBe(first);

    await owner.post(`/api/tasks/${first}/state`, { to: 'done' });
    expect(code(await claude.use('start_task', { task: blocked }))).toBe('not_startable');
    await owner.post(`/api/tasks/${second}/cancel`);
    expect(await read(`/api/tasks/${blocked}`)).toMatchObject({ blocked: false });
    expect((await claude.use('next_task')).data.task?.id).toBe(blocked);
  });

  it('refuse a cycle over three tasks and name them', async () => {
    await create([{ ref: 'a' }, { ref: 'b', blocked_by: ['ref:a'] }, { blocked_by: ['ref:b'] }]);
    const refused = await update('HARB-1', { blocked_by: ['HARB-3'] });
    expect(code(refused)).toBe('cycle');
    for (const id of ['HARB-1', 'HARB-2', 'HARB-3']) {
      expect(refused.data.error.message).toContain(id);
    }
    expect((await claude.use('get_task', { task: 'HARB-1' })).data.blocked_by).toEqual([]);
    expect(code(await update('HARB-1', { blocked_by: ['HARB-1'] }))).toBe('cycle');
    expect(code(await update('HARB-1', { blocked_by: ['ref:a'] }))).toBe('invalid_input');
    expect(code(await update('HARB-3', { blocked_by: null }))).toBe('ok');
    expect(code(await update('HARB-1', { blocked_by: ['HARB-3'] }))).toBe('ok');
  });

  it('refuse a cycle over more tasks than an answer can name', async () => {
    const chain = (first: number): Record<string, unknown>[] =>
      Array.from({ length: 50 }, (_, index) => ({
        ref: `t${index}`,
        blocked_by:
          index === 0 ? (first === 1 ? [] : [`HARB-${first - 1}`]) : [`ref:t${index - 1}`],
      }));
    await create(chain(1));
    await create(chain(51));
    const { message } = (await update('HARB-1', { blocked_by: ['HARB-100'] })).data.error;
    expect(message).toContain('HARB-1 waits for HARB-100');
    expect(message).toContain('81 more');
    expect(message.length).toBeLessThan(1_000);
  });

  it('do not mark a cancelled task', async () => {
    await create([{ ref: 'a' }, { blocked_by: ['ref:a'] }]);
    expect(await read('/api/tasks/HARB-2')).toMatchObject({ blocked: true });
    await owner.post('/api/tasks/HARB-2/cancel');
    expect(await read('/api/tasks/HARB-2')).toMatchObject({ blocked: false });
  });

  it('AC-011 in part: a blocked returned task is left out', async () => {
    const blocker = await owner.task('HARB', 'Blocker', '', { priority: 'low' });
    const id = await owner.task('HARB', 'Returned');
    const { claim_id: claim } = (await claude.use('start_task', { task: id })).data;
    await update(id, { blocked_by: [blocker] });
    await claude.use('ask_owner', { claim_id: claim, question: 'Which?' });
    await owner.post(`/api/tasks/${id}/answer`, { question: 1, text: 'This' });
    expect((await claude.use('next_task')).data.task?.id).toBe(blocker);
    expect((await claude.use('next_task')).data.task).toBeNull();
  });

  it('AC-020 in part: do not stop work that has started', async () => {
    const blocker = await owner.task('HARB', 'Blocker');
    const id = await owner.task('HARB', 'Started');
    const { claim_id: claim } = (await claude.use('start_task', { task: id })).data;
    await update(id, { blocked_by: [blocker] });
    expect(code(await submit(claude, claim))).toBe('ok');
    docket.advance(120);
    expect(code(await takeOver(codex, id))).toBe('ok');
    expect(code(await approve(claude, id))).toBe('ok');
  });
});

describe('AC-016 in part: a repeated call', () => {
  it('creates tasks once and returns the first result', async () => {
    const [task, more] = [{ title: 'Once', ref: 'a' }, { request_id: 'r-1' }];
    const first = await create([task], more);
    expect(first.data.tasks).toMatchObject([{ id: 'HARB-1', ref: 'a' }]);
    expect((await create([task], more)).data).toEqual(first.data);
    const other = await create([{ title: 'Other' }], more);
    expect(code(other)).toBe('request_id_reused');
    // Another tool and another key have their own request IDs.
    const move = { task: 'HARB-1', to: 'ready', request_id: 'r-1' };
    expect(code(await claude.use('move_task', move))).toBe('ok');
    const theirs = await codex.use('create_tasks', {
      tasks: [{ project: 'HARB', title: 'T' }],
      ...more,
    });
    expect(theirs.data.tasks[0].id).toBe('HARB-2');
    expect(await read('/api/projects/HARB')).toMatchObject({ tasks: [{}, {}] });

    docket.advance(24 * 60 - 1);
    expect((await create([task], more)).data).toEqual(first.data);
    docket.advance(1);
    expect((await create([task], more)).data.tasks[0].id).toBe('HARB-3');
  });

  it('works after the claim has ended, and is no activity', async () => {
    const id = await owner.task('HARB', 'A task');
    const { claim_id: claim } = (await claude.use('next_task')).data;
    const progress = { claim_id: claim, note: 'Half', request_id: 'p' };
    await claude.use('log_progress', progress);
    docket.advance(119);
    expect(code(await claude.use('log_progress', progress))).toBe('ok');
    docket.advance(1);
    expect(await read(`/api/tasks/${id}`)).toMatchObject({ stale: true, notes: [{}] });
    const release = { claim_id: claim, note: 'Stop', request_id: 'r' };
    const released = await claude.use('release_task', release);
    expect(code(released)).toBe('ok');
    expect((await claude.use('release_task', release)).data).toEqual(released.data);
  });

  it('is a new call when the first one was refused', async () => {
    const id = await owner.task('HARB', 'A task');
    const move = { task: id, to: 'ready', request_id: 'm' };
    expect(code(await claude.use('move_task', move))).toBe('not_allowed');
    await claude.use('move_task', { task: id, to: 'backlog' });
    expect(code(await claude.use('move_task', move))).toBe('ok');
  });

  it('is not possible for the calls that give a claim', async () => {
    const id = await owner.task('HARB', 'A task');
    expect(code(await claude.use('next_task', { request_id: 'r' }))).toBe('invalid_input');
    const start = { task: id, request_id: 'r' };
    expect(code(await claude.use('start_task', start))).toBe('invalid_input');
  });

  it('has one winner when two calls come at the same time', async () => {
    const answers = await Promise.all(
      [1, 2, 3, 4].map(async () => create([{}], { request_id: 'r' })),
    );
    expect(answers.map((answer) => answer.data.tasks[0].id)).toEqual(Array(4).fill('HARB-1'));
    expect(await read('/api/projects/HARB')).toMatchObject({ tasks: [{ id: 'HARB-1' }] });
  });
});
