import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Agent, Docket, type Owner } from '../support/docket.ts';
import { code, finish } from '../support/steps.ts';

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

/** Claims a new task and returns what the next steps need. */
async function claimNew(title: string): Promise<{ id: string; claim: string }> {
  const id = await owner.task('HARB', title);
  const next = await claude.use('start_task', { task: id });
  expect(code(next)).toBe('ok');
  return { id, claim: next.data.claim_id };
}

async function read(id: string): Promise<unknown> {
  return (await owner.get(`/api/tasks/${id}`)).json();
}

describe('the flow of a task', () => {
  it('AC-010: takes two calls from Ready to Completed', async () => {
    const id = await owner.task('HARB', 'Show tide times', 'For the selected harbor');
    const next = await claude.use('next_task');
    expect(next.data.task).toMatchObject({
      id,
      title: 'Show tide times',
      description: 'For the selected harbor',
      category: 'active',
      created_by: { kind: 'owner' },
      waits_for_merge: false,
    });
    // AC-013 in part: the next steps.
    expect(next.data.next).toContain('finish_task');
    expect(next.data.next).toContain('release_task');

    const finished = await claude.use('finish_task', {
      task: id,
      claim_id: next.data.claim_id,
      note: 'The map shows the next tides.',
    });
    expect(finished.data).toMatchObject({
      task: id,
      category: 'completed',
      waits_for_merge: false,
      open_items: [],
    });
    await docket.restart();
    expect(await read(id)).toMatchObject({
      id,
      category: 'completed',
      holder: null,
      notes: [{ by: { kind: 'agent', name: 'Claude' }, text: 'The map shows the next tides.' }],
      activity: [
        {
          by: { kind: 'agent', name: 'Claude', claim: 1 },
          text: 'Finished the work',
          details: ['The map shows the next tides.'],
        },
        { text: 'Started the work' },
        { text: 'Created in Ready' },
      ],
    });
  });

  it.each(['backlog', 'ready', 'active'])(
    'AC-010 and AC-025: finishes work that is already done from %s without a claim',
    async (category) => {
      const id = await owner.task('HARB', `Done before in ${category}`);
      const to = { backlog: 'later', ready: 'next', active: 'doing' }[category];
      if (category !== 'ready') {
        expect((await owner.post(`/api/tasks/${id}/state`, { to })).status).toBe(200);
      }
      const finished = await finish(codex, id);
      expect(finished.data).toMatchObject({ task: id, category: 'completed' });
      expect(await read(id)).toMatchObject({
        category: 'completed',
        activity: [
          { by: { kind: 'agent', name: 'Codex' }, text: 'Finished the work' },
          {},
          {},
        ].slice(0, category === 'ready' ? 2 : 3),
      });
    },
  );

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

    expect((await owner.post(`/api/tasks/${id}/state`, { to: 'next' })).status).toBe(200);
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

  it('AC-025: an open item of the checklist does not refuse it, and the answer has its ID', async () => {
    const { id, claim } = await claimNew('With a checklist');
    const checklist = [{ text: 'One' }, { text: 'Two' }, { text: 'Three' }];
    const change = { task: id, version: 1, changes: { checklist } };
    expect(code(await claude.use('update_task', change))).toBe('ok');
    const { checklist: items } = (await read(id)) as { checklist: { id: number }[] };
    const [first, second, third] = items.map((item) => item.id);
    await claude.use('log_progress', { claim_id: claim, tick: [second] });
    const finished = await finish(claude, id, claim);
    expect(finished.data).toMatchObject({ category: 'completed', open_items: [first, third] });
  });

  it('AC-025: only the holder finishes a claimed task', async () => {
    const { id, claim } = await claimNew('Held');
    expect(code(await finish(codex, id))).toBe('already_claimed');
    expect(code(await finish(claude, id))).toBe('already_claimed');
    expect(await read(id)).toMatchObject({ category: 'active', holder: { name: 'Claude' } });
    expect(code(await finish(claude, id, claim))).toBe('ok');
    // A finished task cannot be finished again.
    expect(code(await finish(codex, id))).toBe('not_allowed');
  });

  it('AC-088: a release goes to Ready or to Backlog and keeps its note', async () => {
    const { id, claim } = await claimNew('Which map');
    const released = await claude.use('release_task', { claim_id: claim, note: 'I stop' });
    expect(released.data).toMatchObject({ task: id, category: 'ready' });
    const next = await codex.use('next_task');
    expect(next.data).toMatchObject({ task: { id }, notes: [{ text: 'I stop' }] });

    docket.advance(1);
    const question = 'Do you want the vector map or the satellite map?';
    const waits = await codex.use('release_task', {
      claim_id: next.data.claim_id,
      note: question,
      to: 'backlog',
    });
    expect(waits.data).toMatchObject({ task: id, category: 'backlog' });
    expect(await read(id)).toMatchObject({ category: 'backlog', holder: null });
    expect((await claude.use('next_task')).data.task).toBeNull();
    const started = await claude.use('start_task', { task: id });
    expect(started.data).toMatchObject({
      task: { id, category: 'active' },
      notes: [{ text: question, by: { name: 'Codex' } }, { text: 'I stop' }],
    });
    expect(code(await finish(claude, id, started.data.claim_id))).toBe('ok');
  });

  it('AC-020 in part: only the claim allows its steps, and no answer shows it again', async () => {
    const { id, claim } = await claimNew('Secret claim');
    expect(code(await finish(codex, id, 'clm_wrong'))).toBe('claim_ended');
    const seen = [
      await codex.use('get_task', { task: id }),
      await claude.use('get_task', { task: id }),
      await claude.use('log_progress', { claim_id: claim }),
    ];
    expect(JSON.stringify(seen)).not.toContain(claim);
    expect((await owner.get(`/api/tasks/${id}`)).text).not.toContain(claim);
    expect(docket.storedBytes()).not.toContain(claim);
    expect(docket.log).not.toContain(claim);

    const finished = await finish(claude, id, claim);
    expect(code(finished)).toBe('ok');
    expect(JSON.stringify(finished)).not.toContain(claim);
    expect(code(await claude.use('log_progress', { claim_id: claim }))).toBe('claim_ended');
  });

  it('AC-020 in part: a claim_id works with its key and its task only', async () => {
    const { id, claim } = await claimNew('Stolen claim');
    const other = await owner.task('HARB', 'Other');
    expect(code(await finish(codex, id, claim))).toBe('claim_ended');
    expect(code(await finish(claude, other, claim))).toBe('claim_ended');
    expect(await read(other)).toMatchObject({ category: 'ready' });
    expect(code(await finish(claude, id, claim))).toBe('ok');
  });

  it('a task that the owner moves ends the claim', async () => {
    const { id, claim } = await claimNew('Completed early');
    expect((await owner.post(`/api/tasks/${id}/state`, { to: 'done' })).status).toBe(200);
    expect(code(await finish(claude, id, claim))).toBe('claim_ended');
  });
});
