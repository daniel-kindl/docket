// Slices 37 and 39: what became Completed this week, who works now, and what can start next.
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { FinishedDay, Startable } from '../../src/shared/schemas.ts';
import { Agent, Docket, type Owner } from '../support/docket.ts';

let docket: Docket;
let owner: Owner;
let claude: Agent;
let codex: Agent;

const HOUR = 60;
const DAY = 24 * HOUR;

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

interface Home {
  week: FinishedDay[];
  working: { id: string; stale: boolean; silent: number }[];
  claims: { total: number; stale: number };
}

async function home(): Promise<Home> {
  return (await owner.get('/api/home')).json() as Home;
}

async function startable(): Promise<string[]> {
  const { tasks } = (await owner.get('/api/startable')).json() as Startable;
  return tasks.map(({ id }) => id);
}

async function start(agent: Agent, title: string): Promise<{ id: string; claim: string }> {
  const id = await owner.task('HARB', title);
  const { claim_id: claim } = (await agent.use('start_task', { task: id })).data;
  return { id, claim };
}

it('AC-040 in part: the week has each completed task at its day, with its time', async () => {
  const byAgent = await start(claude, 'By an agent');
  docket.advance(40);
  await claude.use('log_progress', { claim_id: byAgent.claim, note: 'Done' });
  await owner.post(`/api/tasks/${byAgent.id}/state`, { to: 'done' });
  const cancelled = await owner.task('HARB', 'Cancelled');
  await owner.post(`/api/tasks/${cancelled}/cancel`, { reason: 'Not needed' });
  // In the time zone of Docket, it is Tuesday already.
  docket.advance(14 * HOUR - 40 + 10);
  const own = await owner.task('HARB', 'By the owner');
  await owner.post(`/api/tasks/${own}/start-timer`);
  docket.advance(15);
  await owner.post(`/api/tasks/${own}/stop-timer`);
  await owner.post(`/api/tasks/${own}/state`, { to: 'done' });
  const monday = {
    day: '2027-01-04',
    tasks: [
      {
        id: byAgent.id,
        title: 'By an agent',
        agents: ['Claude'],
        minutes: { agents: 40, owner: 0 },
      },
    ],
  };
  const tuesday = {
    day: '2027-01-05',
    tasks: [{ id: own, title: 'By the owner', agents: [], minutes: { agents: 0, owner: 15 } }],
  };
  expect((await home()).week).toEqual([monday, tuesday]);
  docket.advance(6 * DAY);
  expect((await home()).week).toEqual([tuesday]);
  docket.advance(DAY);
  expect((await home()).week).toEqual([]);
});

it('AC-040 in part: the week names an agent that was silent for so long that it has no time', async () => {
  const { id, claim } = await start(claude, 'Silent work');
  docket.advance(2 * HOUR);
  await claude.use('submit_for_review', { claim_id: claim, revision: 'a'.repeat(40) });
  await owner.post(`/api/tasks/${id}/state`, { to: 'done' });
  expect((await home()).week).toMatchObject([
    { tasks: [{ id, agents: ['Claude'], minutes: { agents: 0, owner: 0 } }] },
  ]);
});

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

it('AC-079 in part: a stale claim is first, and says for how long it is silent', async () => {
  const fresh = await start(claude, 'Fresh');
  docket.advance(5);
  const silent = await start(codex, 'Silent');
  docket.advance(3 * HOUR);
  await claude.use('log_progress', { claim_id: fresh.claim, note: 'Still here' });
  docket.advance(4);
  expect((await home()).working).toMatchObject([
    { id: silent.id, stale: true, silent: 3 * HOUR + 4 },
    { id: fresh.id, stale: false, silent: 4 },
  ]);
});

it('AC-079 in part: a started task that nobody holds is not at work', async () => {
  const moved = await owner.task('HARB', 'Moved by the owner');
  await owner.post(`/api/tasks/${moved}/state`, { to: 'doing' });
  expect(await home()).toMatchObject({ working: [], claims: { total: 0, stale: 0 } });
  await claude.use('start_task', { task: moved });
  expect(await home()).toMatchObject({ working: [{ id: moved }], claims: { total: 1, stale: 0 } });
});

it('AC-079 in part: only the silent claim that the owner saw can be freed', async () => {
  const { id, claim } = await start(claude, 'Silent');
  const free = async (number: number): Promise<number> =>
    (await owner.post(`/api/tasks/${id}/free`, { claim: number })).status;
  expect(await free(1)).toBe(409);
  docket.advance(2 * HOUR);
  await codex.use('start_task', { task: id, take_over: true });
  expect(await free(1)).toBe(409);
  expect(await home()).toMatchObject({ working: [{ id, holder: { name: 'Codex', claim: 2 } }] });
  docket.advance(2 * HOUR);
  expect(await free(1)).toBe(409);
  expect(await free(2)).toBe(200);
  expect(await startable()).toEqual([id]);
  expect((await claude.use('log_progress', { claim_id: claim, note: 'Late' })).ok).toBe(false);
});

it('AC-079 in part: the startable tasks have the order of next_task', async () => {
  const add = async (title: string, more = {}): Promise<string> =>
    owner.task('HARB', title, '', more);
  const normal = await add('Normal');
  const blocked = await add('Blocked', { priority: 'urgent' });
  await owner.send('PATCH', `/api/tasks/${blocked}`, { changes: { blocked_by: [normal] } });
  const asks = await start(claude, 'Asks');
  await claude.use('ask_owner', { claim_id: asks.claim, question: 'Which?' });
  const urgent = await add('Urgent', { priority: 'urgent' });
  const returned = await start(claude, 'Returned');
  await claude.use('ask_owner', { claim_id: returned.claim, question: 'Which?' });
  await owner.post(`/api/tasks/${returned.id}/answer`, { question: 1, text: 'This' });
  const order = [normal, urgent, returned.id];
  expect(await startable()).toEqual(order);
  for (const id of order) {
    expect((await codex.use('next_task')).data.task?.id).toBe(id);
  }
  expect(await startable()).toEqual([]);
});
