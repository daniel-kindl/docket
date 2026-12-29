// A new version of Docket: the daily check, and what the pages and the agents see (SPEC.md, R-073).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { Home, VersionState } from '../../src/shared/schemas.ts';
import { Agent, Docket, type Owner } from '../support/docket.ts';
import { FakeGitHub, releaseOf, TOKEN } from '../support/github.ts';

const { version: RUNNING } = JSON.parse(
  readFileSync(join(import.meta.dirname, '../../package.json'), 'utf8'),
) as { version: string };
const DAY = 24 * 60;
const NOTES = 'https://github.com/daniel-kindl/docket/releases/tag/';

let github: FakeGitHub;
let docket: Docket;
let owner: Owner;
let agent: Agent;

beforeEach(async () => {
  github = await FakeGitHub.start();
});

afterEach(async () => {
  await docket.stop();
  await github.stop();
});

async function open(env: Record<string, string> = {}): Promise<void> {
  docket = await Docket.start({ env: { ...github.env, DOCKET_UPDATE_CHECK: 'on', ...env } });
  owner = await docket.login();
  agent = await Agent.connect(docket, (await owner.key('Claude')).key);
}

async function state(): Promise<VersionState> {
  return ((await owner.get('/api/home')).json() as Home).version;
}

/** What an agent sees of it. */
async function seen(): Promise<unknown> {
  const { data } = await agent.use('list_projects');
  return (data as unknown as { docket: unknown }).docket;
}

async function checked(count: number): Promise<void> {
  await expect.poll(() => github.releaseReads.length).toBe(count);
}

it('shows a higher version to the owner and to an agent', async () => {
  github.latest = releaseOf('99.10.0');
  await open();
  await expect
    .poll(async () => (await state()).newer)
    .toEqual({
      version: '99.10.0',
      released_at: '2026-01-12T09:00:00.000Z',
      notes: `${NOTES}v99.10.0`,
    });
  expect(await state()).toMatchObject({
    running: RUNNING,
    since: docket.now.toISOString(),
    check: { at: docket.now.toISOString(), failed: false },
  });
  expect(await seen()).toEqual({ version: RUNNING, newer_version: '99.10.0' });
  expect(docket.log).toContain('"action":"check_version","result":"ok"');
});

it.each([
  ['the same version', releaseOf(RUNNING)],
  ['a lower version', releaseOf('0.0.9')],
  ['a pre-release', releaseOf('99.0.0', { prerelease: true })],
  ['a draft', releaseOf('99.0.0', { draft: true })],
])('does not show %s', async (_, latest) => {
  github.latest = latest;
  await open();
  await expect.poll(async () => (await state()).check?.at).toBe(docket.now.toISOString());
  expect(await state()).toMatchObject({ newer: null, check: { failed: false } });
  expect(await seen()).toEqual({ version: RUNNING, newer_version: null });
});

it('asks again after a day, and compares numbers', async () => {
  github.latest = releaseOf('99.9.0');
  await open();
  await expect.poll(async () => (await state()).newer?.version).toBe('99.9.0');
  github.latest = releaseOf('99.10.0');
  docket.advance(DAY - 1);
  await new Promise((resolve) => setTimeout(resolve, 1_500));
  expect(github.releaseReads).toHaveLength(1);
  docket.advance(1);
  await expect.poll(async () => (await state()).newer?.version).toBe('99.10.0');
  expect(github.releaseReads).toHaveLength(2);
});

it.each([
  ['99.9.0', '99.10.0', true],
  ['99.10.0', '99.9.0', false],
  ['9.0.0', '10.0.0', true],
  ['10.0.0', '9.9.9', false],
  ['1.2.9', '1.2.10', true],
  ['1.2.10', '1.2.10', false],
])('compares numbers: with %s, %s is new: %s', async (running, latest, isNew) => {
  github.latest = releaseOf(latest);
  await open({ DOCKET_TEST_VERSION: running });
  await expect.poll(async () => (await state()).check?.at).toBe(docket.now.toISOString());
  expect((await state()).running).toBe(running);
  expect((await state()).newer?.version ?? null).toBe(isNew ? latest : null);
});

it('looks for a new version without the setting', async () => {
  github.latest = releaseOf('99.0.0');
  docket = await Docket.start({ env: github.env, defaultCheck: true });
  owner = await docket.login();
  await expect.poll(async () => (await state()).newer?.version).toBe('99.0.0');
  expect(github.releaseReads).toHaveLength(1);
});

it('says nothing about the owner to GitHub', async () => {
  await open();
  await checked(1);
  const [read = ''] = github.releaseReads;
  const [method, headers, body] = JSON.parse(read) as [string, Record<string, string>, string];
  expect([method, body]).toEqual(['GET', '']);
  expect(read).not.toContain(TOKEN);
  expect(headers).not.toHaveProperty('authorization');
  expect(headers).not.toHaveProperty('cookie');
  expect(headers['user-agent']).toBe('docket');
});

it.each([
  ['an error', { status: 502, body: {} }],
  ['no release', { status: 404, body: { message: 'Not Found' } }],
  ['a redirect', { status: 302, body: {} }],
  ['an answer without a version', { status: 200, body: { message: 'Hello' } }],
  ['a tag that is no version', releaseOf('99.0')],
  ['an answer that is no JSON', { status: 200, body: '<html>' }],
  ['an answer that is too large', releaseOf('99.0.1', { body: 'x'.repeat(1_000_000) })],
])('keeps what it knows after %s, and tries again after a day', async (_, latest) => {
  github.latest = releaseOf('99.0.0');
  await open();
  await expect.poll(async () => (await state()).newer?.version).toBe('99.0.0');
  const good = docket.now.toISOString();
  github.latest = latest;
  docket.advance(DAY);
  await expect.poll(async () => (await state()).check).toEqual({ at: good, failed: true });
  expect(await state()).toMatchObject({ newer: { version: '99.0.0' } });
  expect(((await owner.get('/api/home')).json() as Home).has_problem).toBe(false);
  expect(docket.log).toContain('"action":"check_version","result":"failed"');

  github.latest = releaseOf('99.1.0');
  docket.advance(DAY - 1);
  await new Promise((resolve) => setTimeout(resolve, 1_500));
  expect(github.releaseReads).toHaveLength(2);
  docket.advance(1);
  await expect
    .poll(async () => (await state()).check)
    .toEqual({ at: docket.now.toISOString(), failed: false });
  expect(await state()).toMatchObject({ newer: { version: '99.1.0' } });
});

it('works while GitHub does not answer, and shows that', async () => {
  github.latest = 'silent';
  await open();
  await checked(1);
  expect(await state()).toMatchObject({ newer: null, check: { at: null, failed: false } });
  await expect
    .poll(async () => (await state()).check, { timeout: 15_000 })
    .toEqual({ at: null, failed: true });
});

it('keeps what it knows when GitHub stops to answer', async () => {
  github.latest = releaseOf('99.0.0');
  await open();
  await expect.poll(async () => (await state()).newer?.version).toBe('99.0.0');
  const good = docket.now.toISOString();
  github.latest = 'silent';
  docket.advance(DAY);
  await expect
    .poll(async () => (await state()).check, { timeout: 15_000 })
    .toEqual({ at: good, failed: true });
  expect(await state()).toMatchObject({ newer: { version: '99.0.0' } });
});

it('does not ask GitHub when the check is off', async () => {
  github.latest = releaseOf('99.0.0');
  await open({ DOCKET_UPDATE_CHECK: 'off' });
  docket.advance(DAY);
  await new Promise((resolve) => setTimeout(resolve, 1_500));
  expect(github.releaseReads).toEqual([]);
  expect(await state()).toMatchObject({ running: RUNNING, newer: null, check: null });
  expect(await seen()).toEqual({ version: RUNNING, newer_version: null });
});

it('refuses another value of the setting', async () => {
  await open({ DOCKET_UPDATE_CHECK: 'off' });
  for (const value of ['', 'yes', 'ON']) {
    const { status, stderr } = docket.command(['serve'], '', { DOCKET_UPDATE_CHECK: value });
    expect(status).toBe(1);
    expect(stderr).toContain('DOCKET_UPDATE_CHECK must be on or off');
  }
});

it('keeps the time since when a version runs', async () => {
  await open({ DOCKET_UPDATE_CHECK: 'off' });
  const { since } = await state();
  docket.advance(3 * DAY);
  await docket.restart();
  expect((await state()).since).toBe(since);
});
