// Slice 45: the owner and agents set one order, and next_task, find and the Plan have it.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import type { Plan, PlanProject, PlanTask } from '../../src/shared/schemas.ts';
import { Agent, Docket, type Owner } from '../support/docket.ts';
import { address, FakeGitHub } from '../support/github.ts';
import { buildRelease } from '../support/release.ts';
import { code, finish } from '../support/steps.ts';

let docket: Docket;
let owner: Owner;
let claude: Agent;
let codex: Agent;

async function start(options: Parameters<typeof Docket.start>[0] = {}): Promise<void> {
  docket = await Docket.start(options);
  owner = await docket.login();
  claude = await Agent.connect(docket, (await owner.key('Ada')).key);
  codex = await Agent.connect(docket, (await owner.key('Bob')).key);
}

afterEach(async () => {
  await docket.stop();
});

const plan = async (): Promise<Plan> => (await owner.get('/api/plan')).json() as Plan;
const idsOf = (tasks: PlanTask[]): string[] => tasks.map(({ id }) => id);

async function projectOf(key: string): Promise<PlanProject> {
  const found = (await plan()).projects.find((project) => project.key === key);
  if (found === undefined) {
    throw new Error(`The Plan has no ${key}.`);
  }
  return found;
}

/** What `find` has for one state, in its order. */
async function found(state: string, by = claude): Promise<string[]> {
  const { data } = await by.use('find', { filter: { states: [state] }, limit: 200 });
  return data.tasks.map(({ id }) => id);
}

async function make(project: string, count: number, more: object = {}): Promise<string[]> {
  const ids: string[] = [];
  for (let index = 1; index <= count; index += 1) {
    ids.push(await owner.task(project, `${project} task ${index}`, '', more));
  }
  return ids;
}

async function post(path: string, body: unknown): Promise<number> {
  return (await owner.post(path, body)).status;
}

describe('AC-087: one order', () => {
  it('is the same for the Plan, find and next_task, and only a change of a place changes it', async () => {
    await start();
    await owner.project('Harbor', 'HARB');
    await owner.project('Ferry', 'FERR');
    await make('HARB', 3);
    await make('FERR', 2);
    await owner.task('HARB', 'An urgent one', '', { priority: 'urgent', due: '2027-01-05' });
    expect(await found('next')).toEqual([
      'HARB-1',
      'HARB-2',
      'HARB-3',
      'HARB-4',
      'FERR-1',
      'FERR-2',
    ]);
    // The owner drags the third one to the top, and an agent puts the urgent one second.
    expect(await post('/api/tasks/HARB-3/place', { before: 'HARB-1' })).toBe(200);
    const moved = await claude.use('update_task', { task: 'HARB-4', changes: { position: 2 } });
    expect(code(moved)).toBe('ok');
    expect(await post('/api/projects/FERR/place', { before: 'HARB' })).toBe(200);
    const order = ['FERR-1', 'FERR-2', 'HARB-3', 'HARB-4', 'HARB-1', 'HARB-2'];
    expect(await found('next')).toEqual(order);
    const { projects, next, doing } = await plan();
    expect({ next, doing }).toEqual({ next: 6, doing: 0 });
    expect(projects.flatMap((project) => idsOf(project.next))).toEqual(order);
    await docket.restart();
    claude = await Agent.connect(docket, (await owner.key('Later')).key);
    for (const id of order) {
      expect((await claude.use('next_task')).data.task?.id).toBe(id);
    }
  });

  it('keeps who changed a place in the history', async () => {
    await start();
    await owner.project('Harbor', 'HARB');
    await make('HARB', 3);
    await claude.use('update_task', { task: 'HARB-3', changes: { position: 1 } });
    await post('/api/tasks/HARB-3/place', { after: 'HARB-2' });
    // No change, so no entry.
    await post('/api/tasks/HARB-3/place', { after: 'HARB-2' });
    await post('/api/tasks/HARB-3/place', { after: 'HARB-3' });
    const { activity } = (await owner.get('/api/tasks/HARB-3')).json() as {
      activity: { by: object; change: object | null }[];
    };
    expect(activity.slice(0, 2)).toMatchObject([
      { by: { kind: 'owner' }, change: { field: 'position', old: '1', new: '3' } },
      { by: { kind: 'agent', name: 'Ada' }, change: { field: 'position', old: '3', new: '1' } },
    ]);
    expect(activity).toHaveLength(3);
  });

  it('puts a task at the end of its new state, or at the place that the move names', async () => {
    await start();
    await owner.project('Harbor', 'HARB');
    await make('HARB', 3);
    for (const title of ['A', 'B', 'C']) {
      await claude.use('create_tasks', { tasks: [{ project: 'HARB', title }] });
    }
    await claude.use('move_task', { task: 'HARB-5', to: 'next' });
    expect(await found('next')).toEqual(['HARB-1', 'HARB-2', 'HARB-3', 'HARB-5']);
    await claude.use('move_task', { task: 'HARB-6', to: 'next', position: 2 });
    expect(await found('next')).toEqual(['HARB-1', 'HARB-6', 'HARB-2', 'HARB-3', 'HARB-5']);
    expect(
      await post('/api/tasks/HARB-3/state', { to: 'later', beside: { before: 'HARB-4' } }),
    ).toBe(200);
    expect(await found('later')).toEqual(['HARB-3', 'HARB-4']);
    // A place beyond the end is the end.
    await claude.use('update_task', { task: 'HARB-1', changes: { position: 99 } });
    expect(await found('next')).toEqual(['HARB-6', 'HARB-2', 'HARB-5', 'HARB-1']);
    // A move without a place goes to the end, and its Undo to the place from before.
    const answer = await owner.post('/api/tasks/HARB-2/state', { to: 'later' });
    expect(await found('later')).toEqual(['HARB-3', 'HARB-4', 'HARB-2']);
    const { undo } = answer.json() as { undo: { word: string } };
    expect(await post('/api/undo', { undo: undo.word })).toBe(200);
    expect(await found('next')).toEqual(['HARB-6', 'HARB-2', 'HARB-5', 'HARB-1']);
  });

  it('gives a task that waits for its merge no other place', async () => {
    const github = await FakeGitHub.start();
    github.set('octo/harbor#1');
    await start({ env: github.env });
    await owner.project('Harbor', 'HARB');
    await make('HARB', 3);
    const claims = [];
    for (let index = 0; index < 3; index += 1) {
      claims.push((await claude.use('next_task')).data.claim_id);
    }
    const pulls = [address('octo/harbor#1')];
    expect(code(await finish(claude, 'HARB-1', claims[0], pulls))).toBe('ok');
    const { doing } = await projectOf('HARB');
    expect(idsOf(doing)).toEqual(['HARB-1', 'HARB-2', 'HARB-3']);
    expect(doing.map(({ waits_for_merge }) => waits_for_merge)).toEqual([true, false, false]);
    await post('/api/tasks/HARB-3/place', { before: 'HARB-1' });
    expect(idsOf((await projectOf('HARB')).doing)).toEqual(['HARB-3', 'HARB-1', 'HARB-2']);
    await github.stop();
  });

  it('gives a returned task no better place', async () => {
    await start();
    await owner.project('Harbor', 'HARB');
    await make('HARB', 4);
    const { claim_id: claim } = (await claude.use('start_task', { task: 'HARB-2' })).data;
    await claude.use('release_task', { claim_id: claim, note: 'Not me' });
    expect(idsOf((await projectOf('HARB')).next)).toEqual(['HARB-1', 'HARB-3', 'HARB-4', 'HARB-2']);
    await post('/api/tasks/HARB-2/place', { before: 'HARB-1' });
    expect((await claude.use('next_task')).data.task?.id).toBe('HARB-2');
  });

  it('does not count an archived project, which keeps its place', async () => {
    await start();
    for (const key of ['AAA', 'BBB', 'CCC', 'DDD']) {
      await owner.project(`Project ${key}`, key);
      await make(key, 1);
    }
    const keys = async (): Promise<string[]> => (await plan()).projects.map(({ key }) => key);
    const archive = async (archived: boolean): Promise<void> => {
      await owner.send('PATCH', '/api/projects/BBB', { archived });
    };
    await archive(true);
    expect(await keys()).toEqual(['AAA', 'CCC', 'DDD']);
    expect(code(await claude.use('save_project', { project: 'DDD', position: 2 }))).toBe('ok');
    expect(await keys()).toEqual(['AAA', 'DDD', 'CCC']);
    await archive(false);
    expect(await keys()).toEqual(['AAA', 'BBB', 'DDD', 'CCC']);
    expect((await owner.get('/api/projects/DDD')).json()).toMatchObject({ position: 3 });
    const { projects } = (await claude.use('list_projects')).data as unknown as {
      projects: { key: string }[];
    };
    expect(projects.map(({ key }) => key)).toEqual(['AAA', 'BBB', 'DDD', 'CCC']);
    // The same place again is no change, so the archived one stays where it is.
    await archive(true);
    for (const [project, position] of [
      ['AAA', 1],
      ['DDD', 2],
      ['CCC', 3],
      ['CCC', 9],
    ] as const) {
      expect(code(await claude.use('save_project', { project, position }))).toBe('ok');
    }
    expect(await post('/api/projects/AAA/place', { before: 'DDD' })).toBe(200);
    expect(await post('/api/projects/DDD/place', { after: 'AAA' })).toBe(200);
    await archive(false);
    expect(await keys()).toEqual(['AAA', 'BBB', 'DDD', 'CCC']);
    // The workspace archives its projects too.
    await owner.post('/api/workspaces', { name: 'Side' });
    await owner.post('/api/projects', { name: 'Side', key: 'SIDE', workspace: 2 });
    await make('SIDE', 1);
    await post('/api/projects/SIDE/place', { after: 'AAA' });
    await owner.send('PATCH', '/api/workspaces/2', { archived: true });
    expect(await keys()).toEqual(['AAA', 'BBB', 'DDD', 'CCC']);
    await owner.send('PATCH', '/api/workspaces/2', { archived: false });
    expect(await keys()).toEqual(['AAA', 'SIDE', 'BBB', 'DDD', 'CCC']);
  });

  it('changes the order of one of two mixed milestone groups and not the one of the other', async () => {
    await start();
    await owner.project('Harbor', 'HARB');
    const add = async (name: string): Promise<number> => {
      const { data } = await claude.use('save_milestone', {
        project: 'HARB',
        name,
        horizon: 'now',
      });
      return (data as unknown as { milestone: number }).milestone;
    };
    const pier = await add('Pier');
    const lamp = await add('Lamp');
    for (const milestone of [pier, lamp, pier, lamp, pier, lamp]) {
      const tasks = [{ project: 'HARB', title: 'For later' }];
      const created = (await claude.use('create_tasks', { tasks })).data as unknown as {
        tasks: { id: string }[];
      };
      const task = created.tasks[0]?.id;
      expect(code(await claude.use('update_task', { task, changes: { milestone } }))).toBe('ok');
    }
    const group = async (milestone: number): Promise<string[]> => {
      const filter = { states: ['later'], milestones: [milestone] };
      return (await claude.use('find', { filter })).data.tasks.map(({ id }) => id);
    };
    expect(await group(pier)).toEqual(['HARB-1', 'HARB-3', 'HARB-5']);
    expect(await group(lamp)).toEqual(['HARB-2', 'HARB-4', 'HARB-6']);
    // A drag on another one of the group, and one below the last one of it.
    expect(await post('/api/tasks/HARB-5/place', { before: 'HARB-3' })).toBe(200);
    expect(await group(pier)).toEqual(['HARB-1', 'HARB-5', 'HARB-3']);
    expect(await group(lamp)).toEqual(['HARB-2', 'HARB-4', 'HARB-6']);
    expect(await post('/api/tasks/HARB-2/place', { after: 'HARB-6' })).toBe(200);
    expect(await group(pier)).toEqual(['HARB-1', 'HARB-5', 'HARB-3']);
    expect(await group(lamp)).toEqual(['HARB-4', 'HARB-6', 'HARB-2']);
  });

  it('refuses a place beside a task of another state or project, and one of a finished task', async () => {
    await start();
    await owner.project('Harbor', 'HARB');
    await owner.project('Ferry', 'FERR');
    await make('HARB', 3);
    await make('FERR', 1);
    await post('/api/tasks/HARB-3/state', { to: 'done' });
    await post('/api/tasks/HARB-2/state', { to: 'later' });
    for (const other of ['HARB-2', 'FERR-1', 'HARB-3']) {
      expect(await post('/api/tasks/HARB-1/place', { before: other })).toBe(409);
    }
    expect(await post('/api/tasks/HARB-1/place', { before: 'HARB-9' })).toBe(404);
    expect(await post('/api/projects/HARB/place', { before: 'NONE' })).toBe(404);
    for (const body of [{}, { before: 'HARB-2', after: 'HARB-2' }, { position: 1 }]) {
      expect(await post('/api/tasks/HARB-1/place', body)).toBe(400);
    }
    const finished = { task: 'HARB-3', changes: { position: 1 } };
    expect(code(await claude.use('update_task', finished))).toBe('not_allowed');
    const completed = { task: 'HARB-1', to: 'done', position: 1 };
    expect(code(await claude.use('move_task', completed))).toBe('invalid_input');
    for (const position of [0, -1, 1.5, '1']) {
      const input = { task: 'HARB-1', changes: { position } };
      expect(code(await claude.use('update_task', input))).toBe('invalid_input');
    }
  });

  it('loses no change of several that come at the same moment', async () => {
    await start();
    await owner.project('Harbor', 'HARB');
    const ids = await make('HARB', 12);
    // Four calls of next_task never reach HARB-8 and those after it before a move puts one first. So
    // each move must work, in each order of the calls.
    const first = async (agent: Agent, task: string): Promise<string> =>
      code(await agent.use('update_task', { task, changes: { position: 1 } }));
    const [taken, dragged, numbered, created] = await Promise.all([
      Promise.all(
        [claude, codex, claude, codex].map(
          async (agent) => (await agent.use('next_task')).data.task?.id ?? '',
        ),
      ),
      Promise.all(
        ['HARB-9', 'HARB-11'].map(async (id) =>
          post(`/api/tasks/${id}/place`, { after: 'HARB-12' }),
        ),
      ),
      Promise.all([first(codex, 'HARB-10'), first(claude, 'HARB-8')]),
      claude.use('create_tasks', { tasks: [{ project: 'HARB', title: 'Another' }] }),
    ]);
    expect(new Set(taken).size).toBe(4);
    expect(dragged).toEqual([200, 200]);
    expect(code(created)).toBe('ok');
    expect(await found('later')).toEqual(['HARB-13']);
    expect(numbered).toEqual(['ok', 'ok']);
    const order = await found('next');
    // Each task is taken or still there, and none is both.
    expect([...taken, ...order].toSorted()).toEqual(ids.toSorted());
    const tail = order.slice(-3);
    expect([
      ['HARB-12', 'HARB-9', 'HARB-11'],
      ['HARB-12', 'HARB-11', 'HARB-9'],
    ]).toContainEqual(tail);
    // The ones that a number put first are first, unless an agent took them.
    const top = ['HARB-10', 'HARB-8'].filter((id) => !taken.includes(id));
    expect(order.slice(0, top.length).toSorted()).toEqual(top.toSorted());
    // Those that nobody moved went in their order, and the others of them keep it.
    const still = ['HARB-1', 'HARB-2', 'HARB-3', 'HARB-4', 'HARB-5', 'HARB-6', 'HARB-7'];
    const gone = taken.filter((id) => still.includes(id));
    expect(gone.toSorted()).toEqual(still.slice(0, gone.length));
    expect(order.slice(top.length, -3)).toEqual(still.slice(gone.length));
    for (const id of order) {
      expect((await claude.use('next_task')).data.task?.id).toBe(id);
    }
  });
});

describe('AC-040 in part: the Plan', () => {
  it('has the first tasks of Next, the numbers and the projects without work', async () => {
    await start();
    for (const [name, key] of [
      ['Harbor', 'HARB'],
      ['Ferry', 'FERR'],
      ['Buoys', 'BUOY'],
    ] as const) {
      await owner.project(name, key);
    }
    await make('HARB', 7);
    for (const project of ['HARB', 'FERR', 'FERR']) {
      await claude.use('create_tasks', { tasks: [{ project, title: 'For later' }] });
    }
    await claude.use('update_task', {
      task: 'HARB-3',
      changes: { priority: 'high', due: '2027-01-02', blocked_by: ['HARB-4'] },
    });
    await claude.use('update_task', { task: 'HARB-4', changes: { priority: 'low' } });
    await claude.use('start_task', { task: 'HARB-1' });
    docket.advance(121);
    const { projects, quiet, doing, next } = await plan();
    expect({ doing, next }).toEqual({ doing: 1, next: 6 });
    expect(quiet).toEqual([
      { key: 'FERR', name: 'Ferry', later: 2 },
      { key: 'BUOY', name: 'Buoys', later: 0 },
    ]);
    const plain = { priority: null, due: null, late: null, blocked_by: [], holder: null };
    expect(projects).toMatchObject([
      {
        key: 'HARB',
        milestone: null,
        doing: [
          {
            id: 'HARB-1',
            holder: { kind: 'agent', name: 'Ada' },
            silent: 121,
            waits_for_merge: false,
          },
        ],
        next: [
          { id: 'HARB-2', ...plain, silent: null, waits_for_merge: false },
          { id: 'HARB-3', priority: 'high', due: '2027-01-02', late: 2, blocked_by: ['HARB-4'] },
          { id: 'HARB-4', ...plain },
          { id: 'HARB-5' },
          { id: 'HARB-6' },
        ],
        more: 1,
        later: 1,
      },
    ]);
  });

  it('AC-038 in part: has the current milestone of each project', async () => {
    await start();
    await owner.project('Harbor', 'HARB');
    await make('HARB', 2);
    const add = async (name: string, when: object): Promise<number> => {
      const { data } = await claude.use('save_milestone', { project: 'HARB', name, ...when });
      return (data as unknown as { milestone: number }).milestone;
    };
    const current = async (): Promise<string | undefined> =>
      (await projectOf('HARB')).milestone?.name;
    const later = await add('Later', { horizon: 'later' });
    await add('Next', { horizon: 'next' });
    expect(await current()).toBeUndefined();
    await add('In June', { target: '2027-06-30' });
    await add('In March', { target: '2027-03-31' });
    await add('Also in March', { target: '2027-03-31' });
    expect(await current()).toBe('In March');
    const now = await add('Now', { horizon: 'now' });
    await add('Also now', { horizon: 'now' });
    expect(await current()).toBe('Now');
    await claude.use('update_task', { task: 'HARB-2', changes: { milestone: later } });
    expect(await current()).toBe('Now');
    await claude.use('start_task', { task: 'HARB-1' });
    await claude.use('start_task', { task: 'HARB-2' });
    expect(await current()).toBe('Later');
    await claude.use('save_milestone', { milestone: later, state: 'reached' });
    expect(await current()).toBe('Now');
    await claude.use('save_milestone', { milestone: now, state: 'reached' });
    expect(await current()).toBe('Also now');
  });
});

describe('AC-090 in part: a database that 0.3.1 wrote', () => {
  const copyIn = (folder: string): string => join(folder, 'docket-0.3.db');

  it('has the order of 0.3, and keeps the old one as a file', async () => {
    await start({ database: 'version-27.sql', backup: true });
    // Ferry was first in the first workspace.
    const { projects } = await plan();
    expect(projects.map(({ key }) => key)).toEqual(['FERR', 'HARB', 'LITE']);
    // The returned one first, then by priority, date and age.
    const ready = await found('next');
    expect(ready.filter((id) => id.startsWith('HARB'))).toEqual([
      'HARB-9',
      'HARB-6',
      'HARB-5',
      'HARB-4',
      'HARB-7',
      'HARB-8',
    ]);
    // HARB-10, which is urgent, and HARB-13 had an open question.
    expect(await found('later')).toEqual(['HARB-2', 'HARB-10', 'HARB-3', 'HARB-13', 'HARB-1']);
    const copy = copyIn(docket.backup);
    expect(statSync(copy).mode & 0o077).toBe(0);
    const db = new Database(copy, { readonly: true });
    expect(db.pragma('user_version', { simple: true })).toBe(27);
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
    const read = (query: string): unknown[] => db.prepare(query).pluck().all();
    expect(read('SELECT name FROM views')).toEqual(['Only the owner']);
    expect(read(`SELECT name FROM statuses WHERE name = 'Soon'`)).toEqual(['Soon']);
    expect(read('SELECT count(*) FROM time_entries')).not.toEqual([0]);
    expect(read(`SELECT id FROM tasks WHERE labels = '["owner"]'`)).toEqual(['HARB-6']);
    db.close();
    // The new one has no time (SPEC.md, A-028).
    const own = new Database(join(docket.data, 'docket.db'), { readonly: true });
    const measured = own.prepare(`SELECT name FROM sqlite_schema WHERE sql LIKE '%time_entries%'`);
    expect(measured.all()).toEqual([]);
    own.close();
    // A later start does not write it again.
    const before = readFileSync(copy);
    await claude.use('update_task', { task: 'HARB-4', changes: { title: 'Another title' } });
    await docket.restart();
    expect(readFileSync(copy).equals(before)).toBe(true);
    expect(existsSync(copyIn(docket.data))).toBe(false);
  });

  it('keeps the file beside the data without a folder for copies', async () => {
    await start({ database: 'version-27.sql' });
    expect(existsSync(copyIn(docket.data))).toBe(true);
  });

  it('opens in 0.3.1 with all its work', async () => {
    await start({ database: 'version-27.sql', backup: true });
    await docket.crash();
    const old = await Docket.start({
      main: buildRelease('v0.3.1'),
      restoreFile: copyIn(docket.backup),
    });
    try {
      const before = await old.login();
      const read = async (path: string): Promise<string> => {
        const answer = await before.get(path);
        expect(answer.status).toBe(200);
        return answer.text;
      };
      expect(await read('/api/views/1')).toContain('Only the owner');
      expect(await read('/api/projects/HARB')).toContain('Soon');
      expect(await read('/api/tasks/HARB-6')).toContain('"owner"');
      expect(await read('/api/home')).toContain('"timer":{');
      // It takes new work too, so it is a way back.
      expect((await before.post('/api/tasks', { project: 'HARB', title: 'One more' })).status).toBe(
        201,
      );
    } finally {
      await old.stop();
    }
  });

  it('is never replaced, also when another database of 0.3 comes later', async () => {
    await start({ database: 'version-27.sql', backup: true });
    const first = readFileSync(copyIn(docket.backup));
    const copies = (): string[] =>
      readdirSync(docket.backup).filter((name) => name.startsWith('docket-0.3'));
    // The update stopped after the copy, so the start makes the same copy again.
    await docket.crash();
    docket.loadDatabase('version-27.sql');
    await docket.resume();
    expect(copies()).toEqual(['docket-0.3.db']);
    await docket.crash();
    docket.loadDatabase('version-27.sql', `UPDATE tasks SET title = 'Changed in 0.3'`);
    await docket.resume();
    expect(copies().toSorted()).toEqual(['docket-0.3-2.db', 'docket-0.3.db']);
    expect(readFileSync(copyIn(docket.backup)).equals(first)).toBe(true);
    const db = new Database(join(docket.backup, 'docket-0.3-2.db'), { readonly: true });
    expect(db.prepare('SELECT DISTINCT title FROM tasks').pluck().all()).toEqual([
      'Changed in 0.3',
    ]);
    db.close();
  });

  it('writes none for a new database, also at its next start', async () => {
    await start({ backup: true });
    await docket.restart();
    expect(existsSync(copyIn(docket.backup))).toBe(false);
  });

  it('does not start and changes nothing when the file cannot be written', async () => {
    await start({ database: 'version-27.sql' });
    await docket.crash();
    docket.loadDatabase('version-27.sql');
    const old = (): number => {
      const db = new Database(join(docket.data, 'docket.db'), { readonly: true });
      const version = db.pragma('user_version', { simple: true }) as number;
      db.close();
      return version;
    };
    const refused = docket.command(['serve'], '', { DOCKET_BACKUP: join(docket.folder, 'none') });
    expect(refused.status).not.toBe(0);
    expect(old()).toBe(27);
    await docket.resume();
    expect(old()).toBeGreaterThan(27);
  });
});
