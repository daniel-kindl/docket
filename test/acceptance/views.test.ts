// The UI only draws what the server says. So the server returns each activity entry, and this test
// needs no browser.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { Agent, Docket, type Owner } from '../support/docket.ts';
import { finish } from '../support/steps.ts';

let docket: Docket;
let owner: Owner;
let claude: Agent;

const CLAUDE = { kind: 'agent', name: 'Claude' };
const OWNER = { kind: 'owner' };

beforeAll(async () => {
  docket = await Docket.start();
  owner = await docket.login();
  claude = await Agent.connect(docket, (await owner.key('Claude')).key);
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

it('shows the activity of a task, the newest first', async () => {
  const id = await owner.task('HARB', 'Show tide times');
  docket.advance(8);
  const { claim_id: claim } = (await claude.use('next_task')).data;
  docket.advance(30);
  await claude.use('log_progress', { claim_id: claim, note: 'Use the local time' });
  docket.advance(7);
  await finish(claude, id, claim);
  docket.advance(1);
  await owner.post(`/api/tasks/${id}/state`, { to: 'next' });
  docket.advance(1);
  await owner.post(`/api/tasks/${id}/state`, { to: 'done' });
  const { activity } = (await read(`/api/tasks/${id}`)) as { activity: unknown };
  const by = { ...CLAUDE, claim: 1 };
  expect(activity).toMatchObject([
    { by: OWNER, text: 'Completed the task', details: [] },
    { by: OWNER, text: 'Reopened the task', details: [] },
    { by, text: 'Finished the work', details: ['It works.'] },
    { by, text: 'Progress', details: ['Use the local time'] },
    { by, text: 'Started the work', details: [] },
    { by: OWNER, text: 'Created in Ready', details: [] },
  ]);
});
