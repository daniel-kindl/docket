// Slice 45: the owner and agents set one order, and next_task, find and the Plan have it.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import type { Plan, PlanProject, PlanTask } from '../../src/shared/schemas.ts';
import { Agent, Docket, type Owner } from '../support/docket.ts';
import { code } from '../support/steps.ts';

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

/** What `find` has for one category, in its order. */
async function found(category: string, by = claude): Promise<string[]> {
  const { data } = await by.use('find', { filter: { categories: [category] }, limit: 200 });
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
    expect(await found('ready')).toEqual([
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
    expect(await found('ready')).toEqual(order);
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
    await claude.use('move_task', { task: 'HARB-5', to: 'ready' });
    expect(await found('ready')).toEqual(['HARB-1', 'HARB-2', 'HARB-3', 'HARB-5']);
    await claude.use('move_task', { task: 'HARB-6', to: 'ready', position: 2 });
    expect(await found('ready')).toEqual(['HARB-1', 'HARB-6', 'HARB-2', 'HARB-3', 'HARB-5']);
    expect(await post('/api/tasks/HARB-3/move', { to: 'backlog', position: 1 })).toBe(200);
    expect(await found('backlog')).toEqual(['HARB-3', 'HARB-4']);
    // A place beyond the end is the end.
    await claude.use('update_task', { task: 'HARB-1', changes: { position: 99 } });
    expect(await found('ready')).toEqual(['HARB-6', 'HARB-2', 'HARB-5', 'HARB-1']);
    // A move of the old board goes to the end too, and its Undo to the place from before.
    const answer = await owner.post('/api/tasks/HARB-2/column', { column: 'backlog' });
    expect(await found('backlog')).toEqual(['HARB-3', 'HARB-4', 'HARB-2']);
    const { undo } = answer.json() as { undo: { word: string } };
    expect(await post('/api/undo', { undo: undo.word })).toBe(200);
    expect(await found('ready')).toEqual(['HARB-6', 'HARB-2', 'HARB-5', 'HARB-1']);
  });

  it('gives a task that goes from Active to Review no other place', async () => {
    await start();
    await owner.project('Harbor', 'HARB');
    await make('HARB', 3);
    const claims = [];
    for (let index = 0; index < 3; index += 1) {
      claims.push((await claude.use('next_task')).data.claim_id);
    }
    await claude.use('submit_for_review', { claim_id: claims[0], revision: 'r1' });
    const { doing } = await projectOf('HARB');
    expect(idsOf(doing)).toEqual(['HARB-1', 'HARB-2', 'HARB-3']);
    expect(doing.map(({ waits }) => waits)).toEqual(['review', null, null]);
    await post('/api/tasks/HARB-3/place', { before: 'HARB-1' });
    expect(idsOf((await projectOf('HARB')).doing)).toEqual(['HARB-3', 'HARB-1', 'HARB-2']);
  });

  it('gives a returned task and one with a question no better place', async () => {
    await start();
    await owner.project('Harbor', 'HARB');
    await make('HARB', 4);
    const { claim_id: claim } = (await claude.use('start_task', { task: 'HARB-2' })).data;
    await claude.use('ask_owner', { claim_id: claim, question: 'Which color?' });
    expect(idsOf((await projectOf('HARB')).next)).toEqual(['HARB-1', 'HARB-3', 'HARB-4', 'HARB-2']);
    await post('/api/tasks/HARB-2/place', { before: 'HARB-1' });
    const { next } = await projectOf('HARB');
    expect(next[0]).toMatchObject({ id: 'HARB-2', waits: 'question' });
    // It is on the Plan, but nobody can start it before the answer.
    expect((await claude.use('next_task')).data.task?.id).toBe('HARB-1');
    expect(await post('/api/tasks/HARB-2/answer', { question: 1, text: 'Red' })).toBe(200);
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

  it('refuses a place beside a task of another state or project, and one of a finished task', async () => {
    await start();
    await owner.project('Harbor', 'HARB');
    await owner.project('Ferry', 'FERR');
    await make('HARB', 3);
    await make('FERR', 1);
    await post('/api/tasks/HARB-3/complete', {});
    await post('/api/tasks/HARB-2/move', { to: 'backlog' });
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
    const completed = { task: 'HARB-1', to: 'completed', position: 1 };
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
    const claimed = await Promise.all([
      ...Array.from({ length: 4 }, async (_, index) => {
        const agent = index % 2 === 0 ? claude : codex;
        return (await agent.use('next_task')).data.task?.id ?? '';
      }),
      ...['HARB-9', 'HARB-10', 'HARB-11', 'HARB-12'].map(async (id, index) => {
        const answer =
          index % 2 === 0
            ? await post(`/api/tasks/${id}/place`, { before: 'HARB-5' })
            : code(await codex.use('update_task', { task: id, changes: { position: 1 } }));
        expect([200, 'ok', 409, 'not_allowed']).toContain(answer);
        return '';
      }),
      claude.use('create_tasks', { tasks: [{ project: 'HARB', title: 'Another' }] }).then(() => ''),
    ]);
    const taken = claimed.filter((id) => id !== '');
    expect(new Set(taken).size).toBe(4);
    const order = await found('ready');
    expect([...order, ...taken].toSorted()).toEqual(ids.toSorted());
    // Those that nobody moved keep their order to each other.
    const still = ids.slice(0, 8).filter((id) => !taken.includes(id));
    expect(order.filter((id) => still.includes(id))).toEqual(still);
    for (const id of ['HARB-9', 'HARB-11'].filter((moved) => !taken.includes(moved))) {
      if (!taken.includes('HARB-5')) {
        expect(order.indexOf(id)).toBeLessThan(order.indexOf('HARB-5'));
      }
    }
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
        doing: [{ id: 'HARB-1', holder: { kind: 'agent', name: 'Ada' }, silent: 121, waits: null }],
        next: [
          { id: 'HARB-2', ...plain, silent: null, waits: null },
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
    const ready = await found('ready');
    expect(ready.filter((id) => id.startsWith('HARB'))).toEqual([
      'HARB-9',
      'HARB-10',
      'HARB-6',
      'HARB-5',
      'HARB-4',
      'HARB-7',
      'HARB-8',
      'HARB-13',
    ]);
    expect(await found('backlog')).toEqual(['HARB-2', 'HARB-3', 'HARB-1']);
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

  it('writes none for a new database', async () => {
    await start({ backup: true });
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
