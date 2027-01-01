// Slice 46: the tasks of one project by state, the mark "You", and the start of a task in Backlog.
import { afterEach, describe, expect, it } from 'vitest';
import type { PlanTask, ProjectTasks } from '../../src/shared/schemas.ts';
import { Agent, Docket, type Owner } from '../support/docket.ts';
import { code } from '../support/steps.ts';

let docket: Docket;
let owner: Owner;
let claude: Agent;

async function start(options: Parameters<typeof Docket.start>[0] = {}): Promise<void> {
  docket = await Docket.start(options);
  owner = await docket.login();
  claude = await Agent.connect(docket, (await owner.key('Ada')).key);
}

afterEach(async () => {
  await docket.stop();
});

const tasksOf = async (key: string, search = ''): Promise<ProjectTasks> =>
  (await owner.get(`/api/projects/${key}/tasks${search}`)).json() as ProjectTasks;
const ids = (tasks: { id: string }[]): string[] => tasks.map(({ id }) => id);

async function move(id: string, to: string, beside?: object): Promise<number> {
  return (await owner.post(`/api/tasks/${id}/state`, { to, beside })).status;
}

async function milestone(name: string, project = 'HARB'): Promise<number> {
  const { data } = await claude.use('save_milestone', { project, name, horizon: 'now' });
  return (data as unknown as { milestone: number }).milestone;
}

async function mark(task: string, isFor: boolean | null = true): Promise<string> {
  return code(await claude.use('update_task', { task, changes: { for_owner: isFor } }));
}

async function find(filter: object): Promise<string[]> {
  return ids((await claude.use('find', { filter })).data.tasks);
}

describe('AC-035 in part: the tasks of a project', () => {
  it('are in their state and order, also for one milestone', async () => {
    await start();
    await owner.project('Harbor', 'HARB');
    await owner.project('Ferry', 'FERR');
    await owner.task('FERR', 'Another project');
    for (const title of ['One', 'Two', 'Three', 'Four', 'Five', 'Six']) {
      await owner.task('HARB', title);
    }
    const pier = await milestone('Pier');
    for (const task of ['HARB-2', 'HARB-4', 'HARB-6']) {
      await claude.use('update_task', { task, changes: { milestone: pier } });
    }
    await claude.use('start_task', { task: 'HARB-1' });
    expect(await move('HARB-3', 'later')).toBe(200);
    expect(await move('HARB-4', 'later')).toBe(200);
    expect(await move('HARB-5', 'done')).toBe(200);
    docket.advance(1);
    await claude.use('cancel_task', { task: 'HARB-6', reason: 'Not needed' });
    const all = await tasksOf('HARB');
    expect(all).toMatchObject({ key: 'HARB', name: 'Harbor', archived: false, done_total: 2 });
    expect(ids(all.doing)).toEqual(['HARB-1']);
    expect(ids(all.next)).toEqual(['HARB-2']);
    expect(all.later.map((task) => [task.id, task.milestone])).toEqual([
      ['HARB-3', null],
      ['HARB-4', pier],
    ]);
    expect(all.done.map((task) => [task.id, task.cancelled])).toEqual([
      ['HARB-6', true],
      ['HARB-5', false],
    ]);
    expect(all.milestones).toMatchObject([
      { milestone: pier, progress: { completed: 0, total: 2 } },
    ]);
    const one = await tasksOf('HARB', `?milestone=${pier}`);
    expect([one.doing, one.next, one.later, one.done].map(ids)).toEqual([
      [],
      ['HARB-2'],
      ['HARB-4'],
      ['HARB-6'],
    ]);
    const other = await milestone('Deck', 'FERR');
    expect((await owner.get(`/api/projects/HARB/tasks?milestone=${other}`)).status).toBe(404);
    expect((await owner.get('/api/projects/NONE/tasks')).status).toBe(404);
  });

  it('has the last ten of Done, and all when the owner asks', async () => {
    await start();
    await owner.project('Harbor', 'HARB');
    for (let count = 1; count <= 12; count += 1) {
      await owner.task('HARB', `Task ${count}`);
      await move(`HARB-${count}`, 'done');
      docket.advance(1);
    }
    const { done, done_total: total } = await tasksOf('HARB');
    expect([total, done.length, done[0]?.id, done.at(-1)?.id]).toEqual([
      12,
      10,
      'HARB-12',
      'HARB-3',
    ]);
    expect((await tasksOf('HARB', '?done=all')).done).toHaveLength(12);
  });

  it('move to each state, to its end or beside a task there', async () => {
    await start();
    await owner.project('Harbor', 'HARB');
    for (const title of ['One', 'Two', 'Three', 'Four']) {
      await owner.task('HARB', title);
    }
    await move('HARB-4', 'later');
    expect(await move('HARB-4', 'next', { before: 'HARB-2' })).toBe(200);
    expect(ids((await tasksOf('HARB')).next)).toEqual(['HARB-1', 'HARB-4', 'HARB-2', 'HARB-3']);
    for (const to of ['doing', 'later', 'done', 'doing', 'next', 'done', 'later'] as const) {
      expect(await move('HARB-1', to)).toBe(200);
      expect(ids((await tasksOf('HARB'))[to]).at(-1)).toBe('HARB-1');
      if (to === 'later') {
        await move('HARB-1', 'next');
      }
    }
    // All or nothing: the other one is not in that state.
    expect(await move('HARB-2', 'later', { before: 'HARB-3' })).toBe(409);
    expect(await move('HARB-2', 'later', { before: 'HARB-9' })).toBe(404);
    expect(ids((await tasksOf('HARB')).next)).toContain('HARB-2');
    expect(await move('HARB-2', 'ready')).toBe(400);
    expect(await move('HARB-2', 'next', { position: 1 })).toBe(400);
  });

  it('ends the claim of a task that the owner moves', async () => {
    await start();
    await owner.project('Harbor', 'HARB');
    await owner.task('HARB', 'One');
    const claim = (await claude.use('start_task', { task: 'HARB-1' })).data.claim_id;
    await move('HARB-1', 'next');
    expect(code(await claude.use('log_progress', { claim_id: claim }))).toBe('claim_ended');
  });
});

describe('the mark "You"', () => {
  it('AC-011 and AC-020 in part: keeps agents from the task, but not its holder', async () => {
    await start();
    await owner.project('Harbor', 'HARB');
    for (const title of ['One', 'Two', 'Three', 'Four']) {
      await owner.task('HARB', title);
    }
    expect(await mark('HARB-1')).toBe('ok');
    expect((await claude.use('next_task')).data.task?.id).toBe('HARB-2');
    expect(code(await claude.use('start_task', { task: 'HARB-1' }))).toBe('not_startable');
    // In Doing without a claim.
    await move('HARB-1', 'doing');
    expect(code(await claude.use('start_task', { task: 'HARB-1' }))).toBe('not_startable');
    // With a claim, which goes on, and stale.
    const claim = (await claude.use('start_task', { task: 'HARB-3' })).data.claim_id;
    expect(await mark('HARB-3')).toBe('ok');
    expect(code(await claude.use('log_progress', { claim_id: claim }))).toBe('ok');
    docket.advance(121);
    const takeover = { task: 'HARB-3', take_over: true };
    expect(code(await claude.use('start_task', takeover))).toBe('not_startable');
    const refused = await claude.use('start_task', { task: 'HARB-3' });
    expect(code(refused)).toBe('already_claimed');
    expect(JSON.stringify(refused.data)).not.toContain('take_over');
    expect((await claude.use('next_task')).data.task?.id).toBe('HARB-4');
    // Of the two that are stale, the list has the one without the mark.
    expect((await claude.use('next_task')).data).toMatchObject({
      task: null,
      stale: [{ id: 'HARB-2' }],
      stale_total: 1,
    });
    // The agent removes the mark first, when the owner asks for it.
    expect(await mark('HARB-3', null)).toBe('ok');
    expect(code(await claude.use('start_task', takeover))).toBe('ok');
  });

  it('can be set at the creation, read, found and seen in the history', async () => {
    await start();
    await owner.project('Harbor', 'HARB');
    const tasks = [
      { project: 'HARB', title: 'A playtest', for_owner: true },
      { project: 'HARB', title: 'Work' },
    ];
    expect(code(await claude.use('create_tasks', { tasks }))).toBe('ok');
    const read = async (task: string): Promise<unknown> =>
      ((await claude.use('get_task', { task })).data.task as unknown as { for_owner: boolean })
        .for_owner;
    expect([await read('HARB-1'), await read('HARB-2')]).toEqual([true, false]);
    expect(await find({ for_owner: true })).toEqual(['HARB-1']);
    expect(await find({ for_owner: false })).toEqual(['HARB-2']);
    const path = '/api/tasks/HARB-1';
    const edit = { changes: { for_owner: false } };
    expect((await owner.send('PATCH', path, edit)).status).toBe(200);
    expect(await read('HARB-1')).toBe(false);
    // The same value is no change.
    await owner.send('PATCH', path, edit);
    const { activity } = (await owner.get(path)).json() as {
      activity: { change: object | null }[];
    };
    expect(activity.map(({ change }) => change).filter((change) => change !== null)).toEqual([
      { field: 'for_owner', old: 'You', new: '' },
    ]);
  });

  it('AC-090 in part: comes from the label "owner" of 0.3, also in a saved view', async () => {
    await start({
      database: 'version-27.sql',
      statements: `
        UPDATE tasks SET labels = '["Urgent","Owner","ui"]' WHERE id = 'HARB-7';
        UPDATE tasks SET labels = '["ui"]' WHERE id = 'HARB-5';
        INSERT INTO views (name, scope, filter, layout, actor)
          VALUES ('Two', '"all"', '{"labels":["OWNER","ui"]}', 'list', 'owner');`,
    });
    expect((await find({ for_owner: true })).toSorted()).toEqual(['HARB-6', 'HARB-7']);
    // The label in a filter selects the mark, as one of several labels too.
    expect((await find({ labels: ['owner'] })).toSorted()).toEqual(['HARB-6', 'HARB-7']);
    const labels = (await claude.use('get_task', { task: 'HARB-7' })).data as unknown as {
      labels: string[];
    };
    expect(labels.labels).toEqual(['Urgent', 'ui']);
    const shown = async (view: number): Promise<string[]> =>
      ids((await claude.use('find', { view })).data.tasks).toSorted();
    expect(await shown(1)).toEqual(['HARB-6', 'HARB-7']);
    expect(await shown(2)).toEqual(['HARB-5', 'HARB-6', 'HARB-7']);
    await docket.restart();
    claude = await Agent.connect(docket, (await owner.key('Later')).key);
    expect(await find({ for_owner: true })).toHaveLength(2);
  });
});

describe('what can start', () => {
  it('AC-020 in part: start_task takes a task of Backlog, and refuses a blocked one', async () => {
    await start();
    await owner.project('Harbor', 'HARB');
    const tasks = [
      { project: 'HARB', title: 'First', ref: 'first' },
      { project: 'HARB', title: 'Second', blocked_by: ['ref:first'] },
    ];
    await claude.use('create_tasks', { tasks });
    expect(code(await claude.use('start_task', { task: 'HARB-2' }))).toBe('not_startable');
    expect((await claude.use('next_task')).data).toMatchObject({ task: null });
    expect(code(await claude.use('start_task', { task: 'HARB-1' }))).toBe('ok');
    expect(ids((await tasksOf('HARB')).doing)).toEqual(['HARB-1']);
  });

  it('AC-089 in part: says at each task whether the owner can copy its prompt', async () => {
    await start();
    await owner.project('Harbor', 'HARB');
    for (const title of ['Plain', 'For me', 'Blocked', 'At work', 'Later', 'Asked']) {
      await owner.task('HARB', title);
    }
    await mark('HARB-2');
    await claude.use('update_task', { task: 'HARB-3', changes: { blocked_by: ['HARB-1'] } });
    await claude.use('start_task', { task: 'HARB-4' });
    await move('HARB-5', 'later');
    const claim = (await claude.use('start_task', { task: 'HARB-6' })).data.claim_id;
    await claude.use('ask_owner', { claim_id: claim, question: 'Which color?' });
    const startable = (tasks: PlanTask[]): string[] =>
      ids(tasks.filter((task) => task.startable)).toSorted();
    const { doing, next, later } = await tasksOf('HARB');
    expect(startable([...doing, ...next, ...later])).toEqual(['HARB-1', 'HARB-5']);
    for (const { id, startable: can } of [...doing, ...next, ...later]) {
      expect((await owner.get(`/api/tasks/${id}`)).json()).toMatchObject({ startable: can });
    }
    await owner.send('PATCH', '/api/projects/HARB', { archived: true });
    const archived = await tasksOf('HARB');
    expect(startable([...archived.next, ...archived.later])).toEqual([]);
  });
});
