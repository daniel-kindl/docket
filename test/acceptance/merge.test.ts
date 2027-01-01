// Docket reads the linked pull requests each minute, and a merge completes a task that waits for it.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Agent, Docket, type Owner } from '../support/docket.ts';
import { address, commit, FakeGitHub, TOKEN } from '../support/github.ts';
import { code, finish } from '../support/steps.ts';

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

/** A task in work with these pull requests. */
async function linked(...names: string[]): Promise<{ id: string; claim: string }> {
  const id = await owner.task('HARB', 'A task');
  const { claim_id: claim } = (await claude.use('start_task', { task: id })).data;
  await link(id, ...names);
  return { id, claim };
}

async function link(id: string, ...names: string[]): Promise<void> {
  const changes = { pull_requests: names.map(address) };
  expect(code(await claude.use('update_task', { task: id, changes }))).toBe('ok');
}

/** A task that waits for the merge of these. */
async function waiting(...names: string[]): Promise<string> {
  const { id, claim } = await linked();
  const finished = await finish(claude, id, claim, names.map(address));
  expect(finished.data).toMatchObject({ category: 'active', waits_for_merge: true });
  return id;
}

/** The pull requests of the queries from this one on. */
function readSince(count: number): string[] {
  return github.queries.slice(count).flatMap(({ pulls }) => pulls);
}

describe('AC-028: after a merge', () => {
  it('the task is Completed by Docket within a minute', async () => {
    const id = await waiting(FIRST);
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      category: 'active',
      waits_for_merge: true,
      holder: null,
    });
    github.set(FIRST, { state: 'MERGED', checks: 'FAILURE' });
    await github.round(docket);
    await expect.poll(async () => category(id)).toBe('completed');
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      waits_for_merge: false,
      pull_requests: [{ state: 'merged', warnings: [] }],
      newest: {
        by: { kind: 'system' },
        text: 'Completed the task',
        change: { field: 'category', old: 'active', new: 'completed' },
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
    const id = await waiting(FIRST, SECOND);
    github.set(FIRST, { state: 'MERGED' });
    await github.round(docket);
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      category: 'active',
      waits_for_merge: true,
      pull_requests: [{ state: 'merged' }, { state: 'open' }],
    });
    github.set(SECOND, { state: 'MERGED' });
    await github.round(docket);
    expect(await category(id)).toBe('completed');
  });

  it('also with a newer commit than at the end of the work', async () => {
    const id = await waiting(FIRST);
    github.set(FIRST, { head: commit(2) });
    await github.round(docket);
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      waits_for_merge: true,
      pull_requests: [{ head: commit(2), warnings: [] }],
    });
    github.set(FIRST, { state: 'MERGED', head: commit(3) });
    await github.round(docket);
    expect(await category(id)).toBe('completed');
  });

  it('during the work only the shown state changes, and finish_task completes it', async () => {
    const { id, claim } = await linked(FIRST);
    github.set(FIRST, { state: 'MERGED', title: 'New title', checks: null });
    await github.round(docket);
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      category: 'active',
      waits_for_merge: false,
      holder: { name: 'Claude' },
      pull_requests: [{ state: 'merged', title: 'New title', checks: 'none', warnings: [] }],
    });
    const finished = await finish(claude, id, claim);
    expect(finished.data).toMatchObject({ category: 'completed', waits_for_merge: false });
  });

  it.each(['agent', 'owner'])(
    'AC-025: and not when the %s changed the links while it waited',
    async (who) => {
      const changeLinks = async (id: string, names: string[]): Promise<void> => {
        if (who === 'agent') {
          await link(id, ...names);
        } else {
          const edit = { changes: { pull_requests: names.map(address) } };
          expect((await owner.send('PATCH', `/api/tasks/${id}`, edit)).status).toBe(200);
        }
      };
      const third = 'octo/harbor#3';
      const fourth = 'octo/harbor#4';
      github.set(third);
      github.set(fourth);
      const removed = await waiting(FIRST, SECOND);
      await changeLinks(removed, [FIRST]);
      const replaced = await waiting(FIRST, SECOND);
      await changeLinks(replaced, [third, fourth]);
      const cleared = await waiting(FIRST, SECOND);
      await changeLinks(cleared, []);
      const ids = [removed, replaced, cleared];
      for (const name of [FIRST, SECOND, third, fourth]) {
        github.set(name, { state: 'MERGED' });
      }
      await github.round(docket);
      for (const id of ids) {
        expect(await read(`/api/tasks/${id}`)).toMatchObject({
          category: 'active',
          waits_for_merge: false,
          holder: null,
        });
        expect((await finish(codex, id)).data).toMatchObject({ category: 'completed' });
      }
    },
  );

  it('and the same links in another order or spelling do not end the wait', async () => {
    const id = await waiting(FIRST, SECOND);
    await link(id, SECOND, 'Octo/Harbor#1');
    expect(await read(`/api/tasks/${id}`)).toMatchObject({ waits_for_merge: true });
  });

  it('AC-020 in part: and not when an agent claimed the task again', async () => {
    const id = await waiting(FIRST);
    const again = await codex.use('start_task', { task: id });
    expect(again.data.task).toMatchObject({ category: 'active', waits_for_merge: false });
    github.set(FIRST, { state: 'MERGED' });
    await github.round(docket);
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      category: 'active',
      pull_requests: [{ state: 'merged' }],
    });
  });

  it('and a late answer does not complete a later wait', async () => {
    const id = await waiting(FIRST);
    github.set(FIRST, { state: 'MERGED' });
    const before = github.queries.length;
    github.hold();
    docket.advance(1);
    await github.queried(before + 1);
    const { claim_id: claim } = (await claude.use('start_task', { task: id })).data;
    // The pull request is open again for the new call, such as after a wrong answer of GitHub.
    github.set(FIRST, { state: 'OPEN' });
    const again = finish(claude, id, claim);
    await github.queried(before + 2);
    const [round, second] = github.waitingAnswers();
    second?.();
    expect((await again).data).toMatchObject({ waits_for_merge: true });
    round?.();
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await category(id)).toBe('active');
    github.release();
    github.set(FIRST, { state: 'MERGED' });
    await github.round(docket);
    expect(await category(id)).toBe('completed');
  });

  it('within a minute after an hour without quota', async () => {
    const id = await waiting(FIRST);
    github.set(FIRST, { state: 'MERGED' });
    github.budget = 0;
    github.quotaReturns = new Date(docket.now.getTime() + 60 * 60_000);
    await github.round(docket);
    docket.advance(30);
    expect(await category(id)).toBe('active');
    github.budget = Infinity;
    github.quotaReturns = undefined;
    docket.advance(30);
    await expect
      .poll(async () => {
        docket.advance(1);
        return category(id);
      })
      .toBe('completed');
  });

  it('and a late answer does not replace a newer one', async () => {
    const { id, claim } = await linked(FIRST);
    const before = github.queries.length;
    github.hold();
    docket.advance(1);
    await github.queried(before + 1);
    github.set(FIRST, { head: commit(2) });
    const again = finish(claude, id, claim);
    await github.queried(before + 2);
    const [round, newer] = github.waitingAnswers();
    newer?.();
    expect(code(await again)).toBe('ok');
    round?.();
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      pull_requests: [{ head: commit(2) }],
    });
  });
});

describe('AC-028: the reads', () => {
  it('ask once for one that several tasks link, and tasks that wait come first', async () => {
    const others = Array.from({ length: 30 }, (_, index) => `octo/other#${index + 1}`);
    others.forEach((name) => github.set(name));
    for (const first of [0, 10, 20]) {
      await linked(...others.slice(first, first + 10));
    }
    await linked(FIRST);
    await waiting(SECOND);
    await linked(SECOND);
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
    const first = await waiting(FIRST);
    const second = await waiting(SECOND);
    github.broken = FIRST;
    github.set(FIRST, { state: 'MERGED' });
    github.set(SECOND, { state: 'MERGED' });
    await github.round(docket);
    expect(await category(second)).toBe('completed');
    expect(await read(`/api/tasks/${first}`)).toMatchObject({
      category: 'active',
      pull_requests: [{ state: 'open' }],
    });
    const next = await owner.task('HARB', 'Next');
    const { claim_id: claim } = (await claude.use('start_task', { task: next })).data;
    expect(code(await finish(claude, next, claim, [address(FIRST)]))).toBe('github_unavailable');
    github.broken = undefined;
    await github.round(docket);
    expect(await category(first)).toBe('completed');
  });

  it('happen once a minute and wait for no page', async () => {
    await linked(FIRST);
    const before = github.queries.length;
    await new Promise((resolve) => setTimeout(resolve, 2_500));
    expect(github.queries).toHaveLength(before);
    await github.round(docket);
    await github.round(docket);
    expect(github.queries).toHaveLength(before + 2);
  });

  it('tell the open pages about a change, and only then', async () => {
    const id = await waiting(FIRST);
    const live = await owner.live();
    await expect.poll(() => live.text()).not.toBe('');
    const start = live.text();
    await github.round(docket);
    expect(live.text()).toBe(start);
    github.set(FIRST, { checks: 'FAILURE' });
    await github.round(docket);
    await expect.poll(() => live.text(), { timeout: 2_000 }).not.toBe(start);
    live.close();
    expect(await category(id)).toBe('active');
  });

  it('find a merge that happened while Docket was off', async () => {
    const id = await waiting(FIRST);
    github.set(FIRST, { state: 'MERGED' });
    await docket.restart();
    await expect.poll(async () => category(id)).toBe('completed');
  });
});

describe('AC-029: a task that waits for its merge warns about its pull request', () => {
  it.each([
    ['failing_check', { checks: 'FAILURE' }, { checks: 'SUCCESS' }],
    ['closed', { state: 'CLOSED' }, { state: 'OPEN' }],
  ] as const)('with %s, until the cause is gone', async (warning, change, back) => {
    const id = await waiting(FIRST);
    const expectWarnings = async (warnings: string[]): Promise<void> => {
      const shown = { category: 'active', waits_for_merge: true, pull_requests: [{ warnings }] };
      expect(await read(`/api/tasks/${id}`)).toMatchObject(shown);
      const { data } = await codex.use('get_task', { task: id });
      expect(data).toMatchObject({ pull_requests: [{ warnings }] });
      expect(JSON.stringify((await owner.get('/api/plan')).json())).toContain(
        `"warnings":${JSON.stringify(warnings)}`,
      );
    };
    await expectWarnings([]);
    github.set(FIRST, change);
    await github.round(docket);
    await expectWarnings([warning]);
    github.set(FIRST, back);
    await github.round(docket);
    await expectWarnings([]);
  });

  it('and not during the work', async () => {
    const { id } = await linked(FIRST);
    github.set(FIRST, { checks: 'FAILURE' });
    await github.round(docket);
    expect(await read(`/api/tasks/${id}`)).toMatchObject({ pull_requests: [{ warnings: [] }] });
  });

  it('and shows one that cannot be read any more', async () => {
    const id = await waiting(FIRST);
    github.remove(FIRST);
    await github.round(docket);
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      category: 'active',
      waits_for_merge: true,
      pull_requests: [{ state: 'unreadable' }],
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
  expect(await task(1)).toMatchObject({ category: 'active', pull_requests: [] });
  expect(await task(2)).toMatchObject({ category: 'active' });
  expect(await task(3)).toMatchObject({ category: 'active' });
  expect(await task(4)).toMatchObject({ category: 'ready' });
  expect(await task(5)).toMatchObject({ category: 'completed' });
  const { claim_id: claim } = (await codex.use('start_task', { task: 'HARB-4' })).data;
  const finished = await finish(codex, 'HARB-4', claim, [address(FIRST)]);
  expect(finished.data).toMatchObject({ waits_for_merge: true });
  expect((await owner.send('DELETE', '/api/tasks/HARB-1')).status).toBe(200);
});
