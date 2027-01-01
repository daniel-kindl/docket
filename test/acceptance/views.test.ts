// The UI only draws what the server says. So the server returns each step, age, activity
// entry and allowed action, and these tests need no browser.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { Agent, Docket, type Owner } from '../support/docket.ts';

let docket: Docket;
let owner: Owner;
let claude: Agent;
let codex: Agent;

const CLAUDE = { kind: 'agent', name: 'Claude' };
const CODEX = { kind: 'agent', name: 'Codex' };
const OWNER = { kind: 'owner' };

beforeAll(async () => {
  docket = await Docket.start();
  owner = await docket.login();
  claude = await Agent.connect(docket, (await owner.key('Claude')).key);
  codex = await Agent.connect(docket, (await owner.key('Codex')).key);
  await owner.project('Harbor', 'HARB');
});

afterAll(async () => {
  await docket.stop();
});

async function read(path: string): Promise<unknown> {
  const answer = await owner.get(path);
  expect(answer.status).toBe(200);
  return answer.json();
}

it('shows the steps, the ages, the activity and the actions of a task', async () => {
  const id = await owner.task('HARB', 'Show tide times');
  docket.advance(8);
  const { claim_id: claim } = (await claude.use('next_task')).data;
  expect(await read('/api/home')).toMatchObject({
    waiting: 0,
    done: [],
    working: [{ id, minutes: 0, holder: { ...CLAUDE, claim: 1 } }],
  });

  docket.advance(30);
  await claude.use('submit_for_review', { claim_id: claim, revision: 'r1', note: 'First try' });
  docket.advance(5);
  await codex.use('record_review', {
    task: id,
    submission: 1,
    reviewer: 'A reviewer',
    outcome: 'request_changes',
    findings: ['Use the local time'],
  });
  docket.advance(10);
  await claude.use('submit_for_review', { claim_id: claim, revision: 'r2' });
  docket.advance(7);
  await codex.use('record_review', {
    task: id,
    submission: 2,
    reviewer: 'A reviewer',
    outcome: 'approve',
  });
  await claude.use('finish_task', {
    claim_id: claim,
    summary: 'It works.',
    how_to_check: 'Open it.',
    ui_change: false,
  });
  docket.advance(102);

  expect(await read('/api/home')).toMatchObject({
    waiting: 1,
    done: [
      {
        id,
        minutes: 102,
        actions: ['complete'],
        handover: {
          by: { ...CLAUDE, claim: 1 },
          revision: 'r2',
          review: { reviewer: 'A reviewer', outcome: 'approve', by: CODEX },
        },
      },
    ],
    working: [],
  });
  const task = (await read(`/api/tasks/${id}`)) as { steps: unknown; activity: unknown };
  expect(task.steps).toEqual([
    { category: 'ready', state: 'passed', by: OWNER, minutes: 8 },
    { category: 'active', state: 'passed', by: { ...CLAUDE, claim: 1 }, minutes: 40 },
    { category: 'review', state: 'passed', by: CODEX, minutes: 12 },
    { category: 'done', state: 'current', by: { ...CLAUDE, claim: 1 }, minutes: 102 },
    { category: 'completed', state: 'open', by: null, minutes: null },
  ]);
  expect(task.activity).toMatchObject([
    { by: { ...CLAUDE, claim: 1 }, text: 'Handed the task over', details: [] },
    { by: CODEX, text: 'Approved as A reviewer', details: [] },
    { by: { ...CLAUDE, claim: 1 }, text: 'Submission 2', details: ['r2'] },
    { by: { kind: 'system' }, text: 'Moved to Active', details: [] },
    { by: CODEX, text: 'Requested changes as A reviewer', details: ['Use the local time'] },
    { by: { ...CLAUDE, claim: 1 }, text: 'Submission 1', details: ['r1', 'First try'] },
    { by: { ...CLAUDE, claim: 1 }, text: 'Started the work', details: [] },
    { by: OWNER, text: 'Created in Ready', details: [] },
  ]);

  expect((await owner.post(`/api/tasks/${id}/state`, { to: 'done' })).status).toBe(200);
  expect(await read(`/api/tasks/${id}`)).toMatchObject({
    actions: [],
    activity: [{ by: OWNER, text: 'Completed the task' }, {}, {}, {}, {}, {}, {}, {}, {}],
  });
});

it('permits exactly the actions that it names', async () => {
  const { tasks } = (
    await claude.use('create_tasks', { tasks: [{ project: 'HARB', title: 'An idea' }] })
  ).data;
  const { id } = tasks[0];
  expect(await read(`/api/tasks/${id}`)).toMatchObject({
    actions: ['release', 'complete'],
    steps: [{ category: 'backlog', state: 'current', by: CLAUDE }, {}, {}, {}, {}, {}],
  });
  expect((await owner.post(`/api/tasks/${id}/state`, { to: 'next' })).status).toBe(200);
  expect(await read(`/api/tasks/${id}`)).toMatchObject({ actions: ['complete'] });
  expect((await owner.post(`/api/tasks/${id}/state`, { to: 'next' })).status).toBe(409);
  expect((await owner.post(`/api/tasks/${id}/state`, { to: 'done' })).status).toBe(200);
  expect(await read(`/api/tasks/${id}`)).toMatchObject({ actions: [] });
  expect((await owner.post(`/api/tasks/${id}/state`, { to: 'done' })).status).toBe(409);
});
