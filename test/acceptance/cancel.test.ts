// What the owner and the agents cancel, and the order of Next after moves.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Agent, Docket, type Owner } from '../support/docket.ts';
import { code, finish } from '../support/steps.ts';

let docket: Docket;
let owner: Owner;
let claude: Agent;
let codex: Agent;

const CLAUDE = { kind: 'agent', name: 'Claude' };
const CODEX = { kind: 'agent', name: 'Codex' };
const OWNER = { kind: 'owner' };

beforeEach(async () => {
  docket = await Docket.start();
  owner = await docket.login();
  claude = await Agent.connect(docket, (await owner.key('Claude')).key);
  codex = await Agent.connect(docket, (await owner.key('Codex')).key);
  await owner.project('Harbor', 'HARB');
});

afterEach(async () => {
  await docket.stop();
});

async function claimNew(title: string): Promise<{ id: string; claim: string }> {
  const id = await owner.task('HARB', title);
  const started = await claude.use('start_task', { task: id });
  expect(code(started)).toBe('ok');
  return { id, claim: started.data.claim_id };
}

async function read(path: string): Promise<unknown> {
  return (await owner.get(path)).json();
}

describe('a cancellation', () => {
  it('by an agent needs a reason, and the task keeps it', async () => {
    const id = await owner.task('HARB', 'Old idea');
    expect(code(await codex.use('cancel_task', { task: id, reason: ' ' }))).toBe('invalid_input');
    const cancelled = await codex.use('cancel_task', { task: id, reason: 'HARB-9 does it' });
    expect(cancelled.data).toMatchObject({ task: id, state: 'done', cancelled: true });
    expect((await codex.use('next_task')).data.task).toBeNull();
    const cancellation = { by: CODEX, at: '2027-01-04T09:00:00.000Z', reason: 'HARB-9 does it' };
    expect((await claude.use('get_task', { task: id })).data).toMatchObject({ cancellation });
    docket.advance(1);
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      activity: [
        { by: CODEX, text: 'Cancelled the task', details: ['HARB-9 does it'] },
        { text: 'Created in Next' },
      ],
    });

    expect((await owner.post(`/api/tasks/${id}/state`, { to: 'next' })).status).toBe(200);
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      state: 'next',
      cancellation: null,
      activity: [{ by: OWNER, text: 'Reopened the task' }, {}, {}],
    });
    expect((await codex.use('next_task')).data.task?.id).toBe(id);
  });

  it('of a claimed task is possible for the holder only', async () => {
    const { id, claim } = await claimNew('Claimed');
    const other = await owner.task('HARB', 'Other');
    const cancel = async (agent: Agent, more: Record<string, unknown>): Promise<string> =>
      code(await agent.use('cancel_task', { task: id, reason: 'R', ...more }));
    expect(await cancel(claude, {})).toBe('already_claimed');
    expect(await cancel(codex, { claim_id: claim })).toBe('claim_ended');
    expect(await cancel(claude, { claim_id: claim, task: other })).toBe('claim_ended');
    expect(await read(`/api/tasks/${id}`)).toMatchObject({ state: 'doing' });
    expect(await read(`/api/tasks/${other}`)).toMatchObject({ state: 'next' });
    expect(await cancel(claude, { claim_id: claim })).toBe('ok');
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      state: 'done',
      cancelled: true,
      holder: null,
      activity: [{ by: { ...CLAUDE, claim: 1 }, text: 'Cancelled the task' }, {}, {}],
    });
    expect(code(await claude.use('log_progress', { claim_id: claim }))).toBe('claim_ended');
  });

  it('of a claimed task says whether another agent can take it over', async () => {
    const { id } = await claimNew('Silent');
    const cancel = async (): Promise<{ message: string; next: string }> =>
      (await codex.use('cancel_task', { task: id, reason: 'R' })).data.error;
    docket.advance(119);
    expect((await cancel()).next).not.toContain('take_over');
    docket.advance(1);
    const stale = await cancel();
    expect(stale).toMatchObject({ code: 'already_claimed' });
    expect(stale.message).toContain('silent');
    expect(stale.next).toContain('take_over');
  });

  it('by an agent works in each state before the end, and not in a finished task', async () => {
    const backlog = await owner.task('HARB', 'In Later');
    await owner.post(`/api/tasks/${backlog}/state`, { to: 'later' });
    const active = await owner.task('HARB', 'In Doing');
    await owner.post(`/api/tasks/${active}/state`, { to: 'doing' });
    for (const task of [backlog, active]) {
      expect(code(await codex.use('cancel_task', { task, reason: 'R' }))).toBe('ok');
    }
    const done = await owner.task('HARB', 'Done');
    await finish(claude, done);
    for (const task of [backlog, done]) {
      expect(code(await codex.use('cancel_task', { task, reason: 'R' }))).toBe('not_allowed');
    }
  });

  it('by the owner is possible at any time before the end, and ends the claim', async () => {
    const { id, claim } = await claimNew('Cancelled by the owner');
    expect((await owner.post(`/api/tasks/${id}/cancel`, { reason: 'Not now' })).status).toBe(200);
    const ended = await claude.use('log_progress', { claim_id: claim });
    expect(code(ended)).toBe('claim_ended');
    expect(ended.data.error.message).toContain('Cancelled');
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      state: 'done',
      cancelled: true,
      cancellation: { by: OWNER, reason: 'Not now' },
    });
    expect((await owner.post(`/api/tasks/${id}/cancel`)).status).toBe(409);
    // The reason is optional for the owner.
    const other = await owner.task('HARB', 'Without a reason');
    expect((await owner.post(`/api/tasks/${other}/cancel`)).status).toBe(200);
  });
});

it('AC-087 in part: each task that comes back into Next goes to the end', async () => {
  const [low, normal] = [await owner.task('HARB', 'Low'), await owner.task('HARB', 'Normal')];
  const released = await claimNew('Released');
  for (const id of [low, normal]) {
    await finish(claude, id);
  }
  const urgent = await owner.task('HARB', 'Urgent', '', { priority: 'urgent' });
  await claude.use('release_task', { claim_id: released.claim, note: 'I stop' });
  await owner.post(`/api/tasks/${normal}/state`, { to: 'next' });
  await codex.use('move_task', { task: low, to: 'next', reason: 'More work' });
  await codex.use('move_task', { task: low, to: 'later' });
  await codex.use('move_task', { task: low, to: 'next' });

  const first = await codex.use('next_task');
  expect(first.data.task?.id).toBe(urgent);
  await codex.use('release_task', { claim_id: first.data.claim_id, note: 'Not me' });
  const order: (string | undefined)[] = [];
  for (let count = 0; count < 4; count++) {
    order.push((await codex.use('next_task')).data.task?.id);
  }
  expect(order).toEqual([released.id, normal, low, urgent]);
});

it('AC-015 in part: the longest task and its note fit into one answer and its rest', async () => {
  const quotes = (count: number): string => '"'.repeat(count);
  await owner.project(quotes(100), 'LONG');
  const id = await owner.task('LONG', quotes(200), quotes(5_000));
  const { claim_id: claim } = (await claude.use('start_task', { task: id })).data;
  const long = '"\\'.repeat(2_000);
  const input = { task: id, claim_id: claim };
  expect(code(await claude.use('finish_task', { ...input, note: `${long}"` }))).toBe(
    'invalid_input',
  );
  expect(code(await claude.use('finish_task', { ...input, note: long }))).toBe('ok');
  await codex.use('move_task', { task: id, to: 'next', reason: quotes(1_000) });
  let answer = (await codex.use('start_task', { task: id })).data;
  const texts: string[] = [];
  for (;;) {
    expect(JSON.stringify(answer).length).toBeLessThanOrEqual(20_000);
    const { notes = [] } = answer as { notes?: { text: string }[] };
    texts.push(...notes.map(({ text }) => text));
    if (answer.cursor === null) {
      break;
    }
    answer = (await codex.use('get_task', { task: id, cursor: answer.cursor })).data;
  }
  expect(texts.join('')).toBe(long);
});
