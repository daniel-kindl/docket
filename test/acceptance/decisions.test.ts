// Slice 4: what the owner sends back or cancels, what an agent cancels, and what comes first.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Agent, Docket, type Owner } from '../support/docket.ts';
import { approve, code, finish, requestChanges, submit } from '../support/steps.ts';

let docket: Docket;
let owner: Owner;
let claude: Agent;
let codex: Agent;

const CLAUDE = { kind: 'agent', name: 'Claude' };
const CODEX = { kind: 'agent', name: 'Codex' };
const OWNER = { kind: 'owner' };

async function open(options: { database?: string } = {}): Promise<void> {
  docket = await Docket.start(options);
  owner = await docket.login();
}

beforeEach(async () => {
  await open();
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

async function handOver(title: string): Promise<string> {
  const { id, claim } = await claimNew(title);
  await submit(claude, claim);
  await approve(codex, id);
  expect(code(await finish(claude, claim))).toBe('ok');
  return id;
}

async function read(path: string): Promise<unknown> {
  return (await owner.get(path)).json();
}

describe('AC-027: the owner sends a task back', () => {
  it('needs a comment, and the next agent gets the task first, with the comment', async () => {
    const id = await handOver('Tides');
    const urgent = await owner.task('HARB', 'Urgent', '', { priority: 'urgent' });
    expect(await read('/api/home')).toMatchObject({
      done: [{ id, actions: ['complete'], forms: ['send_back', 'cancel'] }],
    });
    for (const body of [{}, { comment: '' }, { comment: ' \n ' }]) {
      expect((await owner.post(`/api/tasks/${id}/send-back`, body)).status).toBe(400);
    }
    expect(await read(`/api/tasks/${id}`)).toMatchObject({ category: 'done' });
    docket.advance(5);
    const comment = 'The tides are one hour late.';
    expect((await owner.post(`/api/tasks/${id}/send-back`, { comment })).status).toBe(200);
    expect((await owner.post(`/api/tasks/${id}/send-back`, { comment })).status).toBe(409);

    // The earlier hand-over stays visible.
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      category: 'ready',
      handover: { summary: 'It works.' },
      activity: [
        { by: OWNER, text: 'Sent the task back', details: [comment] },
        { text: 'Handed the task over' },
        {},
        {},
        {},
        {},
      ],
    });
    const next = await codex.use('next_task');
    expect(next.data).toMatchObject({
      task: { id },
      owner_reply: { kind: 'send_back', text: comment, at: '2027-01-04T09:05:00.000Z' },
      submission: { number: 1 },
      review: { outcome: 'approve' },
    });
    expect((await claude.use('next_task')).data.task?.id).toBe(urgent);

    // The old approval does not count, and a second hand-over is possible.
    const { claim_id: claim } = next.data;
    expect(code(await finish(codex, claim))).toBe('not_ready_to_finish');
    docket.advance(1);
    await submit(codex, claim);
    expect(code(await finish(codex, claim))).toBe('not_ready_to_finish');
    await approve(claude, id, 2);
    expect(code(await finish(codex, claim))).toBe('ok');
    const page = (await read(`/api/tasks/${id}`)) as { activity: { text: string }[] };
    expect(page).toMatchObject({
      category: 'done',
      handover: { by: { ...CODEX, claim: 2 }, review: { submission: 2 } },
    });
    const handovers = page.activity.filter((entry) => entry.text === 'Handed the task over');
    expect(handovers).toMatchObject([
      { by: { ...CODEX, claim: 2 } },
      { by: { ...CLAUDE, claim: 1 } },
    ]);
    await docket.restart();
    expect(await read(`/api/tasks/${id}`)).toMatchObject({ category: 'done' });
  });

  it('is possible from Done only', async () => {
    const id = await owner.task('HARB', 'Ready');
    const comment = 'No';
    expect((await owner.post(`/api/tasks/${id}/send-back`, { comment })).status).toBe(409);
  });
});

it('AC-011 in part: returned tasks come first, by priority, until the next claim', async () => {
  const low = await handOver('Low');
  const normal = await handOver('Normal');
  const urgent = await owner.task('HARB', 'Urgent', '', { priority: 'urgent' });
  const asked = await owner.task('HARB', 'Asked', '', { priority: 'high' });
  const { claim_id: claim } = (await claude.use('start_task', { task: asked })).data;
  await claude.use('ask_owner', { claim_id: claim, question: 'Which?' });
  await owner.post(`/api/tasks/${asked}/answer`, { question: 1, text: 'This' });
  await owner.post(`/api/tasks/${normal}/send-back`, { comment: 'Later' });
  await owner.post(`/api/tasks/${low}/send-back`, { comment: 'Now' });

  // An agent that moves a returned task away from Ready ends its precedence.
  await codex.use('move_task', { task: low, to: 'backlog' });
  await codex.use('move_task', { task: low, to: 'ready' });

  const first = await codex.use('next_task');
  expect(first.data.task?.id).toBe(asked);
  await codex.use('release_task', { claim_id: first.data.claim_id, note: 'Not me' });
  const order: (string | undefined)[] = [];
  for (let count = 0; count < 4; count++) {
    order.push((await codex.use('next_task')).data.task?.id);
  }
  expect(order).toEqual([normal, urgent, asked, low]);
});

it('AC-012 in part: the last reply is the last one, also at the same time', async () => {
  const id = await handOver('Two replies');
  await owner.post(`/api/tasks/${id}/send-back`, { comment: 'First reply' });
  const { claim_id: claim } = (await claude.use('next_task')).data;
  await claude.use('ask_owner', { claim_id: claim, question: 'And now?' });
  await owner.post(`/api/tasks/${id}/answer`, { question: 1, text: 'Second reply' });
  const next = await claude.use('next_task');
  expect(next.data.owner_reply).toMatchObject({ kind: 'answer', text: 'Second reply' });
  await submit(claude, next.data.claim_id);
  await approve(codex, id, 2);
  await finish(claude, next.data.claim_id);
  await owner.post(`/api/tasks/${id}/send-back`, { comment: 'Third reply' });
  expect((await claude.use('next_task')).data.owner_reply).toMatchObject({
    kind: 'send_back',
    text: 'Third reply',
  });
});

describe('a cancellation', () => {
  it('by an agent needs a reason, and the owner sees it for seven days', async () => {
    const id = await owner.task('HARB', 'Old idea');
    expect(code(await codex.use('cancel_task', { task: id, reason: ' ' }))).toBe('invalid_input');
    const cancelled = await codex.use('cancel_task', { task: id, reason: 'HARB-9 does it' });
    expect(cancelled.data).toMatchObject({ task: id, category: 'cancelled' });
    expect((await codex.use('next_task')).data.task).toBeNull();
    const cancellation = { by: CODEX, at: '2027-01-04T09:00:00.000Z', reason: 'HARB-9 does it' };
    expect((await claude.use('get_task', { task: id })).data).toMatchObject({ cancellation });
    docket.advance(7 * 24 * 60 - 1);
    expect(await read('/api/home')).toMatchObject({
      waiting: 0,
      cancelled: [{ id, cancellation, actions: ['reopen'], forms: [] }],
    });
    docket.advance(1);
    expect(await read('/api/home')).toMatchObject({ cancelled: [] });
    const page = (await read(`/api/tasks/${id}`)) as { steps: unknown };
    expect(page).toMatchObject({
      activity: [
        { by: CODEX, text: 'Cancelled the task', details: ['HARB-9 does it'] },
        { text: 'Created in Ready' },
      ],
    });
    expect(page.steps).toMatchObject([
      { category: 'ready', state: 'passed' },
      { category: 'cancelled', state: 'current', by: CODEX },
    ]);

    expect((await owner.post(`/api/tasks/${id}/reopen`)).status).toBe(200);
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      category: 'ready',
      cancellation: null,
      activity: [{ by: OWNER, text: 'Reopened the task' }, {}, {}],
    });
    expect((await owner.post(`/api/tasks/${id}/reopen`)).status).toBe(409);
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
    expect(await read(`/api/tasks/${id}`)).toMatchObject({ category: 'active' });
    expect(await read(`/api/tasks/${other}`)).toMatchObject({ category: 'ready' });
    expect(await cancel(claude, { claim_id: claim })).toBe('ok');
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      category: 'cancelled',
      holder: null,
      activity: [{ by: { ...CLAUDE, claim: 1 }, text: 'Cancelled the task' }, {}, {}],
    });
    expect(code(await submit(claude, claim))).toBe('claim_ended');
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

  it('by an agent works in Backlog and Review, and not in a finished task', async () => {
    const created = await codex.use('create_tasks', { tasks: [{ project: 'HARB', title: 'T' }] });
    const backlog = created.data.tasks[0].id;
    expect(code(await codex.use('cancel_task', { task: backlog, reason: 'R' }))).toBe('ok');
    const { id, claim } = await claimNew('In Review');
    await submit(claude, claim);
    const holder = { task: id, reason: 'R', claim_id: claim };
    expect(code(await claude.use('cancel_task', holder))).toBe('ok');
    const done = await handOver('Done');
    for (const task of [backlog, done]) {
      expect(code(await codex.use('cancel_task', { task, reason: 'R' }))).toBe('not_allowed');
    }
    await owner.post(`/api/tasks/${done}/complete`);
    expect(code(await codex.use('cancel_task', { task: done, reason: 'R' }))).toBe('not_allowed');
  });

  it('by the owner is possible at any time before the end, and ends the claim', async () => {
    const { id, claim } = await claimNew('Cancelled by the owner');
    expect(await read(`/api/tasks/${id}`)).toMatchObject({ forms: ['cancel'] });
    expect((await owner.post(`/api/tasks/${id}/cancel`, { reason: 'Not now' })).status).toBe(200);
    const ended = await submit(claude, claim);
    expect(code(ended)).toBe('claim_ended');
    expect(ended.data.error.message).toContain('Cancelled');
    expect(await read('/api/home')).toMatchObject({ cancelled: [], working: [] });
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      actions: ['reopen'],
      forms: [],
      cancellation: { by: OWNER, reason: 'Not now' },
    });
    expect((await owner.post(`/api/tasks/${id}/cancel`)).status).toBe(409);
    const done = await handOver('Done');
    expect((await owner.post(`/api/tasks/${done}/cancel`, { reason: '' })).status).toBe(200);
  });
});

it('AC-022 in part: a suggested answer has a result, when the agent sends one', async () => {
  const { id, claim } = await claimNew('Import');
  const ask = { claim_id: claim, question: 'Where to?' };
  for (const options of [
    [{ answer: 'A list', result: '' }],
    [{ answer: 'A list', result: 'x'.repeat(101) }],
    [{ result: 'You add them later' }],
    [
      { answer: 'A list', result: 'You add them later' },
      { answer: 'A list', result: 'They are gone' },
    ],
    [{ answer: 'A list', result: 'You add them later' }, 'A list'],
  ]) {
    expect(code(await claude.use('ask_owner', { ...ask, options }))).toBe('invalid_input');
  }
  const options = [
    { answer: 'A list', result: 'You add them later' },
    { answer: 'Nowhere' },
    // The form of an earlier version.
    'A new book',
  ];
  expect(code(await claude.use('ask_owner', { ...ask, options }))).toBe('ok');
  const page = { answer: 'A new book', result: null };
  expect(await read(`/api/tasks/${id}`)).toMatchObject({
    question: { options: [options[0], { answer: 'Nowhere', result: null }, page] },
    activity: expect.arrayContaining([
      expect.objectContaining({
        details: ['Where to?', 'A list: You add them later', 'Nowhere', 'A new book'],
      }),
    ]) as unknown,
  });
  expect((await codex.use('get_task', { task: id })).data.open_question).toMatchObject({
    options: [options[0], { answer: 'Nowhere' }, { answer: 'A new book' }],
  });
  const answer = { question: 1, text: 'A list', note: 'Sorted' };
  expect((await owner.post(`/api/tasks/${id}/answer`, answer)).status).toBe(200);
  expect((await codex.use('next_task')).data.owner_reply).toMatchObject({
    text: 'A list',
    note: 'Sorted',
  });
});

it('AC-025 and AC-064 in part: a hand-over says what was not tested, also later', async () => {
  const { id, claim } = await claimNew('Tides');
  await submit(claude, claim);
  await approve(codex, id);
  const handOver = { claim_id: claim, summary: 'S', how_to_check: 'H', ui_change: false };
  expect(code(await claude.use('finish_task', { ...handOver, not_tested: ' ' }))).toBe(
    'invalid_input',
  );
  const not_tested = 'The tides of *next* year';
  expect(code(await claude.use('finish_task', { ...handOver, not_tested }))).toBe('ok');
  const change = { task: id, version: 1, changes: { title: 'High tides' } };
  expect(code(await claude.use('update_task', change))).toBe('ok');
  expect(await read(`/api/tasks/${id}`)).toMatchObject({
    title: 'High tides',
    handover: { not_tested },
  });
  const other = await claimNew('Without it');
  await submit(claude, other.claim);
  await approve(codex, other.id);
  await finish(claude, other.claim);
  expect(await read(`/api/tasks/${other.id}`)).toMatchObject({ handover: { not_tested: null } });
});

it('AC-015 in part: the longest question, answer and task fit into one answer', async () => {
  const quotes = (count: number): string => '"'.repeat(count);
  await owner.project(quotes(100), 'LONG');
  const id = await owner.task('LONG', quotes(200), quotes(5_000));
  const { claim_id: claim } = (await claude.use('next_task')).data;
  await claude.use('log_progress', { claim_id: claim, note: quotes(1_000) });
  await claude.use('submit_for_review', {
    claim_id: claim,
    revision: quotes(200),
    note: quotes(500),
  });
  await codex.use('record_review', {
    task: id,
    submission: 1,
    reviewer: quotes(100),
    outcome: 'request_changes',
    findings: Array.from({ length: 10 }, () => quotes(200)),
  });
  const ask = {
    claim_id: claim,
    question: quotes(400),
    options: Array(5).fill({ answer: quotes(100), result: quotes(100) }),
  };
  const tooLong = await claude.use('ask_owner', { ...ask, question: quotes(401) });
  expect(tooLong.data.error).toMatchObject({ code: 'invalid_input' });
  expect(code(await claude.use('ask_owner', ask))).toBe('ok');
  const text = quotes(600);
  const answer = `/api/tasks/${id}/answer`;
  expect((await owner.post(answer, { question: 1, text: `${text}"` })).status).toBe(400);
  expect((await owner.post(answer, { question: 1, text })).status).toBe(200);
  const next = await codex.use('next_task');
  expect(next.data.owner_reply).toMatchObject({ question: quotes(400), text });
  expect(JSON.stringify(next.data).length).toBeLessThanOrEqual(20_000);
  expect(next.data.notes.length + next.data.notes_left_out).toBe(1);

  // A second question does not fit beside the reply. The answer says so.
  await codex.use('ask_owner', { ...ask, claim_id: next.data.claim_id });
  const { data } = await claude.use('get_task', { task: id });
  expect(JSON.stringify(data).length).toBeLessThanOrEqual(20_000);
  expect(data).toMatchObject({
    owner_reply: { text },
    open_question: null,
    left_out: ['open_question'],
  });
});

it('AC-060 in part: updates a database of version 2 and keeps its data', async () => {
  await docket.stop();
  await open({ database: 'version-2.sql' });
  codex = await Agent.connect(docket, (await owner.key('New agent')).key);
  const handover = (summary: string, revision: string, submission: number): unknown => ({
    handover: { summary, revision, review: { submission, outcome: 'approve' } },
  });
  expect(await read('/api/tasks/HARB-1')).toMatchObject({
    category: 'done',
    ...(handover('Handed over works.', 'r2', 2) as object),
  });
  expect(await read('/api/tasks/HARB-2')).toMatchObject({
    category: 'completed',
    ...(handover('Completed works.', 'r1', 1) as object),
  });
  expect(await read('/api/tasks/HARB-3')).toMatchObject({
    activity: [
      { by: { kind: 'system' }, text: 'Moved to Active' },
      { text: 'Requested changes as A reviewer', details: ['Finding 2'] },
      { text: 'Submission 2' },
      { by: { kind: 'system' }, text: 'Moved to Active' },
      { text: 'Requested changes as A reviewer', details: ['Finding 1'] },
      { text: 'Submission 1' },
      { text: 'Started the work' },
      { text: 'Created in Ready' },
    ],
  });

  // The failed reviews before the update count: two in HARB-3, one since the approval in HARB-4.
  docket.advance(200);
  for (const [task, submission, category] of [
    ['HARB-3', 3, 'ready'],
    ['HARB-4', 5, 'active'],
  ] as const) {
    const taken = await codex.use('start_task', { task, take_over: true });
    await submit(codex, taken.data.claim_id);
    expect((await requestChanges(codex, task, submission)).data.category).toBe(category);
  }
  await owner.post('/api/tasks/HARB-1/send-back', { comment: 'Again' });
  const { claim_id: claim } = (await codex.use('next_task')).data;
  await submit(codex, claim);
  await approve(codex, 'HARB-1', 3);
  expect(code(await finish(codex, claim))).toBe('ok');
});
