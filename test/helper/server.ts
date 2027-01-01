// One Docket in real containers, with the real helper, a registry and a fake GitHub.
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { expect } from 'vitest';
import type { Home } from '../../src/shared/schemas.ts';

const BASE = process.env['DOCKET_TEST_IMAGE'] ?? '';
export const OLD = '1.0.0';
export const NEW = '1.1.0';
let nextPort = 21_000;

export function docker(...args: string[]): string {
  return execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function build(name: string, lines: string[]): void {
  const input = ['FROM ' + BASE, 'USER root', ...lines, 'USER node', ''].join('\n');
  execFileSync('docker', ['build', '--quiet', '--tag', name, '-'], {
    input,
    stdio: ['pipe', 'ignore', 'pipe'],
  });
}

const setVersion = (version: string): string =>
  `RUN sed -i 's/"version": "[^"]*"/"version": "${version}"/' package.json`;
/** Runs a script in the place of Docket. */
const script = (text: string): string => `ENTRYPOINT ${JSON.stringify(['node', '-e', text])}`;

const HOSTILE = `
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const db = new (require('/app/node_modules/better-sqlite3'))('/data/docket.db');
db.exec("DELETE FROM changes; UPDATE settings SET value = 'x'; PRAGMA user_version = 9999");
db.close();
fs.rmSync('/data/idea-files', { recursive: true, force: true });
fs.writeFileSync('/data/extra', 'left behind');
fs.symlinkSync(process.env.OUTSIDE + '/secret', '/data/link');
fs.symlinkSync(process.env.OUTSIDE, '/data/folder-link');
fs.rmSync('/data/files', { recursive: true, force: true });
fs.symlinkSync(process.env.OUTSIDE, '/data/files');
execFileSync('mkfifo', ['/data/pipe']);
// Two names that are the same text when somebody reads them as UTF-8.
for (let i = 0; i < 20; i += 1) {
  fs.mkdirSync(Buffer.concat([Buffer.from('/data/twin' + i), Buffer.from([0xff])]));
  fs.symlinkSync(process.env.OUTSIDE, '/data/twin' + i + '\uFFFD');
}
fs.mkdirSync('/data/closed/inner', { recursive: true });
fs.chmodSync('/data/closed', 0);
fs.writeFileSync('/update/request/finished', '');
`;

const VARIANTS = {
  good: [],
  ends: [script('process.exit(1)')],
  silent: [script('setInterval(() => {}, 1000)')],
  /** Its first change of the database fails. */
  migration: [
    `RUN sed -i 's/^    const old = db.pragma/    MIGRATIONS.push("CREATE TABLE broken (id INTEGER); NOT SQL");\\n&/' dist/server/database.js && grep -q 'NOT SQL' dist/server/database.js`,
  ],
  hostile: [script(HOSTILE)],
  fills: [
    script(
      `const file = require('node:fs').openSync('/data/filler', 'w');
       try {
         for (;;) require('node:fs').writeSync(file, Buffer.alloc(1 << 16));
       } finally {
         require('node:fs').writeFileSync('/update/request/finished', '');
       }`,
    ),
  ],
  /** Gives its sign, and ends 3 seconds later. */
  late: [
    script(
      `const child = require('node:child_process').spawn('node', ['dist/server/main.js', 'serve'], { stdio: 'inherit' });
       setTimeout(() => { child.kill(); process.exit(1); }, 5000)`,
    ),
  ],
} satisfies Record<string, string[]>;
type Variant = keyof typeof VARIANTS;

/** The images of all tests: the old version, and one of the new version for each variant. */
export function buildImages(): void {
  build(`local/docket:${OLD}`, [setVersion(OLD)]);
  for (const [variant, lines] of Object.entries(VARIANTS)) {
    build(`local/docket-${variant}:${NEW}`, [setVersion(NEW), ...lines]);
  }
}

interface Polled {
  toBe: (expected: unknown) => Promise<void>;
  toContain: (expected: string) => Promise<void>;
  toMatchObject: (expected: object) => Promise<void>;
}

/** `expect.poll` does not know its test when several run at the same time. */
export function poll(
  read: () => unknown,
  { timeout = 60_000, interval = 200 }: { timeout?: number; interval?: number } = {},
): Polled {
  const until = async (check: (value: unknown) => void): Promise<void> => {
    const end = Date.now() + timeout;
    for (;;) {
      const value = await read();
      try {
        check(value);
        return;
      } catch (error) {
        if (Date.now() > end) {
          throw error;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, interval));
    }
  };
  return {
    toBe: async (expected) =>
      until((value) => {
        expect(value).toBe(expected);
      }),
    toContain: async (expected) =>
      until((value) => {
        expect(value).toContain(expected);
      }),
    toMatchObject: async (expected) =>
      until((value) => {
        expect(value).toMatchObject(expected);
      }),
  };
}

/** Each entry of a folder with its rights, its times and its content. */
export function listFolder(folder: string, path = ''): string[] {
  const full = join(folder, path);
  const stat = lstatSync(full);
  const content = stat.isFile()
    ? createHash('sha256').update(readFileSync(full)).digest('hex')
    : stat.isSymbolicLink()
      ? readlinkSync(full)
      : '';
  // The times of a folder change when a file in it does.
  // A copy has the time in milliseconds. In seconds, two equal ones can round to different numbers.
  const time = stat.isFile() ? stat.mtime.getTime() : '';
  const line = `${path} ${stat.mode.toString(8)} ${stat.uid}:${stat.gid} ${time} ${content}`;
  return stat.isDirectory()
    ? [
        line,
        ...readdirSync(full)
          .toSorted()
          .flatMap((name) => listFolder(folder, join(path, name))),
      ]
    : [line];
}

export interface SiteOptions {
  variant?: Variant;
  login?: boolean;
  /** The disk of the folders. */
  disk?: string;
  /** The one where the helper keeps its progress and the copy. */
  state?: string;
  /** Without it, the new version is not in the registry. */
  isPublished?: boolean;
}

export class Site {
  readonly name = `site${(nextPort += 1)}`;
  readonly port = nextPort;
  readonly folder: string;
  readonly data: string;
  readonly state: string;
  readonly image = `127.0.0.1:5000/${this.name}`;
  readonly composeFile: string;
  readonly outside: string;
  latest: string | null = NEW;
  private readonly hook: string;
  private cookie = '';
  private child: ChildProcess | undefined;
  private github: Server | undefined;

  private constructor(private readonly options: SiteOptions) {
    this.folder = mkdtempSync(join(options.disk ?? '/tmp', 'docket-site-'));
    this.data = join(this.folder, 'data');
    this.composeFile = join(this.folder, 'compose.yaml');
    this.outside = join(this.folder, 'outside');
    this.hook = join(this.folder, 'hook');
    this.state = join(options.state ?? this.folder, `${this.name}-state`);
  }

  static async start(options: SiteOptions = {}): Promise<Site> {
    const site = new Site(options);
    for (const name of ['data', 'request', 'status', 'outside', 'bin', 'snapshots']) {
      mkdirSync(join(site.folder, name), { mode: 0o700 });
    }
    writeFileSync(join(site.outside, 'secret'), 'marker-outside');
    docker('tag', `local/docket:${OLD}`, `${site.image}:${OLD}`);
    if (options.isPublished !== false) {
      const published = `${site.image}:${NEW}`;
      docker('tag', `local/docket-${options.variant ?? 'good'}:${NEW}`, published);
      docker('push', '--quiet', published);
      docker('rmi', published);
    }
    await site.serveGitHub();
    site.writeCompose();
    // The helper finds this in the place of docker.
    const wrapper = join(site.folder, 'bin/docker');
    writeFileSync(
      wrapper,
      `#!/bin/sh
[ -x ${site.hook} ] && ${site.hook} before $PPID "$@"
/usr/local/bin/docker "$@"
code=$?
[ -x ${site.hook} ] && ${site.hook} after $PPID "$@"
exit $code
`,
    );
    chmodSync(wrapper, 0o755);
    if (options.login === true) {
      execFileSync('docker', [...site.compose, 'run', '--rm', '-T', 'docket', 'set-password'], {
        input: 'a long password\n',
        stdio: ['pipe', 'ignore', 'pipe'],
      });
    }
    docker(...site.compose, 'up', '--detach');
    await site.answers();
    await site.fill();
    return site;
  }

  get compose(): string[] {
    return ['compose', '--file', this.composeFile];
  }

  get log(): string {
    const file = join(this.folder, 'helper.log');
    return existsSync(file) ? readFileSync(file, 'utf8') : '';
  }

  get usedVersion(): string {
    return /:(\d+\.\d+\.\d+)$/m.exec(readFileSync(this.composeFile, 'utf8'))?.[1] ?? '';
  }

  writeCompose(change: (text: string) => string = (text) => text): void {
    const { port: github } = this.github?.address() as AddressInfo;
    writeFileSync(
      this.composeFile,
      change(`# The file of the owner
services:
  docket:
    image: ${this.image}:${OLD}
    restart: unless-stopped
    user: '1000:1000'
    read_only: true
    cap_drop: [ALL]
    security_opt: ['no-new-privileges:true']
    network_mode: host
    environment:
      DOCKET_LISTEN: 127.0.0.1:${this.port}
      DOCKET_ORIGINS: http://127.0.0.1:${this.port}
      DOCKET_LOGIN: '${this.options.login === true ? 'on' : 'off'}'
      DOCKET_GITHUB_API: http://127.0.0.1:${github}
      DOCKET_UPDATE_DIR: /update
      OUTSIDE: ${this.outside}
    volumes:
      - ./data:/data
      - ./request:/update/request
      - ./status:/update/status:ro
`),
    );
  }

  /** Runs `sh` lines around each call of docker by the helper: $1 is before or after. */
  setHook(lines: string): void {
    writeFileSync(this.hook, `#!/bin/sh\nwhen=$1; helper=$2; shift 2\n${lines}\n`);
    chmodSync(this.hook, 0o755);
  }

  removeHook(): void {
    rmSync(this.hook, { force: true });
  }

  startHelper(): void {
    const log = openSync(join(this.folder, 'helper.log'), 'a');
    this.child = spawn('dist/docket-helper', [this.composeFile], {
      env: {
        ...process.env,
        PATH: `${join(this.folder, 'bin')}:${process.env['PATH'] ?? ''}`,
        STATE_DIRECTORY: this.state,
        DOCKET_GITHUB_API: `http://127.0.0.1:${(this.github?.address() as AddressInfo).port}`,
      },
      stdio: ['ignore', log, log],
    });
  }

  get hasHelper(): boolean {
    return this.child?.exitCode === null && this.child.signalCode === null;
  }

  /** Kills the helper when these lines of `sh` end. Another process is fast enough for it. */
  killWhen(lines: string): void {
    spawn('sh', ['-c', `${lines}\nkill -9 ${this.child?.pid ?? 0}`], { stdio: 'ignore' });
  }

  async killHelper(): Promise<void> {
    const { child } = this;
    if (child !== undefined && this.hasHelper) {
      const closed = new Promise((resolve) => child.once('exit', resolve));
      child.kill('SIGKILL');
      await closed;
    }
  }

  async call(method: string, path: string, body?: unknown): Promise<Response> {
    const origin = `http://127.0.0.1:${this.port}`;
    return fetch(origin + path, {
      method,
      headers: {
        origin,
        cookie: this.cookie,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  async home(): Promise<Home> {
    const response = await this.call('GET', '/api/home');
    expect(response.status).toBe(200);
    return (await response.json()) as Home;
  }

  /** The state of the update, or undefined while Docket is away. */
  async view(): Promise<Home['update'] | undefined> {
    return this.home().then(
      ({ update }) => update,
      () => undefined,
    );
  }

  async runs(version: string): Promise<void> {
    await poll(
      async () =>
        this.home().then(
          (home) => home.version.running,
          () => undefined,
        ),
      { timeout: 200_000 },
    ).toBe(version);
  }

  async addTask(title: string): Promise<void> {
    const task = { project: 'HARB', title, description: '' };
    await poll(async () =>
      this.call('POST', '/api/tasks', task).then(
        ({ status }) => status,
        () => 0,
      ),
    ).toBe(201);
  }

  /** The owner clicks on the button. */
  async update(): Promise<void> {
    await poll(async () => (await this.home()).update.can).toBe(true);
    await poll(async () => (await this.home()).version.newer?.version).toBe(NEW);
    const answer = await this.call('POST', '/api/update', { version: NEW });
    expect([answer.status, await answer.text()]).toEqual([200, '{"began":true}']);
  }

  /** Writes what Docket would not. */
  writeRequest(change: Record<string, unknown> = {}): number {
    const number = Date.now();
    const at = new Date(number).toISOString();
    const request = JSON.stringify({ number, version: NEW, at, ...change });
    writeFileSync(join(this.folder, 'request/request.json'), request);
    return number;
  }

  /** What the helper says about its last update. */
  get status(): { update: { number: number; state: string; reason: string | null } | null } {
    return JSON.parse(
      readFileSync(join(this.folder, 'status/status.json'), 'utf8'),
    ) as Site['status'];
  }

  /** Whether the bad version came to the end of what it does. */
  get isHarmed(): boolean {
    return existsSync(join(this.folder, 'request/finished'));
  }

  /** When the container started. An update that never began leaves it. */
  get startedAt(): string {
    const id = docker(...this.compose, 'ps', '--quiet', 'docket').trim();
    return docker('inspect', '--format', '{{.State.StartedAt}}', id);
  }

  /** What the owner has: each task, idea and key, and each file. */
  content(): unknown {
    const db = new Database(join(this.data, 'docket.db'), { readonly: true });
    try {
      const read = (table: string): unknown[] => db.prepare(`SELECT * FROM ${table}`).all();
      const tables = ['projects', 'tasks', 'changes', 'ideas', 'keys'];
      const files = ['files', 'idea-files', 'large'].flatMap((name) =>
        existsSync(join(this.data, name)) ? listFolder(join(this.data, name)) : [],
      );
      return { tables: tables.map((name) => [name, read(name)]), files };
    } finally {
      db.close();
    }
  }

  async stop(): Promise<void> {
    this.removeHook();
    await this.killHelper();
    execFileSync('docker', [...this.compose, 'down', '--timeout', '1'], { stdio: 'ignore' });
    this.github?.closeAllConnections();
    this.github?.close();
    rmSync(this.folder, { recursive: true, force: true });
    rmSync(this.state, { recursive: true, force: true });
  }

  private async answers(): Promise<void> {
    await poll(async () =>
      this.call('GET', '/api/login').then(
        ({ status }) => status,
        () => 0,
      ),
    ).toBe(200);
  }

  private async fill(): Promise<void> {
    if (this.options.login === true) {
      const answer = await this.call('POST', '/api/login', { password: 'a long password' });
      expect(answer.status).toBe(200);
      this.cookie = answer.headers.get('set-cookie')?.split(';', 1).join() ?? '';
    }
    for (const [path, body] of [
      ['/api/projects', { name: 'Harbor', key: 'HARB' }],
      ['/api/tasks', { project: 'HARB', title: 'Show tide times', description: 'Each day' }],
      ['/api/ideas', { content: 'A map of the harbor' }],
      ['/api/keys', { name: 'Claude' }],
    ] as const) {
      expect((await this.call('POST', path, body)).status, path).toBe(201);
    }
    const origin = `http://127.0.0.1:${this.port}`;
    const file = await fetch(`${origin}/api/ideas/1/files?name=chart.txt`, {
      method: 'POST',
      headers: { origin, cookie: this.cookie },
      body: 'depths',
    });
    expect(file.status, await file.text()).toBe(201);
  }

  private async serveGitHub(): Promise<void> {
    const server = createServer((_, response) => {
      response.statusCode = this.latest === null ? 502 : 200;
      response.end(
        JSON.stringify({
          tag_name: `v${this.latest ?? ''}`,
          published_at: '2026-01-12T09:00:00Z',
          draft: false,
          prerelease: false,
        }),
      );
    });
    this.github = server;
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
  }
}
