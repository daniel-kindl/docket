// The addresses, the web API of the UI and the MCP endpoint. It has no rules for tasks.
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { routePath } from 'hono/route';
import { z } from 'zod';
import { webInputs } from '../shared/schemas.ts';
import type { Access } from './access.ts';
import { Refusal, type ErrorCode } from './errors.ts';
import type { UiFiles } from './files.ts';
import { readInput } from './input.ts';
import type { Live } from './live.ts';
import type { Log } from './log.ts';
import { answerMcp } from './mcp.ts';
import type { Rules } from './rules.ts';

const BODY_LIMIT = 4 * 1024 * 1024;
// The server ends a session after 30 days without use. The browser may keep the cookie longer.
const COOKIE_AGE = 400 * 24 * 60 * 60;
const STATUS: Partial<Record<ErrorCode, 400 | 403 | 404>> = {
  invalid_input: 400,
  not_allowed: 403,
  not_found: 404,
};
const HEADERS = {
  'content-security-policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
};

export interface Parts {
  version: string;
  origins: Map<string, URL>;
  access: Access;
  rules: Rules;
  live: Live;
  log: Log;
  ui: UiFiles;
}

interface Env {
  Variables: { origin: URL; actor?: 'owner' };
}

function refuse(
  c: Context,
  status: 400 | 401 | 403 | 404 | 409 | 413 | 421 | 429,
  code: string,
  message: string,
): Response {
  return c.json({ error: { code, message } }, status);
}

/** On HTTPS, the prefix makes the browser refuse the cookie from another host or without TLS. */
function cookieName(origin: URL): string {
  return origin.protocol === 'https:' ? '__Host-docket' : 'docket';
}

async function readBody<Schema extends z.ZodType>(
  c: Context,
  schema: Schema,
): Promise<z.output<Schema>> {
  const body: unknown = await c.req.json().catch(() => undefined);
  return readInput(schema, body);
}

function keyNumber(c: Context): number {
  return readInput(z.coerce.number().int().positive(), c.req.param('number'));
}

export function createWeb(parts: Parts): Hono<Env> {
  const { access, rules, live, log, ui, origins } = parts;
  const app = new Hono<Env>();
  const ok = (action: string, id?: string): void => {
    log({ actor: 'owner', action, id, result: 'ok' });
  };
  const okKey = (action: string, number: number): void => {
    ok(action, String(number));
    live.changed();
  };

  app.use(async (c, next) => {
    for (const [name, value] of Object.entries(HEADERS)) {
      c.header(name, value);
    }
    const origin = origins.get(c.req.header('host') ?? '');
    if (origin === undefined) {
      log({ actor: 'unknown', action: 'request', result: 'wrong_host' });
      return refuse(c, 421, 'wrong_host', 'Docket does not answer under this address.');
    }
    c.set('origin', origin);
    await next();
    return undefined;
  });
  app.use(
    bodyLimit({
      maxSize: BODY_LIMIT,
      onError: (c) => {
        log({ actor: 'unknown', action: 'request', result: 'too_large' });
        return refuse(c, 413, 'too_large', 'The request is too large.');
      },
    }),
  );

  app.onError((error, c) => {
    if (error instanceof Refusal) {
      const { code, message, task, current } = error;
      const actor = c.get('actor') ?? 'unknown';
      log({ actor, action: `${c.req.method} ${routePath(c)}`, id: task, result: code });
      return c.json({ error: { code, message, current } }, STATUS[code] ?? 409);
    }
    // The text of an unexpected error can contain data, so the log has its place only.
    const place = error.stack?.split('\n').find((line) => line.trimStart().startsWith('at '));
    log({ actor: 'system', action: `error ${place?.trim() ?? error.name}`, result: 'failed' });
    return c.json({ error: { code: 'failed', message: 'Docket has an internal error.' } }, 500);
  });

  // Agents: a key and no browser.

  app.all('/mcp', async (c) => {
    if (c.req.header('origin') !== undefined) {
      log({ actor: 'unknown', action: 'mcp', result: 'wrong_origin' });
      return refuse(c, 403, 'wrong_origin', 'This address is not for a browser.');
    }
    const token = /^Bearer (\S+)$/i.exec(c.req.header('authorization') ?? '')?.[1];
    const key = token === undefined ? undefined : access.findKey(token);
    if (key === undefined) {
      log({ actor: 'unknown', action: 'mcp', result: 'unauthorized' });
      c.header('www-authenticate', 'Bearer');
      return refuse(c, 401, 'unauthorized', 'This needs a valid key of Docket.');
    }
    if (c.req.method !== 'POST') {
      c.header('allow', 'POST');
      return c.body(null, 405);
    }
    return answerMcp(c.req.raw, parts.version, rules, key, log);
  });

  // The files of the UI, which the login page needs too.

  app.get('/assets/*', (c) => {
    const asset = ui.assets.get(c.req.path);
    if (asset === undefined) {
      return refuse(c, 404, 'not_found', 'There is no such file.');
    }
    c.header('cache-control', 'public, max-age=31536000, immutable');
    return c.body(asset.bytes, 200, { 'content-type': asset.type });
  });

  // The owner: a session and no key.

  app.use(async (c, next) => {
    c.header('cache-control', 'no-store');
    const isRead = c.req.method === 'GET' || c.req.method === 'HEAD';
    if (!isRead && c.req.header('origin') !== c.get('origin').origin) {
      log({ actor: 'unknown', action: 'change', result: 'wrong_origin' });
      return refuse(c, 403, 'wrong_origin', 'This request came from another site.');
    }
    await next();
    return undefined;
  });

  app.get('/login', (c) => c.html(ui.page));
  app.get('/api/login', (c) => c.json({ password_set: access.hasPassword() }));
  app.post('/api/login', async (c) => {
    const { password } = await readBody(c, webInputs.login);
    const origin = c.get('origin');
    const session = access.login(password, origin.origin);
    if (session === 'limited') {
      log({ actor: 'unknown', action: 'login', result: 'limited' });
      return refuse(c, 429, 'limited', 'Too many wrong passwords. Wait 15 minutes.');
    }
    if (session === 'wrong') {
      log({ actor: 'unknown', action: 'login', result: 'unauthorized' });
      return refuse(c, 401, 'unauthorized', 'The password is wrong.');
    }
    setCookie(c, cookieName(origin), session.token, {
      path: '/',
      httpOnly: true,
      sameSite: 'Lax',
      secure: origin.protocol === 'https:',
      maxAge: COOKIE_AGE,
    });
    ok('login');
    return c.json({});
  });

  app.use(async (c, next) => {
    const origin = c.get('origin');
    const token = getCookie(c, cookieName(origin));
    if (token === undefined || !access.useSession(token, origin.origin)) {
      if (!c.req.path.startsWith('/api/')) {
        return c.redirect('/login');
      }
      log({ actor: 'unknown', action: 'request', result: 'unauthorized' });
      return refuse(c, 401, 'unauthorized', 'Log in first.');
    }
    c.set('actor', 'owner');
    await next();
    return undefined;
  });

  app.post('/api/logout', (c) => {
    const name = cookieName(c.get('origin'));
    access.logout(getCookie(c, name) ?? '');
    deleteCookie(c, name, { path: '/', secure: c.get('origin').protocol === 'https:' });
    ok('logout');
    // Ends the connections of this session.
    live.changed();
    return c.json({});
  });

  app.get('/api/events', (c) => {
    const { origin } = c.get('origin');
    const token = getCookie(c, cookieName(c.get('origin'))) ?? '';
    return c.body(
      live.open(() => access.hasSession(token, origin)),
      200,
      { 'content-type': 'text/event-stream' },
    );
  });

  app.get('/api/home', (c) => c.json(rules.getHome()));

  app.get('/api/projects', (c) => c.json({ projects: rules.listProjects() }));
  app.post('/api/projects', async (c) => {
    const { name, key } = await readBody(c, webInputs.project);
    rules.createProject(name, key);
    ok('create_project', key);
    return c.json({ key }, 201);
  });
  app.get('/api/projects/:key', (c) => c.json(rules.getProject(c.req.param('key'))));

  app.post('/api/tasks', async (c) => {
    const input = await readBody(c, webInputs.task);
    const [task] = rules.createTasks({ tasks: [input] }, { kind: 'owner' });
    ok('create_task', task?.id);
    return c.json(task, 201);
  });
  app.get('/api/tasks/:id', (c) => c.json(rules.getTask(c.req.param('id'))));
  app.patch('/api/tasks/:id', async (c) => {
    const task = c.req.param('id');
    const edit = await readBody(c, webInputs.edit);
    const { version } = rules.updateTask({ task, ...edit }, { kind: 'owner' });
    ok('update_task', task);
    return c.json({ version });
  });
  app.delete('/api/tasks/:id', (c) => {
    const task = c.req.param('id');
    const isGone = rules.deleteTask(task);
    ok('delete_task', task);
    return isGone
      ? c.json({})
      : refuse(
          c,
          409,
          'conflict',
          `${task} is deleted, but another program reads the database and still finds the old text. Docket removes it when that program stops.`,
        );
  });
  app.post('/api/tasks/:id/release', (c) => {
    rules.release(c.req.param('id'));
    ok('release_task', c.req.param('id'));
    return c.json({});
  });
  app.post('/api/tasks/:id/complete', (c) => {
    rules.complete(c.req.param('id'));
    ok('complete_task', c.req.param('id'));
    return c.json({});
  });
  app.post('/api/tasks/:id/reopen', (c) => {
    rules.reopen(c.req.param('id'));
    ok('reopen_task', c.req.param('id'));
    return c.json({});
  });
  app.post('/api/tasks/:id/answer', async (c) => {
    const { question, text } = await readBody(c, webInputs.answer);
    rules.answer(c.req.param('id'), question, text);
    ok('answer_question', c.req.param('id'));
    return c.json({});
  });
  app.post('/api/tasks/:id/send-back', async (c) => {
    const { comment } = await readBody(c, webInputs.sendBack);
    rules.sendBack(c.req.param('id'), comment);
    ok('send_back_task', c.req.param('id'));
    return c.json({});
  });
  app.post('/api/tasks/:id/cancel', async (c) => {
    const { reason } = await readBody(c, webInputs.cancel);
    rules.cancel(c.req.param('id'), reason);
    ok('cancel_task', c.req.param('id'));
    return c.json({});
  });

  app.get('/api/keys', (c) => c.json({ keys: access.listKeys() }));
  app.post('/api/keys', async (c) => {
    const { name } = await readBody(c, webInputs.keyName);
    const key = access.createKey(name);
    okKey('create_key', key.number);
    return c.json(key, 201);
  });
  app.patch('/api/keys/:number', async (c) => {
    const number = keyNumber(c);
    access.renameKey(number, (await readBody(c, webInputs.keyName)).name);
    okKey('rename_key', number);
    return c.json({});
  });
  app.post('/api/keys/:number/revoke', (c) => {
    const number = keyNumber(c);
    access.revokeKey(number);
    okKey('revoke_key', number);
    return c.json({});
  });

  app.all('/api/*', (c) => refuse(c, 404, 'not_found', 'There is no such address.'));
  app.get('*', (c) => c.html(ui.page));
  return app;
}
