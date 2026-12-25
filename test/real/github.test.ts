// The fake GitHub can be wrong, so this reads public pull requests from the real one. It needs the
// network and a token that can only read: DOCKET_GITHUB_TOKEN_FILE=<file> npm run real:github
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Agent, Docket, type Owner } from '../support/docket.ts';
import { address } from '../support/github.ts';
import { approve, code, finish } from '../support/steps.ts';

const tokenFile = process.env['DOCKET_GITHUB_TOKEN_FILE'] ?? '';
// Merged, with passed checks. Its state does not change any more.
const MERGED = 'daniel-kindl/docket#7';
const MERGED_HEAD = /^2acfd28/;
const CLOSED = 'octocat/Hello-World#1';

let docket: Docket;
let owner: Owner;
let agent: Agent;

async function read(id: string): Promise<unknown> {
  return (await owner.get(`/api/tasks/${id}`)).json();
}

async function submitted(name: string): Promise<{ id: string; claim: string }> {
  const id = await owner.task('HARB', 'A task');
  const { claim_id: claim } = (await agent.use('start_task', { task: id })).data;
  const input = { claim_id: claim, pull_requests: [address(name)] };
  expect(code(await agent.use('submit_for_review', input))).toBe('ok');
  await approve(agent, id);
  return { id, claim };
}

beforeAll(async () => {
  expect(tokenFile, 'DOCKET_GITHUB_TOKEN_FILE').not.toBe('');
  docket = await Docket.start({ env: { DOCKET_GITHUB_TOKEN_FILE: tokenFile } });
  owner = await docket.login();
  agent = await Agent.connect(docket, (await owner.key('Claude')).key);
  await owner.project('Harbor', 'HARB');
});

afterAll(async () => {
  await docket.stop();
});

describe('the real GitHub', () => {
  it('completes a Done task whose pull request is merged', async () => {
    const { id, claim } = await submitted(MERGED);
    expect(await read(id)).toMatchObject({
      pull_requests: [
        {
          name: MERGED,
          state: 'merged',
          checks: 'passing',
          head: expect.stringMatching(MERGED_HEAD) as string,
        },
      ],
    });
    expect(code(await finish(agent, claim))).toBe('ok');
    docket.advance(1);
    await expect
      .poll(async () => ((await read(id)) as { category: string }).category, { timeout: 10_000 })
      .toBe('completed');
  });

  it('does not hand over a closed one', async () => {
    const { claim } = await submitted(CLOSED);
    const refused = await finish(agent, claim);
    expect(refused.data.error).toMatchObject({ code: 'not_ready_to_finish' });
    expect(refused.data.error.message).toContain('closed');
  });

  it('does not link one that does not exist', async () => {
    const id = await owner.task('HARB', 'A task');
    for (const name of ['daniel-kindl/docket#999999', 'daniel-kindl/no-such-repository#1']) {
      const update = { task: id, changes: { pull_requests: [address(name)] } };
      expect(code(await agent.use('update_task', update))).toBe('not_found');
    }
  });

  it('refuses a wrong token', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'docket-token-'));
    const file = join(folder, 'token');
    writeFileSync(file, 'github_pat_wrong');
    const other = await Docket.start({
      env: { DOCKET_GITHUB_TOKEN_FILE: file },
    });
    const session = await other.login();
    await expect
      .poll(async () => ((await session.get('/api/home')).json() as { github: unknown }).github, {
        timeout: 10_000,
      })
      .toBe('invalid');
    await other.stop();
    rmSync(folder, { recursive: true });
  });
});
