// What Settings says about the connections and the access (R-059, R-082).
import { chmodSync, renameSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Connections, Home } from '../../src/shared/schemas.ts';
import { Agent, Docket, SECURE_ORIGIN, type Owner } from '../support/docket.ts';
import { FakeGitHub, TOKEN } from '../support/github.ts';
import { FakeNtfy, TOPIC } from '../support/ntfy.ts';
import { code } from '../support/steps.ts';

let github: FakeGitHub;
let docket: Docket;
let owner: Owner;

beforeEach(async () => {
  github = await FakeGitHub.start();
  docket = await Docket.start({
    backup: true,
    env: { ...github.env, DOCKET_BACKUP_TIME: '03:00' },
  });
  owner = await docket.login();
  await github.queried(1);
});

afterEach(async () => {
  await docket.stop();
  await github.stop();
});

const connections = async (): Promise<Connections> =>
  (await owner.get('/api/connections')).json() as Connections;
const problems = async (): Promise<number> =>
  ((await owner.get('/api/home')).json() as Home).problems;

describe('AC-082: GitHub', () => {
  it('has its last read, and counts the open pull requests of the tasks', async () => {
    await expect
      .poll(async () => (await connections()).github)
      .toEqual({ problem: null, read_at: '2027-01-04T09:00:00.000Z', open: 0 });
    await owner.project('Harbor', 'HARB');
    const agent = await Agent.connect(docket, (await owner.key('Claude')).key);
    const id = await owner.task('HARB', 'Draw the pier');
    const { claim_id } = (await agent.use('start_task', { task: id })).data;
    const pull_requests = [
      github.set('octo/harbor#1'),
      github.set('octo/harbor#2', { isDraft: true }),
      github.set('octo/harbor#3', { state: 'MERGED' }),
    ];
    expect(code(await agent.use('submit_for_review', { claim_id, pull_requests }))).toBe('ok');
    expect((await connections()).github.open).toBe(2);
    // Docket does not read the pull requests of a finished task any more.
    expect((await owner.post(`/api/tasks/${id}/cancel`)).status).toBe(200);
    expect((await connections()).github.open).toBe(0);
  });

  it.each(['error', 'secondary'] as const)('checks now after the failure %s', async (failure) => {
    github.failure = failure;
    await github.round(docket);
    const problem = failure === 'error' ? 'unreachable' : 'quota';
    const { read_at } = (await connections()).github;
    expect((await connections()).github).toMatchObject({ problem });
    expect(await problems()).toBe(1);
    expect((await owner.post('/api/github/check')).status).toBe(200);
    expect((await connections()).github).toMatchObject({ problem, read_at });

    // GitHub works again, and no time passed.
    github.failure = undefined;
    expect((await owner.post('/api/github/check')).status).toBe(200);
    expect((await connections()).github).toMatchObject({
      problem: null,
      read_at: '2027-01-04T09:01:00.000Z',
    });
    expect(await problems()).toBe(0);
  });

  it('tells the open pages of the first read, and of each check', async () => {
    github.hold();
    const other = await Docket.start({ env: github.env });
    try {
      const page = await (await other.login()).live();
      const messages = (): number => page.text().match(/^data:/gm)?.length ?? 0;
      await github.queried(2);
      let before = messages();
      github.release();
      await expect.poll(messages, { timeout: 2_000 }).toBeGreaterThan(before);
      before = messages();
      expect((await (await other.login()).post('/api/github/check')).status).toBe(200);
      await expect.poll(messages, { timeout: 2_000 }).toBeGreaterThan(before);
      page.close();
    } finally {
      await other.stop();
    }
  });

  it('is no problem without a token', async () => {
    github.writeToken();
    await owner.post('/api/github/check');
    expect((await connections()).github.problem).toBe('missing');
    expect(await problems()).toBe(0);
  });
});

describe('AC-082: the backup', () => {
  it('has its size, its folder and the next copy, and after a failure the reason', async () => {
    const at = '2027-01-04T09:00:00.000Z';
    await expect.poll(async () => (await connections()).backup?.at).toBe(at);
    const { backup } = await connections();
    expect(backup).toEqual({
      at,
      failed: false,
      folder: docket.backup,
      size: expect.any(Number) as number,
      reason: null,
      // 03:00 in Prague
      next: '2027-01-05T02:00:00.000Z',
    });
    expect(backup?.size).toBeGreaterThan(100_000);

    renameSync(docket.backup, `${docket.backup}-away`);
    docket.advance(24 * 60);
    await expect
      .poll(async () => (await connections()).backup?.failed, { timeout: 10_000 })
      .toBe(true);
    expect((await connections()).backup).toMatchObject({
      at,
      reason: 'no_folder',
      next: '2027-01-05T10:00:00.000Z',
    });
    // The next try finds a folder that Docket cannot change, and the one after it works.
    renameSync(`${docket.backup}-away`, docket.backup);
    chmodSync(docket.backup, 0o500);
    try {
      docket.advance(60);
      await expect
        .poll(async () => (await connections()).backup?.reason, { timeout: 10_000 })
        .toBe('not_allowed');
      expect(await problems()).toBe(1);
    } finally {
      chmodSync(docket.backup, 0o700);
    }
    docket.advance(60);
    await expect
      .poll(async () => (await connections()).backup, { timeout: 10_000 })
      .toMatchObject({ failed: false, reason: null, next: '2027-01-06T02:00:00.000Z' });
    expect(await problems()).toBe(0);
  });
});

it('AC-082: the access has each address, and no secret is in the answer', async () => {
  const ntfy = await FakeNtfy.start();
  const other = await Docket.start({ env: { ...github.env, ...ntfy.env } });
  try {
    const { text } = await (await other.login()).get('/api/connections');
    expect(JSON.parse(text)).toMatchObject({
      login: true,
      addresses: [other.origin, SECURE_ORIGIN],
      notifications: 'on',
      backup: null,
    });
    expect(text).not.toContain(TOPIC);
    expect(text).not.toContain(TOKEN);
  } finally {
    await other.stop();
    await ntfy.stop();
  }
});
