// Slice 4: an agent asks the owner, and the owner answers. Three failed reviews ask too.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Agent, Docket, type Answer, type Owner } from '../support/docket.ts';
import { approve, code, finish, requestChanges, submit, takeOver } from '../support/steps.ts';

let docket: Docket;
let owner: Owner;
let claude: Agent;
let codex: Agent;

const CLAUDE = { kind: 'agent', name: 'Claude' };
const OWNER = { kind: 'owner' };
const SYSTEM = { kind: 'system' };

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

async function answer(id: string, question: number, text: string): Promise<Answer> {
  return owner.post(`/api/tasks/${id}/answer`, { question, text });
}

/** Claims, submits and gets a request for changes, once for each number. */
async function fail(id: string, claim: string, submissions: number[]): Promise<void> {
  for (const submission of submissions) {
    expect((await submit(claude, claim)).data.submission).toBe(submission);
    expect(code(await requestChanges(codex, id, submission))).toBe('ok');
  }
}

describe('AC-022 in part: a question to the owner', () => {
  it('ends the claim, waits for the answer, and then comes first with it', async () => {
    const { id, claim } = await claimNew('Which map');
    const asked = await claude.use('ask_owner', {
      claim_id: claim,
      question: 'Which map do you want?',
      options: ['Vector', 'Satellite'],
    });
    expect(asked.data).toMatchObject({ task: id, category: 'ready' });
    expect(code(await submit(claude, claim))).toBe('claim_ended');
    docket.advance(12);

    const question = {
      number: 1,
      by: { ...CLAUDE, claim: 1 },
      at: '2027-01-04T09:00:00.000Z',
      text: 'Which map do you want?',
      options: [
        { answer: 'Vector', result: null },
        { answer: 'Satellite', result: null },
      ],
      findings: [],
    };
    expect(await read('/api/home')).toMatchObject({
      waiting: 1,
      questions: [{ id, minutes: 12, needs_you: true, category: 'ready', question }],
      done: [],
      working: [],
    });
    expect(await read('/api/projects/HARB')).toMatchObject({ tasks: [{ id, needs_you: true }] });
    const { findings: _, ...forAgents } = question;
    const seen = (await codex.use('get_task', { task: id })).data;
    // Agents get no field without a value here.
    const options = [{ answer: 'Vector' }, { answer: 'Satellite' }];
    expect(seen.open_question).toEqual({ ...forAgents, options });
    expect(seen.owner_reply).toBeNull();

    // Not startable, while an urgent task that is not returned would come first.
    expect((await codex.use('next_task')).data.task).toBeNull();
    const started = await codex.use('start_task', { task: id });
    expect(code(started)).toBe('not_startable');
    expect(started.data.error.message).toContain('answer');
    const urgent = await owner.task('HARB', 'Urgent', '', { priority: 'urgent' });

    expect((await answer(id, 1, 'Vector, but dark')).status).toBe(200);
    expect(await read('/api/home')).toMatchObject({ waiting: 0, questions: [] });
    docket.advance(1);
    const next = await codex.use('next_task');
    expect(next.data).toMatchObject({
      task: { id, category: 'active' },
      open_question: null,
      owner_reply: {
        kind: 'answer',
        question: 'Which map do you want?',
        text: 'Vector, but dark',
        at: '2027-01-04T09:12:00.000Z',
      },
      left_out: [],
    });
    expect(next.data.next).toContain('owner_reply');
    expect((await claude.use('next_task')).data.task?.id).toBe(urgent);
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      needs_you: false,
      question: null,
      activity: [
        { text: 'Started the work' },
        { by: OWNER, text: 'Answered', details: ['Vector, but dark'] },
        {
          by: { ...CLAUDE, claim: 1 },
          text: 'Asked you',
          details: ['Which map do you want?', 'Vector', 'Satellite'],
        },
        { text: 'Started the work' },
        { text: 'Created in Ready' },
      ],
    });
  });

  it('works from Review and makes the approval invalid', async () => {
    const { id, claim } = await claimNew('Asked in Review');
    await submit(claude, claim);
    await approve(codex, id);
    expect(code(await claude.use('ask_owner', { claim_id: claim, question: 'Is it fine?' }))).toBe(
      'ok',
    );
    await answer(id, 1, 'Yes');
    const { claim_id: second } = (await claude.use('next_task')).data;
    expect(code(await finish(claude, second))).toBe('not_ready_to_finish');
  });

  it('accepts one answer, only for the open question, and only with text', async () => {
    const { id, claim } = await claimNew('Two questions');
    expect((await answer(id, 1, 'Too early')).status).toBe(409);
    await claude.use('ask_owner', { claim_id: claim, question: 'First?' });
    for (const text of ['', '   ']) {
      expect((await answer(id, 1, text)).status).toBe(400);
    }
    // The form of a page sends each field as a text.
    const form = { question: '1', text: 'One' };
    expect((await owner.post(`/api/tasks/${id}/answer`, form)).status).toBe(200);
    expect((await answer(id, 1, 'Again')).status).toBe(409);
    const { claim_id: second } = (await claude.use('next_task')).data;
    await claude.use('ask_owner', { claim_id: second, question: 'Second?' });
    expect((await answer(id, 1, 'For the first')).status).toBe(409);
    expect((await answer(id, 2, 'Two')).status).toBe(200);
    expect((await claude.use('next_task')).data.owner_reply).toMatchObject({
      question: 'Second?',
      text: 'Two',
    });
  });

  it('gives the agent the note beside the answer, and shows both in the activity', async () => {
    const { id, claim } = await claimNew('With a note');
    await claude.use('ask_owner', { claim_id: claim, question: 'Which?', options: ['Vector'] });
    const post = async (more: object): Promise<number> =>
      (await owner.post(`/api/tasks/${id}/answer`, { question: 1, text: 'Vector', ...more }))
        .status;
    expect(await post({ note: ' ' })).toBe(400);
    // Both together have the space of one answer.
    expect(await post({ note: 'n'.repeat(1_195) })).toBe(400);
    expect(await read(`/api/tasks/${id}`)).toMatchObject({ needs_you: true });
    expect(await post({ note: 'But dark' })).toBe(200);
    expect((await codex.use('get_task', { task: id })).data.owner_reply).toEqual({
      kind: 'answer',
      question: 'Which?',
      text: 'Vector',
      note: 'But dark',
      at: '2027-01-04T09:00:00.000Z',
    });
    docket.advance(1);
    const { claim_id: second } = (await claude.use('next_task')).data;
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      activity: [
        { text: 'Started the work' },
        { text: 'Answered', details: ['Vector', 'But dark'] },
        {},
        {},
        {},
      ],
    });
    await claude.use('ask_owner', { claim_id: second, question: 'And now?' });
    expect((await answer(id, 2, 'Go on')).status).toBe(200);
    expect((await claude.use('next_task')).data.owner_reply).toMatchObject({
      text: 'Go on',
      note: null,
    });
  });

  it('refuses a question without a claim, without text and with six options', async () => {
    const { claim } = await claimNew('Limits');
    const ask = async (more: Record<string, unknown>): Promise<string> =>
      code(await claude.use('ask_owner', { claim_id: claim, question: 'Q?', ...more }));
    expect(await ask({ question: ' ' })).toBe('invalid_input');
    expect(await ask({ options: Array.from({ length: 6 }, () => 'o') })).toBe('invalid_input');
    expect(await ask({ claim_id: 'clm_wrong' })).toBe('claim_ended');
    expect(code(await codex.use('ask_owner', { claim_id: claim, question: 'Q?' }))).toBe(
      'claim_ended',
    );
    expect(await ask({ options: ['a', 'b', 'c', 'd', 'e'] })).toBe('ok');
  });

  it.each([
    ['complete', 'completed'],
    ['cancel', 'cancelled'],
  ])('closes without an answer when the owner decides to %s', async (action, category) => {
    const { id, claim } = await claimNew('Closed');
    await claude.use('ask_owner', { claim_id: claim, question: 'Which one?' });
    docket.advance(1);
    expect((await owner.post(`/api/tasks/${id}/${action}`)).status).toBe(200);
    expect(await read('/api/home')).toMatchObject({ waiting: 0, questions: [] });
    const page = (await read(`/api/tasks/${id}`)) as { activity: unknown[] };
    expect(page).toMatchObject({ category, question: null, needs_you: false });
    expect(page.activity).toContainEqual(
      expect.objectContaining({ text: 'Closed the question without an answer' }),
    );
    expect((await answer(id, 1, 'Too late')).status).toBe(409);
    expect((await codex.use('get_task', { task: id })).data.owner_reply).toBeNull();
  });
});

describe('AC-070 in part: an open question belongs to the owner', () => {
  it('refuses each move and the cancellation by an agent', async () => {
    const asked = await claimNew('Asked');
    await claude.use('ask_owner', { claim_id: asked.claim, question: 'Which one?' });
    const failed = await claimNew('Failed');
    await fail(failed.id, failed.claim, [1, 2, 3]);
    for (const task of [asked.id, failed.id]) {
      for (const to of ['backlog', 'ready']) {
        expect(code(await codex.use('move_task', { task, to }))).toBe('not_allowed');
      }
      const cancelled = await codex.use('cancel_task', { task, reason: 'No use' });
      expect(code(cancelled)).toBe('not_allowed');
    }
    expect(await read('/api/home')).toMatchObject({
      waiting: 2,
      questions: [{ id: asked.id }, { id: failed.id }],
    });
  });
});

describe('AC-024: three failed reviews in a row', () => {
  it('ask the owner with the findings and end the claim', async () => {
    const { id, claim } = await claimNew('Three times');
    await fail(id, claim, [1, 2]);
    expect(await read(`/api/tasks/${id}`)).toMatchObject({ category: 'active', needs_you: false });
    await submit(claude, claim);
    docket.advance(1);
    const third = await requestChanges(codex, id, 3);
    expect(third.data).toMatchObject({ task: id, category: 'ready' });
    expect(third.data.next).toContain('owner');

    const page = (await read(`/api/tasks/${id}`)) as { question: { text: string } };
    expect(page).toMatchObject({
      category: 'ready',
      holder: null,
      needs_you: true,
      question: { number: 1, by: SYSTEM, options: [], findings: ['Finding 3'] },
      activity: [
        { by: SYSTEM, text: 'Asked you' },
        { by: SYSTEM, text: 'Moved to Ready' },
        { text: 'Requested changes as R', details: ['Finding 3'] },
        { text: 'Submission 3' },
        { by: SYSTEM, text: 'Moved to Active' },
        { text: 'Requested changes as R', details: ['Finding 2'] },
        { text: 'Submission 2' },
        { by: SYSTEM, text: 'Moved to Active' },
        { text: 'Requested changes as R', details: ['Finding 1'] },
        { text: 'Submission 1' },
        { text: 'Started the work' },
        { text: 'Created in Ready' },
      ],
    });
    const ended = await submit(claude, claim);
    expect(code(ended)).toBe('claim_ended');
    expect(ended.data.error.message).toMatch(/three reviews/i);
    expect((await codex.use('next_task')).data.task).toBeNull();
  });

  it('count over a release and a takeover', async () => {
    const { id, claim } = await claimNew('Handed on');
    await fail(id, claim, [1]);
    await claude.use('release_task', { claim_id: claim, note: 'I stop' });
    const { claim_id: second } = (await codex.use('next_task')).data;
    await submit(codex, second);
    await requestChanges(codex, id, 2);
    docket.advance(120);
    const { claim_id: third } = (await takeOver(claude, id)).data;
    await fail(id, third, [3]);
    expect(await read(`/api/tasks/${id}`)).toMatchObject({ category: 'ready', needs_you: true });
  });

  it('start again after an approval', async () => {
    const { id, claim } = await claimNew('Approved');
    await fail(id, claim, [1, 2]);
    await submit(claude, claim);
    await approve(codex, id, 3);
    await fail(id, claim, [4, 5]);
    expect(await read(`/api/tasks/${id}`)).toMatchObject({ category: 'active', needs_you: false });
    await fail(id, claim, [6]);
    expect(await read(`/api/tasks/${id}`)).toMatchObject({ needs_you: true });
  });

  it('start again after an answer', async () => {
    const { id, claim } = await claimNew('Answered');
    await fail(id, claim, [1, 2]);
    await claude.use('ask_owner', { claim_id: claim, question: 'How?' });
    await answer(id, 1, 'Like this');
    const { claim_id: second } = (await claude.use('next_task')).data;
    await fail(id, second, [3, 4]);
    expect(await read(`/api/tasks/${id}`)).toMatchObject({ category: 'active', needs_you: false });
    await fail(id, second, [5]);
    expect(await read(`/api/tasks/${id}`)).toMatchObject({ question: { number: 2 } });
  });

  it('start again after a move by the owner', async () => {
    const { id, claim } = await claimNew('Moved');
    await fail(id, claim, [1, 2]);
    await owner.post(`/api/tasks/${id}/cancel`);
    await owner.post(`/api/tasks/${id}/reopen`);
    const { claim_id: second } = (await claude.use('next_task')).data;
    await fail(id, second, [3, 4]);
    expect(await read(`/api/tasks/${id}`)).toMatchObject({ category: 'active', needs_you: false });
  });
});
