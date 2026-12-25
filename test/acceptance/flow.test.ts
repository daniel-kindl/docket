import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Agent, Docket, type Owner, type ToolResult } from '../support/docket.ts';

let docket: Docket;
let owner: Owner;
let claude: Agent;
let codex: Agent;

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

/** Takes the next task to Review and returns what the next steps need. */
async function toReview(title: string): Promise<{ id: string; claim: string; submission: number }> {
  const id = await owner.task('HARB', title);
  const next = await claude.use('next_task');
  expect(next.data.task?.id).toBe(id);
  const submitted = await claude.use('submit_for_review', {
    claim_id: next.data.claim_id,
    revision: 'abc1234',
  });
  expect(submitted.ok).toBe(true);
  return { id, claim: next.data.claim_id, submission: submitted.data.submission };
}

async function finish(claim: string): Promise<ToolResult> {
  return claude.use('finish_task', {
    claim_id: claim,
    summary: 'It works.',
    how_to_check: 'Open it.',
    ui_change: false,
  });
}

describe('the flow of a task', () => {
  it('AC-010: takes four calls from Ready to Done, and the owner completes it', async () => {
    const id = await owner.task('HARB', 'Show tide times', 'For the selected harbor');

    const next = await claude.use('next_task');
    expect(next.ok).toBe(true);
    expect(next.data.task).toMatchObject({
      id,
      title: 'Show tide times',
      description: 'For the selected harbor',
      category: 'active',
      created_by: { kind: 'owner' },
    });
    expect(next.data.next).toContain('submit_for_review');

    const submitted = await claude.use('submit_for_review', {
      claim_id: next.data.claim_id,
      revision: 'abc1234',
      note: 'Please look at the time zone',
    });
    expect(submitted.data).toMatchObject({ task: id, category: 'review', submission: 1 });
    expect(submitted.data.next).toContain('record_review');

    const seen = await codex.use('get_task', { task: id });
    expect(seen.data.submission).toMatchObject({
      number: 1,
      revision: 'abc1234',
      note: 'Please look at the time zone',
    });

    const reviewed = await codex.use('record_review', {
      task: id,
      submission: 1,
      reviewer: 'Codex reviewer',
      outcome: 'approve',
    });
    expect(reviewed.data).toMatchObject({ task: id, category: 'review' });
    expect(reviewed.data.next).toContain('finish_task');

    const finished = await claude.use('finish_task', {
      claim_id: next.data.claim_id,
      summary: 'The map shows the next tides.',
      how_to_check: 'Open the map.',
      ui_change: false,
    });
    expect(finished.data).toMatchObject({ task: id, category: 'done' });

    const home = (await owner.get('/api/home')).json() as { done: { id: string }[] };
    expect(home.done.map((task) => task.id)).toEqual([id]);

    expect((await owner.post(`/api/tasks/${id}/complete`)).status).toBe(200);
    await docket.restart();
    const after = (await owner.get(`/api/tasks/${id}`)).json();
    expect(after).toMatchObject({
      id,
      category: 'completed',
      handover: { summary: 'The map shows the next tides.', how_to_check: 'Open the map.' },
      reviews: [{ submission: 1, outcome: 'approve', reviewer: 'Codex reviewer' }],
    });
  });

  it('says so when there is no work', async () => {
    const next = await claude.use('next_task');
    expect(next.ok).toBe(true);
    expect(next.data.task).toBeNull();
    expect(next.data).not.toHaveProperty('claim_id');
  });

  it('gives the oldest task first and each task to one agent', async () => {
    const first = await owner.task('HARB', 'First');
    const second = await owner.task('HARB', 'Second');
    const answers = await Promise.all([
      claude.use('next_task'),
      codex.use('next_task'),
      claude.use('next_task'),
    ]);
    const ids = answers.map((answer) => answer.data.task?.id);
    expect(ids.filter((id) => id !== undefined).sort()).toEqual([first, second].sort());
  });

  it('AC-004 in part: a task of an agent waits in Backlog until the owner releases it', async () => {
    const created = await claude.use('create_tasks', {
      tasks: [{ project: 'HARB', title: 'An idea of an agent', description: 'Maybe' }],
    });
    expect(created.ok).toBe(true);
    const { id } = created.data.tasks[0];
    expect(created.data.tasks[0].category).toBe('backlog');
    expect((await codex.use('next_task')).data.task).toBeNull();

    expect((await owner.post(`/api/tasks/${id}/release`)).status).toBe(200);
    const next = await codex.use('next_task');
    expect(next.data.task).toMatchObject({
      id,
      created_by: { kind: 'agent', name: 'Claude' },
    });
  });

  it('creates all tasks of a call or none', async () => {
    const before = (await owner.get('/api/projects/HARB')).json() as { tasks: unknown[] };
    const created = await claude.use('create_tasks', {
      tasks: [
        { project: 'HARB', title: 'Good' },
        { project: 'NOPE', title: 'Bad' },
      ],
    });
    expect(created.ok).toBe(false);
    expect(created.data.error.code).toBe('not_found');
    expect(created.data.error.message).toContain('NOPE');
    const after = (await owner.get('/api/projects/HARB')).json() as { tasks: unknown[] };
    expect(after.tasks).toHaveLength(before.tasks.length);
  });

  it('refuses each step that comes too early, and names the right one', async () => {
    const id = await owner.task('HARB', 'Too early');
    const { claim_id: claim } = (await claude.use('next_task')).data;

    const noSubmission = await finish(claim);
    expect(noSubmission.data.error.code).toBe('not_ready_to_finish');
    expect(noSubmission.data.error.next).toContain('submit_for_review');

    await claude.use('submit_for_review', { claim_id: claim, revision: 'r1' });
    const noReview = await finish(claim);
    expect(noReview.data.error.code).toBe('not_ready_to_finish');
    expect(noReview.data.error.next).toContain('record_review');

    const task = (await owner.get(`/api/tasks/${id}`)).json();
    expect(task).toMatchObject({ category: 'review', handover: null });
    expect((await owner.post(`/api/tasks/${id}/complete`)).status).toBe(200);
  });

  it('a request for changes goes back to Active, and only a new approval allows Done', async () => {
    const { id, claim, submission } = await toReview('With findings');
    const bare = { task: id, submission, reviewer: 'R', outcome: 'request_changes' };
    expect((await codex.use('record_review', bare)).data.error.code).toBe('invalid_input');

    const refused = await codex.use('record_review', { ...bare, findings: ['Wrong time zone'] });
    expect(refused.data.category).toBe('active');
    expect((await finish(claim)).data.error.code).toBe('not_ready_to_finish');
    const context = await claude.use('get_task', { task: id });
    expect(context.data.review).toMatchObject({
      outcome: 'request_changes',
      findings: ['Wrong time zone'],
    });

    const again = await claude.use('submit_for_review', { claim_id: claim, revision: 'r2' });
    expect(again.data.submission).toBe(2);
    const old = { task: id, submission: 1, reviewer: 'R', outcome: 'approve' };
    expect((await codex.use('record_review', old)).data.error.code).toBe('submission_outdated');
    expect((await codex.use('record_review', { ...old, submission: 2 })).ok).toBe(true);
    const second = await codex.use('record_review', { ...old, submission: 2 });
    expect(second.data.error.code).toBe('submission_outdated');

    expect((await finish(claim)).data.category).toBe('done');
  });

  it('an approval does not count for a later submission', async () => {
    const { id, claim, submission } = await toReview('New work after the approval');
    await codex.use('record_review', { task: id, submission, reviewer: 'R', outcome: 'approve' });
    await claude.use('submit_for_review', { claim_id: claim, revision: 'later' });
    expect((await finish(claim)).data.error.code).toBe('not_ready_to_finish');
  });

  it('a UI change needs an image, which this version cannot store yet', async () => {
    const { id, claim, submission } = await toReview('A UI change');
    await codex.use('record_review', { task: id, submission, reviewer: 'R', outcome: 'approve' });
    const result = await claude.use('finish_task', {
      claim_id: claim,
      summary: 's',
      how_to_check: 'c',
      ui_change: true,
    });
    expect(result.data.error.code).toBe('not_ready_to_finish');
    expect(result.data.error.message).toContain('image');
  });

  it('AC-020 in part: only the claim allows its steps, and no answer shows it again', async () => {
    const { id, claim, submission } = await toReview('Secret claim');
    const wrong = await codex.use('submit_for_review', { claim_id: 'clm_wrong', revision: 'x' });
    expect(wrong.data.error.code).toBe('claim_ended');
    const seen = [
      await codex.use('get_task', { task: id }),
      await claude.use('get_task', { task: id }),
      await codex.use('record_review', { task: id, submission, reviewer: 'R', outcome: 'approve' }),
    ];
    expect(JSON.stringify(seen)).not.toContain(claim);
    expect((await owner.get(`/api/tasks/${id}`)).text).not.toContain(claim);
    expect(docket.storedBytes()).not.toContain(claim);
    expect(docket.log).not.toContain(claim);

    expect((await finish(claim)).ok).toBe(true);
    expect((await finish(claim)).data.error.code).toBe('claim_ended');
  });

  it('AC-020 in part: a claim_id does not work with the key of another agent', async () => {
    const { id, claim, submission } = await toReview('Stolen claim');
    await codex.use('record_review', { task: id, submission, reviewer: 'R', outcome: 'approve' });
    const stolen = [
      await codex.use('submit_for_review', { claim_id: claim, revision: 'x' }),
      await codex.use('finish_task', {
        claim_id: claim,
        summary: 's',
        how_to_check: 'c',
        ui_change: false,
      }),
    ];
    expect(stolen.map((result) => result.data.error.code)).toEqual(['claim_ended', 'claim_ended']);
    expect((await finish(claim)).ok).toBe(true);
  });

  it('a task that the owner completes ends the claim', async () => {
    const { id, claim } = await toReview('Completed early');
    expect((await owner.post(`/api/tasks/${id}/complete`)).status).toBe(200);
    expect((await finish(claim)).data.error.code).toBe('claim_ended');
    expect((await owner.post(`/api/tasks/${id}/complete`)).status).toBe(409);
  });
});
