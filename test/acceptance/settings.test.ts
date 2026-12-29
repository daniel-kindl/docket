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
