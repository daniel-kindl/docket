// Each code of SPEC.md, Table 4, and no other.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { TOOL_ERRORS } from '../../scripts/tool-errors.ts';
import { Agent, Docket, type Owner } from '../support/docket.ts';
import { address, FakeGitHub } from '../support/github.ts';
import { approve, finish, submit } from '../support/steps.ts';

let github: FakeGitHub;
let docket: Docket;
let owner: Owner;
let claude: Agent;
let codex: Agent;

beforeEach(async () => {
  github = await FakeGitHub.start();
  docket = await Docket.start({ env: github.env });
  owner = await docket.login();
  claude = await Agent.connect(docket, (await owner.key('Claude')).key);
  codex = await Agent.connect(docket, (await owner.key('Codex')).key);
  await owner.project('Harbor', 'HARB');
});

afterEach(async () => {
  await docket.stop();
  await github.stop();
});

function table4(): string[] {
  const spec = readFileSync(new URL('../../SPEC.md', import.meta.url), 'utf8');
  const table = spec.split('Table 4. Error codes.')[1]?.split('\n### ')[0] ?? '';
  return [...table.matchAll(/^\| `(\w+)` \|/gm)].map(([, code]) => code ?? '').toSorted();
}

/** The codes of today: Table 4 has the flow of slice 47, which ends the submissions. */
const codes = (): string[] => [...table4(), 'submission_outdated'].toSorted();

it('AC-013: the tools return the codes of Table 4 and no other', () => {
  expect(table4()).toHaveLength(11);
  expect([...new Set(Object.values(TOOL_ERRORS).flat())].toSorted()).toEqual(codes());
});

it('AC-013: each code happens and says what is wrong and what is next', async () => {
  const seen: string[] = [];
  const refused = async (
    code: string,
    tool: string,
    input: Record<string, unknown>,
    parts: { message: string; next: string },
  ): Promise<void> => {
    const { ok, data } = await claude.use(tool, input);
    expect(ok, tool).toBe(false);
    expect(data.error).toMatchObject({
      code,
      message: expect.stringContaining(parts.message) as string,
      next: expect.stringContaining(parts.next) as string,
    });
    seen.push(code);
  };
  const task = await owner.task('HARB', 'Read the tide');
  const other = await owner.task('HARB', 'Draw the tide');

  await refused('invalid_input', 'get_task', {}, { message: 'task', next: 'Correct' });
  await refused('not_found', 'get_task', { task: 'HARB-9' }, { message: 'HARB-9', next: 'find' });
  await refused(
    'cycle',
    'update_task',
    { task, changes: { blocked_by: [task] } },
    { message: task, next: 'Remove one of these blockers' },
  );
  await claude.use('update_task', { task, changes: { blocked_by: [other] } });
  await refused('not_startable', 'start_task', { task }, { message: other, next: 'start_task' });
  await claude.use('update_task', { task, changes: { blocked_by: [] } });

  const text = { task, version: 1, changes: { title: 'Read each tide' } };
  await claude.use('update_task', text);
  await refused('version_conflict', 'update_task', text, { message: 'version 2', next: 'current' });

  const { claim_id: claim } = (await claude.use('start_task', { task })).data;
  await codex.use('start_task', { task: other });
  await refused(
    'already_claimed',
    'start_task',
    { task: other },
    { message: 'Codex', next: 'next_task' },
  );
  await refused(
    'not_allowed',
    'move_task',
    { task, to: 'ready' },
    { message: 'Active', next: 'move_task' },
  );
  const note = { claim_id: claim, request_id: 'one' };
  await claude.use('log_progress', { ...note, note: 'Read one tide' });
  await refused(
    'request_id_reused',
    'log_progress',
    { ...note, note: 'Read two tides' },
    { message: 'request_id', next: 'new' },
  );

  const handOver = {
    claim_id: claim,
    summary: 'It works.',
    how_to_check: 'Open it.',
    ui_change: false,
  };
  await refused('not_ready_to_finish', 'finish_task', handOver, {
    message: 'not submitted for review',
    next: 'submit_for_review',
  });
  github.failure = 'error';
  await refused(
    'github_unavailable',
    'submit_for_review',
    { claim_id: claim, pull_requests: [address('octo/harbor#1')] },
    { message: 'GitHub', next: 'Try again' },
  );
  await submit(claude, claim);
  await refused('not_ready_to_finish', 'finish_task', handOver, {
    message: 'no approval',
    next: 'record_review',
  });
  const review = { task, submission: 2, reviewer: 'R', outcome: 'approve' };
  await refused('submission_outdated', 'record_review', review, {
    message: 'submission',
    next: 'get_task',
  });
  await approve(codex, task);
  expect((await finish(claude, claim)).ok).toBe(true);
  await refused(
    'claim_ended',
    'log_progress',
    { claim_id: claim },
    { message: task, next: 'Stop' },
  );

  expect([...new Set(seen)].toSorted()).toEqual(codes());
});

it('AC-086: a refused form names each wrong field, in words for the owner', async () => {
  const fields = async (answer: Promise<{ text: string }>): Promise<unknown> =>
    (JSON.parse((await answer).text) as { error: { fields?: object } }).error.fields;
  expect(await fields(owner.post('/api/projects', { name: ' ', key: 'harb' }))).toEqual({
    name: 'Must not be empty.',
    key: 'Must be 2 to 10 capital letters and digits, letter first.',
  });
  expect(await fields(owner.post('/api/projects', { name: 'Port', key: 'HARB' }))).toEqual({
    key: 'The key HARB is used already.',
  });
  expect(await fields(owner.post('/api/keys', { name: 'Claude' }))).toEqual({
    name: 'A key named "Claude" exists already.',
  });
  const id = await owner.task('HARB', 'Paint the pier');
  // The changes of a task are in an object of their own.
  const changes = { title: 'x'.repeat(201), due: 'soon' };
  expect(await fields(owner.send('PATCH', `/api/tasks/${id}`, { version: 1, changes }))).toEqual({
    title: 'Must have at most 200 characters.',
    due: 'Must be a day such as 2027-01-31.',
  });
  const blocked = { changes: { blocked_by: 'HARB-9' } };
  expect(await fields(owner.send('PATCH', `/api/tasks/${id}`, blocked))).toEqual({
    blocked_by: 'There is no task HARB-9.',
  });
  // Each row has its error, also when the message names only the first ones.
  const wrong = { links: Array.from({ length: 12 }, () => ({ url: 'ftp://harbor' })) };
  const rows = fields(
    owner.send('PATCH', `/api/tasks/${id}`, {
      version: 1,
      changes: { ...wrong, checklist: [{ text: '' }] },
    }),
  );
  expect(Object.keys((await rows) as object).toSorted()).toEqual(
    ['checklist.0.text', ...wrong.links.map((_, row) => `links.${row}.url`)].toSorted(),
  );
  // And so is the filter of a view.
  const view = { name: 'Night', scope: 'all', layout: 'board', filter: { text: 'x'.repeat(201) } };
  expect(await fields(owner.post('/api/views', view))).toEqual({
    text: 'Must have at most 200 characters.',
  });
  const milestone = await owner.post('/api/projects/HARB/milestones', { name: 'Pier' });
  expect(await fields(Promise.resolve(milestone))).toEqual({
    target: 'A target or a horizon is required for a new milestone.',
  });
  // An agent has the names in the message.
  const { data } = await claude.use('save_project', { key: 'harb', name: '', workspace: 1 });
  expect(data).toEqual({
    error: {
      code: 'invalid_input',
      message:
        'name: must not be empty; key: must be 2 to 10 capital letters and digits, letter first',
      next: 'Correct these fields and send the request again.',
    },
  });
});
