// Slice 10, third part: the statuses of each project (R-003, AC-003), and who created them (R-067).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Agent, Docket, type Answer, type Owner, type ToolResult } from '../support/docket.ts';
import { address, FakeGitHub, TOKEN } from '../support/github.ts';
import { approve, code, finish, requestChanges, submit, takeOver } from '../support/steps.ts';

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

let github: FakeGitHub;
let docket: Docket;
let owner: Owner;
let claude: Agent;
let codex: Agent;
let claudeKey: number;

async function open(options: { database?: string } = {}): Promise<void> {
  docket = await Docket.start({ ...options, env: github.env });
  owner = await docket.login();
  const first = await owner.key('Antigravity');
  claudeKey = first.number;
  claude = await Agent.connect(docket, first.key);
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

interface Actor {
  kind: string;
  name?: string;
}

interface Status {
  project: string;
  status: number;
  category: Category;
  name: string;
  position: number;
  created_by: Actor;
}

interface Listing {
  workspaces: { workspace: number; name: string }[];
  workspace_creators: { workspace: number; created_by: Actor }[];
  projects: { key: string; created_by: Actor }[];
  statuses: Status[];
  cursor: string | null;
}

interface Named {
  status: number;
  name: string;
}

interface PageStatus extends Omit<Status, 'project'> {
  tasks: number;
  actions: string[];
  targets: Named[];
}

interface Activity {
  by: Actor;
  change: { field: string; old: string; new: string } | null;
}

interface WebTask {
  category: Category;
  status: Named;
  status_choices: Named[];
  since: string;
  holder: Actor | null;
  activity: Activity[];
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

async function good(result: Promise<ToolResult>): Promise<ToolResult['data']> {
  const answer = await result;
  expect(code(answer), JSON.stringify(answer.data)).toBe('ok');
  return answer.data;
}

async function read(path: string): Promise<unknown> {
  return ok(owner.get(path));
}

const task = async (id: string): Promise<WebTask> => (await read(`/api/tasks/${id}`)) as WebTask;
const page = async (
  key: string,
): Promise<{ statuses: PageStatus[]; tasks: { id: string; status: Named }[]; created_by: Actor }> =>
  (await read(`/api/projects/${key}`)) as Awaited<ReturnType<typeof page>>;

/** All parts of `list_projects`, each one below the limit of an answer. */
async function listAll(): Promise<Listing> {
  const all: Listing = {
    workspaces: [],
    workspace_creators: [],
    projects: [],
    statuses: [],
    cursor: null,
  };
  let cursor: string | null = null;
  do {
    const data = (await good(
      claude.use('list_projects', cursor === null ? {} : { cursor }),
    )) as unknown as Listing;
    expect(JSON.stringify(data).length).toBeLessThanOrEqual(20_000);
    all.workspaces.push(...data.workspaces);
    all.workspace_creators.push(...data.workspace_creators);
    all.projects.push(...data.projects);
    all.statuses.push(...data.statuses);
    cursor = data.cursor;
  } while (cursor !== null);
  return all;
}

async function statusesOf(project: string, category?: Category): Promise<Status[]> {
  const { statuses } = await listAll();
  return statuses.filter(
    (entry) => entry.project === project && (category ?? entry.category) === entry.category,
  );
}

/** The number of a status by its name. */
async function numberOf(project: string, name: string): Promise<number> {
  const found = (await statusesOf(project)).find((entry) => entry.name === name);
  expect(found, `${project} ${name}`).toBeDefined();
  return found?.status ?? 0;
}

async function add(
  project: string,
  category: Category,
  name: string,
  more: { position?: number } = {},
): Promise<number> {
  const data = await good(claude.use('save_status', { project, category, name, ...more }));
  return (data as unknown as { status: number }).status;
}

const change = (id: string, status: number, agent: Agent = claude): Promise<ToolResult> =>
  agent.use('update_task', { task: id, changes: { status } });

async function claimed(id: string, agent: Agent = claude): Promise<string> {
  return (await good(agent.use('start_task', { task: id }))).claim_id;
}

async function inReview(project = 'HARB'): Promise<{ id: string; claim: string }> {
  const id = await owner.task(project, 'Show tide times');
  const claim = await claimed(id);
  await good(submit(claude, claim));
  return { id, claim };
}

const statusName = async (id: string): Promise<string> => (await task(id)).status.name;

const statusChanges = async (id: string): Promise<[string, string, string][]> =>
  (await task(id)).activity
    .filter((entry) => entry.change?.field === 'status')
    .map(({ by, change: values }) => [by.kind, values?.old ?? '', values?.new ?? ''])
    .reverse() as [string, string, string][];

describe('a database of version 8', () => {
  beforeEach(async () => {
    await open({ database: 'version-8.sql' });
  });

  it('keeps each row, and gives each task the default status of its category', () => {
    const before = new Database(':memory:');
    before.pragma('foreign_keys = OFF');
    before.exec(readFileSync(join(import.meta.dirname, '../fixtures/version-8.sql'), 'utf8'));
    const after = new Database(join(docket.data, 'docket.db'), { readonly: true });
    const tables = before
      .prepare<[], string>(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
         AND name NOT IN ('settings', 'sessions', 'login_failures', 'keys')`,
      )
      .pluck()
      .all();
    expect(tables.length).toBeGreaterThan(15);
    for (const table of tables) {
      const columns = before
        .prepare<[string], string>('SELECT name FROM pragma_table_info(?)')
        .pluck()
        .all(table)
        .map((column) => `"${column}"`)
        .join(', ');
      const rows = `SELECT ${columns} FROM ${table} ORDER BY rowid`;
      expect(after.prepare(rows).all(), table).toEqual(before.prepare(rows).all());
    }
    expect(after.pragma('foreign_key_check')).toEqual([]);
    const tasks = after
      .prepare(
        `SELECT tasks.id, statuses.name FROM tasks LEFT JOIN statuses
           ON statuses.number = tasks.status AND statuses.project = tasks.project
             AND statuses.category = tasks.category
         ORDER BY tasks.row`,
      )
      .all();
    expect(tasks).toEqual(
      [
        ['HARB-1', 'Done'],
        ['HARB-2', 'Completed'],
        ['HARB-3', 'Review'],
        ['HARB-4', 'Active'],
        ['HARB-5', 'Ready'],
        ['HARB-6', 'Cancelled'],
        ['HARB-7', 'Backlog'],
        ['HARB-8', 'Ready'],
        ['ANCH-1', 'Ready'],
      ].map(([id, name]) => ({ id, name })),
    );
    before.close();
    after.close();
  });

  it('lists seven statuses of each project, with the creators that are known', async () => {
    const listing = await listAll();
    for (const project of ['HARB', 'ANCH', 'BUOY']) {
      const statuses = listing.statuses.filter((entry) => entry.project === project);
      expect(statuses.map(({ category, name, position }) => [category, name, position])).toEqual(
        CATEGORIES.map((category) => [category, NAMES[category], 1]),
      );
      expect(new Set(statuses.map(({ created_by }) => created_by.kind))).toEqual(
        new Set(['system']),
      );
    }
    expect(new Set(listing.statuses.map(({ status }) => status)).size).toBe(21);
    expect(listing.projects.map(({ created_by }) => created_by.kind)).toEqual([
      'owner',
      'owner',
      'owner',
    ]);
    expect(listing.workspace_creators).toEqual([
      { workspace: 1, created_by: { kind: 'system' } },
      { workspace: 3, created_by: { kind: 'owner' } },
    ]);
    expect(await read('/api/projects')).toMatchObject({
      workspaces: [
        { workspace: 1, created_by: { kind: 'system' } },
        { workspace: 3, created_by: { kind: 'owner' } },
      ],
    });
    expect((await task('HARB-3')).status.name).toBe('Review');
    // The statuses of an archived project can be edited, as its other fields can.
    const extra = await add('ANCH', 'ready', 'Soon');
    await good(claude.use('save_status', { project: 'ANCH', status: extra, position: 1 }));
    expect((await statusesOf('ANCH', 'ready')).map(({ name }) => name)).toEqual(['Soon', 'Ready']);
    expect(await statusName('ANCH-1')).toBe('Ready');
  });
});

describe('AC-003: statuses of a project', () => {
  beforeEach(async () => {
    await open();
    await owner.project('Anchor', 'ANCH');
    await owner.project('Harbor', 'HARB');
  });

  it('adds a second Review status, and moves a task between both without a move', async () => {
    const playtest = await add('HARB', 'review', 'Playtest');
    const review = await numberOf('HARB', 'Review');
    expect(
      (await statusesOf('HARB', 'review')).map(({ name, position }) => [name, position]),
    ).toEqual([
      ['Review', 1],
      ['Playtest', 2],
    ]);
    const { id, claim } = await inReview();
    const before = await task(id);
    expect(before.status).toEqual({ status: review, name: 'Review' });
    expect(before.status_choices).toEqual([
      { status: review, name: 'Review' },
      { status: playtest, name: 'Playtest' },
    ]);
    docket.advance(5);
    const saved = await good(change(id, playtest));
    expect(saved).toMatchObject({ task: id, category: 'review', version: 1 });
    expect(await task(id)).toMatchObject({
      category: 'review',
      status: { status: playtest, name: 'Playtest' },
      since: before.since,
      holder: { name: 'Antigravity' },
    });
    // The claim goes on.
    await good(claude.use('log_progress', { claim_id: claim, note: 'Playing' }));
    await ok(owner.send('PATCH', `/api/tasks/${id}`, { changes: { status: String(review) } }));
    expect(await task(id)).toMatchObject({ category: 'review', status: { name: 'Review' } });
    expect(await statusChanges(id)).toEqual([
      ['agent', 'Review', 'Playtest'],
      ['owner', 'Playtest', 'Review'],
    ]);
    // Without a change, there is no entry.
    await good(change(id, review));
    expect(await statusChanges(id)).toHaveLength(2);
    expect((await good(claude.use('get_task', { task: id }))).task).toMatchObject({
      category: 'review',
      status: { status: review, name: 'Review' },
    });
  });

  it('refuses a status of another category or project, and changes nothing', async () => {
    const id = await owner.task('HARB', 'Show tide times');
    const before = await read(`/api/tasks/${id}`);
    const active = await numberOf('HARB', 'Active');
    const foreign = await numberOf('ANCH', 'Ready');
    const byCategory = await change(id, active);
    expect(code(byCategory)).toBe('invalid_input');
    expect(byCategory.data.error.message).toContain('changes.status');
    expect(byCategory.data.error.next).toContain('move_task');
    for (const status of [foreign, 999]) {
      const result = await change(id, status);
      expect(code(result)).toBe('invalid_input');
      expect(result.data.error.message).toContain('changes.status');
      expect(result.data.error.next).toMatch(/\w/);
    }
    const cleared = await claude.use('update_task', { task: id, changes: { status: null } });
    expect(code(cleared)).toBe('invalid_input');
    for (const status of [active, foreign, 999, null]) {
      const [http, error, message] = await refused(
        owner.send('PATCH', `/api/tasks/${id}`, { changes: { status } }),
      );
      expect([http, error]).toEqual([400, 'invalid_input']);
      expect(message).toContain('status');
    }
    expect(await read(`/api/tasks/${id}`)).toEqual(before);
  });

  it('removes a status only with a target of the same category, and moves its tasks', async () => {
    const playtest = await add('HARB', 'review', 'Playtest');
    const spare = await add('HARB', 'review', 'Spare');
    const review = await numberOf('HARB', 'Review');
    const held = await inReview();
    const other = await inReview();
    await good(change(held.id, playtest));
    await good(change(other.id, playtest));
    const before = await task(held.id);
    const path = `/api/projects/HARB/statuses/${playtest}`;
    const remove = (body: object = {}): Promise<Answer> => owner.send('DELETE', path, body);
    const shown = (await page('HARB')).statuses.filter((entry) => entry.category === 'review');
    expect(shown).toMatchObject([
      { status: review, tasks: 0, actions: ['delete'] },
      {
        status: playtest,
        tasks: 2,
        actions: ['delete'],
        targets: [
          { status: review, name: 'Review' },
          { status: spare, name: 'Spare' },
        ],
      },
      { status: spare, tasks: 0 },
    ]);
    const targets = [
      undefined,
      await numberOf('HARB', 'Active'),
      await numberOf('ANCH', 'Review'),
      playtest,
      999,
    ];
    docket.advance(5);
    for (const target of targets) {
      const [http, error, message] = await refused(remove(target === undefined ? {} : { target }));
      expect([http, error], String(target)).toEqual([400, 'invalid_input']);
      expect(message).toContain('target');
    }
    expect(await read(`/api/tasks/${held.id}`)).toMatchObject({ status: { name: 'Playtest' } });
    // A status of another project is not one of this project.
    const foreign = await numberOf('ANCH', 'Review');
    expect(await refused(owner.send('DELETE', `/api/projects/HARB/statuses/${foreign}`))).toEqual([
      404,
      'not_found',
      expect.any(String),
    ]);

    await ok(remove({ target: String(spare) }));
    for (const id of [held.id, other.id]) {
      expect(await task(id)).toMatchObject({
        category: 'review',
        status: { status: spare, name: 'Spare' },
      });
      expect((await statusChanges(id)).at(-1)).toEqual(['owner', 'Playtest', 'Spare']);
    }
    expect((await task(held.id)).since).toBe(before.since);
    expect(
      (await statusesOf('HARB', 'review')).map(({ name, position }) => [name, position]),
    ).toEqual([
      ['Review', 1],
      ['Spare', 2],
    ]);
    await good(claude.use('log_progress', { claim_id: held.claim, note: 'More' }));
    expect(await refused(remove({ target: review }))).toEqual([
      404,
      'not_found',
      expect.any(String),
    ]);
    // A status without a task needs no target.
    const empty = await add('HARB', 'done', 'Shipped');
    await ok(owner.send('DELETE', `/api/projects/HARB/statuses/${empty}`));
    expect(await statusesOf('HARB', 'done')).toHaveLength(1);
  });

  it('refuses the removal of the last status of each category', async () => {
    for (const { status, category } of await statusesOf('HARB')) {
      expect(
        await refused(owner.send('DELETE', `/api/projects/HARB/statuses/${status}`)),
        category,
      ).toEqual([409, 'conflict', expect.any(String)]);
    }
    expect(await statusesOf('HARB')).toHaveLength(7);
    expect((await page('HARB')).statuses.map(({ actions }) => actions)).toEqual(Array(7).fill([]));
    const id = await owner.task('HARB', 'Show tide times');
    expect((await task(id)).status_choices).toEqual([]);
  });

  it('has no tool that removes a status', async () => {
    const tools = await claude.tools();
    expect(tools.map(({ name }) => name).filter((name) => /delete|remove/.test(name))).toEqual([]);
    const extra = await add('HARB', 'review', 'Playtest');
    for (const field of ['remove', 'delete', 'archived', 'target']) {
      const result = await claude.use('save_status', {
        project: 'HARB',
        status: extra,
        name: 'Playtest',
        [field]: true,
      });
      expect(code(result)).toBe('invalid_input');
      expect(result.data.error.message).toContain(field);
    }
    expect(await statusesOf('HARB')).toHaveLength(8);
  });
});

describe('R-003: save_status', () => {
  beforeEach(async () => {
    await open();
    await owner.project('Anchor', 'ANCH');
    await owner.project('Harbor', 'HARB');
  });

  it('refuses what is missing or wrong', async () => {
    const review = await numberOf('HARB', 'Review');
    const foreign = await numberOf('ANCH', 'Review');
    for (const [input, field] of [
      [{ project: 'HARB', name: 'A' }, 'category'],
      [{ project: 'HARB', category: 'review' }, 'name'],
      [{ project: 'HARB', category: 'later', name: 'A' }, 'category'],
      [{ project: 'HARB', status: review, category: 'review', name: 'A' }, 'category'],
      [{ project: 'HARB', status: review }, 'status'],
      [{ project: 'HARB', status: review, position: 0 }, 'position'],
      [{ project: 'HARB', category: 'review', name: '  ' }, 'name'],
      [{ project: 'HARB', category: 'review', name: 'A\nB' }, 'name'],
      [{ category: 'review', name: 'A' }, 'project'],
    ] as const) {
      const result = await claude.use('save_status', input);
      expect(code(result), JSON.stringify(input)).toBe('invalid_input');
      expect(result.data.error.message).toContain(field);
    }
    for (const input of [
      { project: 'PIER', category: 'review', name: 'A' },
      { project: 'HARB', status: foreign, name: 'A' },
      { project: 'HARB', status: 999, name: 'A' },
    ]) {
      expect(code(await claude.use('save_status', input)), JSON.stringify(input)).toBe('not_found');
    }
    expect((await statusesOf('HARB')).map(({ name }) => name)).toEqual(Object.values(NAMES));
  });

  it('orders inside one category, and survives a restart', async () => {
    const first = await add('HARB', 'ready', 'Next', { position: 1 });
    await add('HARB', 'ready', 'Later', { position: 99 });
    // A name needs not be unique.
    await add('HARB', 'ready', 'Later');
    const ready = async (): Promise<[string, number][]> =>
      (await statusesOf('HARB', 'ready')).map(({ name, position }) => [name, position]);
    expect(await ready()).toEqual([
      ['Next', 1],
      ['Ready', 2],
      ['Later', 3],
      ['Later', 4],
    ]);
    await good(
      claude.use('save_status', { project: 'HARB', status: first, position: 3, name: 'Queue' }),
    );
    await docket.restart();
    expect(await ready()).toEqual([
      ['Ready', 1],
      ['Later', 2],
      ['Queue', 3],
      ['Later', 4],
    ]);
    // The other categories do not move.
    expect((await statusesOf('HARB', 'review')).map(({ position }) => position)).toEqual([1]);
    expect((await statusesOf('HARB')).map(({ category }) => category)).toEqual([
      'backlog',
      'ready',
      'ready',
      'ready',
      'ready',
      'active',
      'review',
      'done',
      'completed',
      'cancelled',
    ]);
  });

  it('is done the same way in the web API', async () => {
    const { status } = (await ok(
      owner.post('/api/projects/HARB/statuses', { category: 'review', name: 'Playtest' }),
    )) as { status: number };
    const path = `/api/projects/HARB/statuses/${status}`;
    await ok(owner.send('PATCH', path, { name: 'Play', position: '1' }));
    expect((await statusesOf('HARB', 'review')).map(({ name }) => name)).toEqual([
      'Play',
      'Review',
    ]);
    for (const [body, field] of [
      [{ category: 'done' }, 'category'],
      [{}, 'name'],
      [{ position: 0 }, 'position'],
    ] as const) {
      const [http, error, message] = await refused(owner.send('PATCH', path, body));
      expect([http, error], JSON.stringify(body)).toEqual([400, 'invalid_input']);
      expect(message).toContain(field);
    }
    expect(await refused(owner.post('/api/projects/HARB/statuses', { name: 'A' }))).toEqual([
      400,
      'invalid_input',
      expect.any(String),
    ]);
    expect(
      await refused(owner.post('/api/projects/PIER/statuses', { category: 'done', name: 'A' })),
    ).toEqual([404, 'not_found', expect.any(String)]);
    expect(
      await refused(owner.send('PATCH', `/api/projects/ANCH/statuses/${status}`, { name: 'A' })),
    ).toEqual([404, 'not_found', expect.any(String)]);
    expect(await statusesOf('HARB')).toHaveLength(8);
  });

  it('runs once with a request_id, and its answer has no name', async () => {
    const input = { project: 'HARB', category: 'review', name: 'Playtest', request_id: 's1' };
    const first = await good(claude.use('save_status', input));
    expect(Object.keys(first).sort()).toEqual(['next', 'status']);
    expect(await good(claude.use('save_status', input))).toEqual(first);
    expect(code(await claude.use('save_status', { ...input, name: 'Other' }))).toBe(
      'request_id_reused',
    );
    expect(await statusesOf('HARB', 'review')).toHaveLength(2);
    const { id } = await inReview();
    const update = {
      task: id,
      changes: { status: await numberOf('HARB', 'Playtest') },
      request_id: 'u1',
    };
    const saved = await good(claude.use('update_task', update));
    await good(change(id, await numberOf('HARB', 'Review')));
    expect(await good(claude.use('update_task', update))).toEqual(saved);
    expect(await statusName(id)).toBe('Review');
    expect(await statusChanges(id)).toHaveLength(2);
  });
});

describe('R-003: each move to a category uses its default', () => {
  /** A new first status in each category, so that no move can use the old ones by chance. */
  beforeEach(async () => {
    await open();
    await owner.project('Harbor', 'HARB');
    await github.queried(1);
    for (const category of CATEGORIES) {
      await add('HARB', category, `New ${category}`, { position: 1 });
    }
  });

  const expectDefault = async (id: string, category: Category): Promise<void> => {
    expect(await task(id)).toMatchObject({ category, status: { name: `New ${category}` } });
  };

  const post = async (id: string, action: string, body: object = {}): Promise<unknown> =>
    ok(owner.post(`/api/tasks/${id}/${action}`, body));

  it('through the flow of an agent', async () => {
    const created = await good(
      claude.use('create_tasks', { tasks: [{ project: 'HARB', title: 'A task' }] }),
    );
    const id = created.tasks[0].id;
    await expectDefault(id, 'backlog');
    await good(claude.use('move_task', { task: id, to: 'ready' }));
    await expectDefault(id, 'ready');
    await good(claude.use('move_task', { task: id, to: 'backlog' }));
    await expectDefault(id, 'backlog');
    await good(claude.use('move_task', { task: id, to: 'ready' }));
    const next = await good(claude.use('next_task'));
    expect(next.task).toMatchObject({ id, status: { name: 'New active' } });
    let claim = next.claim_id;
    await expectDefault(id, 'active');
    await good(submit(claude, claim));
    await expectDefault(id, 'review');
    // A second submission in Review is no move.
    await good(change(id, await numberOf('HARB', 'Review')));
    await good(submit(claude, claim));
    expect(await statusName(id)).toBe('Review');
    await good(requestChanges(codex, id, 2));
    await expectDefault(id, 'active');
    await good(claude.use('release_task', { claim_id: claim, note: 'Later' }));
    await expectDefault(id, 'ready');
    claim = await claimed(id);
    await good(claude.use('ask_owner', { claim_id: claim, question: 'Which?' }));
    await expectDefault(id, 'ready');
    await post(id, 'answer', { question: 1, text: 'This one' });
    await expectDefault(id, 'ready');
    claim = await claimed(id);
    for (const submission of [3, 4, 5]) {
      await good(submit(claude, claim));
      await good(requestChanges(codex, id, submission));
    }
    await expectDefault(id, 'ready');
    // The third review asked the owner, so only they can cancel it.
    await post(id, 'cancel');
    await expectDefault(id, 'cancelled');
    await good(claude.use('move_task', { task: id, to: 'ready', reason: 'Again' }));
    await expectDefault(id, 'ready');
    await good(claude.use('cancel_task', { task: id, reason: 'Old' }));
    await expectDefault(id, 'cancelled');
    await post(id, 'reopen');
    await expectDefault(id, 'ready');
    claim = await claimed(id);
    await good(submit(claude, claim));
    await good(approve(codex, id, 6));
    await good(finish(claude, claim));
    await expectDefault(id, 'done');
    await ok(owner.send('PATCH', '/api/projects/HARB', { agents_complete: true }));
    await good(claude.use('move_task', { task: id, to: 'completed' }));
    await expectDefault(id, 'completed');
    await good(claude.use('move_task', { task: id, to: 'ready', reason: 'Again' }));
    await expectDefault(id, 'ready');
  });

  it('through the moves of the owner and a merge', async () => {
    const id = await owner.task('HARB', 'A task');
    await expectDefault(id, 'ready');
    for (const to of ['backlog', 'active', 'review', 'ready'] as const) {
      await post(id, 'move', { to });
      await expectDefault(id, to);
    }
    await post(id, 'move', { to: 'backlog' });
    await post(id, 'release');
    await expectDefault(id, 'ready');
    await post(id, 'complete');
    await expectDefault(id, 'completed');

    const merged = await owner.task('HARB', 'Merged');
    const claim = await claimed(merged);
    await good(
      claude.use('submit_for_review', {
        claim_id: claim,
        pull_requests: [address('octo/harbor#1')],
      }),
    );
    await good(approve(codex, merged));
    await good(finish(claude, claim));
    await post(merged, 'send-back', { comment: 'Again' });
    await expectDefault(merged, 'ready');
    const again = await claimed(merged);
    await good(submit(claude, again));
    await good(approve(codex, merged, 2));
    await good(finish(claude, again));
    github.set('octo/harbor#1', { state: 'MERGED' });
    await github.round(docket);
    await expect.poll(async () => (await task(merged)).category).toBe('completed');
    await expectDefault(merged, 'completed');
  });

  it('at that time, and a takeover keeps the status', async () => {
    const id = await owner.task('HARB', 'A task');
    await claimed(id);
    await good(change(id, await add('HARB', 'active', 'Paused')));
    docket.advance(121);
    await good(takeOver(codex, id));
    expect(await statusName(id)).toBe('Paused');
    // A new default moves no task.
    const newest = await add('HARB', 'ready', 'Newest', { position: 1 });
    const waiting = await owner.task('HARB', 'Waiting');
    expect((await task(waiting)).status).toEqual({ status: newest, name: 'Newest' });
    await good(
      claude.use('save_status', {
        project: 'HARB',
        status: await numberOf('HARB', 'New ready'),
        position: 1,
      }),
    );
    expect(await statusName(waiting)).toBe('Newest');
    expect(await statusName(await owner.task('HARB', 'Last'))).toBe('New ready');
  });
});

describe('R-012: the status in rows and in the context of a task', () => {
  beforeEach(async () => {
    await open();
    await owner.project('Harbor', 'HARB');
  });

  it('has the number and the name', async () => {
    const playing = await add('HARB', 'active', 'Playing', { position: 1 });
    const playtest = await add('HARB', 'review', 'Playtest', { position: 1 });
    const id = await owner.task('HARB', 'Show tide times');
    const started = await good(claude.use('start_task', { task: id }));
    expect(started.task).toMatchObject({ status: { status: playing, name: 'Playing' } });
    const working = { id, status: { status: playing, name: 'Playing' } };
    expect((await page('HARB')).tasks).toMatchObject([working]);
    expect(await read('/api/home')).toMatchObject({ working: [working] });
    docket.advance(121);
    const stale = await good(codex.use('next_task'));
    expect(stale.stale).toMatchObject([working]);
    await good(submit(claude, started.claim_id));
    expect((await good(codex.use('get_task', { task: id }))).task).toMatchObject({
      status: { status: playtest, name: 'Playtest' },
    });
    await good(approve(codex, id));
    await good(finish(claude, started.claim_id));
    expect(await read('/api/home')).toMatchObject({ done: [{ id, status: { name: 'Done' } }] });
  });

  it('lists many statuses in parts, and the cursor gives each one once', async () => {
    for (let count = 0; count < 130; count++) {
      await add('HARB', 'ready', `${'Status '.repeat(6)}${count}`);
    }
    const { statuses } = await listAll();
    expect(statuses).toHaveLength(137);
    expect(new Set(statuses.map(({ status }) => status)).size).toBe(137);
  });
});

describe('R-067 and R-068: who created it, and the log', () => {
  beforeEach(async () => {
    await open();
    await owner.project('Anchor', 'ANCH');
  });

  it('shows each creator, with the name that the key has now', async () => {
    const byAgent = (await good(claude.use('save_workspace', { name: 'Port' }))) as unknown as {
      workspace: number;
    };
    await good(
      claude.use('save_project', { workspace: byAgent.workspace, name: 'Harbor', key: 'HARB' }),
    );
    await add('HARB', 'review', 'Playtest');
    const mine = (await ok(owner.post('/api/workspaces', { name: 'Quay' }))) as {
      workspace: number;
    };
    await ok(owner.post('/api/projects/HARB/statuses', { category: 'done', name: 'Shipped' }));
    await ok(owner.send('PATCH', `/api/keys/${claudeKey}`, { name: 'Gemini' }));

    const agent = { kind: 'agent', name: 'Gemini' };
    const listing = await listAll();
    expect(listing.workspace_creators).toEqual([
      { workspace: 1, created_by: { kind: 'system' } },
      { workspace: byAgent.workspace, created_by: agent },
      { workspace: mine.workspace, created_by: { kind: 'owner' } },
    ]);
    expect(listing.projects).toMatchObject([
      { key: 'ANCH', created_by: { kind: 'owner' } },
      { key: 'HARB', created_by: agent },
    ]);
    const created = async (name: string): Promise<Actor | undefined> =>
      (await statusesOf('HARB')).find((entry) => entry.name === name)?.created_by;
    expect(await created('Playtest')).toEqual(agent);
    expect(await created('Shipped')).toEqual({ kind: 'owner' });
    expect(await created('Review')).toEqual({ kind: 'system' });
    expect(await read('/api/projects')).toMatchObject({
      workspaces: [
        { created_by: { kind: 'system' } },
        { created_by: agent },
        { created_by: { kind: 'owner' } },
      ],
    });
    const shown = await page('HARB');
    expect(shown.created_by).toEqual(agent);
    expect(shown.statuses.find(({ name }) => name === 'Playtest')?.created_by).toEqual(agent);
  });

  it('logs each action without a name', async () => {
    const status = await add('ANCH', 'review', 'Marker playtest');
    await good(claude.use('save_status', { project: 'ANCH', status, name: 'Marker play' }));
    const { status: second } = (await ok(
      owner.post('/api/projects/ANCH/statuses', { category: 'done', name: 'Marker shipped' }),
    )) as { status: number };
    const path = `/api/projects/ANCH/statuses/${second}`;
    await ok(owner.send('PATCH', path, { name: 'Marker sent' }));
    await ok(owner.send('DELETE', path));
    const entry = (actor: string, action: string, number: number): object =>
      expect.objectContaining({
        actor,
        action,
        id: 'ANCH',
        item: `status-${number}`,
        result: 'ok',
      }) as object;
    await expect
      .poll(() =>
        docket.log
          .split('\n')
          .filter((line) => line.startsWith('{'))
          .map((line) => JSON.parse(line) as { action: string })
          .filter(({ action }) => action.includes('status')),
      )
      .toEqual([
        entry('agent', 'save_status', status),
        entry('agent', 'save_status', status),
        entry('owner', 'create_status', second),
        entry('owner', 'update_status', second),
        entry('owner', 'delete_status', second),
      ]);
    expect(docket.log).not.toMatch(/marker/i);
  });

  it('deletes the statuses with an empty project', async () => {
    await owner.project('Harbor', 'HARB');
    await add('HARB', 'review', 'Marker playtest');
    const id = await owner.task('HARB', 'A task');
    await ok(owner.send('DELETE', `/api/tasks/${id}`));
    await ok(owner.send('DELETE', '/api/projects/HARB'));
    expect((await listAll()).statuses.map(({ project }) => project)).toEqual(Array(7).fill('ANCH'));
    expect(docket.storedBytes()).not.toMatch(/marker/i);
    // A key without a task is free again, with seven new statuses.
    await owner.project('Pier', 'PIER');
    expect(await statusesOf('PIER')).toHaveLength(7);
  });
});
