import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { KeyList, NewKey } from '../../src/shared/schemas.ts';
import {
  type Answer,
  Agent,
  Docket,
  Owner,
  PASSWORD,
  SECURE_ORIGIN,
  setCookie,
} from '../support/docket.ts';

let docket: Docket;
let owner: Owner;

beforeAll(async () => {
  docket = await Docket.start();
  owner = await docket.login();
});

afterAll(async () => {
  await docket.stop();
});

const ping = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
const mcp = (headers: Record<string, string>): Promise<Answer> =>
  docket.call('/mcp', {
    method: 'POST',
    body: ping,
    headers: { accept: 'application/json, text/event-stream', ...headers },
  });

describe('AC-053: keys', () => {
  it('refuses no key, a wrong key and a revoked key, and takes a new key at once', async () => {
    expect((await mcp({})).status).toBe(401);
    expect((await mcp({ authorization: 'Bearer dkt_wrong' })).status).toBe(401);
    const { number, key } = await owner.key('Short lived');
    expect((await mcp({ authorization: `Bearer ${key}` })).status).toBe(200);
    expect((await owner.post(`/api/keys/${number}/revoke`)).status).toBe(200);
    expect((await mcp({ authorization: `Bearer ${key}` })).status).toBe(401);
  });

  it('shows a key once and never stores its text', async () => {
    const { key } = await owner.key('Shown once');
    const list = await owner.get('/api/keys');
    expect(list.text).toContain('Shown once');
    expect(list.text).not.toContain(key);
    expect(docket.storedBytes()).not.toContain(key);
    expect(docket.log).not.toContain(key);
  });

  it('gives a new key with a setup for each client, and the skills', async () => {
    const [plain, secure] = [`${docket.origin}/mcp`, `${SECURE_ORIGIN}/mcp`];
    const make = async (client: string, address?: string): Promise<NewKey> => {
      const name = `Setup of ${client}`;
      return (await owner.post('/api/keys', { name, client, address })).json() as NewKey;
    };
    const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
    const skills = {
      name: 'Skills',
      text: `npx skills add daniel-kindl/docket@v${version} --skill docket-work --skill docket-plan --skill docket-ideas --global`,
    };
    const claude = await make('claude');
    expect(claude.setup).toEqual([
      {
        name: 'Run once',
        text: `claude mcp add --scope user --transport http docket ${plain} --header "Authorization: Bearer ${claude.key}"`,
      },
      skills,
    ]);
    const codex = await make('codex', secure);
    expect(codex.setup).toEqual([
      { name: 'Set before each start', text: `export DOCKET_KEY=${codex.key}` },
      {
        name: 'Run once',
        text: `codex mcp add docket --url ${secure} --bearer-token-env-var DOCKET_KEY`,
      },
      skills,
    ]);
    const other = await make('other', plain);
    expect(other.setup).toEqual([
      { name: 'Address', text: plain },
      { name: 'Key', text: other.key },
      skills,
    ]);
    const antigravity = await make('antigravity');
    const [file] = antigravity.setup;
    expect(file?.name).toBe('~/.gemini/config/mcp_config.json');
    expect(JSON.parse(file?.text ?? '')).toEqual({
      mcpServers: {
        docket: { serverUrl: plain, headers: { Authorization: `Bearer ${antigravity.key}` } },
      },
    });
    for (const { key } of [claude, codex, other, antigravity]) {
      expect((await mcp({ authorization: `Bearer ${key}` })).status).toBe(200);
    }
  });

  it('refuses an address of another server, and creates no key', async () => {
    const body = { name: 'Elsewhere', client: 'claude', address: 'http://elsewhere.example/mcp' };
    expect((await owner.post('/api/keys', body)).status).toBe(400);
    expect((await owner.get('/api/keys')).text).not.toContain('Elsewhere');
  });

  it('keeps names unique, also after a revoke and in another case', async () => {
    const first = await owner.key('Unique');
    const other = await owner.key('Other');
    expect((await owner.post('/api/keys', { name: 'Unique' })).status).toBe(409);
    await owner.post(`/api/keys/${first.number}/revoke`);
    expect((await owner.post('/api/keys', { name: 'unique' })).status).toBe(409);
    const rename = (name: string): Promise<Answer> =>
      owner.send('PATCH', `/api/keys/${other.number}`, { name });
    expect((await rename('Unique')).status).toBe(409);
    expect((await rename('Renamed')).status).toBe(200);
    expect((await owner.get('/api/keys')).text).toContain('Renamed');
  });
});

describe('AC-056: addresses, origins and cookies', () => {
  it('answers only under its own addresses', async () => {
    for (const path of ['/', '/api/login', '/mcp']) {
      expect((await docket.call(path, { host: 'evil.example' })).status).toBe(421);
    }
  });

  it.each([
    ['no origin', undefined],
    ['null', 'null'],
    ['another site', 'https://evil.example'],
  ])('refuses a change with %s', async (_name, origin) => {
    const answer = await docket.call('/api/projects', {
      method: 'POST',
      body: { name: 'Evil', key: 'EVIL' },
      headers: { cookie: owner.cookie, ...(origin === undefined ? {} : { origin }) },
    });
    expect(answer.status).toBe(403);
    expect((await owner.get('/api/projects')).text).not.toContain('EVIL');
  });

  it('isolates its windows on HTTPS only, because a browser reports an error on plain HTTP', async () => {
    const name = 'cross-origin-opener-policy';
    const secure = await docket.call('/login', { host: new URL(SECURE_ORIGIN).host });
    expect(secure.headers[name]).toBe('same-origin');
    expect((await docket.call('/login')).headers[name]).toBeUndefined();
  });

  it('refuses an MCP request with an origin, also with a valid key', async () => {
    const { key } = await owner.key('With origin');
    const headers = { authorization: `Bearer ${key}`, origin: docket.origin };
    expect((await mcp(headers)).status).toBe(403);
  });

  it('gives each address its own session with the right cookie', async () => {
    const plain = new Owner(docket, docket.origin);
    const plainAnswer = await plain.post('/api/login', { password: PASSWORD });
    const secure = new Owner(docket, SECURE_ORIGIN);
    const secureAnswer = await secure.post('/api/login', { password: PASSWORD });
    for (const answer of [plainAnswer, secureAnswer]) {
      expect(answer.status).toBe(200);
      expect(setCookie(answer)).toMatch(/; *HttpOnly/i);
      expect(setCookie(answer)).toMatch(/; *SameSite=(Lax|Strict)/i);
      expect(setCookie(answer)).not.toMatch(/; *Domain/i);
    }
    expect(setCookie(secureAnswer)).toMatch(/; *Secure/i);
    expect(setCookie(plainAnswer)).not.toMatch(/; *Secure/i);

    plain.takeCookie(plainAnswer);
    secure.takeCookie(secureAnswer);
    expect((await plain.get('/api/projects')).status).toBe(200);
    expect((await secure.get('/api/projects')).status).toBe(200);
    // The same token under the name that the other address uses.
    const token = (cookie: string): string => cookie.slice(cookie.indexOf('=') + 1);
    const name = (cookie: string): string => cookie.slice(0, cookie.indexOf('='));
    const [plainCookie, secureCookie] = [plain.cookie, secure.cookie];
    plain.cookie = `${name(plainCookie)}=${token(secureCookie)}`;
    secure.cookie = `${name(secureCookie)}=${token(plainCookie)}`;
    expect((await plain.get('/api/projects')).status).toBe(401);
    expect((await secure.get('/api/projects')).status).toBe(401);
  });
});

describe('AC-054 and AC-055: the login', () => {
  const routes: [string, string][] = [
    ['GET', '/api/events'],
    ['GET', '/api/home'],
    ['GET', '/api/about'],
    ['GET', '/api/plan'],
    ['GET', '/api/startable'],
    ['GET', '/api/projects'],
    ['POST', '/api/projects'],
    ['GET', '/api/projects/HARB'],
    ['PATCH', '/api/projects/HARB'],
    ['DELETE', '/api/projects/HARB'],
    ['GET', '/api/projects/HARB/tasks'],
    ['POST', '/api/projects/HARB/place'],
    ['POST', '/api/projects/HARB/statuses'],
    ['PATCH', '/api/projects/HARB/statuses/1'],
    ['DELETE', '/api/projects/HARB/statuses/1'],
    ['POST', '/api/projects/HARB/milestones'],
    ['PATCH', '/api/projects/HARB/milestones/1'],
    ['DELETE', '/api/projects/HARB/milestones/1'],
    ['POST', '/api/workspaces'],
    ['PATCH', '/api/workspaces/1'],
    ['DELETE', '/api/workspaces/1'],
    ['POST', '/api/tasks'],
    ['POST', '/api/tasks/choices'],
    ['POST', '/api/tasks/changes'],
    ['GET', '/api/tasks/HARB-1'],
    ['PATCH', '/api/tasks/HARB-1'],
    ['DELETE', '/api/tasks/HARB-1'],
    ['POST', '/api/tasks/HARB-1/reopen'],
    ['POST', '/api/tasks/HARB-1/answer'],
    ['POST', '/api/tasks/HARB-1/send-back'],
    ['POST', '/api/tasks/HARB-1/cancel'],
    ['POST', '/api/tasks/HARB-1/complete'],
    ['POST', '/api/tasks/HARB-1/release'],
    ['POST', '/api/tasks/HARB-1/move'],
    ['POST', '/api/tasks/HARB-1/place'],
    ['POST', '/api/tasks/HARB-1/state'],
    ['POST', '/api/tasks/HARB-1/column'],
    ['POST', '/api/tasks/HARB-1/free'],
    ['POST', '/api/tasks/HARB-1/group'],
    ['GET', '/api/board'],
    ['GET', '/api/roadmap'],
    ['GET', '/api/calendar'],
    ['POST', '/api/calendar/move'],
    ['POST', '/api/update'],
    ['PATCH', '/api/settings'],
    ['POST', '/api/undo'],
    ['GET', '/api/find'],
    ['POST', '/api/views'],
    ['GET', '/api/views/1'],
    ['PATCH', '/api/views/1'],
    ['DELETE', '/api/views/1'],
    ['GET', '/api/projects/HARB/board'],
    ['POST', '/api/tasks/HARB-1/start-timer'],
    ['POST', '/api/tasks/HARB-1/stop-timer'],
    ['GET', '/api/time'],
    ['PATCH', '/api/time/1'],
    ['DELETE', '/api/time/1'],
    ['POST', '/api/tasks/HARB-1/comments'],
    ['DELETE', '/api/comments/1'],
    ['POST', '/api/tasks/HARB-1/images'],
    ['GET', '/api/files/1'],
    ['GET', '/api/files/1/preview'],
    ['DELETE', '/api/files/1'],
    ['GET', '/api/keys'],
    ['POST', '/api/keys'],
    ['PATCH', '/api/keys/1'],
    ['POST', '/api/keys/1/revoke'],
    ['GET', '/api/ideas'],
    ['POST', '/api/ideas'],
    ['GET', '/api/ideas/1'],
    ['PATCH', '/api/ideas/1'],
    ['DELETE', '/api/ideas/1'],
    ['POST', '/api/ideas/1/archive'],
    ['POST', '/api/ideas/1/restore'],
    ['POST', '/api/ideas/1/versions/1/restore'],
    ['POST', '/api/ideas/1/task'],
    ['POST', '/api/ideas/1/projects'],
    ['POST', '/api/ideas/files'],
    ['POST', '/api/ideas/1/files'],
    ['GET', '/api/ideas/files/1'],
    ['GET', '/api/ideas/files/1/preview'],
    ['DELETE', '/api/ideas/files/1'],
    ['DELETE', '/api/ideas/1/tags?tag=one'],
    ['DELETE', '/api/ideas/notes/1'],
    ['POST', '/api/logout'],
    ['GET', '/api/connections'],
    ['POST', '/api/github/check'],
    ['POST', '/api/notifications/test'],
    ['GET', '/api/unknown'],
  ];

  it('the list has each route of the server, except the login', () => {
    const source = readFileSync(new URL('../../src/server/web.ts', import.meta.url), 'utf8');
    const served = [...source.matchAll(/\bapp\.(\w+)\(\s*'(\/api\/[^'*]+)'/g)].map(
      ([, method = '', path = '']) => ({ method: method.toUpperCase(), path }),
    );
    expect(served.length).toBeGreaterThan(70);
    const missing = served.filter(({ method, path }) => {
      const pattern = new RegExp(`^${path.replaceAll(/:\w+/g, '[^/]+')}(\\?.*)?$`);
      return !routes.some(([verb, address]) => verb === method && pattern.test(address));
    });
    expect(missing).toEqual([
      { method: 'GET', path: '/api/login' },
      { method: 'POST', path: '/api/login' },
    ]);
  });

  it.each(routes)('%s %s needs a session, and a key is no session', async (method, path) => {
    const { key } = await owner.key(`Key for ${method} ${path}`.slice(0, 40));
    const call = { method, ...(method === 'GET' ? {} : { body: {} }) };
    const origin = { origin: docket.origin };
    const headers = { ...origin, authorization: `Bearer ${key}` };
    for (const refused of [origin, headers]) {
      const answer = await docket.call(path, { ...call, headers: refused });
      expect(answer.status).toBe(401);
      expect(answer.json()).toEqual({
        error: { code: 'unauthorized', message: 'Log in first.' },
      });
    }
  });

  it('sends each page to the login without a session', async () => {
    for (const path of [
      '/',
      '/projects/HARB',
      '/tasks/HARB-1',
      '/waiting/HARB-1',
      '/board',
      '/projects/HARB/board',
      '/roadmap',
      '/calendar',
      '/views/1',
      '/search',
      '/time',
      '/projects',
      '/dump',
      '/dump/1',
      '/keys',
      '/licenses.txt',
      '/unknown',
    ]) {
      const answer = await docket.call(path);
      expect(answer.status).toBe(302);
      expect(answer.headers['location']).toBe('/login');
      expect(answer.text).toBe('');
    }
    expect((await docket.call('/login')).status).toBe(200);
  });

  it('takes no session cookie on the MCP endpoint', async () => {
    expect((await mcp({ cookie: owner.cookie })).status).toBe(401);
  });

  it('ends a session on logout', async () => {
    const other = await docket.login();
    expect((await other.post('/api/logout')).status).toBe(200);
    expect((await other.get('/api/projects')).status).toBe(401);
    expect((await owner.get('/api/projects')).status).toBe(200);
  });

  it('says to the login page whether the browser has a session of this address', async () => {
    const state = async (browser: Owner): Promise<unknown> =>
      (await browser.get('/api/login')).json();
    const isLoggedIn = (logged_in: boolean): object => ({
      password_set: true,
      logged_in,
      wait: 0,
    });
    const other = await docket.login();
    expect(await state(other)).toEqual(isLoggedIn(true));
    const elsewhere = new Owner(docket, SECURE_ORIGIN);
    expect(await state(elsewhere)).toEqual(isLoggedIn(false));
    elsewhere.cookie = other.cookie.replace('docket=', '__Host-docket=');
    expect(await state(elsewhere)).toEqual(isLoggedIn(false));
    await other.post('/api/logout');
    expect(await state(other)).toEqual(isLoggedIn(false));
  });
});

describe('AC-054 in part: limits that need their own server', () => {
  let own: Docket;
  beforeEach(async () => {
    own = await Docket.start();
    return async () => {
      await own.stop();
    };
  });
  const attempt = async (password: string): Promise<number> =>
    (await new Owner(own, own.origin).post('/api/login', { password })).status;

  it('refuses more tries for 15 minutes after 5 wrong passwords, also after a restart', async () => {
    for (let count = 0; count < 5; count++) {
      expect(await attempt('wrong')).toBe(401);
    }
    expect(await attempt(PASSWORD)).toBe(429);
    const wait = async (): Promise<unknown> =>
      (await new Owner(own, own.origin).get('/api/login')).json();
    expect(await wait()).toMatchObject({ wait: 900 });
    await own.restart();
    own.advance(14);
    expect(await wait()).toMatchObject({ wait: 60 });
    expect(await attempt(PASSWORD)).toBe(429);
    own.advance(2);
    expect(await wait()).toMatchObject({ wait: 0 });
    expect(await attempt(PASSWORD)).toBe(200);
  });

  it('counts parallel tries', async () => {
    const all = await Promise.all(Array.from({ length: 12 }, () => attempt('wrong')));
    expect(all.filter((status) => status === 401)).toHaveLength(5);
    expect(all.filter((status) => status === 429)).toHaveLength(7);
  });

  it('does not count tries that are older than 15 minutes', async () => {
    for (let count = 0; count < 4; count++) {
      expect(await attempt('wrong')).toBe(401);
    }
    own.advance(16);
    expect(await attempt('wrong')).toBe(401);
    expect(await attempt(PASSWORD)).toBe(200);
  });

  it('ends a session after 30 days without use, but not before', async () => {
    const session = await own.login();
    const day = 24 * 60;
    own.advance(29 * day);
    expect((await session.get('/api/projects')).status).toBe(200);
    own.advance(29 * day);
    expect((await session.get('/api/projects')).status).toBe(200);
    // The login page does not count as a use.
    own.advance(29 * day);
    expect((await session.get('/api/login')).json()).toMatchObject({ logged_in: true });
    own.advance(day + 1);
    expect((await session.get('/api/login')).json()).toMatchObject({ logged_in: false });
    expect((await session.get('/api/projects')).status).toBe(401);
  });

  it('ends all sessions when the password changes, and stores no password', async () => {
    const session = await own.login();
    expect(own.command(['set-password'], 'another long password\n').status).toBe(0);
    expect((await session.get('/api/projects')).status).toBe(401);
    expect((await session.get('/api/login')).json()).toMatchObject({ logged_in: false });
    expect(await attempt(PASSWORD)).toBe(401);
    expect(await attempt('another long password')).toBe(200);
    expect(own.storedBytes()).not.toContain('another long password');
    expect(own.storedBytes()).not.toContain(PASSWORD);
    expect(own.log).not.toContain('another long password');
  });
});

describe('start and log', () => {
  it('says how to set a password when there is none', async () => {
    const fresh = await Docket.start({ password: false });
    try {
      expect((await fresh.call('/api/login')).json()).toEqual({
        password_set: false,
        logged_in: false,
        wait: 0,
      });
      const answer = await new Owner(fresh, fresh.origin).post('/api/login', { password: '' });
      expect(answer.status).toBe(401);
    } finally {
      await fresh.stop();
    }
  });

  it('refuses a short password', async () => {
    const result = docket.command(['set-password'], 'short\n');
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/12/);
    expect((await owner.get('/api/projects')).status).toBe(200);
  });

  it('C-005: does not start with a movable clock in production', async () => {
    const env = { NODE_ENV: 'production' };
    await expect(Docket.start({ password: false, env })).rejects.toThrow(/DOCKET_TEST_CLOCK/);
  });

  it('AC-068 in part: logs who did what, without any text of a task', async () => {
    const { number, key } = await owner.key('Logged');
    const agent = await Agent.connect(docket, key);
    await owner.project('Log', 'LOG');
    const id = await owner.task('LOG', 'marker-title', 'marker-description');
    const next = await agent.use('next_task');
    await agent.use('finish_task', {
      claim_id: next.data.claim_id,
      summary: 'marker-summary',
      how_to_check: 'x',
      ui_change: false,
    });
    await mcp({ authorization: 'Bearer dkt_nobody' });

    const entries = docket.log
      .split('\n')
      .filter((line) => line.startsWith('{'))
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(entries).toContainEqual(
      expect.objectContaining({ actor: 'owner', action: 'create_task', id, result: 'ok' }),
    );
    expect(entries).toContainEqual(
      expect.objectContaining({
        actor: 'agent',
        key: number,
        name: 'Logged',
        claim: 1,
        action: 'next_task',
        id,
        result: 'ok',
      }),
    );
    expect(entries).toContainEqual(
      expect.objectContaining({
        actor: 'agent',
        key: number,
        action: 'finish_task',
        id,
        result: 'not_ready_to_finish',
      }),
    );
    expect(entries).toContainEqual(
      expect.objectContaining({ actor: 'unknown', result: 'unauthorized' }),
    );
    expect(docket.log).not.toMatch(/marker-/);
  });

  it('AC-068 in part: does not log a refused login as the owner', async () => {
    const own = await Docket.start();
    try {
      const visitor = new Owner(own, own.origin);
      expect((await visitor.post('/api/login', {})).status).toBe(400);
      const large = await visitor.post('/api/login', { password: 'x'.repeat(5 * 1024 * 1024) });
      expect(large.status).toBe(413);
      // The log comes through a pipe, so it can arrive after the answer.
      await expect.poll(() => own.log).toContain('too_large');
      const entries = own.log
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as Record<string, unknown>);
      expect(entries).toMatchObject([
        { actor: 'system', action: 'start' },
        { actor: 'unknown', result: 'invalid_input' },
        { actor: 'unknown', result: 'too_large' },
      ]);
    } finally {
      await own.stop();
    }
  });
});

it('quotes an address that a shell reads as a pattern', async () => {
  const address = 'http://[::1]:8420/mcp';
  const other = await Docket.start({ origin: new URL(address).origin });
  try {
    const owner = await other.login();
    for (const client of ['claude', 'codex']) {
      const body = { name: client, client, address };
      const { setup } = (await owner.post('/api/keys', body)).json() as NewKey;
      const command = setup.find(({ name }) => name === 'Run once')?.text;
      expect(command).toContain(` '${address}' --`);
    }
  } finally {
    await other.stop();
  }
});

it('shows the last use of a key to about a minute, and where agents reach Docket', async () => {
  const read = async (): Promise<KeyList> => (await owner.get('/api/keys')).json() as KeyList;
  const { number, key } = await owner.key('Lantern');
  const used = async (): Promise<string | null | undefined> =>
    (await read()).keys.find((entry) => entry.number === number)?.used_at;
  expect(await used()).toBeNull();
  const agent = await Agent.connect(docket, key);
  const first = await used();
  expect(first).toBe(docket.now.toISOString());
  docket.advance(0.5);
  await agent.use('list_projects');
  expect(await used()).toBe(first);
  docket.advance(0.5);
  await agent.use('list_projects');
  expect(await used()).toBe(docket.now.toISOString());
  await agent.close();
  docket.advance(125);
  const idle = (await read()).keys.map((entry) => [entry.name, entry.idle]);
  expect(idle).toContainEqual(['Lantern', 125]);
  expect((await read()).addresses).toEqual([`${docket.origin}/mcp`, `${SECURE_ORIGIN}/mcp`]);
});

it('a key of version 20 works after the upgrade, and its first use is stored', async () => {
  const key = `dkt_${'o'.repeat(43)}`;
  const hash = createHash('sha256').update(key).digest('hex');
  const old = await Docket.start({
    database: 'version-20.sql',
    statements: `INSERT INTO keys (name, key_hash, created_at) VALUES ('Old lamp', '${hash}', '2027-01-04T08:00:00.000Z')`,
  });
  try {
    const reader = await old.login();
    const entry = async (): Promise<unknown> =>
      ((await reader.get('/api/keys')).json() as KeyList).keys.find(
        ({ name }) => name === 'Old lamp',
      );
    const before = { created_at: '2027-01-04T08:00:00.000Z', revoked_at: null };
    expect(await entry()).toMatchObject({ ...before, used_at: null });
    const agent = await Agent.connect(old, key);
    await agent.use('list_projects');
    await agent.close();
    expect(await entry()).toMatchObject({ ...before, used_at: old.now.toISOString() });
  } finally {
    await old.stop();
  }
});
