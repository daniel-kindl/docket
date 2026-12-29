// What the tools say next must be true for the state of the task and for each caller.
import { afterEach, beforeEach, expect, it } from 'vitest';
import { Agent, Docket, type Owner } from '../support/docket.ts';
import { address } from '../support/github.ts';

let docket: Docket;
let owner: Owner;
let agent: Agent;

beforeEach(async () => {
  docket = await Docket.start();
  owner = await docket.login();
  agent = await Agent.connect(docket, (await owner.key('Claude')).key);
  await owner.project('Harbor', 'HARB');
});

afterEach(async () => {
  await docket.stop();
});

async function next(tool: string, input: Record<string, unknown>): Promise<string> {
  const { ok, data } = await agent.use(tool, input);
  expect(ok, JSON.stringify(data)).toBe(true);
  return data.next;
}

async function refused(
  tool: string,
  input: Record<string, unknown>,
): Promise<Awaited<ReturnType<Agent['use']>>['data']['error']> {
  const { ok, data } = await agent.use(tool, input);
  expect(ok).toBe(false);
  return data.error;
}

it('move_task names what a Ready task waits for', async () => {
  await next('create_tasks', {
    tasks: [
      { project: 'HARB', ref: 'a', title: 'First' },
      { project: 'HARB', ref: 'b', title: 'Second' },
      { project: 'HARB', title: 'Third', blocked_by: ['ref:a', 'ref:b'] },
    ],
  });
  const blocked = await next('move_task', { task: 'HARB-3', to: 'ready' });
  expect(blocked).toContain('HARB-1, HARB-2');
  expect(blocked).not.toMatch(/can take it now|start_task/);

  await next('cancel_task', { task: 'HARB-1', reason: 'Not needed.' });
  await next('move_task', { task: 'HARB-3', to: 'backlog' });
  const half = await next('move_task', { task: 'HARB-3', to: 'ready' });
  expect(half).toContain('HARB-2');
  expect(half).not.toContain('HARB-1');

  expect(await next('move_task', { task: 'HARB-2', to: 'ready' })).toContain('can take it now');
});

it('move_task says that nobody can start a task of an archived project', async () => {
  await next('create_tasks', { tasks: [{ project: 'HARB', title: 'First' }] });
  await next('save_project', { project: 'HARB', archived: true });
  const archived = await next('move_task', { task: 'HARB-1', to: 'ready' });
  expect(archived).toContain('archived');
  expect(archived).not.toMatch(/can take it now|start_task/);
});

it('an unknown task or claim is no reason to take another task', async () => {
  await next('create_tasks', { tasks: [{ project: 'HARB', title: 'First' }] });
  const unknown = await refused('create_tasks', {
    tasks: [{ project: 'HARB', title: 'Second', blocked_by: ['HARB-99'] }],
  });
  expect(unknown.code).toBe('not_found');
  expect(unknown.next).toContain('find');
  expect(unknown.next).not.toContain('next_task');

  const claim = await refused('update_task', {
    task: 'HARB-1',
    claim_id: 'gone',
    changes: { priority: 'high' },
  });
  expect(claim.code).toBe('claim_ended');
  expect(claim.next).toContain('leave it out');
  expect(claim.next).not.toContain('new task');
});

it('a version that never was is not called a change', async () => {
  await next('create_tasks', { tasks: [{ project: 'HARB', title: 'First' }] });
  const changes = { title: 'Second' };
  const task = await refused('update_task', { task: 'HARB-1', version: 7, changes });
  expect(task).toMatchObject({ code: 'version_conflict', current: { version: 1 } });
  expect(task.message).toBe('HARB-1 has version 1, not 7.');
  await next('update_task', { task: 'HARB-1', version: 1, changes });
  const late = await refused('update_task', { task: 'HARB-1', version: 1, changes });
  expect(late.message).toContain('changed since you read it');

  await next('save_idea', { text: 'Lights' });
  const idea = await refused('save_idea', { idea: 1, version: 7, text: 'More lights' });
  expect(idea).toMatchObject({ code: 'version_conflict' });
  expect(idea.message).toBe('Item 1 has version 1, not 7.');
});

it('a field with several forms names each of them', async () => {
  const { code, message } = await refused('find', { filter: { milestones: ['later'] } });
  expect(code).toBe('invalid_input');
  expect(message).toContain('filter.milestones.0');
  expect(message).toContain('number');
  expect(message).toContain('"none"');
  expect(message).not.toContain('later');

  const zero = await refused('find', { filter: { milestones: [0] } });
  expect(zero.message).toContain('must be a number more than 0');
  for (const wrong of [0, -1, 1.5, 2 ** 53, null, {}]) {
    const other = await refused('find', { filter: { milestones: [wrong] } });
    expect(other.message, JSON.stringify(wrong)).toMatch(/number|int/);
    expect(other.message, JSON.stringify(wrong)).toContain('"none"');
  }
});

it('a missing token is a matter for the owner', async () => {
  await next('create_tasks', { tasks: [{ project: 'HARB', title: 'First' }] });
  const changes = { pull_requests: [address('octo/harbor#1')] };
  const missing = await refused('update_task', { task: 'HARB-1', changes });
  expect(missing.code).toBe('github_unavailable');
  expect(missing.next).toContain('owner');
  expect(missing.next).not.toContain('minutes');
});
