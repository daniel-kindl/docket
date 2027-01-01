// Slice 36: the setting of the single keys is on the server (SPEC.md, R-080 and A-024).
import { afterEach, beforeEach, expect, it } from 'vitest';
import { Docket, type Owner } from '../support/docket.ts';

let docket: Docket;

beforeEach(async () => {
  docket = await Docket.start();
});

afterEach(async () => {
  await docket.stop();
});

const singleKeys = async (owner: Owner): Promise<unknown> =>
  ((await (await owner.get('/api/home')).json()) as { single_keys: unknown }).single_keys;

it('AC-080 in part: the single keys are on until the owner turns them off, for each browser', async () => {
  const [one, other] = [await docket.login(), await docket.login()];
  expect(await singleKeys(one)).toBe(true);
  const live = await other.live();
  const before = live.text();
  expect((await one.send('PATCH', '/api/settings', { single_keys: false })).status).toBe(200);
  await expect.poll(() => live.text(), { timeout: 2_000 }).not.toBe(before);
  live.close();
  expect(await singleKeys(other)).toBe(false);
  await docket.restart();
  expect(await singleKeys(await docket.login())).toBe(false);
  for (const wrong of [{}, { single_keys: 'off' }, { single_keys: true, more: 1 }]) {
    expect((await one.send('PATCH', '/api/settings', wrong)).status).toBe(400);
  }
  expect(await singleKeys(one)).toBe(false);
  await one.send('PATCH', '/api/settings', { single_keys: true });
  expect(await singleKeys(one)).toBe(true);
});

it('shows the settings of the server in one column', () => {
  const [, settings = ''] = docket.command([]).stderr.split('Settings:\n');
  expect(settings).toContain('DOCKET_TIME_ZONE');
  for (const line of settings.trimEnd().split('\n')) {
    expect(line).toMatch(/^(?: {2}DOCKET_\w+| {19}\S.*| {2}(?=DOCKET_).{16} \S.*)$/);
  }
});

it('R-008: refuses an unknown time zone', () => {
  const result = docket.command(['serve'], '', { DOCKET_TIME_ZONE: 'Harbor/Town' });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('DOCKET_TIME_ZONE');
});
