// The owner can turn the login off (SPEC.md, R-072). Agents still need a key.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { Agent, Docket, Owner, SECURE_ORIGIN } from '../support/docket.ts';

let docket: Docket;
let owner: Owner;

beforeAll(async () => {
  docket = await Docket.start({ password: false, env: { DOCKET_LOGIN: 'off' } });
  owner = new Owner(docket, docket.origin);
});

afterAll(async () => {
  await docket.stop();
});

it('AC-072: the owner works without a password and a session', async () => {
  for (const path of ['/', '/projects', '/keys']) {
    expect((await docket.call(path)).status).toBe(200);
  }
  const login = await docket.call('/login');
  expect(login.status).toBe(302);
  expect(login.headers['location']).toBe('/');
  expect((await owner.get('/api/home')).json()).toMatchObject({ login: false });
  expect((await owner.get('/api/login')).json()).toMatchObject({ logged_in: true });
  expect((await new Owner(docket, SECURE_ORIGIN).get('/api/home')).status).toBe(200);

  await owner.project('Harbor', 'HARB');
  const id = await owner.task('HARB', 'Show tide times');
  const live = await owner.live();
  expect(live.status).toBe(200);
  const agent = await Agent.connect(docket, (await owner.key('Claude')).key);
  expect((await agent.use('next_task')).data.task?.id).toBe(id);
  await expect.poll(() => live.text(), { timeout: 2_000 }).toContain('data: changed');
  expect(live.isOpen()).toBe(true);
  live.close();
  expect((await owner.post(`/api/tasks/${id}/state`, { to: 'done' })).status).toBe(200);
});

it('AC-072: an agent still needs a key for MCP, and a key opens no web route', async () => {
  const ping = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
  expect((await docket.call('/mcp', { method: 'POST', body: ping })).status).toBe(401);
  const { key } = await owner.key('Codex');
  const headers = { authorization: `Bearer ${key}`, origin: docket.origin };
  expect((await docket.call('/api/home', { headers })).status).toBe(401);
  // A redirect to the login would lead back here.
  for (const path of ['/', '/login', '/api/login']) {
    expect((await docket.call(path, { headers })).status).toBe(401);
  }
  const body = { name: 'Evil', key: 'EVIL' };
  expect((await docket.call('/api/projects', { method: 'POST', body, headers })).status).toBe(401);
  expect((await owner.get('/api/projects')).text).not.toContain('EVIL');
});

it.each([undefined, 'null', 'https://evil.example'])(
  'AC-072: still refuses a change from the origin %s, and another host',
  async (origin) => {
    const answer = await docket.call('/api/projects', {
      method: 'POST',
      body: { name: 'Evil', key: 'EVIL' },
      headers: origin === undefined ? {} : { origin },
    });
    expect(answer.status).toBe(403);
    expect((await docket.call('/api/home', { host: 'evil.example' })).status).toBe(421);
    expect((await owner.get('/api/projects')).text).not.toContain('EVIL');
  },
);

it('AC-072: the login is on without the setting, and a wrong value is refused', async () => {
  const usual = await Docket.start();
  try {
    expect((await usual.call('/api/home')).status).toBe(401);
    expect((await (await usual.login()).get('/api/home')).json()).toMatchObject({ login: true });
  } finally {
    await usual.stop();
  }
  await expect(Docket.start({ password: false, env: { DOCKET_LOGIN: 'no' } })).rejects.toThrow(
    /DOCKET_LOGIN/,
  );
});
