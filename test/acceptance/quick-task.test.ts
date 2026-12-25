// What the quick form on each page needs from the server (SPEC.md, R-041).
import { afterAll, beforeAll, expect, it } from 'vitest';
import { Agent, Docket, type Owner } from '../support/docket.ts';

let docket: Docket;
let owner: Owner;

beforeAll(async () => {
  docket = await Docket.start();
  owner = await docket.login();
});

afterAll(async () => {
  await docket.stop();
});

const lastUsed = async (): Promise<unknown> =>
  ((await owner.get('/api/projects')).json() as { last_used: unknown }).last_used;

it('AC-041: names the project in which the owner created a task last', async () => {
  expect(await lastUsed()).toBeNull();
  await owner.project('Harbor', 'HARB');
  await owner.project('Lighthouse', 'LIGHT');
  expect(await lastUsed()).toBeNull();
  await owner.task('LIGHT', 'Paint the door');
  expect(await lastUsed()).toBe('LIGHT');
  await owner.task('HARB', 'Show tide times');
  expect(await lastUsed()).toBe('HARB');

  const agent = await Agent.connect(docket, (await owner.key('Claude')).key);
  await agent.use('create_tasks', { tasks: [{ project: 'LIGHT', title: 'From an agent' }] });
  expect(await lastUsed()).toBe('HARB');
  await docket.restart();
  expect(await lastUsed()).toBe('HARB');
});

it('AC-041: creates a task in Ready from only a title and a project', async () => {
  const answer = await owner.post('/api/tasks', { project: 'HARB', title: 'Only a title' });
  expect(answer.status).toBe(201);
  expect(answer.json()).toMatchObject({ category: 'ready' });
});
