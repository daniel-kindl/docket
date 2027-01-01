// The build check of the skills (SPEC.md, R-065 and R-066), with a wrong example of each kind.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { Agent, Docket } from '../support/docket.ts';

const ROOT = join(import.meta.dirname, '../..');
const SKILL = 'skills/docket-work/SKILL.md';
const version = (
  JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string }
).version;

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'docket-skills-'));
  for (const name of ['package.json', 'compose.yaml', 'skills']) {
    cpSync(join(ROOT, name), join(folder, name), { recursive: true });
  }
});

afterEach(() => {
  rmSync(folder, { recursive: true });
});

function check(): { status: number | null; stderr: string } {
  return spawnSync(process.execPath, [join(ROOT, 'scripts/skills.ts'), folder], {
    encoding: 'utf8',
  });
}

function edit(file: string, change: (text: string) => string): void {
  const path = join(folder, file);
  const old = readFileSync(path, 'utf8');
  const text = change(old);
  expect(text).not.toBe(old);
  writeFileSync(path, text);
}

it('accepts the skills of this repository', () => {
  expect(check()).toMatchObject({ status: 0, stderr: '' });
});

it.each([
  ['another version', (text: string) => text.replaceAll(version, '9.9.9'), '9.9.9'],
  ['an unknown tool', (text: string) => `${text}\nCall \`sail_ship\`.\n`, 'sail_ship'],
  ['an unknown input field', (text: string) => `${text}\nSend \`harbor\`.\n`, 'harbor'],
  ['an unknown error code', (text: string) => `${text}\nOn \`ship_lost\`, stop.\n`, 'ship_lost'],
  [
    'a missing error code of a tool that it uses',
    (text: string) => text.replaceAll('`claim_ended`', 'the end of the claim'),
    'claim_ended',
  ],
  [
    'the code of a tool that it did not use before',
    (text: string) => `${text}\nCall \`create_tasks\`.\n`,
    'cycle',
  ],
  [
    'a missing C-010',
    (text: string) => text.replace(/A task in Ready is the OK to do that work/, 'Work'),
    'C-010',
  ],
  ['another name', (text: string) => text.replace('name: docket-work', 'name: work'), 'name'],
  ['no description', (text: string) => text.replace(/^description: .*$/m, ''), 'description'],
])('AC-065, AC-066: the build fails for a skill with %s', (_, change, problem) => {
  edit(SKILL, change);
  const { status, stderr } = check();
  expect(status).toBe(1);
  expect(stderr).toContain('docket-work');
  expect(stderr).toContain(problem);
});

const IDEAS = 'skills/docket-ideas/SKILL.md';

it.each([
  ['another version', (text: string) => text.replaceAll(version, '9.9.9'), '9.9.9'],
  ['an unknown tool', (text: string) => `${text}\nCall \`sail_ship\`.\n`, 'sail_ship'],
  ['an unknown input field', (text: string) => `${text}\nSend \`harbor\`.\n`, 'harbor'],
  [
    'an unknown input field in an example',
    (text: string) => text.replaceAll('"kinds":', '"harbor":'),
    'harbor',
  ],
  [
    'the field ideaKinds in an example',
    (text: string) => text.replaceAll('"kinds":', '"ideaKinds":'),
    'ideaKinds',
  ],
  [
    'the field kinds2 in an example',
    (text: string) => text.replaceAll('"kinds":', '"kinds2":'),
    'kinds2',
  ],
  [
    'the field Kinds in an example',
    (text: string) => text.replaceAll('"kinds":', '"Kinds":'),
    'Kinds',
  ],
  [
    'the field item-kinds in an example',
    (text: string) => text.replaceAll('"kinds":', '"item-kinds":'),
    'item-kinds',
  ],
  [
    'the field ideaKinds in the text',
    (text: string) => `${text}\nSend \`ideaKinds\`.\n`,
    'ideaKinds',
  ],
  ['the field kinds2 in the text', (text: string) => `${text}\nSend \`kinds2\`.\n`, 'kinds2'],
  [
    'an unknown field in an example with spaces around it',
    (text: string) => text.replaceAll('`"kinds": ["idea"]`', '` "harbor": ["idea"] `'),
    'harbor',
  ],
  ['a name with spaces around it', (text: string) => `${text}\nSend \` harbor \`.\n`, 'harbor'],
  [
    'a field with a space in an example',
    (text: string) => text.replaceAll('"kinds":', '"item kinds":'),
    'item kinds',
  ],
  [
    'a value with a space in an example',
    (text: string) => text.replaceAll('["idea"]', '["archived idea"]'),
    'archived idea',
  ],
  [
    'an error code as a field',
    (text: string) => text.replaceAll('"kinds":', '"invalid_input":'),
    '"invalid_input"',
  ],
  [
    'the field of another tool in an example',
    (text: string) => text.replaceAll('"kinds":', '"tags":'),
    '"tags"',
  ],
  [
    'a field as a value in an example',
    (text: string) => text.replaceAll('["idea"]', '["tags"]'),
    '["tags"]',
  ],
  [
    'a value that is no list in an example',
    (text: string) => text.replaceAll('["idea"]', '"idea"'),
    '"kinds": "idea"',
  ],
  ['an example that is no JSON', (text: string) => text.replaceAll('["idea"]', '[idea]'), '[idea]'],
  [
    'a field as an error code',
    (text: string) => text.replaceAll('| `cycle` ', '| `tags` '),
    'tags in the table',
  ],
  [
    'a longer version',
    (text: string) => text.replace(`version: ${version}`, `version: ${version}-beta`),
    'version',
  ],
  [
    'the name item-kinds in the text',
    (text: string) => `${text}\nSend \`item-kinds\`.\n`,
    'item-kinds',
  ],
  ['the name _kinds in the text', (text: string) => `${text}\nSend \`_kinds\`.\n`, '_kinds'],
  [
    'the name ship-lost in the text',
    (text: string) => `${text}\nSend \`ship-lost\`.\n`,
    'ship-lost',
  ],
  [
    'an unknown value in an example',
    (text: string) => text.replaceAll('["idea"]', '["vessel"]'),
    'vessel',
  ],
  ['an unknown error code', (text: string) => `${text}\nOn \`ship_lost\`, stop.\n`, 'ship_lost'],
  [
    'a missing error code of a tool that it uses',
    (text: string) => text.replaceAll('`version_conflict`', 'a conflict'),
    'version_conflict',
  ],
  [
    'the code of a tool that it did not use before',
    (text: string) => `${text}\nCall \`start_task\`.\n`,
    'not_startable',
  ],
  [
    'a missing C-010',
    (text: string) => text.replace(/A task in Ready is the OK to do that work/, 'Work'),
    'C-010',
  ],
  ['another name', (text: string) => text.replace('name: docket-ideas', 'name: ideas'), 'name'],
  ['no description', (text: string) => text.replace(/^description: .*$/m, ''), 'description'],
])('AC-065, AC-066: the build fails for docket-ideas with %s', (_, change, problem) => {
  edit(IDEAS, change);
  const { status, stderr } = check();
  expect(status).toBe(1);
  expect(stderr).toContain('docket-ideas');
  expect(stderr).toContain(problem);
});

const PLAN = 'skills/docket-plan/SKILL.md';

it.each([
  ['another version', (text: string) => text.replaceAll(version, '9.9.9'), '9.9.9'],
  ['an unknown tool', (text: string) => `${text}\nCall \`sail_ship\`.\n`, 'sail_ship'],
  ['an unknown input field', (text: string) => `${text}\nSend \`harbor\`.\n`, 'harbor'],
  [
    'an unknown input field in an example',
    (text: string) => text.replaceAll('"filter":', '"harbor":'),
    'harbor',
  ],
  [
    'the field of another tool in an example',
    (text: string) => text.replaceAll('"filter":', '"tags":'),
    '"tags"',
  ],
  [
    'an unknown value in an example',
    (text: string) => text.replaceAll('"later"', '"someday"'),
    'someday',
  ],
  ['an example that is no JSON', (text: string) => text.replaceAll('["HARB"]', '[HARB]'), '[HARB]'],
  ['an unknown error code', (text: string) => `${text}\nOn \`ship_lost\`, stop.\n`, 'ship_lost'],
  [
    'a field as an error code',
    (text: string) => text.replaceAll('| `cycle` ', '| `tasks` '),
    'tasks in the table',
  ],
  [
    'a missing error code of a tool that it uses',
    (text: string) => text.replaceAll('`cycle`', 'a circle'),
    'cycle',
  ],
  [
    'the code of a tool that it did not use before',
    (text: string) => `${text}\nCall \`start_task\`.\n`,
    'not_startable',
  ],
  [
    'a missing C-010',
    (text: string) => text.replace(/A task in Ready is the OK to do that work/, 'Work'),
    'C-010',
  ],
  ['another name', (text: string) => text.replace('name: docket-plan', 'name: plan'), 'name'],
  ['no description', (text: string) => text.replace(/^description: .*$/m, ''), 'description'],
])('AC-065, AC-066: the build fails for docket-plan with %s', (_, change, problem) => {
  edit(PLAN, change);
  const { status, stderr } = check();
  expect(status).toBe(1);
  expect(stderr).toContain('docket-plan');
  expect(stderr).toContain(problem);
});

/** The examples of the skill: each is a field with a value. */
function examples(): string[] {
  const text = readFileSync(join(ROOT, PLAN), 'utf8');
  return [...text.matchAll(/`([^`\n]+)`/g)]
    .map(([, found = '']) => found)
    .filter((found) => found.startsWith('"'));
}

/** The examples that a test sent to the server. */
const sent = new Set<string>();

/** The example of the skill that starts like this, as the input of a tool. */
function example(start: string): Record<string, unknown> {
  const code = examples().find((found) => found.startsWith(start));
  expect(code, `an example that starts with ${start}`).toBeDefined();
  sent.add(code ?? '');
  return JSON.parse(`{${code ?? ''}}`) as Record<string, unknown>;
}

/** A server with a project that has one task of the owner, and an agent. */
async function withPlanner(run: (agent: Agent, docket: Docket) => Promise<void>): Promise<void> {
  const docket = await Docket.start();
  try {
    const owner = await docket.login();
    await owner.project('Harbor', 'HARB');
    await owner.task('HARB', 'Read the tide tables');
    await run(await Agent.connect(docket, (await owner.key('Claude')).key), docket);
  } finally {
    await docket.stop();
  }
}

/** A call that the server must accept. */
async function done(
  agent: Agent,
  tool: string,
  input: Record<string, unknown>,
): Promise<Awaited<ReturnType<Agent['use']>>['data']> {
  const { ok, data } = await agent.use(tool, input);
  expect(ok, JSON.stringify(data)).toBe(true);
  return data;
}

it('AC-065: the calls of docket-plan leave tasks in Backlog with blockers and a milestone', async () => {
  await withPlanner(async (agent) => {
    await done(agent, 'list_projects', {});
    await done(agent, 'find', example('"filter": {"projects"'));
    await done(agent, 'save_milestone', {
      project: 'HARB',
      name: 'Tide times',
      ...example('"horizon"'),
      request_id: 'plan-milestone',
    });
    const call = { ...example('"tasks"'), request_id: 'plan-tasks' };
    const { tasks } = await done(agent, 'create_tasks', call);
    expect(tasks.map(({ category }) => category)).toEqual(['backlog', 'backlog']);
    expect((await done(agent, 'create_tasks', call)).tasks).toEqual(tasks);

    const found = await done(agent, 'find', example('"filter": {"milestones"'));
    expect(found.tasks).toMatchObject([
      { id: 'HARB-2', category: 'backlog', holder: null, blocked: false },
      { id: 'HARB-3', category: 'backlog', holder: null, blocked: true },
    ]);
    const second = await done(agent, 'get_task', { task: 'HARB-3' });
    expect(second.blocked_by).toMatchObject([{ id: 'HARB-1' }, { id: 'HARB-2' }]);

    await done(agent, 'update_task', { task: 'HARB-3', ...example('"changes"') });
    const changed = await done(agent, 'get_task', { task: 'HARB-3' });
    expect(changed.blocked_by).toMatchObject([{ id: 'HARB-2' }]);
    await done(agent, 'save_milestone', { ...example('"milestone":'), state: 'open' });
    expect(await done(agent, 'move_task', { task: 'HARB-2', ...example('"to"') })).toMatchObject({
      category: 'ready',
    });

    // A task that is Ready already takes no second move.
    const again = await agent.use('move_task', { task: 'HARB-2', ...example('"to"') });
    expect(again.data.error.code).toBe('not_allowed');

    await done(agent, 'update_task', { task: 'HARB-1', changes: { milestone: 1 } });
    const joined = await done(agent, 'find', example('"filter": {"milestones"'));
    expect(joined.tasks.map(({ id }) => id)).toEqual(['HARB-1', 'HARB-2', 'HARB-3']);
    await done(agent, 'move_task', { task: 'HARB-3', ...example('"to"') });
    const early = await agent.use('start_task', { task: 'HARB-3' });
    expect(early.data.error.code).toBe('not_startable');
    expect([...sent].toSorted()).toEqual(examples().toSorted());

    // The check of a plan names the project, so it also finds the tasks of an archived one.
    await done(agent, 'save_project', { project: 'HARB', archived: true });
    const archived = await done(agent, 'find', example('"filter": {"milestones"'));
    expect(archived.tasks).toHaveLength(3);
    expect(archived).toMatchObject({ cursor: null });
  });
});

it('AC-065: each error of docket-plan happens, and its advice works', async () => {
  await withPlanner(async (agent) => {
    const seen = new Set<string>();
    const refused = async (
      code: string,
      tool: string,
      input: Record<string, unknown>,
    ): Promise<Awaited<ReturnType<Agent['use']>>['data']['error']> => {
      const { ok, data } = await agent.use(tool, input);
      expect(ok).toBe(false);
      expect(data.error.code, JSON.stringify(data.error)).toBe(code);
      seen.add(code);
      return data.error;
    };
    const count = async (): Promise<number> =>
      (await done(agent, 'find', example('"filter": {"projects"'))).total;
    const task = (more: object = {}): object => ({
      project: 'HARB',
      title: 'Draw the chart',
      ...more,
    });

    const circle = (first: string[]): Record<string, unknown> => ({
      tasks: [
        task({ ref: 'a', blocked_by: first }),
        task({ ref: 'b', title: 'Label the chart', blocked_by: ['ref:a'] }),
      ],
      request_id: 'chart',
    });
    const before = await count();
    expect((await refused('cycle', 'create_tasks', circle(['ref:b']))).message).toContain('ref:a');
    expect(await count()).toBe(before);
    await done(agent, 'create_tasks', circle([]));
    expect(
      (
        await refused('cycle', 'update_task', {
          task: 'HARB-2',
          changes: { blocked_by: ['HARB-3'] },
        })
      ).code,
    ).toBe('cycle');

    await refused('request_id_reused', 'create_tasks', { tasks: [task()], request_id: 'chart' });
    await done(agent, 'create_tasks', { tasks: [task()], request_id: 'chart-2' });

    await done(agent, 'update_task', {
      task: 'HARB-2',
      version: 1,
      changes: { title: 'Draw the tide chart' },
    });
    const stale = { task: 'HARB-2', changes: { description: 'For one week.' } };
    const conflict = await refused('version_conflict', 'update_task', { ...stale, version: 1 });
    expect(conflict.current).toMatchObject({ version: 2, title: 'Draw the tide chart' });
    await done(agent, 'update_task', { ...stale, version: 2 });

    const change = { task: 'HARB-2', changes: { priority: 'high' } };
    await refused('claim_ended', 'update_task', { ...change, claim_id: 'gone' });
    await done(agent, 'update_task', change);

    const pulls = { pull_requests: ['https://github.com/octo/harbor/pull/1'] };
    await refused('github_unavailable', 'update_task', {
      ...change,
      changes: { ...change.changes, ...pulls },
    });
    await done(agent, 'update_task', change);

    const { claim_id } = await done(agent, 'start_task', { task: 'HARB-4' });
    await refused('already_claimed', 'move_task', { task: 'HARB-4', to: 'ready' });
    await done(agent, 'release_task', { claim_id, note: 'Not now.', to: 'backlog' });
    await done(agent, 'cancel_task', { task: 'HARB-4', reason: 'It is there already.' });
    const listed = await done(agent, 'find', example('"filter": {"projects"'));
    expect(listed.tasks).toContainEqual(
      expect.objectContaining({ id: 'HARB-4', category: 'cancelled' }),
    );
    await refused('not_allowed', 'cancel_task', { task: 'HARB-4', reason: 'Twice.' });
    await done(agent, 'update_task', { task: 'HARB-4', changes: { priority: 'low' } });
    await refused('invalid_input', 'move_task', { task: 'HARB-4', to: 'backlog' });

    const waiting = (blocker: string): object => ({ tasks: [task({ blocked_by: [blocker] })] });
    const unknownRef = await refused('invalid_input', 'create_tasks', { ...waiting('ref:sea') });
    expect(unknownRef.message).toContain('tasks.0.blocked_by');
    await refused('not_found', 'create_tasks', { ...waiting('HARB-99') });
    const total = await count();
    await done(agent, 'create_tasks', { ...waiting('HARB-2'), request_id: 'waiting' });
    // The answer was lost: the same call makes nothing twice.
    await done(agent, 'create_tasks', { ...waiting('HARB-2'), request_id: 'waiting' });
    expect(await count()).toBe(total + 1);

    const text = readFileSync(join(ROOT, PLAN), 'utf8');
    const explained = [...text.matchAll(/^\| `([a-z_]+)`/gm)].map(([, code]) => code);
    expect([...seen].toSorted()).toEqual(explained.toSorted());
  });
});

it('AC-066: a word between two pieces of code is no name', () => {
  edit(IDEAS, (text) => `${text}\nRun \`curl -T file\` and \`curl -I file\`.\n`);
  expect(check()).toMatchObject({ status: 0, stderr: '' });
});

it('AC-066: an example can have free text', () => {
  edit(IDEAS, (text) => `${text}\nCall \`find\` with \`"query": "harbor lights"\`.\n`);
  expect(check()).toMatchObject({ status: 0, stderr: '' });
});

it.each(['docket-work', 'docket-ideas', 'docket-plan'])(
  'AC-065: the build fails without %s',
  (name) => {
    rmSync(join(folder, 'skills', name), { recursive: true });
    const { status, stderr } = check();
    expect(status).toBe(1);
    expect(stderr).toContain(`${name}: SKILL.md is missing`);
  },
);

it('AC-066: the build fails when the app has another version than the rest', () => {
  edit('package.json', (text) => text.replace(`"version": "${version}"`, '"version": "9.9.9"'));
  const { status, stderr } = check();
  expect(status).toBe(1);
  expect(stderr).toContain('docket-work');
  expect(stderr).toContain('compose.yaml');
});

it('fails for a folder without a skill', () => {
  mkdirSync(join(folder, 'skills/docket-empty'));
  const { status, stderr } = check();
  expect(status).toBe(1);
  expect(stderr).toContain('docket-empty');
});

it('AC-066: the server instructions name the version, and have the same C-010 as the skill', async () => {
  const docket = await Docket.start();
  try {
    const agent = await Agent.connect(docket, (await (await docket.login()).key('Claude')).key);
    expect(agent.instructions).toContain(`Docket ${version}`);
    const sentence = /A task in Ready is the OK to do that work[^\n]*/;
    const inSkill = sentence.exec(readFileSync(join(ROOT, SKILL), 'utf8'))?.[0];
    expect(inSkill).toBeDefined();
    expect(sentence.exec(agent.instructions)?.[0]).toBe(inSkill);
  } finally {
    await docket.stop();
  }
});
