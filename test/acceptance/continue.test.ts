// Slice 2: what an agent leaves for the next one, the moves between Backlog and Ready, and the
// update of the database.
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

async function claimNew(title: string): Promise<{ id: string; claim: string }> {
  const id = await owner.task('HARB', title);
  const started = await claude.use('start_task', { task: id });
  expect(code(started)).toBe('ok');
  return { id, claim: started.data.claim_id };
}

async function read(path: string): Promise<unknown> {
  return (await owner.get(path)).json();
}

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

  it('AC-015 in part: the longest inputs still fit into one answer, with the newest note', async () => {
    const quotes = (count: number): string => '"'.repeat(count);
    await owner.project(quotes(100), 'LONG');
    const task = { project: 'LONG', title: quotes(200) };
    const long = { ...task, description: quotes(5_000) };
    const created = await claude.use('create_tasks', { tasks: [long] });
    const { id } = created.data.tasks[0];
    await claude.use('move_task', { task: id, to: 'ready' });
    const { claim_id: claim } = (await claude.use('next_task')).data;
    await claude.use('log_progress', { claim_id: claim, note: quotes(1_000) });
    const handIn = { claim_id: claim, revision: quotes(200), note: quotes(500) };
    expect(code(await claude.use('submit_for_review', handIn))).toBe('ok');
    const review = {
      task: id,
      submission: 1,
      reviewer: quotes(100),
      outcome: 'request_changes',
      findings: Array.from({ length: 10 }, () => quotes(200)),
    };
    expect(code(await codex.use('record_review', review))).toBe('ok');
    docket.advance(120);
    for (const answer of [await codex.use('get_task', { task: id }), await takeOver(codex, id)]) {
      expect(answer.data.task?.description).toBe(quotes(5_000));
      expect(answer.data.notes).toHaveLength(1);
      expect(JSON.stringify(answer.data).length).toBeLessThanOrEqual(20_000);
    }

    // One character more, or a character that needs more space, is refused with the field.
    const refused: [string, Record<string, unknown>, string][] = [
      ['create_tasks', { tasks: [{ ...task, description: quotes(5_001) }] }, 'description'],
      ['create_tasks', { tasks: [{ ...task, title: 'Two\nlines' }] }, 'title'],
      ['log_progress', { claim_id: claim, note: quotes(1_001) }, 'note'],
      ['submit_for_review', { ...handIn, note: quotes(501) }, 'note'],
      ['submit_for_review', { ...handIn, revision: 'a\u0001b' }, 'revision'],
      ['record_review', { ...review, findings: Array(11).fill(quotes(200)) }, 'findings'],
    ];
    for (const [name, input, field] of refused) {
      const { data } = await claude.use(name, input);
      expect(data.error).toMatchObject({ code: 'invalid_input' });
      expect(data.error.message).toContain(field);
    }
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
    // R-064: a reason reopens a finished task.
    const withoutReason = ['invalid_input', 'not_allowed'];
    expect(await both()).toEqual(withoutReason);
    await owner.post(`/api/tasks/${id}/state`, { to: 'done' });
    expect(await both()).toEqual(withoutReason);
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
