// What can start next, and the numbers of the first page.
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { Startable } from '../../src/shared/schemas.ts';
import { Agent, Docket, type Owner } from '../support/docket.ts';

let docket: Docket;
let owner: Owner;
let claude: Agent;
let codex: Agent;

beforeEach(async () => {
  // It is Monday, 4 January 2027, 09:00 UTC. The time zone of the tests is one hour ahead.
  docket = await Docket.start();
  owner = await docket.login();
  claude = await Agent.connect(docket, (await owner.key('Claude')).key);
  codex = await Agent.connect(docket, (await owner.key('Codex')).key);
  await owner.project('Harbor', 'HARB');
});

afterEach(async () => {
  await docket.stop();
});

async function startable(): Promise<string[]> {
  const { tasks } = (await owner.get('/api/startable')).json() as Startable;
  return tasks.map(({ id }) => id);
}

it('AC-040 in part: the first page has the number of keys and projects that are in use', async () => {
  const counts = async (): Promise<unknown> =>
    ((await owner.get('/api/home')).json() as { counts: unknown }).counts;
  expect(await counts()).toEqual({ keys: 2, projects: 1 });
  const { number } = await owner.key('Antigravity');
  await owner.project('Anchor', 'ANCH');
  expect(await counts()).toEqual({ keys: 3, projects: 2 });
  await owner.post(`/api/keys/${number}/revoke`);
  await owner.send('PATCH', '/api/projects/ANCH', { archived: true });
  expect(await counts()).toEqual({ keys: 2, projects: 1 });
});

it('AC-079 in part: the startable tasks have the order of next_task', async () => {
  const add = async (title: string, more = {}): Promise<string> =>
    owner.task('HARB', title, '', more);
  const normal = await add('Normal');
  const blocked = await add('Blocked', { priority: 'urgent' });
  await owner.send('PATCH', `/api/tasks/${blocked}`, { changes: { blocked_by: [normal] } });
  await owner.task('HARB', 'Started');
  await claude.use('start_task', { task: 'HARB-3' });
  const urgent = await add('Urgent', { priority: 'urgent' });
  const returned = await add('Returned');
  const { claim_id: claim } = (await claude.use('start_task', { task: returned })).data;
  await claude.use('release_task', { claim_id: claim, note: 'Not me' });
  const order = [normal, urgent, returned];
  expect(await startable()).toEqual(order);
  for (const id of order) {
    expect((await codex.use('next_task')).data.task?.id).toBe(id);
  }
  expect(await startable()).toEqual([]);
});
