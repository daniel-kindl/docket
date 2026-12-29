// The owner asks for a new version in the UI (SPEC.md, R-074, R-077). test/helper has the tests of
// the helper that installs it.
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { Home, UpdateView } from '../../src/shared/schemas.ts';
import { FAILURES } from '../../src/shared/update.ts';
import { type Answer, Docket, type Owner } from '../support/docket.ts';
import { FakeGitHub, releaseOf } from '../support/github.ts';
import { FakeHelper } from '../support/helper.ts';

const OLD = '99.0.0';
const NEW = '99.1.0';
const IDLE: UpdateView = { can: true, running: null, failed: null };

let github: FakeGitHub;
let helper: FakeHelper;
let docket: Docket;
let owner: Owner;

beforeEach(async () => {
  github = await FakeGitHub.start();
  github.latest = releaseOf(NEW);
  helper = new FakeHelper();
});

afterEach(async () => {
  await docket.stop();
  await github.stop();
  helper.stop();
});

async function open(env: Record<string, string> = helper.env): Promise<void> {
  docket = await Docket.start({ env: { ...github.env, DOCKET_UPDATE_CHECK: 'on', ...env } });
  owner = await docket.login();
  await expect.poll(async () => (await home()).version.newer?.version).toBe(NEW);
}

async function home(): Promise<Home> {
  return (await owner.get('/api/home')).json() as Home;
}

async function shows(view: UpdateView): Promise<void> {
  await expect.poll(async () => (await home()).update).toEqual(view);
}

async function ask(version = NEW): Promise<Answer> {
  return owner.post('/api/update', { version });
}

async function openWithHelper(): Promise<void> {
  await open();
  helper.write(docket);
  await shows(IDLE);
}

it('AC-074: writes the request of the owner for the helper', async () => {
  await openWithHelper();
  const answer = await ask();
  expect([answer.status, answer.json()]).toEqual([200, { began: true }]);
  const at = docket.now.toISOString();
  expect(helper.asked).toEqual({ number: docket.now.getTime(), version: NEW, at });
  await shows({ can: false, running: NEW, failed: null });
  expect(docket.log).toContain('"actor":"owner","action":"update_docket","result":"asked"');
});

it('AC-074: has no button without the setting', async () => {
  await open({});
  expect((await home()).update).toEqual({ ...IDLE, can: false });
  expect((await ask()).status).toBe(409);
});

it('AC-074: has no button without a sign of life', async () => {
  await open();
  expect((await home()).update.can).toBe(false);
  expect((await ask()).status).toBe(409);
  helper.write(docket);
  await shows(IDLE);
  docket.advance(2);
  await shows({ ...IDLE, can: false });
  expect((await ask()).status).toBe(409);
  expect(existsSync(join(helper.folder, 'request/request.json'))).toBe(false);
});

it('AC-074: installs only the version that it shows', async () => {
  await openWithHelper();
  for (const version of ['99.0.0', '99.2.0', 'latest', `${NEW};reboot`, '../x', '']) {
    expect((await ask(version)).status, version).toBe(409);
  }
  expect((await owner.post('/api/update', { version: NEW, image: 'x' })).status).toBe(400);
  expect(existsSync(join(helper.folder, 'request/request.json'))).toBe(false);
});

it('AC-074: shows a version that came since the last check before it installs it', async () => {
  await openWithHelper();
  github.latest = releaseOf('99.2.0');
  expect((await ask()).json()).toEqual({ began: false });
  expect(existsSync(join(helper.folder, 'request/request.json'))).toBe(false);
  expect(await home()).toMatchObject({ version: { newer: { version: '99.2.0' } }, update: IDLE });
  expect((await ask('99.2.0')).json()).toEqual({ began: true });
  expect(helper.asked.version).toBe('99.2.0');
});

it('AC-074: shows when GitHub does not answer', async () => {
  await openWithHelper();
  github.latest = { status: 502, body: {} };
  expect((await ask()).json()).toEqual({ began: false });
  const failed = { version: NEW, reason: 'no_github', at: docket.now.toISOString() } as const;
  await shows({ ...IDLE, failed });
  expect(existsSync(join(helper.folder, 'request/request.json'))).toBe(false);
  github.latest = releaseOf(NEW);
  await docket.restart();
  await expect.poll(async () => (await home()).version.newer?.version).toBe(NEW);
  await shows({ ...IDLE, failed });
  expect((await ask()).json()).toEqual({ began: true });
  await shows({ can: false, running: NEW, failed: null });
});

it('AC-074: refuses one of two requests at the same moment', async () => {
  await openWithHelper();
  const answers = await Promise.all([ask(), ask()]);
  expect(answers.map(({ status }) => status).toSorted((a, b) => a - b)).toEqual([200, 409]);
  expect((await ask()).status).toBe(409);
});

it('AC-074: refuses the key of an agent', async () => {
  await openWithHelper();
  const { key } = await owner.key('Claude');
  const { status } = await docket.call('/api/update', {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, origin: docket.origin },
    body: { version: NEW },
  });
  expect(status).toBe(401);
});

it('AC-074: a request that the helper does not start fails after 2 minutes', async () => {
  await openWithHelper();
  await ask();
  const { number } = helper.asked;
  docket.advance(2);
  const at = new Date(number).toISOString();
  const failed = { version: NEW, reason: 'no_helper', at } as const;
  await shows({ can: false, running: null, failed });
  helper.write(docket);
  await shows({ ...IDLE, failed });
  await docket.restart();
  await shows({ ...IDLE, failed });
  expect((await ask()).json()).toEqual({ began: true });
  expect(helper.asked.number).toBeGreaterThan(number);
  await shows({ can: false, running: NEW, failed: null });
});

it.each(FAILURES)('AC-077: shows the reason %s until the next try', async (reason) => {
  await openWithHelper();
  await ask();
  helper.report(docket);
  docket.advance(1);
  const at = docket.now.toISOString();
  helper.report(docket, { state: 'failed', reason });
  const failed = { version: NEW, reason, at };
  await shows({ ...IDLE, failed });
  await docket.restart();
  await shows({ ...IDLE, failed });
  docket.advance(1);
  helper.report(docket, { state: 'failed', reason, at });
  await shows({ ...IDLE, failed });
  // A new helper knows nothing of it.
  helper.write(docket);
  docket.advance(3);
  await docket.restart();
  helper.write(docket);
  await shows({ ...IDLE, failed });
  await ask();
  await shows({ can: false, running: NEW, failed: null });
});

it('AC-077: a finished update leaves nothing', async () => {
  await openWithHelper();
  await ask();
  helper.report(docket);
  docket.advance(3);
  helper.report(docket);
  await shows({ can: false, running: NEW, failed: null });
  helper.report(docket, { state: 'done' });
  await shows(IDLE);
  await expect.poll(() => docket.log).toContain('"action":"update_docket","result":"done"');
  helper.write(docket);
  docket.advance(3);
  await docket.restart();
  helper.write(docket);
  await shows(IDLE);
});

it('AC-077: the new version runs, so the update did not fail, also without the helper', async () => {
  await openWithHelper();
  await ask();
  docket.advance(3);
  await docket.crash();
  await docket.becomes(NEW);
  await shows({ ...IDLE, can: false });
  helper.write(docket);
  await shows(IDLE);
});

it('AC-074: knows of a request that the helper can see, also after a crash', async () => {
  await openWithHelper();
  docket.crashAt(join(helper.folder, 'request/request.json'));
  await ask().catch(() => undefined);
  await docket.crash();
  await docket.becomes(OLD);
  await shows({ can: false, running: NEW, failed: null });
  expect(helper.asked.version).toBe(NEW);
});

it('AC-074: a request that cannot be written does not begin', async () => {
  await openWithHelper();
  const folder = join(helper.folder, 'request');
  chmodSync(folder, 0o500);
  expect((await ask()).status).toBe(500);
  chmodSync(folder, 0o700);
  await shows(IDLE);
  expect(readdirSync(folder)).toEqual([]);
  expect((await ask()).json()).toEqual({ began: true });
});

it('R-075: gives the sign of its start with the value of the helper', async () => {
  await open();
  expect(existsSync(join(helper.folder, 'request/ready.json'))).toBe(false);
  helper.write(docket, { start: 'first' });
  await docket.restart();
  const { version } = await home();
  await expect.poll(() => read()).toEqual({ version: version.running, start: 'first' });
  helper.write(docket, { start: 'second' });
  await docket.restart();
  await expect.poll(() => read()).toEqual({ version: version.running, start: 'second' });
});

function read(): unknown {
  return existsSync(join(helper.folder, 'request/ready.json'))
    ? helper.read('ready.json')
    : undefined;
}

it('works with a status that nobody can read', async () => {
  await openWithHelper();
  const file = join(helper.folder, 'status/status.json');
  for (const text of ['', '{}', '{"alive":1}', 'x'.repeat(2_000)]) {
    writeFileSync(file, text);
    docket.advance(2);
    await shows({ ...IDLE, can: false });
    helper.write(docket);
    await shows(IDLE);
  }
  rmSync(file);
  symlinkSync('/etc/passwd', file);
  docket.advance(2);
  await shows({ ...IDLE, can: false });
});

it('does not start with a folder that is not the one of the helper', async () => {
  await open();
  const folder = mkdtempSync(join(tmpdir(), 'docket-wrong-'));
  mkdirSync(join(folder, 'request'));
  const { status, stderr } = docket.command(['serve'], '', { DOCKET_UPDATE_DIR: folder });
  rmSync(folder, { recursive: true });
  expect(status).toBe(1);
  expect(stderr).toContain('DOCKET_UPDATE_DIR must be a folder with');
});
