import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { Agent, Docket, type Owner } from '../support/docket.ts';

let docket: Docket;
let owner: Owner;
let agent: Agent;
let id: string;

beforeAll(async () => {
  docket = await Docket.start();
  owner = await docket.login();
  agent = await Agent.connect(docket, (await owner.key('Claude')).key);
  await owner.project('Harbor', 'HARB');
  id = await owner.task('HARB', 'A task');
});

afterAll(async () => {
  await docket.stop();
});

const valid: Record<string, Record<string, unknown>> = {
  next_task: { project: 'HARB', label: 'l', view: 1 },
  find: {
    query: 'q',
    kinds: ['task', 'milestone'],
    filter: { milestones: [1, 'none'], created_by: [{ kind: 'agent' }] },
    view: 1,
    limit: 1,
    cursor: 'c',
  },
  get_task: { task: 'HARB-1', cursor: 'c' },
  create_tasks: {
    tasks: [{ project: 'HARB', title: 'T', description: 'D', milestone: 1, idea: 1 }],
    request_id: 'q',
  },
  annotate_idea: {
    idea: 1,
    tags: ['t'],
    note: 'n',
    tasks: ['HARB-1'],
    projects: ['HARB'],
    ideas: [2],
    request_id: 'q',
  },
  start_task: { task: 'HARB-1', take_over: true },
  move_task: { task: 'HARB-1', to: 'backlog', position: 1, reason: 'r', request_id: 'q' },
  log_progress: { claim_id: 'c', note: 'n', tick: [1], request_id: 'q' },
  release_task: { claim_id: 'c', note: 'n', request_id: 'q' },
  submit_for_review: {
    claim_id: 'c',
    pull_requests: ['https://github.com/octo/harbor/pull/1'],
    revision: 'r',
    note: 'n',
    request_id: 'q',
  },
  record_review: {
    task: 'HARB-1',
    submission: 1,
    reviewer: 'r',
    outcome: 'approve',
    findings: [],
    request_id: 'q',
  },
  finish_task: {
    claim_id: 'c',
    summary: 's',
    how_to_check: 'h',
    not_tested: 'n',
    ui_change: false,
    request_id: 'q',
  },
  ask_owner: { claim_id: 'c', question: 'q', options: ['o'], request_id: 'q' },
  cancel_task: { task: 'HARB-1', reason: 'r', claim_id: 'c', request_id: 'q' },
  comment: { task: 'HARB-1', text: 't', claim_id: 'c', request_id: 'q' },
  prepare_upload: { task: 'HARB-1', idea: 1, name: 'a.png', size: 1, claim_id: 'c' },
  get_file: { file: 1 },
  report_time: { from: '2027-01-04', to: '2027-01-10', project: 'HARB', cursor: 'c' },
  list_projects: { workspace: 1, cursor: 'c' },
  save_project: {
    project: 'HARB',
    workspace: 1,
    name: 'N',
    key: 'HARB',
    repository: 'https://github.com/octo/harbor',
    description: 'D',
    position: 1,
    archived: false,
    request_id: 'q',
  },
  save_workspace: { workspace: 1, name: 'N', position: 1, archived: false, request_id: 'q' },
  save_status: {
    project: 'HARB',
    status: 1,
    category: 'review',
    name: 'N',
    position: 1,
    request_id: 'q',
  },
  save_view: {
    view: 1,
    name: 'N',
    scope: 'all',
    filter: { milestones: [1, 'none'], created_by: [{ kind: 'agent' }] },
    group: 'milestone',
    sort: { by: 'due' },
    layout: 'list',
    request_id: 'q',
  },
  update_task: {
    task: 'HARB-1',
    changes: { priority: 'low', milestone: 1, ideas: [1] },
    version: 1,
    claim_id: 'c',
    request_id: 'q',
  },
  get_idea: { idea: 1, cursor: 'c' },
  save_milestone: {
    milestone: 1,
    project: 'HARB',
    name: 'N',
    description: 'D',
    state: 'reached',
    target: '2027-01-31',
    horizon: 'now',
    request_id: 'q',
  },
  save_idea: {
    idea: 1,
    version: 1,
    text: 't',
    links: [{ url: 'https://example.com/' }],
    archived: false,
    request_id: 'q',
  },
};
const required: Record<string, string[]> = {
  next_task: [],
  find: [],
  get_task: ['task'],
  create_tasks: ['tasks'],
  start_task: ['task'],
  move_task: ['task', 'to'],
  log_progress: ['claim_id'],
  release_task: ['claim_id', 'note'],
  submit_for_review: ['claim_id'],
  record_review: ['task', 'submission', 'reviewer', 'outcome'],
  finish_task: ['claim_id', 'summary', 'how_to_check', 'ui_change'],
  ask_owner: ['claim_id', 'question'],
  cancel_task: ['task', 'reason'],
  comment: ['task', 'text'],
  prepare_upload: ['name', 'size'],
  get_file: ['file'],
  report_time: ['from', 'to'],
  update_task: ['task', 'changes'],
  list_projects: [],
  save_project: [],
  save_workspace: [],
  save_status: ['project'],
  save_view: [],
  get_idea: ['idea'],
  annotate_idea: ['idea'],
  save_idea: [],
  save_milestone: [],
};

interface Schema {
  properties?: Record<string, Schema>;
  items?: Schema;
  anyOf?: Schema[];
  oneOf?: Schema[];
}

/** The path of each field that a tool takes, at each depth and in each form of a field. */
function fieldsOf(schema: Schema, path: string[] = []): string[][] {
  const own = Object.entries(schema.properties ?? {}).flatMap(([name, field]) => [
    [...path, name],
    ...fieldsOf(field, [...path, name]),
  ]);
  const inList = schema.items === undefined ? [] : fieldsOf(schema.items, [...path, '0']);
  const forms = [...(schema.anyOf ?? []), ...(schema.oneOf ?? [])];
  const all = [...own, ...inList, ...forms.flatMap((form) => fieldsOf(form, path))];
  return [...new Map(all.map((field) => [field.join('.'), field])).values()];
}

/** The input with another value at the path. */
function replaced(input: unknown, [first, ...rest]: string[], value: unknown): unknown {
  if (first === undefined) {
    return value;
  }
  if (first === '0') {
    return [replaced(Array.isArray(input) ? input[0] : undefined, rest, value)];
  }
  const isObject = typeof input === 'object' && input !== null && !Array.isArray(input);
  const fields = isObject ? (input as Record<string, unknown>) : {};
  return { ...fields, [first]: replaced(fields[first], rest, value) };
}

/** Whether a problem is about the field. A field with several forms names what is inside it. */
function isAbout(problem: string, path: string[]): boolean {
  return path.some((_, index) => {
    const outer = `${path.slice(0, index + 1).join('.')}: `;
    const inner = path.slice(index + 1).join('.');
    return (
      problem.startsWith(outer) &&
      (inner === '' ||
        problem
          .slice(outer.length)
          .split(/[^\w.]+/)
          .includes(inner))
    );
  });
}

/** All that is stored. */
function stored(): string {
  const db = new Database(join(docket.data, 'docket.db'), { readonly: true });
  const names = db
    .prepare<[], string>("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name")
    .pluck()
    .all();
  const rows = names.map((name) => db.prepare(`SELECT * FROM "${name}"`).all());
  db.close();
  return JSON.stringify(rows);
}

describe('AC-009: the tools of this version', () => {
  it('has fields at each depth and in each form', async () => {
    const paths = (await agent.tools()).flatMap(({ name, inputSchema }) =>
      fieldsOf(inputSchema as Schema).map((path) => [name, ...path].join('.')),
    );
    expect(paths).toEqual(
      expect.arrayContaining([
        'create_tasks.tasks.0.checklist.0.text',
        'find.filter.due.from',
        'find.filter.created_by.0.name',
        'save_view.sort.by',
        'save_view.scope.workspaces',
        'save_view.filter.completed.to',
        'update_task.changes.links.0.url',
      ]),
    );
  });

  it('lists exactly these tools', async () => {
    const tools = await agent.tools();
    expect(tools.map((tool) => tool.name).sort()).toEqual(Object.keys(valid).sort());
    for (const tool of tools) {
      expect(tool.inputSchema).toMatchObject({ type: 'object', additionalProperties: false });
      const schema = tool.inputSchema as { required?: string[]; properties?: object };
      expect([...(schema.required ?? [])].sort()).toEqual([...(required[tool.name] ?? [])].sort());
      expect(Object.keys(schema.properties ?? {}).sort()).toEqual(
        Object.keys(valid[tool.name] ?? {}).sort(),
      );
    }
  });

  it.each(Object.keys(valid))('%s names an unknown, a missing and a wrong field', async (name) => {
    const input = valid[name] ?? {};
    const unknown = await agent.use(name, { ...input, surprise: 1 });
    expect(unknown.data.error).toMatchObject({ code: 'invalid_input' });
    expect(unknown.data.error.message).toContain('surprise');
    for (const field of required[name] ?? []) {
      const missing = Object.fromEntries(Object.entries(input).filter(([key]) => key !== field));
      const absent = await agent.use(name, missing);
      expect(absent.data.error).toMatchObject({ code: 'invalid_input' });
      expect(absent.data.error.message).toContain(field);
      const wrong = await agent.use(name, { ...input, [field]: { not: 'this' } });
      expect(wrong.data.error).toMatchObject({ code: 'invalid_input' });
      expect(wrong.data.error.message).toContain(field);
    }
    const task = (await owner.get(`/api/tasks/${id}`)).json();
    expect(task).toMatchObject({ category: 'ready' });
  });

  it.each(Object.keys(valid))(
    '%s names each field of a wrong type and saves nothing',
    async (name) => {
      const tool = (await agent.tools()).find((one) => one.name === name);
      const before = stored();
      expect(before).toContain('A task');
      const problemsOf = async (input: unknown): Promise<string[]> => {
        const { data } = await agent.use(name, input as Record<string, unknown>);
        expect(data.error).toMatchObject({ code: 'invalid_input' });
        return data.error.message.split('; ');
      };
      // Some fields cannot come together. This is no problem of their type.
      const known = await problemsOf({ ...valid[name], surprise: 1 });
      for (const path of fieldsOf(tool?.inputSchema as Schema)) {
        const problems = await problemsOf(replaced(valid[name], path, { not: 'this' }));
        const own = problems.filter((one) => isAbout(one, path) && !known.includes(one));
        expect(own, `${path.join('.')}: ${problems.join('; ')}`).not.toEqual([]);
      }
      expect(stored()).toBe(before);
    },
  );

  it.each(Object.keys(valid))('%s keeps the refusal of a huge input short', async (name) => {
    const input = valid[name] ?? {};
    for (const huge of [
      { ['x'.repeat(21_000)]: 1 },
      { ['\u0001'.repeat(21_000)]: 1 },
      Object.fromEntries(Array.from({ length: 5_000 }, (_, index) => [`surprise${index}`, 1])),
      // A list of a tool gives one problem for each entry.
      { tasks: Array.from({ length: 5_000 }, () => ({ surprise: 1 })) },
    ]) {
      const { data } = await agent.use(name, { ...input, ...huge });
      expect(data.error).toMatchObject({ code: 'invalid_input' });
      expect(JSON.stringify(data).length).toBeLessThanOrEqual(20_000);
    }
  });

  it('counts the problems that it does not name', async () => {
    const tasks = Array.from({ length: 30 }, () => ({ project: 'HARB', title: 1 }));
    const { data } = await agent.use('create_tasks', { tasks });
    expect(data.error.message).toContain('tasks.0.title');
    expect(data.error.message).toMatch(/and 20 more$/);
  });

  it('gives a code, a message and a next step with each error', async () => {
    const error = (await agent.use('get_task', { task: 'HARB-999' })).data.error;
    expect(error.code).toBe('not_found');
    expect(error.message).toContain('HARB-999');
    expect(error.next).toMatch(/\w/);
  });

  it('explains the flow in the server instructions', () => {
    for (const word of ['next_task', 'submit_for_review', 'record_review', 'finish_task']) {
      expect(agent.instructions).toContain(word);
    }
    expect(agent.instructions).toMatch(/another agent/i);
    expect(agent.instructions).toMatch(/merge/i);
    expect(agent.instructions).toContain('no access to Docket');
    for (const word of ['start_task', 'log_progress', 'release_task', 'move_task', 'two hours']) {
      expect(agent.instructions).toContain(word);
    }
    for (const word of ['update_task', 'checklist', 'blocked_by', 'cursor', 'request_id']) {
      expect(agent.instructions).toContain(word);
    }
    for (const word of ['comment', 'prepare_upload', 'get_file', 'untrusted', 'reopening']) {
      expect(agent.instructions).toContain(word);
    }
    for (const word of ['ask_owner', 'cancel_task', 'owner_reply', 'Three']) {
      expect(agent.instructions).toContain(word);
    }
  });
});
