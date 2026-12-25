// Slice 2: several agents at the same time, and one continues the work of another.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Agent, Docket, type Owner } from '../support/docket.ts';
import { approve, code, finish, submit, takeOver } from '../support/steps.ts';

let docket: Docket;
let owner: Owner;
let claude: Agent;
let codex: Agent;
let claudeKey: string;

const CLAUDE = { kind: 'agent', name: 'Claude' };
const CODEX = { kind: 'agent', name: 'Codex' };
const SECOND = 1 / 60;

beforeEach(async () => {
  docket = await Docket.start();
  owner = await docket.login();
  claudeKey = (await owner.key('Claude')).key;
  claude = await Agent.connect(docket, claudeKey);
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

describe('the order of work', () => {
  it('AC-011 in part: goes by priority, then the nearest due date, then the oldest', async () => {
    const specs: [string, Record<string, string>][] = [
      ['A', {}],
      ['B', { due: '2027-01-20' }],
      ['C', { due: '2027-01-18' }],
      ['D', { priority: 'low', due: '2027-01-05' }],
      ['E', { priority: 'high' }],
      ['F', { priority: 'urgent' }],
      ['G', { priority: 'normal' }],
    ];
    const created = await claude.use('create_tasks', {
      tasks: specs.map(([title, more]) => ({ project: 'HARB', title, ...more })),
    });
    for (const { id } of created.data.tasks) {
      expect(code(await claude.use('move_task', { task: id, to: 'ready' }))).toBe('ok');
      docket.advance(1);
    }
    const order: unknown[] = [];
    for (const [,] of specs) {
      const { task } = (await codex.use('next_task')).data;
      order.push([task?.id, task?.priority, task?.due]);
    }
    expect(order).toEqual([
      ['HARB-6', 'urgent', null],
      ['HARB-5', 'high', null],
      ['HARB-3', 'normal', '2027-01-18'],
      ['HARB-2', 'normal', '2027-01-20'],
      ['HARB-1', 'normal', null],
      ['HARB-7', 'normal', null],
      ['HARB-4', 'low', '2027-01-05'],
    ]);
  });

  it('the owner sets the priority and the due date too, and both are shown', async () => {
    const plain = await owner.task('HARB', 'Plain', '', { priority: 'normal', due: '' });
    const id = await owner.task('HARB', 'Soon', '', { priority: 'urgent', due: '2027-01-06' });
    expect(await read(`/api/tasks/${id}`)).toMatchObject({ priority: 'urgent', due: '2027-01-06' });
    expect(await read(`/api/tasks/${plain}`)).toMatchObject({ priority: 'normal', due: null });
    expect(await read('/api/projects/HARB')).toMatchObject({
      tasks: [
        { id, priority: 'urgent', due: '2027-01-06', stale: false },
        { id: plain, priority: 'normal', due: null },
      ],
    });
  });

  it('refuses a priority and a date that do not exist', async () => {
    for (const [field, value] of [
      ['priority', 'huge'],
      ['due', '2027-02-30'],
      ['due', 'tomorrow'],
    ] as const) {
      const task = { project: 'HARB', title: 'T', [field]: value };
      const refused = await claude.use('create_tasks', { tasks: [task] });
      expect(code(refused)).toBe('invalid_input');
      expect(refused.data.error.message).toContain(field);
      expect((await owner.post('/api/tasks', task)).status).toBe(400);
    }
    expect(await read('/api/projects/HARB')).toMatchObject({ tasks: [] });
  });

  it('AC-011 in part: 20 parallel calls on 10 tasks give 10 different tasks', async () => {
    for (let number = 1; number <= 10; number++) {
      await owner.task('HARB', `Task ${number}`);
    }
    const again = await Agent.connect(docket, claudeKey);
    const agents = [claude, codex, again];
    const answers = await Promise.all(
      Array.from({ length: 20 }, async (_, index) =>
        (agents[index % 3] ?? claude).use('next_task'),
      ),
    );
    expect(answers.every((answer) => answer.ok)).toBe(true);
    const given = answers.filter((answer) => answer.data.task !== null);
    expect(new Set(given.map((answer) => answer.data.task?.id)).size).toBe(10);
    expect(given).toHaveLength(10);
    expect(new Set(given.map((answer) => answer.data.claim_id)).size).toBe(10);
  });

  it('AC-011 in part: without a Ready task, it lists at most 10 stale tasks and counts all', async () => {
    for (let number = 1; number <= 12; number++) {
      await claimNew(`Task ${number}`);
      docket.advance(1);
    }
    const early = (await codex.use('next_task')).data;
    expect(early).toMatchObject({ task: null, stale: [], stale_total: 0 });
    docket.advance(120);
    const { data } = await codex.use('next_task');
    expect(data.task).toBeNull();
    expect(data.stale).toHaveLength(10);
    expect(data.stale[0]).toMatchObject({
      id: 'HARB-1',
      title: 'Task 1',
      category: 'active',
      holder: { ...CLAUDE, claim: 1 },
    });
    expect(data.stale_total).toBe(12);
    expect(data.next).toContain('take_over');
    await owner.task('HARB', 'Fresh');
    expect((await codex.use('next_task')).data.task?.id).toBe('HARB-13');
  });
});

describe('AC-020 in part: start_task', () => {
  it('claims a named Ready task, also when it is not the first one', async () => {
    await owner.task('HARB', 'First');
    const second = await owner.task('HARB', 'Second', 'Its text');
    const started = await claude.use('start_task', { task: second });
    expect(started.data).toMatchObject({
      task: { id: second, category: 'active', description: 'Its text' },
      notes: [],
    });
    expect(started.data.claim_id).toMatch(/^clm_/);
    expect(started.data.next).toContain('submit_for_review');
  });

  it('gives a task to one of two parallel calls, and names the holder to the other', async () => {
    const id = await owner.task('HARB', 'One winner');
    const answers = await Promise.all([
      claude.use('start_task', { task: id }),
      codex.use('start_task', { task: id }),
    ]);
    expect(answers.map(code).sort()).toEqual(['already_claimed', 'ok']);
    const winner = answers[0].ok ? 'Claude' : 'Codex';
    const loser = answers.find((answer) => !answer.ok);
    expect(loser?.data.error.message).toContain(winner);
  });

  it('refuses a task in Backlog, Done and Completed, and says why', async () => {
    const created = await claude.use('create_tasks', { tasks: [{ project: 'HARB', title: 'B' }] });
    const backlog = created.data.tasks[0].id;
    const { id, claim } = await claimNew('Done soon');
    await submit(claude, claim);
    await approve(codex, id);
    await finish(claude, claim);
    const states: [string, string][] = [
      [backlog, 'Backlog'],
      [id, 'Done'],
    ];
    for (const [task, name] of states) {
      const refused = await takeOver(codex, task);
      expect(code(refused)).toBe('not_startable');
      expect(refused.data.error.message).toContain(name);
    }
    await owner.post(`/api/tasks/${id}/complete`);
    expect((await takeOver(codex, id)).data.error.message).toContain('Completed');
    expect(code(await codex.use('start_task', { task: 'HARB-99' }))).toBe('not_found');
  });
});

describe('AC-021 in part: stale claims and takeovers', () => {
  it('permits a takeover at two hours, not one second before, in Active', async () => {
    const { id, claim } = await claimNew('Left alone');
    docket.advance(120 - SECOND);
    const early = await takeOver(codex, id);
    expect(code(early)).toBe('already_claimed');
    expect(early.data.error.message).toContain('Claude');
    expect(await read(`/api/tasks/${id}`)).toMatchObject({ stale: false });

    docket.advance(SECOND);
    expect(await read(`/api/tasks/${id}`)).toMatchObject({ stale: true });
    expect(await read('/api/home')).toMatchObject({ working: [{ id, stale: true }] });
    expect((await codex.use('get_task', { task: id })).data.task).toMatchObject({ stale: true });
    const plain = await codex.use('start_task', { task: id });
    expect(code(plain)).toBe('already_claimed');
    expect(plain.data.error.next).toContain('take_over');

    const taken = await takeOver(codex, id);
    expect(taken.data).toMatchObject({
      task: { id, category: 'active', holder: { ...CODEX, claim: 2 }, stale: false },
    });
    const old = await claude.use('log_progress', { claim_id: claim, note: 'Late' });
    expect(code(old)).toBe('claim_ended');
    expect(old.data.error.message).toContain('Codex');
    expect(code(await submit(codex, taken.data.claim_id))).toBe('ok');
  });

  it('keeps the category, the submission and its review in a takeover in Review', async () => {
    const { id, claim } = await claimNew('Almost done');
    await submit(claude, claim);
    await approve(codex, id);
    docket.advance(120 - SECOND);
    expect(code(await takeOver(codex, id))).toBe('already_claimed');
    docket.advance(SECOND);
    const taken = await takeOver(codex, id);
    expect(taken.data).toMatchObject({
      task: { category: 'review' },
      submission: { number: 1 },
      review: { outcome: 'approve' },
    });
    expect(taken.data.next).toContain('finish_task');
    expect(code(await finish(claude, claim))).toBe('claim_ended');
    expect(code(await finish(codex, taken.data.claim_id))).toBe('ok');
  });

  it('says what comes next after a takeover in Review without a review', async () => {
    const { id, claim } = await claimNew('Not reviewed');
    await submit(claude, claim);
    docket.advance(120);
    expect((await takeOver(codex, id)).data.next).toContain('record_review');
  });

  it('lets the holder continue with a stale claim, and then it is not stale', async () => {
    const { id, claim } = await claimNew('Long build');
    docket.advance(300);
    expect(code(await claude.use('log_progress', { claim_id: claim }))).toBe('ok');
    expect(await read(`/api/tasks/${id}`)).toMatchObject({ stale: false });
    expect(code(await takeOver(codex, id))).toBe('already_claimed');
  });

  it('counts a submission, a review and progress as activity, and nothing else', async () => {
    const { id, claim } = await claimNew('Busy');
    docket.advance(100);
    await submit(claude, claim);
    docket.advance(100);
    await approve(codex, id);
    docket.advance(100);
    await claude.use('log_progress', { claim_id: claim, note: 'Still here' });
    docket.advance(100);
    expect(code(await takeOver(codex, id))).toBe('already_claimed');
    await codex.use('get_task', { task: id });
    await claude.use('get_task', { task: id });
    docket.advance(20);
    expect(code(await takeOver(codex, id))).toBe('ok');
  });

  it('has one winner when a takeover and a call of the holder come together', async () => {
    const { id, claim } = await claimNew('Race');
    docket.advance(120);
    const [progress, takeover] = await Promise.all([
      claude.use('log_progress', { claim_id: claim }),
      takeOver(codex, id),
    ]);
    expect([
      ['ok', 'already_claimed'],
      ['claim_ended', 'ok'],
    ]).toContainEqual([code(progress), code(takeover)]);
  });

  it('gives a stale task to one of two parallel takeovers', async () => {
    const { id } = await claimNew('Two want it');
    docket.advance(120);
    const answers = await Promise.all([takeOver(claude, id), takeOver(codex, id)]);
    expect(answers.map(code).sort()).toEqual(['already_claimed', 'ok']);
  });
});
