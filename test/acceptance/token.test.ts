// Slice 7: a GitHub token that does not work.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Agent, Docket, type Owner } from '../support/docket.ts';
import { address, FakeGitHub, TOKEN } from '../support/github.ts';
import { approve, code, finish, submit } from '../support/steps.ts';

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

describe('AC-030: when the token does not work', () => {
  async function shown(): Promise<unknown> {
    return ((await read('/api/home')) as { github: unknown }).github;
  }

  const breaks: Record<string, () => void> = {
    missing: () => {
      github.writeToken();
    },
    invalid: () => {
      github.writeToken('wrong');
    },
    quota: () => {
      github.budget = 0;
      github.quotaReturns = new Date(docket.now.getTime() + 60 * 60_000);
    },
    unreachable: () => {
      github.failure = 'error';
    },
  };

  it.each(Object.keys(breaks))('%s: the page says so, and the rest works', async (problem) => {
    const id = await done(FIRST);
    expect(await shown()).toBeNull();
    breaks[problem]?.();
    docket.advance(1);
    await expect.poll(shown, { timeout: 5_000 }).toBe(problem);
    expect(docket.log).toContain(`"action":"read_github","result":"${problem}"`);

    const other = await owner.task('HARB', 'Without a pull request');
    const { claim_id: claim } = (await claude.use('start_task', { task: other })).data;
    const link = { claim_id: claim, pull_requests: [address(FIRST)] };
    const refused = await claude.use('submit_for_review', link);
    expect(code(refused)).toBe('github_unavailable');
    // Only the owner can change a token, and the rest passes with time.
    const isToken = problem === 'missing' || problem === 'invalid';
    expect(refused.data.error.next).toContain(isToken ? 'who can give Docket a token' : 'minutes');
    const edit = { changes: { pull_requests: [address(SECOND)] } };
    expect((await owner.send('PATCH', `/api/tasks/${other}`, edit)).status).toBe(503);
    expect(code(await submit(claude, claim))).toBe('ok');
    await approve(codex, other);
    expect(code(await finish(claude, claim))).toBe('ok');

    github.set(FIRST, { state: 'MERGED' });
    github.writeToken(TOKEN);
    github.failure = undefined;
    github.quotaReturns = undefined;
    docket.advance(problem === 'quota' ? 60 : 1);
    await expect.poll(async () => category(id), { timeout: 5_000 }).toBe('completed');
    expect(await shown()).toBeNull();
  });

  it('without quota, Docket asks nothing until the quota returns', async () => {
    const id = await done(FIRST);
    breaks['quota']?.();
    await github.round(docket);
    const before = github.queries.length;
    docket.advance(30);
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(github.queries).toHaveLength(before);
    expect(await shown()).toBe('quota');
    github.set(FIRST, { state: 'MERGED' });
    github.budget = Infinity;
    docket.advance(30);
    await expect.poll(async () => category(id), { timeout: 5_000 }).toBe('completed');
  });

  it('a redirect does not carry the token to another address', async () => {
    github.failure = 'redirect';
    await github.round(docket);
    await expect.poll(shown).toBe('unreachable');
    expect(github.redirected).toEqual([]);
  });

  it('without a setting for the token, the page says so too', async () => {
    const plain = await Docket.start();
    const session = await plain.login();
    await expect
      .poll(async () => ((await session.get('/api/home')).json() as { github: unknown }).github)
      .toBe('missing');
    await plain.stop();
  });
});
