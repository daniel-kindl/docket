// Slice 7: Docket reads the linked pull requests each minute, and a merge completes a Done task.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Agent, Docket, type Owner } from '../support/docket.ts';
import { address, commit, FakeGitHub, TOKEN } from '../support/github.ts';
import { approve, code, finish } from '../support/steps.ts';

let github: FakeGitHub;
let docket: Docket;
let owner: Owner;
let claude: Agent;
let codex: Agent;

const FIRST = 'octo/harbor#1';
const SECOND = 'octo/harbor#2';

async function open(options: { database?: string } = {}): Promise<void> {
  docket = await Docket.start({ ...options, env: github.env });
  owner = await docket.login();
}

beforeEach(async () => {
  github = await FakeGitHub.start();
  github.set(FIRST);
  github.set(SECOND);
  await open();
  claude = await Agent.connect(docket, (await owner.key('Claude')).key);
  codex = await Agent.connect(docket, (await owner.key('Codex')).key);
  await owner.project('Harbor', 'HARB');
  await github.queried(1);
});

afterEach(async () => {
  expect(docket.log).not.toContain(TOKEN);
  await docket.stop();
  await github.stop();
});

/** An answer, and the newest entry of its activity, if it is a task. */
async function read(path: string): Promise<unknown> {
  const answer = (await owner.get(path)).json() as { activity?: unknown[] };
  return { ...answer, newest: answer.activity?.[0] };
}

async function category(id: string): Promise<string> {
  return ((await read(`/api/tasks/${id}`)) as { category: string }).category;
}

async function submitted(...names: string[]): Promise<{ id: string; claim: string }> {
  const id = await owner.task('HARB', 'A task');
  const { claim_id: claim } = (await claude.use('start_task', { task: id })).data;
  const input = { claim_id: claim, pull_requests: names.map(address) };
  expect(code(await claude.use('submit_for_review', input))).toBe('ok');
  return { id, claim };
}

async function done(...names: string[]): Promise<string> {
  const { id, claim } = await submitted(...names);
  await approve(codex, id);
  expect(code(await finish(claude, claim))).toBe('ok');
  return id;
}

/** The pull requests of the queries from this one on. */
function readSince(count: number): string[] {
  return github.queries.slice(count).flatMap(({ pulls }) => pulls);
}

describe('AC-028: after a merge', () => {
  it('the task is Completed by Docket within a minute', async () => {
    const id = await done(FIRST);
    github.set(FIRST, { state: 'MERGED', checks: 'FAILURE' });
    await github.round(docket);
    await expect.poll(async () => category(id)).toBe('completed');
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      pull_requests: [{ state: 'merged' }],
      steps: [{}, {}, {}, {}, { category: 'completed', by: { kind: 'system' } }],
      newest: {
        by: { kind: 'system' },
        text: 'Completed the task',
        change: { field: 'category', old: 'done', new: 'completed' },
      },
    });
    expect(docket.log).toMatch(
      new RegExp(`"actor":"system","action":"complete_task","id":"${id}","result":"ok"`),
    );
    // A finished task is not read any more.
    const before = github.queries.length;
    await github.round(docket);
    expect(readSince(before)).toEqual([]);
  });

  it('and not after one of two', async () => {
    const id = await done(FIRST, SECOND);
    github.set(FIRST, { state: 'MERGED' });
    await github.round(docket);
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      category: 'done',
      pull_requests: [{ state: 'merged' }, { state: 'open' }],
    });
    github.set(SECOND, { state: 'MERGED' });
    await github.round(docket);
    expect(await category(id)).toBe('completed');
  });

  it('and not with another commit than the one that was handed over', async () => {
    const id = await done(FIRST);
    github.set(FIRST, { state: 'MERGED', head: commit(2) });
    await github.round(docket);
    await github.round(docket);
    expect(await read('/api/home')).toMatchObject({
      done: [{ id, pull_requests: [{ state: 'merged', warnings: ['new_commit'] }] }],
    });
  });

  it('and in Review only the shown state changes, until the task is Done', async () => {
    const { id, claim } = await submitted(FIRST);
    github.set(FIRST, { state: 'MERGED', title: 'New title', checks: null });
    await github.round(docket);
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      category: 'review',
      pull_requests: [{ state: 'merged', title: 'New title', checks: 'none', warnings: [] }],
    });
    await approve(codex, id);
    expect(code(await finish(claude, claim))).toBe('ok');
    expect(await category(id)).toBe('done');
    await github.round(docket);
    expect(await category(id)).toBe('completed');
  });

  it('and not when the owner linked it after the hand-over', async () => {
    const { id, claim } = await submitted(FIRST);
    await claude.use('submit_for_review', { claim_id: claim, pull_requests: [], revision: 'r1' });
    await approve(codex, id, 2);
    await finish(claude, claim);
    const edit = { changes: { pull_requests: [address(FIRST)] } };
    expect((await owner.send('PATCH', `/api/tasks/${id}`, edit)).status).toBe(200);
    github.set(FIRST, { state: 'MERGED' });
    await github.round(docket);
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      category: 'done',
      pull_requests: [{ state: 'merged', submitted: null, linked: true }],
    });
  });

  it('also when the owner took the link away after the hand-over', async () => {
    const id = await done(FIRST);
    const edit = { changes: { pull_requests: null } };
    expect((await owner.send('PATCH', `/api/tasks/${id}`, edit)).status).toBe(200);
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      pull_requests: [{ url: address(FIRST), linked: false, submitted: commit(1) }],
    });
    github.set(FIRST, { state: 'MERGED' });
    await github.round(docket);
    expect(await category(id)).toBe('completed');
  });

  it('and a late answer does not complete a later hand-over', async () => {
    const id = await done(FIRST);
    github.set(FIRST, { state: 'MERGED' });
    const before = github.queries.length;
    github.hold();
    docket.advance(1);
    await github.queried(before + 1);
    const reason = 'More work';
    expect(code(await claude.use('move_task', { task: id, to: 'ready', reason }))).toBe('ok');
    const { claim_id: claim } = (await claude.use('start_task', { task: id })).data;
    const again = claude.use('submit_for_review', { claim_id: claim });
    await github.queried(before + 2);
    const [round, ...rest] = github.waitingAnswers();
    rest.forEach((send) => {
      send();
    });
    expect(code(await again)).toBe('ok');
    await approve(codex, id, 2);
    const finished = finish(claude, claim);
    await github.queried(before + 3);
    github.waitingAnswers().forEach((send) => {
      send();
    });
    expect(code(await finished)).toBe('ok');
    round?.();
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await category(id)).toBe('done');
    github.release();
    await github.round(docket);
    expect(await category(id)).toBe('completed');
  });

  it('and a late answer does not replace a newer one', async () => {
    const { id, claim } = await submitted(FIRST);
    const before = github.queries.length;
    github.hold();
    docket.advance(1);
    await github.queried(before + 1);
    github.set(FIRST, { head: commit(2) });
    const again = claude.use('submit_for_review', { claim_id: claim });
    await github.queried(before + 2);
    const [round, newer] = github.waitingAnswers();
    newer?.();
    expect(code(await again)).toBe('ok');
    round?.();
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      pull_requests: [{ head: commit(2), submitted: commit(2) }],
    });
  });
});

describe('AC-028: the reads', () => {
  it('ask once for one that several tasks link, and Done tasks come first', async () => {
    const others = Array.from({ length: 30 }, (_, index) => `octo/other#${index + 1}`);
    others.forEach((name) => github.set(name));
    for (const first of [0, 10, 20]) {
      await submitted(...others.slice(first, first + 10));
    }
    await submitted(FIRST);
    await done(SECOND);
    await submitted(SECOND);
    const before = github.queries.length;
    await github.round(docket);
    const pulls = readSince(before);
    expect(pulls[0]).toBe(SECOND);
    expect([...pulls].sort()).toEqual([...others, FIRST, SECOND].sort());
    // With a small quota, only the first query gets an answer.
    github.set(SECOND, { state: 'MERGED' });
    github.budget = 1;
    github.quotaReturns = new Date(docket.now.getTime() + 60 * 60_000);
    await github.round(docket);
    expect(await category('HARB-5')).toBe('completed');
  });

  it('go on after one pull request for which GitHub fails', async () => {
    const first = await done(FIRST);
    const second = await done(SECOND);
    github.broken = FIRST;
    github.set(FIRST, { state: 'MERGED' });
    github.set(SECOND, { state: 'MERGED' });
    await github.round(docket);
    expect(await category(second)).toBe('completed');
    expect(await read(`/api/tasks/${first}`)).toMatchObject({
      category: 'done',
      pull_requests: [{ state: 'open' }],
    });
    const next = await owner.task('HARB', 'Next');
    const { claim_id: claim } = (await claude.use('start_task', { task: next })).data;
    const link = { claim_id: claim, pull_requests: [address(FIRST)] };
    expect(code(await claude.use('submit_for_review', link))).toBe('github_unavailable');
    github.broken = undefined;
    await github.round(docket);
    expect(await category(first)).toBe('completed');
  });

  it('happen once a minute and wait for no page', async () => {
    await submitted(FIRST);
    const before = github.queries.length;
    await new Promise((resolve) => setTimeout(resolve, 2_500));
    expect(github.queries).toHaveLength(before);
    await github.round(docket);
    await github.round(docket);
    expect(github.queries).toHaveLength(before + 2);
  });

  it('tell the open pages about a change, and only then', async () => {
    const id = await done(FIRST);
    const live = await owner.live();
    await expect.poll(() => live.text()).not.toBe('');
    const start = live.text();
    await github.round(docket);
    expect(live.text()).toBe(start);
    github.set(FIRST, { checks: 'FAILURE' });
    await github.round(docket);
    await expect.poll(() => live.text(), { timeout: 2_000 }).not.toBe(start);
    live.close();
    expect(await category(id)).toBe('done');
  });

  it('find a merge that happened while Docket was off', async () => {
    const id = await done(FIRST);
    github.set(FIRST, { state: 'MERGED' });
    await docket.restart();
    await expect.poll(async () => category(id)).toBe('completed');
  });
});

describe('AC-029: a Done task warns about its pull request', () => {
  it.each([
    ['new_commit', { head: commit(2) }],
    ['failing_check', { checks: 'FAILURE' }],
    ['closed', { state: 'CLOSED' }],
  ] as const)('with %s', async (warning, change) => {
    const id = await done(FIRST);
    expect(await read('/api/home')).toMatchObject({
      done: [{ pull_requests: [{ warnings: [] }] }],
    });
    github.set(FIRST, change);
    await github.round(docket);
    expect(await read('/api/home')).toMatchObject({
      done: [{ id, category: 'done', pull_requests: [{ warnings: [warning] }] }],
    });
    const { data } = await codex.use('get_task', { task: id });
    expect(data).toMatchObject({ pull_requests: [{ warnings: [warning] }] });
  });

  it('and shows one that cannot be read any more', async () => {
    const id = await done(FIRST);
    github.remove(FIRST);
    await github.round(docket);
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      category: 'done',
      pull_requests: [{ state: 'unreadable', submitted: commit(1) }],
    });
  });
});

it.each([
  'http://github.example',
  'https://someone:secret@api.github.example',
  'ftp://127.0.0.1',
  'nonsense',
])('refuses %s as the address of GitHub', (value) => {
  const result = docket.command(['serve'], '', { DOCKET_GITHUB_API: value });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('DOCKET_GITHUB_API');
  expect(result.stderr).not.toContain('secret');
});

it('AC-060 in part: updates a database of version 5 and keeps its data', async () => {
  await docket.stop();
  await open({ database: 'version-5.sql' });
  codex = await Agent.connect(docket, (await owner.key('New agent')).key);
  const task = async (number: number): Promise<unknown> => read(`/api/tasks/HARB-${number}`);
  expect(await task(1)).toMatchObject({
    category: 'done',
    pull_requests: [],
    submissions: [{ revision: 'r1', valid: true, pull_requests: [] }],
    handover: { revision: 'r1' },
  });
  expect(await task(2)).toMatchObject({ category: 'active', submissions: [{ valid: false }] });
  expect(await task(3)).toMatchObject({ category: 'review', submissions: [{ valid: true }] });
  expect(await task(4)).toMatchObject({ category: 'ready', submissions: [{ valid: false }] });
  expect(await task(5)).toMatchObject({ category: 'completed', submissions: [{ valid: true }] });
  // The approval of a task that was sent back does not return.
  await owner.post('/api/tasks/HARB-4/move', { to: 'review' });
  const { claim_id: claim } = (await codex.use('start_task', { task: 'HARB-4' })).data;
  expect(code(await finish(codex, claim))).toBe('not_ready_to_finish');
  const link = { claim_id: claim, pull_requests: [address(FIRST)] };
  expect(code(await codex.use('submit_for_review', link))).toBe('ok');
  expect((await owner.send('DELETE', '/api/tasks/HARB-1')).status).toBe(200);
});
