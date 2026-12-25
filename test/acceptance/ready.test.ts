// Slice 7: what GitHub must say before a hand-over.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Agent, Docket, type Owner, type ToolResult } from '../support/docket.ts';
import { address, commit, FakeGitHub, TOKEN } from '../support/github.ts';
import { approve, code, finish, submit } from '../support/steps.ts';

let github: FakeGitHub;
let docket: Docket;
let owner: Owner;
let claude: Agent;
let codex: Agent;

const FIRST = 'octo/harbor#1';
const SECOND = 'octo/harbor#2';

beforeEach(async () => {
  github = await FakeGitHub.start();
  docket = await Docket.start({ env: github.env });
  owner = await docket.login();
  claude = await Agent.connect(docket, (await owner.key('Claude')).key);
  codex = await Agent.connect(docket, (await owner.key('Codex')).key);
  await owner.project('Harbor', 'HARB');
  await github.queried(1);
});

afterEach(async () => {
  // AC-059 in part: the token is a secret.
  expect(docket.log + docket.storedBytes()).not.toContain(TOKEN);
  await docket.stop();
  await github.stop();
});

/** A task, and the newest entry of its activity. */
async function read(id: string): Promise<unknown> {
  const task = (await owner.get(`/api/tasks/${id}`)).json() as { activity: unknown[] };
  return { ...task, newest: task.activity[0] };
}

async function start(title = 'A task'): Promise<{ id: string; claim: string }> {
  const id = await owner.task('HARB', title);
  const { claim_id: claim } = (await claude.use('start_task', { task: id })).data;
  return { id, claim };
}

async function submitPulls(claim: string, ...names: string[]): Promise<ToolResult> {
  const pull_requests = names.map(address);
  return claude.use('submit_for_review', { claim_id: claim, pull_requests });
}

/** A task in Review whose submission with these pull requests is approved. */
async function approved(...names: string[]): Promise<{ id: string; claim: string }> {
  const task = await start();
  const submitted =
    names.length === 0 ? submit(claude, task.claim) : submitPulls(task.claim, ...names);
  expect(code(await submitted)).toBe('ok');
  expect(code(await approve(codex, task.id))).toBe('ok');
  return task;
}

describe('AC-026: finish_task asks GitHub', () => {
  it.each([
    ['a new commit', { head: commit(9) }, /commit/i],
    ['a failing check', { checks: 'FAILURE' }, /check.*fail|fail.*check/i],
    ['a check with an error', { checks: 'ERROR' }, /check.*fail|fail.*check/i],
    ['a running check', { checks: 'PENDING' }, /check.*run|run.*check/i],
    ['a check that did not start', { checks: 'EXPECTED' }, /check.*run|run.*check/i],
    ['a draft', { isDraft: true }, /draft/i],
    ['a closed pull request', { state: 'CLOSED' }, /closed/i],
  ] as const)('and refuses %s', async (_name, change, reason) => {
    github.set(FIRST);
    const { id, claim } = await approved(FIRST);
    github.set(FIRST, change);
    const refused = await finish(claude, claim);
    expect(refused.data.error).toMatchObject({ code: 'not_ready_to_finish' });
    expect(refused.data.error.message).toMatch(reason);
    expect(refused.data.error.message).toContain(FIRST);
    expect(await read(id)).toMatchObject({ category: 'review' });
    github.set(FIRST, { head: commit(1), checks: 'SUCCESS', isDraft: false, state: 'OPEN' });
    expect(code(await finish(claude, claim))).toBe('ok');
  });

  it('and gives a different reason for each', async () => {
    const names = ['FAILURE', 'PENDING', 'SUCCESS', 'SUCCESS', 'SUCCESS'].map((checks, index) => {
      const name = `octo/harbor#${index + 1}`;
      github.set(name, { checks: checks as 'SUCCESS' });
      return name;
    });
    const { claim } = await approved(...names);
    github.set('octo/harbor#3', { head: commit(9) });
    github.set('octo/harbor#4', { isDraft: true });
    github.set('octo/harbor#5', { state: 'CLOSED' });
    const { message } = (await finish(claude, claim)).data.error;
    for (const name of names) {
      expect(message).toContain(name);
    }
    const reasons = message.split(';').map((reason) => reason.replace(/#\d/, ''));
    expect(new Set(reasons).size).toBe(5);
  });

  it('and passes without checks and after a merge', async () => {
    github.set(FIRST, { checks: null });
    github.set(SECOND);
    const { id, claim } = await approved(FIRST, SECOND);
    github.set(SECOND, { state: 'MERGED' });
    expect(code(await finish(claude, claim))).toBe('ok');
    expect(await read(id)).toMatchObject({
      category: 'done',
      handover: { revision: null },
      pull_requests: [{ checks: 'none' }, { state: 'merged' }],
    });
  });

  it('and refuses one that Docket cannot read any more', async () => {
    github.set(FIRST);
    const { claim } = await approved(FIRST);
    github.remove(FIRST);
    const refused = await finish(claude, claim);
    expect(refused.data.error).toMatchObject({ code: 'not_ready_to_finish' });
    expect(refused.data.error.message).toContain(FIRST);
  });

  it.each(['error', 'broken', 'redirect', 'secondary'] as const)(
    'and is refused as temporary when GitHub answers with: %s',
    async (failure) => {
      github.set(FIRST);
      const { id, claim } = await approved(FIRST);
      github.failure = failure;
      const refused = await finish(claude, claim);
      expect(refused.data.error).toMatchObject({ code: 'github_unavailable' });
      expect(refused.data.error.next).toMatch(/later|again/i);
      expect(code(await claude.use('submit_for_review', { claim_id: claim }))).toBe(
        'github_unavailable',
      );
      expect(await read(id)).toMatchObject({ category: 'review', submissions: [{ number: 1 }] });
      // AC-030: the token goes to no other address.
      expect(github.redirected).toEqual([]);
      github.failure = undefined;
      docket.advance(3);
      await expect.poll(async () => code(await finish(claude, claim))).toBe('ok');
    },
  );

  it('and does not wait forever', async () => {
    github.set(FIRST);
    const { claim } = await approved(FIRST);
    github.failure = 'silent';
    expect(code(await finish(claude, claim))).toBe('github_unavailable');
  });

  it('but not for a task without a pull request', async () => {
    github.failure = 'error';
    const { id, claim } = await start();
    const before = github.queries.length;
    expect(code(await submit(claude, claim))).toBe('ok');
    await approve(codex, id);
    expect(code(await finish(claude, claim))).toBe('ok');
    expect(github.queries).toHaveLength(before);
  });
});
