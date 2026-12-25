// Slice 2: several agents at the same time, and one continues the work of another.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Agent, Docket, type Owner, type ToolResult } from '../support/docket.ts';

let docket: Docket;
let owner: Owner;
let claude: Agent;
let codex: Agent;
let claudeKey: string;

const CLAUDE = { kind: 'agent', name: 'Claude' };
const CODEX = { kind: 'agent', name: 'Codex' };
const SECOND = 1 / 60;

async function open(options: { database?: string } = {}): Promise<void> {
  docket = await Docket.start(options);
  owner = await docket.login();
}

beforeEach(async () => {
  await open();
  claudeKey = (await owner.key('Claude')).key;
  claude = await Agent.connect(docket, claudeKey);
  codex = await Agent.connect(docket, (await owner.key('Codex')).key);
  await owner.project('Harbor', 'HARB');
});

afterEach(async () => {
  await docket.stop();
});

/** The code of a refused call, or `ok`. */
function code(result: ToolResult): string {
  return result.ok ? 'ok' : result.data.error.code;
}

async function claimNew(title: string): Promise<{ id: string; claim: string }> {
  const id = await owner.task('HARB', title);
  const started = await claude.use('start_task', { task: id });
  expect(code(started)).toBe('ok');
  return { id, claim: started.data.claim_id };
}

async function submit(agent: Agent, claim: string): Promise<ToolResult> {
  return agent.use('submit_for_review', { claim_id: claim, revision: 'r1' });
}

async function approve(agent: Agent, task: string, submission = 1): Promise<ToolResult> {
  return agent.use('record_review', { task, submission, reviewer: 'R', outcome: 'approve' });
}

async function finish(agent: Agent, claim: string): Promise<ToolResult> {
  return agent.use('finish_task', {
    claim_id: claim,
    summary: 'It works.',
    how_to_check: 'Open it.',
    ui_change: false,
  });
}

async function takeOver(agent: Agent, task: string): Promise<ToolResult> {
  return agent.use('start_task', { task, take_over: true });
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

describe('AC-012 in part: notes for the next agent', () => {
  it('returns notes of earlier claims after a release and after a takeover', async () => {
    const { id, claim } = await claimNew('Handed on');
    await claude.use('log_progress', { claim_id: claim, note: 'The parser is done' });
    docket.advance(5);
    const released = await claude.use('release_task', {
      claim_id: claim,
      note: 'I have no access to the chart',
    });
    expect(released.data).toMatchObject({ task: id, category: 'ready' });

    const next = await codex.use('next_task');
    expect(next.data.notes).toEqual([
      {
        by: { ...CLAUDE, claim: 1 },
        at: '2027-01-04T09:05:00.000Z',
        text: 'I have no access to the chart',
      },
      { by: { ...CLAUDE, claim: 1 }, at: '2027-01-04T09:00:00.000Z', text: 'The parser is done' },
    ]);
    expect(next.data.notes_left_out).toBe(0);
    await codex.use('log_progress', { claim_id: next.data.claim_id, note: 'Asked for access' });
    docket.advance(120);
    const taken = await takeOver(claude, id);
    expect(taken.data.notes[0]).toMatchObject({
      by: { ...CODEX, claim: 2 },
      text: 'Asked for access',
    });
    expect(taken.data.notes).toHaveLength(3);
  });

  it('ends the claim and the submission with a release', async () => {
    const { id, claim } = await claimNew('Approved, then released');
    await submit(claude, claim);
    await approve(codex, id);
    await claude.use('release_task', { claim_id: claim, note: 'I must stop' });
    const ended = await finish(claude, claim);
    expect(code(ended)).toBe('claim_ended');
    expect(ended.data.error.message).toContain('released');
    expect(code(await approve(codex, id))).toBe('submission_outdated');

    const again = await codex.use('start_task', { task: id });
    expect(code(await finish(codex, again.data.claim_id))).toBe('not_ready_to_finish');
    expect((await submit(codex, again.data.claim_id)).data.submission).toBe(2);
    expect(code(await finish(codex, again.data.claim_id))).toBe('not_ready_to_finish');
  });

  it('keeps an answer under 20,000 characters, with the newest notes and a count', async () => {
    const { id, claim } = await claimNew('Many notes');
    for (let number = 1; number <= 30; number++) {
      const note = `${number} `.padEnd(1_000, '"');
      expect(code(await claude.use('log_progress', { claim_id: claim, note }))).toBe('ok');
    }
    const { data } = await codex.use('get_task', { task: id });
    expect(JSON.stringify(data).length).toBeLessThanOrEqual(20_000);
    expect(data.notes[0]?.text).toMatch(/^30 /);
    expect(data.notes.length).toBeGreaterThan(5);
    expect(data.notes.length + data.notes_left_out).toBe(30);
    const page = (await read(`/api/tasks/${id}`)) as { activity: unknown[] };
    expect(page.activity).toHaveLength(32);
  });

  it('needs a claim_id, which no answer repeats', async () => {
    const { id, claim } = await claimNew('Secret');
    const second = await Agent.connect(docket, claudeKey);
    const answers = [
      await claude.use('log_progress', { claim_id: claim, note: 'Hello' }),
      await second.use('get_task', { task: id }),
      await second.use('start_task', { task: id }),
      await second.use('next_task'),
      await claude.use('release_task', { claim_id: claim, note: 'Bye' }),
    ];
    expect(JSON.stringify(answers)).not.toContain(claim);
    expect(docket.storedBytes()).not.toContain(claim);
    for (const name of ['log_progress', 'release_task']) {
      const wrong = await claude.use(name, { claim_id: 'clm_wrong', note: 'x' });
      expect(code(wrong)).toBe('claim_ended');
    }
  });
});

describe('AC-070 in part: agents decide what is Ready', () => {
  it('moves a task to Ready for another agent, and back to Backlog', async () => {
    const created = await claude.use('create_tasks', {
      tasks: [
        { project: 'HARB', title: 'One' },
        { project: 'HARB', title: 'Two' },
      ],
    });
    expect(created.data.next).toContain('move_task');
    const moved = await claude.use('move_task', { task: 'HARB-1', to: 'ready' });
    expect(moved.data).toMatchObject({ task: 'HARB-1', category: 'ready' });
    await claude.use('move_task', { task: 'HARB-2', to: 'ready' });
    expect((await codex.use('next_task')).data.task?.id).toBe('HARB-1');
    const back = await codex.use('move_task', { task: 'HARB-2', to: 'backlog' });
    expect(back.data).toMatchObject({ task: 'HARB-2', category: 'backlog' });
    expect((await codex.use('next_task')).data.task).toBeNull();
    expect(await read('/api/tasks/HARB-2')).toMatchObject({
      activity: [
        { by: CODEX, text: 'Moved to Backlog' },
        { by: CLAUDE, text: 'Moved to Ready' },
        { by: CLAUDE, text: 'Created in Backlog' },
      ],
    });
  });

  it('refuses each other move', async () => {
    const { id, claim } = await claimNew('Moves');
    const both = async (): Promise<string[]> => [
      code(await codex.use('move_task', { task: id, to: 'ready' })),
      code(await claude.use('move_task', { task: id, to: 'backlog' })),
    ];
    const refused = ['not_allowed', 'not_allowed'];
    expect(await both()).toEqual(refused);
    await submit(claude, claim);
    expect(await both()).toEqual(refused);
    await approve(codex, id);
    await finish(claude, claim);
    expect(await both()).toEqual(refused);
    await owner.post(`/api/tasks/${id}/complete`);
    expect(await both()).toEqual(refused);
    expect(await read(`/api/tasks/${id}`)).toMatchObject({ category: 'completed' });

    const ready = await owner.task('HARB', 'Is Ready');
    expect(code(await codex.use('move_task', { task: ready, to: 'ready' }))).toBe('not_allowed');
    for (const to of ['active', 'review', 'done', 'completed', 'cancelled']) {
      expect(code(await codex.use('move_task', { task: ready, to }))).toBe('invalid_input');
    }
  });
});

it('shows a takeover, a note and a release in the activity and in the log', async () => {
  const { id, claim } = await claimNew('History');
  docket.advance(10);
  await claude.use('log_progress', { claim_id: claim, note: 'Half of it works' });
  await claude.use('log_progress', { claim_id: claim });
  docket.advance(130);
  const { claim_id: second } = (await takeOver(codex, id)).data;
  docket.advance(20);
  await codex.use('release_task', { claim_id: second, note: 'Needs a chart' });
  docket.advance(3);
  expect(await read(`/api/tasks/${id}`)).toMatchObject({
    category: 'ready',
    holder: null,
    stale: false,
    steps: [
      { category: 'ready', state: 'current', minutes: 3 },
      { category: 'active', state: 'open' },
      { category: 'review', state: 'open' },
      { category: 'done', state: 'open' },
      { category: 'completed', state: 'open' },
    ],
    activity: [
      { by: { ...CODEX, claim: 2 }, text: 'Gave the task back', details: ['Needs a chart'] },
      { by: { ...CODEX, claim: 2 }, text: 'Took the task over', details: [] },
      { by: { ...CLAUDE, claim: 1 }, text: 'Progress', details: ['Half of it works'] },
      { by: { ...CLAUDE, claim: 1 }, text: 'Started the work', details: [] },
      { text: 'Created in Ready' },
    ],
  });
  const third = (await claude.use('start_task', { task: id })).data.claim_id;
  await submit(claude, third);
  expect(await read(`/api/tasks/${id}`)).toMatchObject({
    steps: [
      { category: 'ready', state: 'passed', minutes: 3 },
      { category: 'active', state: 'passed', by: { ...CLAUDE, claim: 3 }, minutes: 160 },
      { category: 'review', state: 'current' },
      {},
      {},
    ],
  });

  const logged = (): unknown[] =>
    docket.log
      .split('\n')
      .filter((line) => line.startsWith('{'))
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((entry) => entry['id'] === id && entry['actor'] === 'agent')
      .map(({ name, claim: number, action, result }) => [name, number, action, result]);
  await expect.poll(logged).toEqual([
    ['Claude', 1, 'start_task', 'ok'],
    ['Claude', 1, 'log_progress', 'ok'],
    ['Claude', 1, 'log_progress', 'ok'],
    ['Codex', 2, 'start_task', 'ok'],
    ['Codex', 2, 'release_task', 'ok'],
    ['Claude', 3, 'start_task', 'ok'],
    ['Claude', 3, 'submit_for_review', 'ok'],
  ]);
  expect(docket.log).not.toContain('Half of it works');
});

it('AC-060 in part: updates a database of version 1 and keeps its data', async () => {
  await docket.stop();
  await open({ database: 'version-1.sql' });
  codex = await Agent.connect(docket, (await owner.key('New agent')).key);
  expect(await read('/api/tasks/HARB-1')).toMatchObject({
    category: 'done',
    priority: 'normal',
    due: null,
    handover: { summary: 'It works.' },
  });
  // The last activity of this claim is the review at 10:40. The clock starts at 09:00.
  docket.advance(100 + 120 - SECOND);
  expect(code(await takeOver(codex, 'HARB-2'))).toBe('already_claimed');
  docket.advance(SECOND);
  const taken = await takeOver(codex, 'HARB-2');
  expect(taken.data).toMatchObject({ task: { description: 'Text' }, review: { submission: 1 } });
  expect(code(await finish(codex, taken.data.claim_id))).toBe('ok');
  await docket.restart();
  expect((await codex.use('next_task')).data.task?.id).toBe('HARB-3');
});
