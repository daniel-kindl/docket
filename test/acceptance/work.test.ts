// The numbers of the first page.
import { afterEach, beforeEach, expect, it } from 'vitest';
import { Docket, type Owner } from '../support/docket.ts';

let docket: Docket;
let owner: Owner;

beforeEach(async () => {
  // It is Monday, 4 January 2027, 09:00 UTC. The time zone of the tests is one hour ahead.
  docket = await Docket.start();
  owner = await docket.login();
  await owner.key('Claude');
  await owner.key('Codex');
  await owner.project('Harbor', 'HARB');
});

afterEach(async () => {
  await docket.stop();
});

it('AC-040 in part: the first page has the number of keys and projects that are in use', async () => {
  const counts = async (): Promise<unknown> =>
    ((await owner.get('/api/home')).json() as { counts: unknown }).counts;
  expect(await counts()).toEqual({ keys: 2, projects: 1 });
  const { number } = await owner.key('Antigravity');
  await owner.project('Anchor', 'ANCH');
  expect(await counts()).toEqual({ keys: 3, projects: 2 });
  await owner.post(`/api/keys/${number}/revoke`);
  await owner.send('PATCH', '/api/projects/ANCH', { archived: true });
  expect(await counts()).toEqual({ keys: 2, projects: 1 });
});
