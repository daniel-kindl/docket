// Slice 10, second part: workspaces and projects, archive and deletion, and agents that complete.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Agent, Docket, type Answer, type Owner } from '../support/docket.ts';
import { address, FakeGitHub, TOKEN } from '../support/github.ts';
import { approve, code, finish, requestChanges, submit } from '../support/steps.ts';

let github: FakeGitHub;
let docket: Docket;
let owner: Owner;
let claude: Agent;
let codex: Agent;

async function open(options: { database?: string } = {}): Promise<void> {
  docket = await Docket.start({ ...options, env: github.env });
  owner = await docket.login();
  claude = await Agent.connect(docket, (await owner.key('Antigravity')).key);
  codex = await Agent.connect(docket, (await owner.key('Grok')).key);
}

beforeEach(async () => {
  github = await FakeGitHub.start();
  github.set('octo/harbor#1');
});

afterEach(async () => {
  expect(docket.log).not.toContain(TOKEN);
  await docket.stop();
  await github.stop();
});

interface ProjectData {
  key: string;
  name: string;
  workspace: number;
  repository: string | null;
  description: string;
  from?: number;
  archived: boolean;
  agents_complete: boolean;
  open_tasks: number;
}

interface Listing {
  workspaces: { workspace: number; name: string; archived: boolean }[];
  projects: ProjectData[];
  labels: { project: string; labels: string[] }[];
  entries_left_out: number;
  cursor: string | null;
}

interface WebList {
  workspaces: { workspace: number; name: string; actions: string[] }[];
  projects: { key: string; name: string; workspace: number }[];
  archived: {
    workspaces: { workspace: number; name: string; actions: string[] }[];
    projects: { key: string; name: string; workspace: number }[];
  };
  deleted: { kind: string; by: { kind: string } }[];
  last_used: string | null;
}

interface Context {
  task: { id: string; project: { key: string; name: string } } | null;
  repository: string | null;
  project_description?: { text: string; from?: number } | null;
  cursor: string | null;
  claim_id: string;
}

async function list(input: Record<string, unknown> = {}): Promise<Listing> {
  const result = await claude.use('list_projects', input);
  expect(code(result)).toBe('ok');
  return result.data as unknown as Listing;
}

async function webList(): Promise<WebList> {
  return (await owner.get('/api/projects')).json() as WebList;
}

async function read(path: string): Promise<unknown> {
  return (await owner.get(path)).json();
}

async function ok(answer: Promise<Answer>): Promise<unknown> {
  const { status, text } = await answer;
  expect(status, text).toBeLessThan(300);
  return JSON.parse(text) as unknown;
}

/** The status and the code of an answer of the web API. */
async function refused(answer: Promise<Answer>): Promise<[number, string, string]> {
  const { status, json } = await answer;
  const { error } = json() as { error: { code: string; message: string } };
  return [status, error.code, error.message];
}

const patch = async (path: string, body: object): Promise<Answer> =>
  owner.send('PATCH', path, body);
/** The key of a project is typed to delete it. */
const remove = async (path: string, key = path.split('/').at(-1)): Promise<Answer> =>
  owner.send('DELETE', path, ...(path.startsWith('/api/projects/') ? [{ key }] : []));

async function saveProject(input: Record<string, unknown>): Promise<void> {
  const result = await claude.use('save_project', input);
  expect(result.ok, JSON.stringify(result.data)).toBe(true);
}

async function saveWorkspace(input: Record<string, unknown>): Promise<number> {
  const result = await claude.use('save_workspace', input);
  expect(result.ok, JSON.stringify(result.data)).toBe(true);
  return (result.data as unknown as { workspace: number }).workspace;
}

async function claimed(task: string, agent: Agent = claude): Promise<string> {
  const started = await agent.use('start_task', { task });
  expect(code(started)).toBe('ok');
  return started.data.claim_id;
}

/** A task that was handed over, with its passing review. */
async function done(project: string, pulls: string[] = []): Promise<string> {
  const id = await owner.task(project, 'Show tide times');
  const claim = await claimed(id);
  const handIn =
    pulls.length === 0 ? { revision: 'r1' } : { pull_requests: pulls.map((name) => address(name)) };
  expect(code(await claude.use('submit_for_review', { claim_id: claim, ...handIn }))).toBe('ok');
  expect(code(await approve(codex, id))).toBe('ok');
  expect(code(await finish(claude, claim))).toBe('ok');
  return id;
}

const complete = async (task: string): Promise<string> =>
  code(await claude.use('move_task', { task, to: 'completed' }));

describe('a database of version 7', () => {
  it('gets the workspace General with all projects, in the old order', async () => {
    await open({ database: 'version-7.sql' });
    const listing = await list();
    expect(listing.workspaces).toEqual([
      { workspace: 1, name: 'General', archived: false, created_by: { kind: 'system' } },
    ]);
    expect(listing.projects).toMatchObject([
      { key: 'ANCH', name: 'Anchor', workspace: 1, repository: null, description: '' },
      { key: 'HARB', name: 'Harbor', workspace: 1, archived: false, agents_complete: false },
    ]);
    expect((await webList()).projects.map(({ key }) => key)).toEqual(['ANCH', 'HARB']);
    expect(await read('/api/projects/HARB')).toMatchObject({
      tasks: [{ id: 'HARB-4' }, { id: 'HARB-3' }, { id: 'HARB-2' }, { id: 'HARB-1' }],
      deleted: [{ kind: 'task', by: { kind: 'owner' } }],
    });
    expect(await read('/api/tasks/HARB-1')).toMatchObject({ category: 'done' });
    // The numbers of the deleted tasks stay used.
    expect(await owner.task('HARB', 'Next')).toBe('HARB-6');
  });
});

describe('AC-001 in part: workspaces and projects', () => {
  beforeEach(async () => {
    await open();
  });

  it('are created, renamed, ordered, archived and restored through MCP, and survive a restart', async () => {
    const port = await saveWorkspace({ name: 'Port' });
    await saveProject({ workspace: port, name: 'Harbor', key: 'HARB' });
    await saveProject({ workspace: port, name: 'Anchor', key: 'ANCH' });
    await saveProject({ workspace: port, name: 'Buoy', key: 'BUOY', position: 1 });
    let keys = (await list({ workspace: port })).projects.map(({ key }) => key);
    expect(keys).toEqual(['BUOY', 'HARB', 'ANCH']);
    await saveProject({ project: 'BUOY', position: 99, name: 'Buoys' });
    await saveProject({ project: 'HARB', archived: true });
    keys = (await list({ workspace: port })).projects.map(({ key }) => key);
    // An archived project keeps its place.
    expect(keys).toEqual(['HARB', 'ANCH', 'BUOY']);
    await saveWorkspace({ workspace: port, name: 'Ports', position: 1 });
    await docket.restart();
    let listing = await list();
    expect(listing.workspaces.map(({ name }) => name)).toEqual(['Ports', 'General']);
    expect(listing.projects.map(({ name, archived }) => [name, archived])).toEqual([
      ['Harbor', true],
      ['Anchor', false],
      ['Buoys', false],
    ]);
    await saveProject({ project: 'HARB', archived: false });
    await saveWorkspace({ workspace: port, archived: true });
    listing = await list();
    expect(listing.workspaces).toEqual([
      { workspace: 1, name: 'General', archived: false, created_by: { kind: 'system' } },
      {
        workspace: port,
        name: 'Ports',
        archived: true,
        created_by: { kind: 'agent', name: 'Antigravity' },
      },
    ]);
    expect(listing.projects.every((project) => project.archived)).toBe(true);
    expect(await webList()).toMatchObject({
      projects: [],
      workspaces: [{ name: 'General' }],
      archived: { workspaces: [{ name: 'Ports', actions: ['restore'] }] },
    });
    await saveWorkspace({ workspace: port, archived: false });
    expect((await list()).projects.every((project) => !project.archived)).toBe(true);
  });

  it('are changed the same way in the web API', async () => {
    const { workspace } = (await ok(owner.post('/api/workspaces', { name: 'Port' }))) as {
      workspace: number;
    };
    // A project without a workspace gets the first one that is not archived.
    await ok(patch('/api/workspaces/1', { archived: true }));
    await ok(owner.post('/api/projects', { name: 'Harbor', key: 'HARB' }));
    await ok(patch('/api/workspaces/1', { archived: false }));
    await ok(owner.post('/api/projects', { workspace: 1, name: 'Anchor', key: 'ANCH' }));
    await ok(
      patch('/api/projects/HARB', {
        name: 'Harbour',
        repository: 'https://github.com/octo/harbor',
        description: 'Tides first.',
        position: '1',
        archived: true,
      }),
    );
    await ok(patch(`/api/workspaces/${workspace}`, { name: 'Ports', position: 1 }));
    await docket.restart();
    expect(await read('/api/projects/HARB')).toMatchObject({
      name: 'Harbour',
      workspace: { workspace, name: 'Ports' },
      repository: 'https://github.com/octo/harbor',
      description: 'Tides first.',
      position: 1,
      archived: true,
      actions: ['restore', 'delete'],
    });
    expect(await webList()).toMatchObject({
      workspaces: [{ name: 'Ports' }, { name: 'General' }],
      projects: [{ key: 'ANCH' }],
      archived: { workspaces: [], projects: [{ key: 'HARB', actions: ['restore'] }] },
    });
    await ok(patch('/api/projects/HARB', { repository: '', description: null, archived: false }));
    expect(await read('/api/projects/HARB')).toMatchObject({
      repository: null,
      description: '',
      archived: false,
    });
  });

  it('keep their key and workspace, and a key is used once', async () => {
    await saveProject({ workspace: 1, name: 'Harbor', key: 'HARB' });
    const again = await claude.use('save_project', { workspace: 1, name: 'Other', key: 'HARB' });
    expect(code(again)).toBe('invalid_input');
    expect(again.data.error.message).toContain('key');
    expect(await refused(owner.post('/api/projects', { name: 'Other', key: 'HARB' }))).toEqual([
      409,
      'conflict',
      expect.stringContaining('HARB'),
    ]);
    for (const change of [{ key: 'PIER' }, { workspace: 1 }]) {
      const [field = ''] = Object.keys(change);
      const byAgent = await claude.use('save_project', { project: 'HARB', ...change });
      expect(code(byAgent)).toBe('invalid_input');
      expect(byAgent.data.error.message).toContain(field);
      const [status, error, message] = await refused(patch('/api/projects/HARB', change));
      expect([status, error]).toEqual([400, 'invalid_input']);
      expect(message).toContain(field);
    }
    expect((await list()).projects).toMatchObject([{ key: 'HARB', name: 'Harbor', workspace: 1 }]);
  });

  it('refuse what is missing or wrong', async () => {
    await owner.project('Harbor', 'HARB');
    for (const [tool, input, field] of [
      ['save_project', { name: 'Pier', key: 'PIER' }, 'workspace'],
      ['save_project', { workspace: 1, key: 'PIER' }, 'name'],
      ['save_project', { workspace: 1, name: 'Pier' }, 'key'],
      ['save_project', { project: 'HARB' }, 'project'],
      ['save_project', { project: 'HARB', repository: 'http://example.com/a' }, 'repository'],
      ['save_project', { project: 'HARB', description: 'x'.repeat(30_001) }, 'description'],
      ['save_project', { project: 'HARB', agents_complete: true }, 'agents_complete'],
      ['save_project', { project: 'HARB', position: 0 }, 'position'],
      ['save_workspace', {}, 'name'],
      ['save_workspace', { workspace: 1 }, 'workspace'],
    ] as const) {
      const result = await claude.use(tool, input);
      expect(code(result), JSON.stringify(input)).toBe('invalid_input');
      expect(result.data.error.message).toContain(field);
    }
    expect(code(await claude.use('save_project', { project: 'PIER', name: 'A' }))).toBe(
      'not_found',
    );
    expect(code(await claude.use('save_project', { workspace: 9, name: 'A', key: 'AA' }))).toBe(
      'not_found',
    );
    expect(code(await claude.use('save_workspace', { workspace: 9, name: 'A' }))).toBe('not_found');
    expect(code(await claude.use('list_projects', { workspace: 9 }))).toBe('not_found');
  });

  it('are created once with a request_id, and each change is in the log without a text', async () => {
    const input = { name: 'Lighthouse district', request_id: 'w1' };
    const first = await saveWorkspace(input);
    expect(await saveWorkspace(input)).toBe(first);
    const project = { workspace: first, name: 'Harbor pilots', key: 'HARB', request_id: 'p1' };
    await saveProject(project);
    await saveProject(project);
    await saveProject({ project: 'HARB', description: 'Secret tide rules.' });
    await ok(patch('/api/projects/HARB', { agents_complete: true }));
    const listing = await list();
    expect(listing.workspaces).toHaveLength(2);
    expect(listing.projects).toHaveLength(1);
    expect(docket.log).toContain(`"action":"save_workspace","id":"${first}","result":"ok"`);
    expect(docket.log).toContain('"action":"save_project","id":"HARB","result":"ok"');
    expect(docket.log).toContain('"action":"update_project","id":"HARB","result":"ok"');
    for (const text of ['Lighthouse', 'pilots', 'tide rules']) {
      expect(docket.log).not.toContain(text);
    }
  });

  it('list the labels that each project uses', async () => {
    await owner.project('Harbor', 'HARB');
    const tasks = [{ project: 'HARB', title: 'A', labels: ['night', 'map'] }];
    expect(code(await claude.use('create_tasks', { tasks }))).toBe('ok');
    expect((await list()).labels).toEqual([{ project: 'HARB', labels: ['map', 'night'] }]);
    expect((await list()).projects).toMatchObject([{ open_tasks: 1 }]);
  });
});

describe('an archived project', () => {
  beforeEach(async () => {
    await open();
    await owner.project('Anchor', 'ANCH');
    await owner.project('Harbor', 'HARB');
  });

  /** One task for each group of the home page, and one in each case of `start_task`. */
  async function prepare(): Promise<Record<string, string>> {
    const handed = await done('HARB');
    await ok(patch('/api/projects/HARB', { agents_complete: true }));
    const completed = await done('HARB');
    expect(await complete(completed)).toBe('ok');
    const asked = await owner.task('HARB', 'Question');
    const question = { claim_id: await claimed(asked), question: 'Which?' };
    expect(code(await claude.use('ask_owner', question))).toBe('ok');
    const cancelled = await owner.task('HARB', 'Cancelled');
    expect(code(await claude.use('cancel_task', { task: cancelled, reason: 'Old' }))).toBe('ok');
    const reopened = await done('HARB');
    const reason = { task: reopened, to: 'ready', reason: 'Again' };
    expect(code(await claude.use('move_task', reason))).toBe('ok');
    const held = await owner.task('HARB', 'Held');
    const claim = await claimed(held);
    const stale = await owner.task('HARB', 'Stale');
    await claimed(stale);
    const free = await owner.task('HARB', 'Free');
    await ok(owner.post(`/api/tasks/${free}/state`, { to: 'doing' }));
    docket.advance(121);
    return { handed, completed, asked, cancelled, reopened, held, claim, stale, free };
  }

  const home = async (): Promise<unknown> => read('/api/home');

  it.each([
    ['the project', '/api/projects/HARB'],
    ['its workspace', '/api/workspaces/1'],
  ])('hides its tasks while %s is archived, and shows them after it', async (_name, path) => {
    const tasks = await prepare();
    const before = {
      waiting: 2,
      done: [{ id: tasks['handed'] }],
      questions: [{ id: tasks['asked'] }],
      completed: [{ id: tasks['completed'] }],
      cancelled: [{ id: tasks['cancelled'] }],
      reopened: [{ id: tasks['reopened'] }],
      working: [{}, {}],
      claims: { total: 2, stale: 2 },
    };
    expect(await home()).toMatchObject(before);
    await ok(patch(path, { archived: true }));
    expect(await home()).toMatchObject({
      waiting: 0,
      done: [],
      questions: [],
      completed: [],
      cancelled: [],
      reopened: [],
      working: [],
      claims: { total: 0, stale: 0 },
    });
    const next = await codex.use('next_task');
    expect(next.data).toMatchObject({ task: null, stale: [], stale_total: 0 });
    // Startable, without a claim, and with a stale claim.
    for (const [task, more] of [
      [tasks['reopened'], {}],
      [tasks['free'], {}],
      [tasks['stale'], { take_over: true }],
    ] as const) {
      const started = await codex.use('start_task', { task, ...more });
      expect(code(started)).toBe('not_startable');
      expect(started.data.error.message).toContain('archived');
    }
    expect((await webList()).last_used).not.toBe('HARB');
    // The holder of a claim continues and finishes.
    const claim = tasks['claim'] ?? '';
    const held = tasks['held'] ?? '';
    expect(code(await claude.use('log_progress', { claim_id: claim, note: 'More' }))).toBe('ok');
    expect(code(await submit(claude, claim))).toBe('ok');
    expect(code(await approve(codex, held))).toBe('ok');
    expect(code(await finish(claude, claim))).toBe('ok');
    await ok(patch(path, { archived: false }));
    expect(await home()).toMatchObject({
      ...before,
      waiting: 3,
      done: [{ id: tasks['handed'] }, { id: held }],
      working: [{ id: tasks['stale'] }],
      claims: { total: 1, stale: 1 },
    });
    expect(code(await codex.use('next_task'))).toBe('ok');
    expect((await webList()).last_used).toBe('HARB');
  });

  it('is not the last one that was used', async () => {
    await owner.task('ANCH', 'First');
    await owner.task('HARB', 'Second');
    await saveProject({ project: 'HARB', archived: true });
    expect((await webList()).last_used).toBe('ANCH');
  });
});

describe('R-012 and AC-015 in part: the project of a task', () => {
  beforeEach(async () => {
    await open();
    await owner.project('Harbor', 'HARB');
  });

  it('comes with the context of a task', async () => {
    const repository = 'https://github.com/octo/harbor';
    await saveProject({ project: 'HARB', repository, description: 'Tides first.' });
    const id = await owner.task('HARB', 'Show tide times');
    for (const [tool, input] of [
      ['next_task', {}],
      ['get_task', { task: id }],
    ] as const) {
      const context = (await claude.use(tool, input)).data as unknown as Context;
      expect(context).toMatchObject({
        task: { id, project: { key: 'HARB', name: 'Harbor' } },
        repository,
        project_description: { text: 'Tides first.' },
        cursor: null,
      });
    }
  });

  it('has its key and its name with a task, for agents and in the pages', async () => {
    await owner.project('Anchor', 'ANCH');
    const id = await owner.task('ANCH', 'Forge the ring');
    const project = { key: 'ANCH', name: 'Anchor' };
    const context = (await claude.use('start_task', { task: id })).data as unknown as Context;
    expect(context.task?.project).toEqual(project);
    expect(((await read(`/api/tasks/${id}`)) as { project: unknown }).project).toEqual(project);
    expect(await read('/api/home')).toMatchObject({ working: [{ id, project }] });
  });

  it('shows what waits, who works and the next milestone', async () => {
    await owner.project('Anchor', 'ANCH');
    const row = async (key: string): Promise<unknown> => {
      const { projects } = (await read('/api/projects')) as { projects: { key: string }[] };
      return projects.find((project) => project.key === key);
    };
    expect(await row('HARB')).toMatchObject({ waiting: 0, ready: 0, agents: [], next: null });

    const done = await owner.task('HARB', 'Show tide times');
    const asked = await owner.task('HARB', 'Pick a color');
    const { claim_id: first } = (await claude.use('start_task', { task: done })).data;
    await submit(claude, first);
    await approve(claude, done);
    await finish(claude, first);
    const { claim_id: second } = (await claude.use('start_task', { task: asked })).data;
    await claude.use('ask_owner', { claim_id: second, question: 'Which color?' });
    await claude.use('start_task', { task: await owner.task('HARB', 'Draw the map') });
    await owner.task('HARB', 'List the boats');
    // The nearest one that is not reached.
    for (const [name, target] of [
      ['Later', '2027-03-01'],
      ['Pier', '2027-01-10'],
      ['Quay', '2027-02-01'],
    ] as const) {
      await owner.post('/api/projects/HARB/milestones', { name, target });
    }
    await owner.send('PATCH', '/api/projects/HARB/milestones/2', { state: 'reached' });
    await owner.send('PATCH', `/api/tasks/${asked}`, { changes: { milestone: 3 } });
    await saveProject({ project: 'HARB', description: 'The guests' });
    expect(await row('HARB')).toMatchObject({
      description: 'The guests',
      waiting: 2,
      // Neither the task with a question nor the one at work.
      ready: 1,
      agents: [{ kind: 'agent', name: 'Antigravity' }],
      next: {
        milestone: 3,
        name: 'Quay',
        target: '2027-02-01',
        horizon: null,
        progress: { completed: 0, total: 1 },
      },
    });
    expect(await row('ANCH')).toMatchObject({ waiting: 0, agents: [], next: null });
    expect(await read('/api/projects')).toMatchObject({ total: 2 });
    await owner.post('/api/projects/ANCH/milestones', { name: 'Chain', horizon: 'later' });
    expect(await row('ANCH')).toMatchObject({
      next: { name: 'Chain', target: null, horizon: 'later' },
    });
    const { data } = await claude.use('list_projects', {});
    expect(JSON.stringify(data)).not.toMatch(/"(waiting|agents|next)"/);
  });

  it('comes in parts when it is long, without a second claim', async () => {
    const description = 'Line "one"\n'.repeat(2_800).slice(0, 30_000);
    await saveProject({ project: 'HARB', description });
    const id = await owner.task('HARB', 'Show tide times');
    let answer = await claude.use('start_task', { task: id });
    let text = '';
    for (;;) {
      expect(JSON.stringify(answer.data).length).toBeLessThanOrEqual(20_000);
      const part = answer.data as unknown as Context;
      const piece = part.project_description;
      if (piece !== null && piece !== undefined) {
        expect(piece.from ?? 0).toBe(text.length);
        text += piece.text;
      }
      if (part.cursor === null) {
        break;
      }
      answer = await claude.use('get_task', { task: id, cursor: part.cursor });
      expect(code(answer)).toBe('ok');
    }
    expect(text).toBe(description);
    expect(await read(`/api/tasks/${id}`)).toMatchObject({ holder: { claim: 1 } });
  });

  it('is listed in parts, and the cursor gives the rest once', async () => {
    const long = 'x'.repeat(30_000);
    await saveProject({ project: 'HARB', description: long });
    const names = Array.from({ length: 60 }, (_, index) => `P${index}`);
    for (const key of names) {
      await saveProject({
        workspace: 1,
        name: `Project ${key}`,
        key,
        description: 'y'.repeat(500),
      });
    }
    const texts = new Map<string, string>();
    let workspaces = 0;
    let answer = await list();
    for (;;) {
      expect(JSON.stringify(answer).length).toBeLessThanOrEqual(20_000);
      workspaces += answer.workspaces.length;
      for (const { key, description, from = 0 } of answer.projects) {
        expect(from).toBe(texts.get(key)?.length ?? 0);
        texts.set(key, (texts.get(key) ?? '') + description);
      }
      if (answer.cursor === null) {
        break;
      }
      answer = await list({ cursor: answer.cursor });
    }
    expect(workspaces).toBe(1);
    expect([...texts.keys()]).toEqual(['HARB', ...names]);
    expect(texts.get('HARB')).toBe(long);
    const stale = await list();
    await saveProject({ project: 'HARB', name: 'Harbour' });
    expect(code(await claude.use('list_projects', { cursor: stale.cursor }))).toBe('invalid_input');
  });
});

describe('AC-006 in part: the owner deletes what is empty', () => {
  beforeEach(async () => {
    await open();
  });

  it('refuses a project with tasks, a workspace with projects and the last workspace', async () => {
    await owner.project('Harbor', 'HARB');
    await owner.task('HARB', 'A task');
    for (const path of ['/api/projects/HARB', '/api/workspaces/1']) {
      expect(await refused(remove(path))).toEqual([409, 'conflict', expect.any(String)]);
    }
    const spare = await saveWorkspace({ name: 'Spare' });
    await ok(remove(`/api/workspaces/${spare}`));
    await ok(remove('/api/tasks/HARB-1'));
    await ok(remove('/api/projects/HARB'));
    expect(await refused(remove('/api/workspaces/1'))).toEqual([
      409,
      'conflict',
      expect.any(String),
    ]);
    expect(await refused(remove('/api/projects/HARB'))).toEqual([
      404,
      'not_found',
      expect.any(String),
    ]);
    expect(await refused(remove('/api/workspaces/9'))).toEqual([
      404,
      'not_found',
      expect.any(String),
    ]);
  });

  it('needs the key of the project in words', async () => {
    await owner.project('Harbor', 'HARB');
    const problem = 'Type HARB to delete the project.';
    for (const key of ['', 'Harbor', 'harb']) {
      const answer = await remove('/api/projects/HARB', key);
      expect(answer.status, key).toBe(400);
      expect(answer.json()).toMatchObject({ error: { fields: { key: problem } } });
    }
    expect((await owner.send('DELETE', '/api/projects/HARB')).status).toBe(400);
    await ok(remove('/api/projects/HARB', ' HARB '));
    expect(await webList()).toMatchObject({ projects: [] });
  });

  it('leaves only an entry, and never uses the ID of a task again', async () => {
    const workspace = await saveWorkspace({ name: 'Marker workspace' });
    await saveProject({
      workspace,
      name: 'Marker project',
      key: 'HARB',
      repository: 'https://example.com/marker-repository',
      description: 'Marker description',
    });
    await saveProject({ workspace, name: 'Never used', key: 'PIER' });
    await owner.task('HARB', 'A task');
    await ok(remove('/api/tasks/HARB-1'));
    await ok(remove('/api/projects/HARB'));
    await ok(remove('/api/projects/PIER'));
    await ok(remove(`/api/workspaces/${workspace}`));
    expect(await webList()).toMatchObject({
      projects: [],
      workspaces: [{ name: 'General' }],
      deleted: [
        { kind: 'workspace', by: { kind: 'owner' } },
        { kind: 'project', by: { kind: 'owner' } },
        { kind: 'project', by: { kind: 'owner' } },
      ],
    });
    expect(docket.storedBytes()).not.toMatch(/marker/i);
    expect(docket.log).not.toMatch(/marker/i);
    expect(docket.log).toContain('"action":"delete_project","id":"HARB","result":"ok"');
    expect(docket.log).toContain(`"action":"delete_workspace","id":"${workspace}","result":"ok"`);
    const again = await claude.use('save_project', { workspace: 1, name: 'New', key: 'HARB' });
    expect(code(again)).toBe('invalid_input');
    expect(again.data.error.message).toContain('key');
    expect(await refused(owner.post('/api/projects', { name: 'New', key: 'HARB' }))).toEqual([
      409,
      'conflict',
      expect.any(String),
    ]);
    // A key without a task is free again, and has no old entries.
    await saveProject({ workspace: 1, name: 'Pier', key: 'PIER' });
    await ok(owner.post('/api/projects', { name: 'Quay', key: 'QUAY' }));
    expect(await read('/api/projects/PIER')).toMatchObject({ deleted: [] });
  });
});

describe('AC-069: agents complete tasks where the owner allows it', () => {
  beforeEach(async () => {
    await open();
    await owner.project('Anchor', 'ANCH');
    await owner.project('Harbor', 'HARB');
    await github.queried(1);
  });

  const allow = async (value: boolean): Promise<unknown> =>
    ok(patch('/api/projects/HARB', { agents_complete: value }));
  const category = async (id: string): Promise<unknown> =>
    ((await read(`/api/tasks/${id}`)) as { category: string }).category;

  it('only in a project with the setting on, and list_projects shows it', async () => {
    const here = await done('HARB');
    const there = await done('ANCH');
    expect(await complete(here)).toBe('not_allowed');
    await allow(true);
    expect((await list()).projects).toMatchObject([
      { key: 'ANCH', agents_complete: false },
      { key: 'HARB', agents_complete: true },
    ]);
    expect(await complete(there)).toBe('not_allowed');
    const input = { task: here, to: 'completed', request_id: 'c1' };
    const first = await claude.use('move_task', input);
    expect(first.data).toMatchObject({ task: here, category: 'completed' });
    expect((await claude.use('move_task', input)).data).toEqual(first.data);
    expect(await read(`/api/tasks/${here}`)).toMatchObject({
      category: 'completed',
      completion: { by: { kind: 'agent', name: 'Antigravity' } },
    });
    const { activity } = (await read(`/api/tasks/${here}`)) as { activity: unknown[] };
    expect(activity[0]).toMatchObject({ by: { name: 'Antigravity' }, text: 'Completed the task' });
    const other = await done('HARB');
    await allow(false);
    expect(await complete(other)).toBe('not_allowed');
    expect(await category(other)).toBe('done');
  });

  it('refuses each other category, and an open question', async () => {
    await allow(true);
    const ready = await owner.task('HARB', 'Ready');
    const backlog = await owner.task('HARB', 'Backlog');
    await ok(owner.post(`/api/tasks/${backlog}/state`, { to: 'later' }));
    const active = await owner.task('HARB', 'Active');
    await claimed(active);
    const review = await owner.task('HARB', 'Review');
    expect(code(await submit(claude, await claimed(review)))).toBe('ok');
    const cancelled = await owner.task('HARB', 'Cancelled');
    await ok(owner.post(`/api/tasks/${cancelled}/cancel`, {}));
    const completed = await done('HARB');
    await ok(owner.post(`/api/tasks/${completed}/state`, { to: 'done' }));
    const asked = await owner.task('HARB', 'Question');
    const question = { claim_id: await claimed(asked), question: 'Which?' };
    expect(code(await claude.use('ask_owner', question))).toBe('ok');
    // An open question is refused before the category is looked at.
    for (const [task, refusal] of [
      [ready, 'invalid_input'],
      [backlog, 'invalid_input'],
      [active, 'invalid_input'],
      [review, 'invalid_input'],
      [cancelled, 'invalid_input'],
      [completed, 'invalid_input'],
      [asked, 'not_allowed'],
    ] as const) {
      const before = await read(`/api/tasks/${task}`);
      expect(await complete(task), task).toBe(refusal);
      expect(await read(`/api/tasks/${task}`)).toEqual(before);
    }
  });

  it('refuses a task with a pull request, also one that the owner linked or removed', async () => {
    await allow(true);
    const handed = await done('HARB', ['octo/harbor#1']);
    expect(await complete(handed)).toBe('not_allowed');
    // The owner removes the link. The hand-over still had the pull request.
    await ok(patch(`/api/tasks/${handed}`, { changes: { pull_requests: '' } }));
    expect(await complete(handed)).toBe('not_allowed');
    const linked = await done('HARB');
    await ok(
      patch(`/api/tasks/${linked}`, { changes: { pull_requests: address('octo/harbor#1') } }),
    );
    const refusal = await claude.use('move_task', { task: linked, to: 'completed' });
    expect(code(refusal)).toBe('not_allowed');
    expect(refusal.data.error.message).toContain('pull request');
    // Without the link again, the submission stays invalid.
    await ok(patch(`/api/tasks/${linked}`, { changes: { pull_requests: '' } }));
    expect(await complete(linked)).toBe('not_allowed');
    expect([await category(handed), await category(linked)]).toEqual(['done', 'done']);
  });

  it('takes the last hand-over, also after failed reviews and a send-back', async () => {
    await allow(true);
    const id = await done('HARB');
    await ok(owner.post(`/api/tasks/${id}/send-back`, { comment: 'Again' }));
    const claim = await claimed(id);
    await submit(claude, claim);
    await requestChanges(codex, id, 2);
    await submit(claude, claim);
    await approve(codex, id, 3);
    expect(code(await finish(claude, claim))).toBe('ok');
    expect(await complete(id)).toBe('ok');
  });

  it('has no tool that changes the setting', async () => {
    const tools = await claude.tools();
    expect(JSON.stringify(tools.map((tool) => tool.inputSchema))).not.toContain('agents_complete');
  });
});

describe('R-040 in part: what agents completed, on the home page', () => {
  beforeEach(async () => {
    await open();
    await owner.project('Harbor', 'HARB');
    await github.queried(1);
    await ok(patch('/api/projects/HARB', { agents_complete: true }));
  });

  it('shows who and when for seven days, the oldest first', async () => {
    const byOwner = await done('HARB');
    await ok(owner.post(`/api/tasks/${byOwner}/state`, { to: 'done' }));
    const byMerge = await done('HARB', ['octo/harbor#1']);
    github.set('octo/harbor#1', { state: 'MERGED' });
    await github.round(docket);
    await expect
      .poll(async () => ((await read(`/api/tasks/${byMerge}`)) as { category: string }).category)
      .toBe('completed');
    const first = await done('HARB');
    const second = await done('HARB');
    expect(await complete(second)).toBe('ok');
    const when = docket.now.toISOString();
    docket.advance(60);
    expect(await complete(first)).toBe('ok');
    expect(await read('/api/home')).toMatchObject({
      completed: [
        { id: second, completion: { by: { kind: 'agent', name: 'Antigravity' }, at: when } },
        { id: first },
      ],
    });
    docket.advance(7 * 24 * 60 - 61);
    expect(await read('/api/home')).toMatchObject({ completed: [{ id: second }, { id: first }] });
    docket.advance(2);
    expect(await read('/api/home')).toMatchObject({ completed: [{ id: first }] });
    // A task that was reopened is not Completed any more.
    const reopen = { task: first, to: 'ready', reason: 'Again' };
    expect(code(await claude.use('move_task', reopen))).toBe('ok');
    expect(await read('/api/home')).toMatchObject({ completed: [] });
  });
});
