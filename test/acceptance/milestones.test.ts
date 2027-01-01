// Slice 16, part A: milestones, on tasks and in the search (R-038, AC-038, AC-043, AC-006).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Agent, Docket, type Answer, type Owner, type ToolResult } from '../support/docket.ts';
import { approve, code, finish, submit } from '../support/steps.ts';

let docket: Docket;
let owner: Owner;
let claude: Agent;
let codex: Agent;
let claudeKey: number;

const LIMIT = 20_000;
const OWNER = { kind: 'owner' };

async function open(
  options: { database?: string } = {},
  [name, other] = ['Antigravity', 'Grok'],
): Promise<void> {
  docket = await Docket.start(options);
  owner = await docket.login();
  const first = await owner.key(name);
  claudeKey = first.number;
  claude = await Agent.connect(docket, first.key);
  codex = await Agent.connect(docket, (await owner.key(other)).key);
}

afterEach(async () => {
  await docket.stop();
});

interface Progress {
  completed: number;
  total: number;
}

interface Milestone {
  milestone: number;
  name: string;
  state: string;
  target: string | null;
  horizon: string | null;
}

interface Listed extends Milestone {
  project: string;
  description?: string;
  progress: Progress;
  created_by: { kind: string; name?: string };
}

interface PageMilestone extends Listed {
  description: string;
  actions: string[];
}

interface Page {
  milestones: PageMilestone[];
  actions: string[];
  deleted: { kind: string; by: { kind: string } }[];
}

interface WebTask {
  category: string;
  milestone: Milestone | null;
  milestone_choices: { milestone: number; name: string; state: string }[];
  activity: {
    by: { kind: string; name?: string };
    change: { field: string; old: string; new: string } | null;
  }[];
}

interface Found {
  tasks: { id: string }[];
  milestones: Listed[];
  ideas: { number: number }[];
  total: number;
  milestones_total: number;
  ideas_total: number;
  entries_left_out: number;
  cursor: string | null;
}

async function ok(answer: Promise<Answer>): Promise<unknown> {
  const { status, text } = await answer;
  expect(status, text).toBeLessThan(300);
  return JSON.parse(text) as unknown;
}

async function refused(answer: Promise<Answer>): Promise<[number, string, string]> {
  const { status, json } = await answer;
  const { error } = json() as { error: { code: string; message: string } };
  return [status, error.code, error.message];
}

async function use<Data = Record<string, unknown>>(
  name: string,
  input: object = {},
  agent: Agent = claude,
): Promise<Data> {
  const result = await agent.use(name, input as Record<string, unknown>);
  const text = JSON.stringify(result.data);
  expect(result.ok, text).toBe(true);
  expect(text.length).toBeLessThanOrEqual(LIMIT);
  return result.data as unknown as Data;
}

/** The code and the message of a refused call. */
async function refusal(name: string, input: object): Promise<[string, string]> {
  const result = await claude.use(name, input as Record<string, unknown>);
  expect(result.ok, JSON.stringify(result.data)).toBe(false);
  return [result.data.error.code, result.data.error.message];
}

async function save(input: object, agent: Agent = claude): Promise<number> {
  return (await use<{ milestone: number }>('save_milestone', input, agent)).milestone;
}

const create = async (name: string, more: object = {}): Promise<number> =>
  save({ project: 'HARB', name, horizon: 'now', ...more });

const page = async (key = 'HARB'): Promise<Page> =>
  (await ok(owner.get(`/api/projects/${key}`))) as Page;

async function onPage(number: number, key = 'HARB'): Promise<PageMilestone | undefined> {
  return (await page(key)).milestones.find((entry) => entry.milestone === number);
}

const task = async (id: string): Promise<WebTask> =>
  (await ok(owner.get(`/api/tasks/${id}`))) as WebTask;

/** All entries of `list_projects`, each answer below the limit. */
async function listed(): Promise<Listed[]> {
  const all: Listed[] = [];
  let cursor: string | null = null;
  do {
    const data: { milestones: Listed[]; cursor: string | null } = await use(
      'list_projects',
      cursor === null ? {} : { cursor },
    );
    all.push(...data.milestones);
    cursor = data.cursor;
  } while (cursor !== null);
  return all;
}

const find = async (input: object): Promise<Found> => use<Found>('find', input);

async function search(query: string): Promise<Found> {
  const params = new URLSearchParams({ query });
  return (await ok(owner.get(`/api/find?${params.toString()}`))) as Found;
}

const milestoneChanges = async (id: string): Promise<[string, string, string][]> =>
  (await task(id)).activity
    .filter((entry) => entry.change?.field === 'milestone')
    .map(({ by, change }) => [by.kind, change?.old ?? '', change?.new ?? ''])
    .reverse() as [string, string, string][];

const taskMilestone = async (id: string): Promise<Milestone | null> =>
  (await use<{ task: { milestone: Milestone | null } }>('get_task', { task: id })).task.milestone;

const assign = async (id: string, milestone: number | null): Promise<ToolResult> =>
  claude.use('update_task', { task: id, changes: { milestone } });

const logged = (): Record<string, unknown>[] =>
  docket.log
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line) as Record<string, unknown>);

describe('a database of version 18', () => {
  beforeEach(async () => {
    // The database has keys already.
    await open({ database: 'version-18.sql' }, ['Upgrade one', 'Upgrade two']);
  });

  it('keeps each row, and gives each task no milestone', async () => {
    const before = new Database(':memory:');
    before.pragma('foreign_keys = OFF');
    before.exec(readFileSync(join(import.meta.dirname, '../fixtures/version-18.sql'), 'utf8'));
    const after = new Database(join(docket.data, 'docket.db'), { readonly: true });
    const tables = before
      .prepare<[], string>(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
         AND name NOT LIKE '%search%' AND name NOT IN ('settings', 'sessions', 'login_failures', 'keys')`,
      )
      .pluck()
      .all();
    expect(tables.length).toBeGreaterThan(20);
    for (const table of tables) {
      const columns = before
        .prepare<[string], string>('SELECT name FROM pragma_table_info(?)')
        .pluck()
        .all(table)
        // The one order of version 28 replaces these (SPEC.md, R-087).
        .filter((column) => !['projects.position', 'tasks.returned'].includes(`${table}.${column}`))
        .map((column) => `"${column}"`)
        .join(', ');
      const rows = `SELECT ${columns} FROM ${table} ORDER BY rowid`;
      expect(after.prepare(rows).all(), table).toEqual(before.prepare(rows).all());
    }
    expect(after.pragma('foreign_key_check')).toEqual([]);
    expect(after.pragma('integrity_check')).toEqual([{ integrity_check: 'ok' }]);
    before.close();
    after.close();
    expect(await listed()).toEqual([]);
    expect((await task('HARB-1')).milestone).toBeNull();
    const number = await create('Pier');
    expect((await assign('HARB-1', number)).ok).toBe(true);
    expect(await taskMilestone('HARB-1')).toMatchObject({ milestone: number, name: 'Pier' });
  });
});

describe('milestones', () => {
  beforeEach(async () => {
    await open();
    await owner.project('Harbor', 'HARB');
    await owner.project('Anchor', 'ANCH');
  });

  describe('AC-038: progress', () => {
    it('counts the Completed tasks out of all that are not Cancelled', async () => {
      const number = await create('Pier');
      const empty = await create('Empty');
      const ids: string[] = [];
      for (const title of ['One', 'Two', 'Three', 'Four']) {
        const id = await owner.task('HARB', title);
        expect((await assign(id, number)).ok).toBe(true);
        ids.push(id);
      }
      const [completed = '', cancelled = '', done = ''] = ids;
      await ok(owner.post(`/api/tasks/${completed}/state`, { to: 'done' }));
      await ok(owner.post(`/api/tasks/${cancelled}/cancel`, {}));
      const { claim_id: claim } = await use<{ claim_id: string }>('start_task', { task: done });
      await submit(claude, claim);
      await approve(codex, done);
      expect((await finish(claude, claim)).ok).toBe(true);
      expect((await task(done)).category).toBe('done');
      const progress = { completed: 1, total: 3 };
      expect((await onPage(number))?.progress).toEqual(progress);
      expect((await onPage(empty))?.progress).toEqual({ completed: 0, total: 0 });
      expect((await listed()).map((entry) => [entry.name, entry.progress])).toEqual([
        ['Pier', progress],
        ['Empty', { completed: 0, total: 0 }],
      ]);
      expect((await find({ query: 'pier' })).milestones[0]?.progress).toEqual(progress);
      expect((await search('pier')).milestones[0]?.progress).toEqual(progress);
    });

    it('refuses a milestone without a target date and a horizon', async () => {
      const [mcp] = await refusal('save_milestone', { project: 'HARB', name: 'Pier' });
      expect(mcp).toBe('invalid_input');
      const [status, error] = await refused(
        owner.post('/api/projects/HARB/milestones', { name: 'Pier' }),
      );
      expect([status, error]).toEqual([400, 'invalid_input']);
      expect(await listed()).toEqual([]);
    });
  });

  describe('create and edit', () => {
    it('over MCP and HTTP, with the answer, the list and the page', async () => {
      const number = await save({
        project: 'HARB',
        name: 'Pier',
        description: 'Lamps and ropes.',
        target: '2027-03-31',
      });
      const { milestone: second } = (await ok(
        owner.post('/api/projects/HARB/milestones', { name: 'Quay', horizon: 'later' }),
      )) as { milestone: number };
      expect(second).toBeGreaterThan(number);
      expect(await onPage(number)).toMatchObject({
        name: 'Pier',
        description: 'Lamps and ropes.',
        state: 'open',
        target: '2027-03-31',
        horizon: null,
        created_by: { kind: 'agent', name: 'Antigravity' },
        actions: ['delete'],
      });
      expect(await onPage(second)).toMatchObject({
        name: 'Quay',
        description: '',
        target: null,
        horizon: 'later',
        created_by: OWNER,
      });
      expect((await listed())[0]).toEqual({
        project: 'HARB',
        milestone: number,
        name: 'Pier',
        description: 'Lamps and ropes.',
        state: 'open',
        target: '2027-03-31',
        horizon: null,
        progress: { completed: 0, total: 0 },
        created_by: { kind: 'agent', name: 'Antigravity' },
      });
      await use('save_milestone', { milestone: number, state: 'reached', description: null });
      await ok(
        owner.send('PATCH', `/api/projects/HARB/milestones/${second}`, {
          name: 'Old quay',
          description: 'Stones.',
        }),
      );
      expect(await onPage(number)).toMatchObject({ state: 'reached', description: '' });
      expect(await onPage(second)).toMatchObject({ name: 'Old quay', description: 'Stones.' });
      await use('save_milestone', { milestone: number, state: 'open' });
      expect((await onPage(number))?.state).toBe('open');
    });

    it('gives a long description over the cursors, once', async () => {
      const description = `Start ${'pier '.repeat(5_900)}end`;
      await use('save_milestone', { project: 'HARB', name: 'Pier', horizon: 'now', description });
      const texts = (await listed()).map((entry) => entry.description ?? '');
      expect(texts.length).toBeGreaterThan(1);
      expect(texts.join('')).toBe(description);
    });

    it('lists open ones first, by target date, then Now, Next and Later', async () => {
      const later = await create('Later', { horizon: 'later' });
      const reached = await create('Reached', { horizon: 'now', state: 'reached' });
      const next = await create('Next', { horizon: 'next' });
      const second = await save({ project: 'HARB', name: 'April', target: '2027-04-01' });
      const now = await create('Now');
      const first = await save({ project: 'HARB', name: 'March', target: '2027-03-01' });
      const order = [first, second, now, next, later, reached];
      expect((await listed()).map(({ milestone }) => milestone)).toEqual(order);
      expect((await page()).milestones.map(({ milestone }) => milestone)).toEqual(order);
    });

    it('takes a target date or a horizon, and the other one replaces the first', async () => {
      const number = await save({ project: 'HARB', name: 'Pier', target: '2027-03-31' });
      const at = async (): Promise<[string | null, string | null]> => {
        const found = await onPage(number);
        return [found?.target ?? null, found?.horizon ?? null];
      };
      await use('save_milestone', { milestone: number, horizon: 'next' });
      expect(await at()).toEqual([null, 'next']);
      await use('save_milestone', { milestone: number, target: '2027-05-01' });
      expect(await at()).toEqual(['2027-05-01', null]);
      await use('save_milestone', { milestone: number, target: null, horizon: 'later' });
      expect(await at()).toEqual([null, 'later']);
      await use('save_milestone', { milestone: number, horizon: null, target: '2027-06-01' });
      expect(await at()).toEqual(['2027-06-01', null]);
      const path = `/api/projects/HARB/milestones/${number}`;
      // A form sends an empty text for a field without a value.
      await ok(owner.send('PATCH', path, { horizon: 'now', target: '' }));
      expect(await at()).toEqual([null, 'now']);
      await ok(owner.send('PATCH', path, { horizon: '', target: '2027-07-01' }));
      expect(await at()).toEqual(['2027-07-01', null]);
    });

    it('refuses what is not complete or not allowed, and changes nothing', async () => {
      const number = await save({ project: 'HARB', name: 'Pier', target: '2027-03-31' });
      const before = await onPage(number);
      const base = { project: 'HARB', name: 'Other' };
      const tries: [object, string][] = [
        [{ name: 'No project', horizon: 'now' }, 'project'],
        [{ project: 'HARB', horizon: 'now' }, 'name'],
        [base, 'target'],
        [{ ...base, target: null }, 'target'],
        [{ ...base, horizon: null }, 'target'],
        [{ ...base, target: '2027-01-31', horizon: 'now' }, 'horizon'],
        [{ ...base, horizon: 'soon' }, 'horizon'],
        [{ ...base, target: '31.1.2027' }, 'target'],
        [{ ...base, horizon: 'now', state: 'done' }, 'state'],
        [{ ...base, horizon: 'now', name: ' ' }, 'name'],
        [{ ...base, horizon: 'now', name: 'Two\nlines' }, 'name'],
        [{ ...base, horizon: 'now', name: 'n'.repeat(101) }, 'name'],
        [{ ...base, horizon: 'now', description: 'd'.repeat(30_001) }, 'description'],
        [{ milestone: number }, 'milestone'],
        [{ milestone: number, project: 'ANCH' }, 'project'],
        [{ milestone: number, project: 'HARB', name: 'N' }, 'project'],
        [{ milestone: number, name: null }, 'name'],
        [{ milestone: number, state: null }, 'state'],
        [{ milestone: number, target: null }, 'target'],
        [{ milestone: number, horizon: null }, 'horizon'],
        [{ milestone: number, target: null, horizon: null }, 'target'],
        [{ milestone: number, target: '2027-01-31', horizon: 'now' }, 'horizon'],
      ];
      for (const [input, field] of tries) {
        const [error, message] = await refusal('save_milestone', input);
        expect([error, message.includes(field)], `${JSON.stringify(input)} ${message}`).toEqual([
          'invalid_input',
          true,
        ]);
      }
      expect((await refusal('save_milestone', { milestone: 99, name: 'N' }))[0]).toBe('not_found');
      const unknown = { project: 'NONE', name: 'N', horizon: 'now' };
      expect((await refusal('save_milestone', unknown))[0]).toBe('not_found');
      const path = '/api/projects/HARB/milestones';
      expect((await refused(owner.send('PATCH', `${path}/99`, { name: 'N' })))[0]).toBe(404);
      const other = `/api/projects/ANCH/milestones/${number}`;
      expect((await refused(owner.send('PATCH', other, { name: 'N' })))[0]).toBe(404);
      expect((await refused(owner.send('DELETE', other)))[0]).toBe(404);
      for (const body of [{ target: '' }, { horizon: '' }, {}, { project: 'ANCH' }]) {
        expect((await refused(owner.send('PATCH', `${path}/${number}`, body)))[0]).toBe(400);
      }
      expect(await onPage(number)).toEqual(before);
      expect(await listed()).toHaveLength(1);
    });

    it('works in an archived project, as the other tools do', async () => {
      const number = await create('Pier');
      await use('save_project', { project: 'HARB', archived: true });
      await use('save_milestone', { milestone: number, name: 'New pier' });
      const second = await create('Quay');
      expect((await page()).milestones.map(({ milestone }) => milestone)).toEqual([number, second]);
    });

    it('runs once with a request_id', async () => {
      const input = { project: 'HARB', name: 'Pier', horizon: 'now', request_id: 'm1' };
      const first = await use('save_milestone', input);
      expect(await use('save_milestone', input)).toEqual(first);
      expect(Object.keys(first).sort()).toEqual(['milestone', 'next']);
      expect((await refusal('save_milestone', { ...input, name: 'Quay' }))[0]).toBe(
        'request_id_reused',
      );
      expect(await listed()).toHaveLength(1);
      const edit = { milestone: 1, name: 'Quay', request_id: 'm2' };
      await use('save_milestone', edit);
      await use('save_milestone', { milestone: 1, name: 'Mole' });
      await use('save_milestone', edit);
      expect((await onPage(1))?.name).toBe('Mole');
    });

    it('keeps one of a target date and a horizon with two calls at the same moment', async () => {
      const numbers = await Promise.all(['One', 'Two'].map((name) => create(name)));
      expect(new Set(numbers).size).toBe(2);
      const [number = 0] = numbers;
      const results = await Promise.all([
        claude.use('save_milestone', { milestone: number, target: '2027-03-31' }),
        codex.use('save_milestone', { milestone: number, horizon: 'later' }),
      ]);
      expect(results.map(code)).toEqual(['ok', 'ok']);
      const found = await onPage(number);
      expect([found?.target, found?.horizon].filter((value) => value !== null)).toHaveLength(1);
    });

    it('keeps the actor after the key is renamed', async () => {
      const number = await create('Pier');
      await ok(owner.send('PATCH', `/api/keys/${claudeKey}`, { name: 'Gemini' }));
      const renamed = { kind: 'agent', name: 'Gemini' };
      expect((await onPage(number))?.created_by).toEqual(renamed);
      expect((await listed())[0]?.created_by).toEqual(renamed);
    });

    it('tells the log and the open pages, without the words', async () => {
      const live = await owner.live();
      const messages = (): number => live.text().match(/^data:/gm)?.length ?? 0;
      let before = messages();
      const number = await create('Marker pier', { description: 'Marker words' });
      await expect.poll(messages, { timeout: 2_000 }).toBeGreaterThan(before);
      before = messages();
      await use('save_milestone', { milestone: number, name: 'Marker quay' });
      await expect.poll(messages, { timeout: 2_000 }).toBeGreaterThan(before);
      const path = '/api/projects/HARB/milestones';
      const { milestone: second } = (await ok(
        owner.post(path, { name: 'Marker mole', horizon: 'now' }),
      )) as { milestone: number };
      await ok(owner.send('PATCH', `${path}/${second}`, { name: 'Marker stone' }));
      before = messages();
      await ok(owner.send('DELETE', `${path}/${second}`));
      await expect.poll(messages, { timeout: 2_000 }).toBeGreaterThan(before);
      const entry = (actor: string, action: string, milestone: number): object =>
        expect.objectContaining({
          actor,
          action,
          id: 'HARB',
          item: `milestone-${milestone}`,
          result: 'ok',
        }) as object;
      await expect
        .poll(() => logged().filter(({ action }) => String(action).includes('milestone')))
        .toEqual([
          entry('agent', 'save_milestone', number),
          entry('agent', 'save_milestone', number),
          entry('owner', 'create_milestone', second),
          entry('owner', 'update_milestone', second),
          entry('owner', 'delete_milestone', second),
        ]);
      expect(docket.log).not.toMatch(/marker/i);
      live.close();
    });
  });

  describe('AC-002: the milestone of a task', () => {
    it('is set and read back through MCP and the web API', async () => {
      const number = await create('Pier');
      const second = await save({ project: 'HARB', name: 'Quay', target: '2027-03-31' });
      const created = await use<{ tasks: { id: string }[] }>('create_tasks', {
        tasks: [{ project: 'HARB', title: 'One', milestone: number }],
      });
      const id = created.tasks[0]?.id ?? '';
      const shown = {
        milestone: number,
        name: 'Pier',
        state: 'open',
        target: null,
        horizon: 'now',
      };
      expect(await taskMilestone(id)).toEqual(shown);
      expect((await task(id)).milestone).toEqual(shown);
      expect((await task(id)).milestone_choices).toEqual([
        { milestone: second, name: 'Quay', state: 'open' },
        { milestone: number, name: 'Pier', state: 'open' },
      ]);
      expect((await assign(id, second)).ok).toBe(true);
      expect(await taskMilestone(id)).toMatchObject({ target: '2027-03-31', horizon: null });
      expect((await assign(id, null)).ok).toBe(true);
      expect(await taskMilestone(id)).toBeNull();
      // The forms send the numbers as texts, and an empty text for none.
      const { id: web } = (await ok(
        owner.post('/api/tasks', { project: 'HARB', title: 'Two', milestone: String(number) }),
      )) as { id: string };
      expect((await task(web)).milestone).toEqual(shown);
      await ok(owner.send('PATCH', `/api/tasks/${web}`, { changes: { milestone: '' } }));
      expect((await task(web)).milestone).toBeNull();
      await ok(
        owner.send('PATCH', `/api/tasks/${web}`, { changes: { milestone: String(second) } }),
      );
      expect((await task(web)).milestone?.milestone).toBe(second);
      const { id: none } = (await ok(
        owner.post('/api/tasks', { project: 'HARB', title: 'Three', milestone: '' }),
      )) as { id: string };
      expect((await task(none)).milestone).toBeNull();
    });

    it('takes only one of its own project, and creates all tasks or none', async () => {
      const other = await save({ project: 'ANCH', name: 'Chain', horizon: 'now' });
      const id = await owner.task('HARB', 'One');
      for (const [milestone, expected] of [
        [other, 'invalid_input'],
        [99, 'not_found'],
      ] as const) {
        const update = { task: id, changes: { milestone } };
        const [error, message] = await refusal('update_task', update);
        expect([error, message.includes('milestone')], message).toEqual([expected, true]);
        const tasks = [
          { project: 'HARB', title: 'First' },
          { project: 'HARB', title: 'Second', milestone },
        ];
        expect((await refusal('create_tasks', { tasks }))[0]).toBe(expected);
        const [status] = await refused(
          owner.send('PATCH', `/api/tasks/${id}`, { changes: { milestone: String(milestone) } }),
        );
        expect(status).toBe(expected === 'not_found' ? 404 : 400);
      }
      expect((await page()).milestones).toEqual([]);
      expect((await find({ query: 'first' })).total).toBe(0);
      expect((await task(id)).milestone).toBeNull();
      // A wrong type.
      expect((await refusal('update_task', { task: id, changes: { milestone: '1' } }))[0]).toBe(
        'invalid_input',
      );
    });

    it('takes tasks when it is reached, and a finished task can change it', async () => {
      const number = await create('Pier', { state: 'reached' });
      const id = await owner.task('HARB', 'One');
      expect((await assign(id, number)).ok).toBe(true);
      await ok(owner.post(`/api/tasks/${id}/state`, { to: 'done' }));
      expect((await assign(id, null)).ok).toBe(true);
      expect((await assign(id, number)).ok).toBe(true);
      expect((await task(id)).category).toBe('completed');
    });

    it('is in the history by number and current name', async () => {
      const number = await create('Pier');
      const second = await create('Quay');
      const id = await owner.task('HARB', 'One');
      await assign(id, number);
      await ok(owner.send('PATCH', `/api/tasks/${id}`, { changes: { milestone: String(second) } }));
      await use('save_milestone', { milestone: number, name: 'Mole' });
      expect(await milestoneChanges(id)).toEqual([
        ['agent', '', `#${number} Mole`],
        ['owner', `#${number} Mole`, `#${second} Quay`],
      ]);
      const by = (await task(id)).activity.find(({ change }) => change?.field === 'milestone')?.by;
      expect(by).toEqual(OWNER);
    });

    it('keeps the task and the claim in the log and the history', async () => {
      const number = await create('Pier');
      const other = await save({ project: 'ANCH', name: 'Chain', horizon: 'now' });
      const id = await owner.task('HARB', 'One');
      const { claim_id } = await use<{ claim_id: string }>('start_task', { task: id });
      for (const milestone of [other, 99]) {
        await refusal('update_task', { task: id, claim_id, changes: { milestone } });
      }
      await use('update_task', { task: id, claim_id, changes: { milestone: number } });
      const entry = (result: string): object =>
        expect.objectContaining({ action: 'update_task', id, claim: 1, result }) as object;
      await expect
        .poll(() => logged().filter(({ action }) => action === 'update_task'))
        .toEqual([entry('invalid_input'), entry('not_found'), entry('ok')]);
      const change = (await task(id)).activity.find((other) => other.change?.field === 'milestone');
      expect(change?.by).toEqual({ kind: 'agent', name: 'Antigravity', claim: 1 });
    });

    it('is in the answer that claims the task', async () => {
      const number = await create('Pier');
      const id = await owner.task('HARB', 'One');
      await assign(id, number);
      const next = await use<{ task: { milestone: Milestone }; claim_id: string }>('next_task');
      expect(next.task.milestone).toEqual({
        milestone: number,
        name: 'Pier',
        state: 'open',
        target: null,
        horizon: 'now',
      });
      await use('release_task', { claim_id: next.claim_id, note: 'n' });
      const started = await use<{ task: { milestone: Milestone } }>('start_task', { task: id });
      expect(started.task.milestone).toEqual(next.task.milestone);
    });
  });

  describe('AC-043: the search', () => {
    it('finds words of the name and the description, by their first letters', async () => {
      const number = await create('Přístavní světlo', { description: 'Žárovka na molu' });
      for (const query of ['pristavni', 'svet', 'zarov', 'MOLU pristav']) {
        const found = await find({ query });
        expect(
          found.milestones.map(({ milestone }) => milestone),
          query,
        ).toEqual([number]);
        expect(found.milestones_total, query).toBe(1);
        expect((await search(query)).milestones.map(({ name }) => name)).toEqual([
          'Přístavní světlo',
        ]);
      }
      expect((await find({ query: 'harbor' })).milestones).toEqual([]);
      const [found] = (await find({ query: 'molu' })).milestones;
      expect(found).toEqual({
        project: 'HARB',
        milestone: number,
        name: 'Přístavní světlo',
        state: 'open',
        target: null,
        horizon: 'now',
        progress: { completed: 0, total: 0 },
        created_by: { kind: 'agent', name: 'Antigravity' },
      });
      await use('save_milestone', { milestone: number, name: 'Lamp', description: 'Rope' });
      expect((await find({ query: 'molu' })).milestones).toEqual([]);
      expect((await find({ query: 'rope' })).milestones).toHaveLength(1);
    });

    it('gives tasks, then milestones, then items, and each kind on request', async () => {
      await owner.task('HARB', 'needle task');
      await create('needle milestone');
      await use('save_idea', { text: 'needle item' });
      const all = await find({ query: 'needle' });
      expect([all.total, all.milestones_total, all.ideas_total]).toEqual([1, 1, 1]);
      const kinds = async (input: object): Promise<number[]> => {
        const found = await find({ query: 'needle', ...input });
        return [found.tasks.length, found.milestones.length, found.ideas.length];
      };
      expect(await kinds({})).toEqual([1, 1, 1]);
      expect(await kinds({ kinds: ['milestone'] })).toEqual([0, 1, 0]);
      expect(await kinds({ kinds: ['idea'] })).toEqual([0, 0, 1]);
      expect(await kinds({ filter: { projects: ['HARB'] } })).toEqual([1, 0, 0]);
      const filtered = { filter: { projects: ['HARB'] }, kinds: ['milestone'] };
      expect((await refusal('find', { query: 'needle', ...filtered }))[0]).toBe('invalid_input');
      // One answer has at most `limit` entries, and each comes once.
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const found = await find({
          query: 'needle',
          limit: 1,
          ...(cursor === null ? {} : { cursor }),
        });
        seen.push(
          ...found.tasks.map(() => 'task'),
          ...found.milestones.map(() => 'milestone'),
          ...found.ideas.map(() => 'idea'),
        );
        cursor = found.cursor;
      } while (cursor !== null);
      expect(seen).toEqual(['task', 'milestone', 'idea']);
    });

    it('leaves out the milestones of an archived project', async () => {
      await create('needle');
      await use('save_project', { project: 'HARB', archived: true });
      expect((await find({ query: 'needle' })).milestones).toEqual([]);
      expect((await search('needle')).milestones).toEqual([]);
      await use('save_project', { project: 'HARB', archived: false });
      expect((await find({ query: 'needle' })).milestones).toHaveLength(1);
    });
  });

  it('many of them come exactly once over the cursors, each answer within the limit', async () => {
    const count = 300;
    const name = (index: number): string => `needle ${index} `.padEnd(90, 'x');
    for (let index = 0; index < count; index++) {
      await ok(owner.post('/api/projects/HARB/milestones', { name: name(index), horizon: 'next' }));
    }
    const all = await listed();
    expect(all).toHaveLength(count);
    expect(new Set(all.map(({ milestone }) => milestone)).size).toBe(count);
    const seen: number[] = [];
    let cursor: string | null = null;
    do {
      const found = await find({
        query: 'needle',
        limit: 200,
        ...(cursor === null ? {} : { cursor }),
      });
      expect(found.milestones_total).toBe(count);
      seen.push(...found.milestones.map(({ milestone }) => milestone));
      cursor = found.cursor;
    } while (cursor !== null);
    expect(seen).toEqual(all.map(({ milestone }) => milestone));
  });

  describe('AC-006: the owner deletes a milestone', () => {
    const MARKER = 'quokkalantern';

    it('removes it from each place, and leaves its tasks without one', async () => {
      const input = {
        project: 'HARB',
        name: `${MARKER} name`,
        description: `${MARKER} description`,
        horizon: 'now',
        request_id: 'm1',
      };
      const number = await save(input);
      const kept = await create('Kept');
      const id = await owner.task('HARB', 'One');
      const finished = await owner.task('HARB', 'Two');
      await assign(id, number);
      await assign(finished, number);
      await ok(owner.post(`/api/tasks/${finished}/state`, { to: 'done' }));
      expect((await refused(owner.send('DELETE', '/api/projects/HARB/milestones/99')))[0]).toBe(
        404,
      );
      await ok(owner.send('DELETE', `/api/projects/HARB/milestones/${number}`));

      expect((await task(id)).milestone).toBeNull();
      expect((await task(finished)).category).toBe('completed');
      expect(await taskMilestone(finished)).toBeNull();
      expect(await milestoneChanges(id)).toEqual([
        ['agent', '', `#${number}`],
        ['owner', `#${number}`, ''],
      ]);
      expect((await listed()).map(({ milestone }) => milestone)).toEqual([kept]);
      expect((await find({ query: MARKER })).milestones_total).toBe(0);
      expect((await search(MARKER)).milestones).toEqual([]);
      expect(await use('save_milestone', input)).toMatchObject({ milestone: number });
      expect(await listed()).toHaveLength(1);
      expect((await refusal('save_milestone', { milestone: number, name: 'N' }))[0]).toBe(
        'not_found',
      );
      const { deleted } = await page();
      expect(deleted).toMatchObject([{ kind: 'milestone', by: OWNER }]);
      expect(docket.storedBytes()).not.toContain(MARKER);
      expect(docket.log).not.toContain(MARKER);
      // The number is never used again.
      expect(await create('Next one')).toBeGreaterThan(kept);
    });

    it('is not possible for a tool, and a project with one is not empty', async () => {
      const number = await create('Pier');
      const names = (await claude.tools()).map((tool) => tool.name);
      expect(names.filter((name) => /delete|remove/.test(name))).toEqual([]);
      expect((await page()).actions).toEqual(['archive']);
      expect((await refused(owner.send('DELETE', '/api/projects/HARB', { key: 'HARB' })))[1]).toBe(
        'conflict',
      );
      await ok(owner.send('DELETE', `/api/projects/HARB/milestones/${number}`));
      expect((await page()).actions).toEqual(['archive', 'delete']);
      await ok(owner.send('DELETE', '/api/projects/HARB', { key: 'HARB' }));
    });
  });
});
