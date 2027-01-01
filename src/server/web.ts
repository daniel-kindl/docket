// The addresses, the web API of the UI and the MCP endpoint. It has no rules for tasks.
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { routePath } from 'hono/route';
import { z } from 'zod';
import {
  FILE_LIMIT,
  ideaFileId,
  webInputs,
  type Connections,
  type LoginState,
} from '../shared/schemas.ts';
import type { Access } from './access.ts';
import type { Backup } from './backup.ts';
import type { Watcher } from './watcher.ts';
import { Refusal, WrongFields, type ErrorCode } from './errors.ts';
import { describeFailure } from './failure.ts';
import type { UiFiles } from './files.ts';
import { commentExcerpt, excerptOf, matchesIn, missingIn } from './find.ts';
import { readPulls, type GitHub } from './github.ts';
import { readInput } from './input.ts';
import type { FileStore } from './images.ts';
import type { Live } from './live.ts';
import { readLicenses } from './licenses.ts';
import type { Log } from './log.ts';
import { answerMcp, ONCE_PATH } from './mcp.ts';
import type { Notifier } from './notifier.ts';
import type { Doer, OnceAddress, Rules } from './rules.ts';
import { toSetup } from './setup.ts';
import type { Updates } from './updates.ts';
import type { Versions } from './versions.ts';

const BODY_LIMIT = 4 * 1024 * 1024;
// The server ends a session after 30 days without use. The browser may keep the cookie longer.
const COOKIE_AGE = 400 * 24 * 60 * 60;
const STATUS: Partial<Record<ErrorCode, 400 | 403 | 404 | 413 | 415 | 503>> = {
  invalid_input: 400,
  not_allowed: 403,
  not_found: 404,
  too_large: 413,
  wrong_type: 415,
  github_unavailable: 503,
};
const HEADERS = {
  'content-security-policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; manifest-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'cross-origin-resource-policy': 'same-origin',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
};

export interface Parts {
  versions: Versions;
  updates: Updates;
  origins: Map<string, URL>;
  login: boolean;
  access: Access;
  rules: Rules;
  files: FileStore;
  ideaFiles: FileStore;
  github: GitHub;
  backup: Backup;
  watcher: Watcher;
  notifier: Notifier;
  live: Live;
  log: Log;
  ui: UiFiles;
}

interface Env {
  Variables: { origin: URL; actor?: 'owner' };
}

function refuse(
  c: Context,
  status: 400 | 401 | 403 | 404 | 405 | 409 | 413 | 415 | 421 | 429 | 500 | 503 | 507,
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

function pathNumber(c: Context): number {
  return readInput(z.coerce.number().int().positive(), c.req.param('number'));
}

/** The addresses that take a file. */
const UPLOAD_PATH = /^\/api\/(?:tasks\/[^/]+\/images|ideas(?:\/[^/]+)?\/files)$/;

/**
 * A download under the name of the file. A header takes only ASCII, so the true name is in the
 * second, encoded field (RFC 6266). A name is never a path.
 */
function attachment(name: string): string {
  const safe = name.toWellFormed().replace(/[/\\]/g, '_');
  const plain = safe.replace(/[^ -~]|["%]/g, '_');
  const encoded = encodeURIComponent(safe).replace(
    /['()*]/g,
    (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${plain}"; filename*=UTF-8''${encoded}`;
}

/** What the log says about who did something with a file. */
function whoIs(doer: Doer): {
  actor: Doer['kind'];
  key?: number | undefined;
  name?: string | undefined;
} {
  return doer.kind === 'agent'
    ? { actor: doer.kind, key: doer.key.number, name: doer.key.name }
    : { actor: doer.kind };
}

/** The task or the item of a one-time address, for the log. A new item has no number yet. */
function idOf(address: OnceAddress): string | undefined {
  if (address.kind === 'task_upload' || address.kind === 'image') {
    return address.task;
  }
  return address.idea === undefined ? undefined : String(address.idea);
}

export function createWeb(parts: Parts): Hono<Env> {
  const {
    access,
    rules,
    files,
    ideaFiles,
    github,
    backup,
    watcher,
    notifier,
    live,
    log,
    ui,
    origins,
    login,
    versions,
    updates,
  } = parts;
  const app = new Hono<Env>();
  const ok = (action: string, id?: string, item?: string): void => {
    log({ actor: 'owner', action, id, result: 'ok', item });
  };
  /** The answer to a deletion. Another program can still keep the old text for a while. */
  const gone = (c: Context, isGone: boolean, answer = {}): Response =>
    isGone
      ? c.json(answer)
      : refuse(
          c,
          409,
          'conflict',
          'This is deleted, but another program reads the database and still finds the old text. Docket removes it when that program stops.',
        );
  /** An original, with the headers that say what the browser does with it. */
  const sendOriginal = (
    c: Context,
    store: FileStore,
    number: number,
    { type, size }: { type: string; size: number },
    disposition: string,
  ): Response => {
    if (!store.has(number)) {
      return refuse(c, 404, 'not_found', 'The file is lost.');
    }
    c.header('content-type', type);
    c.header('content-length', String(size));
    c.header('content-disposition', disposition);
    return c.req.method === 'HEAD' ? c.body(null) : c.body(store.read(number));
  };
  /** An image with its true type. The name in the header is not the one of the uploader. */
  const imageName = (number: number, type: string, isPage: boolean): string =>
    `${isPage ? 'inline' : 'attachment'}; filename="image-${number}.${type.replace('image/', '')}"`;
  const sendImage = (c: Context, number: number, isPage: boolean): Response => {
    const image = rules.getImage(number);
    // An image that is too large for a preview is too large for a page too (SPEC.md, R-047).
    const disposition = imageName(number, image.type, isPage && image.preview);
    return sendOriginal(c, files, number, image, disposition);
  };
  const sendPreview = (
    c: Context,
    store: FileStore,
    number: number,
    hasPreview: boolean,
  ): Response => {
    const preview = hasPreview ? store.readPreview(number) : undefined;
    return preview === undefined
      ? refuse(c, 404, 'not_found', 'There is no such file.')
      : c.body(preview, 200, { 'content-type': 'image/webp' });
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
    // On plain HTTP, a browser ignores it and reports an error on each page.
    if (origin.protocol === 'https:') {
      c.header('cross-origin-opener-policy', 'same-origin');
    }
    await next();
    return undefined;
  });

  const sendIdeaFile = (c: Context, number: number, isPage: boolean): Response => {
    const file = rules.ideas.getFile(number);
    // Each other file is only a download, whatever it says about itself (SPEC.md, R-057).
    const disposition =
      file.width === null
        ? attachment(file.name)
        : imageName(number, file.type, isPage && file.preview);
    return sendOriginal(c, ideaFiles, number, file, disposition);
  };
  /**
   * Receives a file of an item, of the owner or of an agent, and logs it. A new item from a file
   * alone exists only when the file does.
   */
  const addFile = async (
    body: ReadableStream<Uint8Array> | null,
    limit: number,
    idea: number | undefined,
    name: string,
    doer: Doer,
    { request, project }: { request?: string | undefined; project?: string | undefined } = {},
  ): Promise<{ number: number; file: number }> => {
    const { number, file, isNew } = await ideaFiles.receiveAny(body, limit, (upload) =>
      rules.addIdea(
        idea === undefined ? project : undefined,
        rules.ideas.fileOf(request) !== undefined,
        () => rules.ideas.addFile(idea, name, upload, doer, request),
      ),
    );
    if (!isNew) {
      return { number, file };
    }
    const done = { ...whoIs(doer), id: String(number), result: 'ok' };
    if (idea === undefined) {
      log({ ...done, action: 'create_idea' });
    }
    log({ ...done, action: 'upload', item: `file-${file}` });
    return { number, file };
  };

  // One-time addresses: the address itself is the permission (SPEC.md, R-058). Its secret is in no
  // log, because the log has no paths.

  type Upload = Extract<OnceAddress, { kind: 'task_upload' | 'item_upload' }>;
  const upload = async (c: Context, address: Upload): Promise<Response> => {
    const { key, name, size } = address;
    const doer: Doer = { kind: 'agent', key };
    const claim = address.kind === 'task_upload' ? (address.claim ?? undefined) : undefined;
    const who = { ...whoIs(doer), claim };
    const id = idOf(address);
    try {
      if (address.kind === 'item_upload') {
        const added = await addFile(c.req.raw.body, size, address.idea, name, doer);
        return c.json({ idea: added.number, file: ideaFileId(added.file) }, 201);
      }
      const { task } = address;
      const file = await files.receive(c.req.raw.body, size, (image) =>
        rules.addImage(task, name, image, doer, address.claim),
      );
      log({ ...who, action: 'upload', id, result: 'ok', item: `image-${file}` });
      return c.json({ task, file }, 201);
    } catch (error) {
      if (!(error instanceof Refusal)) {
        throw error;
      }
      const { code, message } = error;
      log({ ...who, action: 'upload', id, result: code });
      return refuse(c, STATUS[code] ?? 409, code, message);
    }
  };

  app.all(`${ONCE_PATH}:token`, async (c) => {
    c.header('cache-control', 'no-store');
    const token = c.req.param('token');
    const known = rules.findAddress(token);
    const method = known?.kind === 'image' || known?.kind === 'item_file' ? 'GET' : 'PUT';
    if (known !== undefined && c.req.method !== method) {
      log({
        actor: 'unknown',
        action: 'one_time_address',
        id: idOf(known),
        result: 'wrong_method',
      });
      c.header('allow', method);
      return refuse(c, 405, 'wrong_method', `This address works with ${method} only.`);
    }
    const address = known === undefined ? undefined : rules.useAddress(token);
    if (address === undefined) {
      log({ actor: 'unknown', action: 'one_time_address', result: 'not_found' });
      return refuse(c, 404, 'not_found', 'This address does not work, or not any more.');
    }
    switch (address.kind) {
      case 'image':
        return sendImage(c, address.image, false);
      case 'item_file':
        return sendIdeaFile(c, address.file, false);
      case 'task_upload':
      case 'item_upload':
        return upload(c, address);
    }
  });

  const limitBody = bodyLimit({
    maxSize: BODY_LIMIT,
    onError: (c) => {
      log({ actor: 'unknown', action: 'request', result: 'too_large' });
      return refuse(c, 413, 'too_large', 'The request is too large.');
    },
  });
  // A file has its own limit, which counts only after the login.
  app.use(async (c, next) =>
    c.req.method === 'POST' && UPLOAD_PATH.test(c.req.path) ? next() : limitBody(c, next),
  );

  app.onError((error, c) => {
    if (error instanceof Refusal) {
      const { code, message, task, current } = error;
      const actor = c.get('actor') ?? 'unknown';
      log({ actor, action: `${c.req.method} ${routePath(c)}`, id: task, result: code });
      const fields = error instanceof WrongFields ? error.fields : undefined;
      return c.json({ error: { code, message, task, current, fields } }, STATUS[code] ?? 409);
    }
    const { status, message, entry } = describeFailure(error, `${c.req.method} ${routePath(c)}`);
    log({ actor: 'system', ...entry });
    return refuse(c, status, 'failed', message);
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
    const { origin } = c.get('origin');
    const caller = { rules, files, ideaFiles, github, versions, key, origin };
    return answerMcp(c.req.raw, caller, log);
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

  // The browser reads the manifest without the cookie, and looks for a new version of each.
  for (const [path, { type, bytes }] of ui.fixed) {
    app.get(path, (c) => {
      c.header('cache-control', 'no-cache');
      return c.body(bytes, 200, { 'content-type': type });
    });
  }

  // The owner: a session and no key.

  app.use(async (c, next) => {
    c.header('cache-control', 'no-store');
    const isRead = c.req.method === 'GET' || c.req.method === 'HEAD';
    if (!isRead && c.req.header('origin') !== c.get('origin').origin) {
      log({ actor: 'unknown', action: 'change', result: 'wrong_origin' });
      return refuse(c, 403, 'wrong_origin', 'This request came from another site.');
    }
    // Without the login, each other request is from the owner (SPEC.md, R-072).
    if (!login && c.req.header('authorization') !== undefined) {
      log({ actor: 'unknown', action: 'request', result: 'unauthorized' });
      return refuse(c, 401, 'unauthorized', 'A key works for MCP only.');
    }
    await next();
    return undefined;
  });

  app.get('/login', (c) => (login ? c.html(ui.page) : c.redirect('/')));
  app.get('/api/login', (c) => {
    const origin = c.get('origin');
    const token = getCookie(c, cookieName(origin));
    const state: LoginState = {
      password_set: access.hasPassword(),
      logged_in: !login || (token !== undefined && access.hasSession(token, origin.origin)),
      wait: access.readWait(),
    };
    return c.json(state);
  });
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
    if (login && (token === undefined || !access.useSession(token, origin.origin))) {
      if (!c.req.path.startsWith('/api/')) {
        // The page after the login still says that a share did not arrive.
        return c.redirect(c.req.query('not-shared') === undefined ? '/login' : '/login?not-shared');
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
      live.open(() => !login || access.hasSession(token, origin)),
      200,
      { 'content-type': 'text/event-stream' },
    );
  });

  app.get('/api/home', (c) =>
    c.json({
      ...rules.getHome(),
      login,
      github: github.problem,
      backup: backup.state,
      notifications: notifier.state,
      version: versions.state,
      update: updates.state,
      problems: [
        backup.state?.failed === true,
        github.problem !== null && github.problem !== 'missing',
        notifier.state === 'failed',
      ].filter(Boolean).length,
    }),
  );
  app.get('/api/connections', async (c) => {
    const connections: Connections = {
      github: {
        problem: github.problem,
        read_at: github.readAt,
        open: rules.countOpenPulls(),
      },
      backup: await backup.readFacts(),
      notifications: notifier.state,
      login,
      addresses: [...origins.values()].map(({ origin }) => origin),
    };
    return c.json(connections);
  });
  app.post('/api/github/check', async (c) => {
    await watcher.check();
    ok('check_github');
    return c.json({});
  });
  app.get('/api/about', (c) => {
    const { running: version, since, check } = versions.state;
    const online = {
      github: github.problem !== 'missing',
      versions: check !== null,
      ntfy: notifier.state !== 'off',
    };
    return c.json(rules.getAbout({ version, since, online }));
  });
  app.get('/licenses.txt', (c) => c.text(readLicenses()));
  app.get('/api/plan', (c) => c.json(rules.getPlan()));
  app.get('/api/startable', (c) => c.json(rules.listStartable()));
  app.post('/api/update', async (c) => {
    const { version } = await readBody(c, webInputs.update);
    return c.json({ began: await updates.ask(version) });
  });
  app.patch('/api/settings', async (c) => {
    const input = await readBody(c, webInputs.settings);
    rules.setSingleKeys(input.single_keys);
    ok('update_settings');
    return c.json({});
  });
  app.post('/api/notifications/test', async (c) => {
    await notifier.test();
    ok('test_notifications');
    return c.json({});
  });

  app.get('/api/projects', (c) => c.json({ ...rules.projects.list(), views: rules.views.names() }));
  app.post('/api/projects', async (c) => {
    const input = await readBody(c, webInputs.project);
    rules.projects.create(input, { kind: 'owner' });
    ok('create_project', input.key);
    return c.json({ key: input.key }, 201);
  });
  app.get('/api/projects/:key', (c) => c.json(rules.getProject(c.req.param('key'))));
  app.patch('/api/projects/:key', async (c) => {
    const key = c.req.param('key');
    rules.projects.edit(key, await readBody(c, webInputs.projectEdit));
    ok('update_project', key);
    return c.json(rules.getProject(key));
  });
  app.post('/api/projects/:key/place', async (c) => {
    const key = c.req.param('key');
    rules.projects.place(key, await readBody(c, webInputs.placeProject));
    ok('update_project', key);
    return c.json({});
  });
  app.delete('/api/projects/:key', async (c) => {
    const key = c.req.param('key');
    const typed = await readBody(c, webInputs.projectRemoval);
    const isGone = rules.projects.remove(key, typed.key);
    ok('delete_project', key);
    return gone(c, isGone, { undo: null });
  });
  app.post('/api/projects/:key/statuses', async (c) => {
    const key = c.req.param('key');
    const input = await readBody(c, webInputs.newStatus);
    const status = rules.projects.statuses.add(key, input, { kind: 'owner' });
    ok('create_status', key, `status-${status}`);
    return c.json({ status }, 201);
  });
  app.patch('/api/projects/:key/statuses/:number', async (c) => {
    const key = c.req.param('key');
    const number = pathNumber(c);
    rules.projects.statuses.edit(key, number, await readBody(c, webInputs.statusEdit));
    ok('update_status', key, `status-${number}`);
    return c.json({});
  });
  app.delete('/api/projects/:key/statuses/:number', async (c) => {
    const key = c.req.param('key');
    const number = pathNumber(c);
    const { target } = await readBody(c, webInputs.statusRemoval);
    rules.removeStatus(key, number, target);
    ok('delete_status', key, `status-${number}`);
    return c.json({ undo: null });
  });
  app.post('/api/projects/:key/milestones', async (c) => {
    const key = c.req.param('key');
    const input = await readBody(c, webInputs.newMilestone);
    const milestone = rules.projects.milestones.create(key, input, { kind: 'owner' });
    ok('create_milestone', key, `milestone-${milestone}`);
    return c.json({ milestone }, 201);
  });
  app.patch('/api/projects/:key/milestones/:number', async (c) => {
    const key = c.req.param('key');
    const number = pathNumber(c);
    const edit = await readBody(c, webInputs.milestoneEdit);
    rules.projects.milestones.require(key, number);
    const undo = rules.editMilestone(number, edit);
    ok('update_milestone', key, `milestone-${number}`);
    return c.json({ undo });
  });
  app.delete('/api/projects/:key/milestones/:number', (c) => {
    const key = c.req.param('key');
    const number = pathNumber(c);
    const isGone = rules.deleteMilestone(key, number);
    ok('delete_milestone', key, `milestone-${number}`);
    return gone(c, isGone, { undo: null });
  });
  app.get('/api/find', (c) => {
    const { query, kinds, filter, limit, sort } = readInput(webInputs.find, c.req.query());
    const found = rules.find({ query, kinds, filter, sort });
    const { ids, opens, milestones, ideas, archived, comments } = found;
    const tasks = rules.listRows(ids.slice(0, limit));
    const descriptions = rules.listDescriptions(ids.slice(0, limit));
    const names = rules.projects.names();
    return c.json({
      tasks: tasks.map((task) => {
        const missing = missingIn(task.title, query);
        return {
          ...task,
          project_name: names.get(task.id.replace(/-\d+$/, '')) ?? '',
          matches: matchesIn(task.title, query),
          excerpt: excerptOf(descriptions.get(task.id) ?? '', missing),
        };
      }),
      total: ids.length,
      opens,
      sort: sort ?? null,
      milestones: rules.projects.milestones.rows(milestones.slice(0, limit)).map((row) => ({
        ...row,
        project_name: names.get(row.project) ?? '',
        matches: matchesIn(row.name, query),
      })),
      milestones_total: milestones.length,
      ideas: rules.ideas
        .rows(ideas.slice(0, limit))
        .map((row) => ({ ...row, matches: matchesIn(row.line, query) })),
      ideas_total: ideas.length - archived,
      archived_ideas_total: archived,
      all_ideas_total: ideas.length,
      comments: rules.listFoundComments(comments.slice(0, limit)).map((comment) => ({
        number: comment.number,
        task: comment.task,
        by: comment.by,
        ...commentExcerpt(comment.text, query),
      })),
      comments_total: comments.length,
    });
  });
  app.get('/api/board', (c) =>
    c.json(rules.getBoard(undefined, readInput(webInputs.board, c.req.query()))),
  );
  app.get('/api/roadmap', (c) => c.json(rules.getRoadmap()));
  app.get('/api/projects/:key/tasks', (c) =>
    c.json(
      rules.getProjectTasks(c.req.param('key'), readInput(webInputs.projectTasks, c.req.query())),
    ),
  );
  app.get('/api/projects/:key/board', (c) =>
    c.json(rules.getBoard(c.req.param('key'), readInput(webInputs.board, c.req.query()))),
  );
  app.get('/api/calendar', (c) =>
    c.json(rules.getCalendar(readInput(webInputs.calendar, c.req.query()))),
  );
  app.post('/api/undo', async (c) => {
    const { undo } = await readBody(c, webInputs.undo);
    ok('undo', rules.takeBack(undo));
    return c.json({});
  });
  app.post('/api/calendar/move', async (c) => {
    const move = await readBody(c, webInputs.calendarMove);
    const { project, undo } = rules.moveInCalendar(move);
    if (move.kind === 'due') {
      ok('update_task', move.task);
    } else {
      ok('update_milestone', project, `milestone-${move.milestone}`);
    }
    return c.json({ undo });
  });
  app.post('/api/views', async (c) => {
    const view = rules.views.save(await readBody(c, webInputs.view), { kind: 'owner' });
    ok('create_view', String(view));
    return c.json({ view }, 201);
  });
  app.get('/api/views/:number', (c) => {
    return c.json(rules.getView(pathNumber(c), readInput(webInputs.viewPage, c.req.query())));
  });
  app.patch('/api/views/:number', async (c) => {
    const view = pathNumber(c);
    const edit = await readBody(c, webInputs.viewEdit);
    rules.views.save({ ...edit, view }, { kind: 'owner' });
    ok('update_view', String(view));
    return c.json({});
  });
  app.delete('/api/views/:number', (c) => {
    const view = pathNumber(c);
    const isGone = rules.views.remove(view);
    ok('delete_view', String(view));
    return gone(c, isGone);
  });
  // The Dump. Only the owner has these addresses.

  app.get('/api/ideas', (c) => {
    const { state, limit } = readInput(webInputs.ideas, c.req.query());
    return c.json(rules.ideas.list(state, limit));
  });
  app.post('/api/ideas', async (c) => {
    const { content, request, project } = await readBody(c, webInputs.idea);
    const { number, isNew } = rules.addIdea(
      project,
      rules.ideas.madeBy(request) !== undefined,
      () => rules.ideas.createOnce(content.text, content.links, request),
    );
    if (isNew) {
      ok('create_idea', String(number));
    }
    return c.json({ number }, 201);
  });
  app.get('/api/ideas/:number', (c) => c.json(rules.ideas.page(pathNumber(c))));
  app.patch('/api/ideas/:number', async (c) => {
    const number = pathNumber(c);
    const edit = await readBody(c, webInputs.ideaEdit);
    const version = rules.ideas.edit(number, edit, { kind: 'owner' });
    ok('update_idea', String(number));
    return c.json({ version });
  });
  app.post('/api/ideas/:number/versions/:version/restore', async (c) => {
    const number = pathNumber(c);
    const earlier = readInput(z.coerce.number().int().positive(), c.req.param('version'));
    const read = await readBody(c, webInputs.ideaRestore);
    const version = rules.ideas.restoreVersion(number, earlier, read.version);
    ok('update_idea', String(number), `version-${earlier}`);
    return c.json({ version });
  });
  app.post('/api/ideas/:number/archive', (c) => {
    const number = pathNumber(c);
    rules.ideas.setArchived(number, true);
    ok('archive_idea', String(number));
    return c.json({});
  });
  app.post('/api/ideas/:number/restore', (c) => {
    const number = pathNumber(c);
    rules.ideas.setArchived(number, false);
    ok('restore_idea', String(number));
    return c.json({});
  });
  app.delete('/api/ideas/:number', (c) => {
    const number = pathNumber(c);
    const isGone = rules.ideas.remove(number);
    ok('delete_idea', String(number));
    return gone(c, isGone);
  });
  app.post('/api/ideas/:number/projects', async (c) => {
    const number = pathNumber(c);
    const { project } = await readBody(c, webInputs.ideaProject);
    rules.relateIdea(number, project);
    ok('annotate_idea', String(number), project);
    return c.json({});
  });
  // The tag is in the query: a tag such as `..` or `a/b` is no part of a path.
  app.delete('/api/ideas/:number/tags', (c) => {
    const number = pathNumber(c);
    const { tag } = readInput(webInputs.ideaTag, c.req.query());
    const isGone = rules.ideas.removeTag(number, tag);
    ok('delete_idea_tag', String(number));
    return gone(c, isGone);
  });
  app.delete('/api/ideas/notes/:number', (c) => {
    const note = pathNumber(c);
    const { number, isGone } = rules.ideas.removeNote(note);
    ok('delete_idea_note', String(number), `note-${note}`);
    return gone(c, isGone);
  });
  app.post('/api/ideas/:number/task', async (c) => {
    const number = pathNumber(c);
    const task = rules.createTaskFromIdea(number, await readBody(c, webInputs.ideaTask));
    ok('create_task', task.id, `idea-${number}`);
    return c.json(task, 201);
  });
  /** The files of the items. */
  const addOwnFile = async (c: Context, idea: number | undefined): Promise<Response> => {
    const { name, ...more } = readInput(webInputs.ideaFile, c.req.query());
    const { body } = c.req.raw;
    const doer: Doer = { kind: 'owner' };
    const { number, file } = await addFile(body, FILE_LIMIT, idea, name, doer, more);
    return c.json(idea === undefined ? { number, file } : { file }, 201);
  };
  app.post('/api/ideas/files', async (c) => addOwnFile(c, undefined));
  app.post('/api/ideas/:number/files', async (c) => addOwnFile(c, pathNumber(c)));
  app.get('/api/ideas/files/:number', (c) => sendIdeaFile(c, pathNumber(c), true));
  app.get('/api/ideas/files/:number/preview', (c) => {
    const number = pathNumber(c);
    return sendPreview(c, ideaFiles, number, rules.ideas.getFile(number).preview);
  });
  app.delete('/api/ideas/files/:number', (c) => {
    const file = pathNumber(c);
    const { number, isGone } = rules.ideas.removeFile(file);
    ok('delete_idea_file', String(number), `file-${file}`);
    return gone(c, isGone);
  });

  app.post('/api/workspaces', async (c) => {
    const { name } = await readBody(c, webInputs.workspace);
    const workspace = rules.projects.createWorkspace(name, { kind: 'owner' });
    ok('create_workspace', String(workspace));
    return c.json({ workspace }, 201);
  });
  app.patch('/api/workspaces/:number', async (c) => {
    const number = pathNumber(c);
    rules.projects.editWorkspace(number, await readBody(c, webInputs.workspaceEdit));
    ok('update_workspace', String(number));
    return c.json({});
  });
  app.delete('/api/workspaces/:number', (c) => {
    const number = pathNumber(c);
    const isGone = rules.projects.removeWorkspace(number);
    ok('delete_workspace', String(number));
    return gone(c, isGone);
  });

  app.post('/api/tasks', async (c) => {
    const { column, ...input } = await readBody(c, webInputs.task);
    const [task] = rules.createTasks({ tasks: [input] }, { kind: 'owner' }, column);
    ok('create_task', task?.id);
    return c.json(task, 201);
  });
  app.post('/api/tasks/choices', async (c) => {
    const { tasks } = await readBody(c, webInputs.choices);
    return c.json(rules.getChoices(tasks));
  });
  app.post('/api/tasks/changes', async (c) => {
    const { tasks, changes } = await readBody(c, webInputs.changes);
    const done = rules.changeTasks(tasks, changes);
    // Each task has the lines of the changes of one task.
    for (const { id, isMoved, isEdited } of done) {
      if (isMoved) {
        ok('move_task', id);
      }
      if (isEdited) {
        ok('update_task', id);
      }
    }
    const changed = done.filter(({ isMoved, isEdited }) => isMoved || isEdited);
    return c.json({ changed: changed.map(({ id }) => id), undo: null });
  });
  app.get('/api/tasks/:id', (c) => c.json(rules.getTask(c.req.param('id'))));
  app.patch('/api/tasks/:id', async (c) => {
    const task = c.req.param('id');
    const edit = await readBody(c, webInputs.edit);
    const doer: Doer = { kind: 'owner' };
    const reads = await readPulls(parts, rules.listPullsToLink({ task, ...edit }, doer));
    const { version } = rules.updateTask({ task, ...edit }, doer, reads);
    ok('update_task', task);
    const { status, priority, due, pull_requests: pulls } = edit.changes;
    const hasValue = [status, priority, due, pulls].some((value) => value !== undefined);
    return c.json({ version, ...(hasValue ? { undo: null } : {}) });
  });
  app.delete('/api/tasks/:id', (c) => {
    const task = c.req.param('id');
    const isGone = rules.deleteTask(task);
    ok('delete_task', task);
    return gone(c, isGone, { undo: null });
  });
  app.post('/api/tasks/:id/group', async (c) => {
    const task = c.req.param('id');
    const { to } = await readBody(c, webInputs.group);
    const undo = rules.moveToPriority(task, to);
    ok('update_task', task);
    return c.json({ undo });
  });
  app.post('/api/tasks/:id/release', (c) => {
    const undo = rules.release(c.req.param('id'));
    ok('release_task', c.req.param('id'));
    return c.json({ undo });
  });
  app.post('/api/tasks/:id/move', async (c) => {
    const { to, position } = await readBody(c, webInputs.move);
    const undo = rules.moveByOwner(c.req.param('id'), to, position);
    ok('move_task', c.req.param('id'));
    return c.json({ undo });
  });
  app.post('/api/tasks/:id/place', async (c) => {
    const task = c.req.param('id');
    rules.placeTask(task, await readBody(c, webInputs.placeTask));
    ok('update_task', task);
    return c.json({});
  });
  app.post('/api/tasks/:id/state', async (c) => {
    const task = c.req.param('id');
    const { to, beside } = await readBody(c, webInputs.state);
    const undo = rules.moveToState(task, to, beside);
    ok('move_task', task);
    return c.json({ undo });
  });
  app.post('/api/tasks/:id/column', async (c) => {
    const { column, comment, from } = await readBody(c, webInputs.column);
    const undo = rules.moveToColumn(c.req.param('id'), column, comment, from);
    ok('move_task', c.req.param('id'));
    return c.json({ undo });
  });
  app.post('/api/tasks/:id/free', async (c) => {
    rules.freeClaim(c.req.param('id'), (await readBody(c, webInputs.free)).claim);
    ok('move_task', c.req.param('id'));
    return c.json({});
  });
  app.post('/api/tasks/:id/start-timer', (c) => {
    const stopped = rules.startTimer(c.req.param('id'));
    ok('start_timer', c.req.param('id'));
    return c.json({ stopped });
  });
  app.post('/api/tasks/:id/stop-timer', (c) => {
    rules.stopTimer(c.req.param('id'));
    ok('stop_timer', c.req.param('id'));
    return c.json({});
  });
  app.post('/api/tasks/:id/complete', (c) => {
    const undo = rules.complete(c.req.param('id'));
    ok('complete_task', c.req.param('id'));
    return c.json({ undo });
  });
  app.post('/api/tasks/:id/reopen', (c) => {
    const undo = rules.reopen(c.req.param('id'));
    ok('reopen_task', c.req.param('id'));
    return c.json({ undo });
  });
  app.post('/api/tasks/:id/answer', async (c) => {
    const { question, text, note } = await readBody(c, webInputs.answer);
    rules.answer(c.req.param('id'), question, { text, note: note ?? null });
    ok('answer_question', c.req.param('id'));
    return c.json({ undo: null });
  });
  app.post('/api/tasks/:id/send-back', async (c) => {
    const { comment } = await readBody(c, webInputs.sendBack);
    const undo = rules.sendBack(c.req.param('id'), comment);
    ok('send_back_task', c.req.param('id'));
    return c.json({ undo });
  });
  app.post('/api/tasks/:id/cancel', async (c) => {
    const { reason } = await readBody(c, webInputs.cancel);
    const undo = rules.cancel(c.req.param('id'), reason);
    ok('cancel_task', c.req.param('id'));
    return c.json({ undo });
  });

  app.post('/api/tasks/:id/comments', async (c) => {
    const task = c.req.param('id');
    const { text } = await readBody(c, webInputs.comment);
    const { number } = rules.addComment({ task, text }, { kind: 'owner' });
    ok('comment', task, `comment-${number}`);
    return c.json({ comment: number }, 201);
  });
  app.delete('/api/comments/:number', (c) => {
    const number = pathNumber(c);
    const { task, isGone } = rules.deleteComment(number);
    ok('delete_comment', task, `comment-${number}`);
    return gone(c, isGone);
  });

  app.post('/api/tasks/:id/images', async (c) => {
    const task = c.req.param('id');
    const { name } = readInput(webInputs.image, c.req.query());
    const file = await files.receive(c.req.raw.body, FILE_LIMIT, (image) =>
      rules.addImage(task, name, image, { kind: 'owner' }),
    );
    ok('upload', task, `image-${file}`);
    return c.json({ file }, 201);
  });
  app.get('/api/files/:number', (c) => sendImage(c, pathNumber(c), true));
  app.get('/api/files/:number/preview', (c) => {
    const { file, preview } = rules.getImage(pathNumber(c));
    return sendPreview(c, files, file, preview);
  });
  app.delete('/api/files/:number', (c) => {
    const number = pathNumber(c);
    const { task, isGone } = rules.deleteImage(number);
    ok('delete_image', task, `image-${number}`);
    return gone(c, isGone);
  });

  app.get('/api/time', (c) => {
    const { project, ...period } = c.req.query();
    return c.json(
      rules.getTimePage(
        Object.keys(period).length === 0 ? undefined : readInput(webInputs.period, period),
        readInput(webInputs.project_filter, project),
      ),
    );
  });
  app.patch('/api/time/:number', async (c) => {
    const number = pathNumber(c);
    const task = rules.correctTime(number, await readBody(c, webInputs.time));
    ok('update_time', task, `time-${number}`);
    return c.json({});
  });
  app.delete('/api/time/:number', (c) => {
    const number = pathNumber(c);
    ok('delete_time', rules.deleteTime(number), `time-${number}`);
    return c.json({});
  });

  const agentAddresses = [...origins.values()].map((origin) => new URL('/mcp', origin).href);
  app.get('/api/keys', (c) => {
    const keys = access.listKeys();
    const revoked = keys.filter(({ revoked_at }) => revoked_at !== null).length;
    return c.json({ keys, revoked, addresses: agentAddresses });
  });
  app.post('/api/keys', async (c) => {
    const { name, client, address = agentAddresses[0] ?? '' } = await readBody(c, webInputs.newKey);
    if (!agentAddresses.includes(address)) {
      const next = 'Use one of the addresses in the list of keys.';
      throw new Refusal('invalid_input', 'address: is not an address of this Docket.', next);
    }
    const key = access.createKey(name);
    okKey('create_key', key.number);
    const setup = toSetup(client, address, key.key, versions.running);
    return c.json({ ...key, client, setup }, 201);
  });
  app.patch('/api/keys/:number', async (c) => {
    const number = pathNumber(c);
    access.renameKey(number, (await readBody(c, webInputs.keyName)).name);
    okKey('rename_key', number);
    return c.json({});
  });
  app.post('/api/keys/:number/revoke', (c) => {
    const number = pathNumber(c);
    access.revokeKey(number);
    okKey('revoke_key', number);
    return c.json({});
  });

  app.all('/api/*', (c) => refuse(c, 404, 'not_found', 'There is no such address.'));
  app.get('*', (c) => c.html(ui.page));
  return app;
}
