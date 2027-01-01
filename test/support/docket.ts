// Starts the built server as a separate process. The tests use only its public
// boundaries: the command line, HTTP, MCP and a browser.
import { randomInt } from 'node:crypto';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import {
  closeSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { type IncomingMessage, request } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import Database from 'better-sqlite3';
import { TOOL_ERRORS } from '../../scripts/tool-errors.ts';
import { TOKEN } from './github.ts';

export const PASSWORD = 'correct horse battery staple';
export const SECURE_ORIGIN = 'https://docket.example';
const MAIN = join(import.meta.dirname, '../../dist/server/main.js');
/** With an image, the server runs in a container. The tests and their boundaries stay the same. */
const IMAGE = process.env['DOCKET_TEST_IMAGE'];
export const CONTAINER_CLI = process.env['DOCKET_TEST_CONTAINER_CLI'] ?? 'podman';
const START = Date.parse('2027-01-04T09:00:00Z');
/** The new database after `set-password`, which this process made once for all its tests. */
let withPassword: Buffer | undefined;

/**
 * The pretended internet of a server (DOCKET_TEST_NET). No lookup and no connection leave it.
 * test/support/pages.ts makes one with pages. Without it, the internet has nothing in it.
 */
export interface Net {
  /** The addresses of a name. A list of lists gives the answers of the lookups, one by one. */
  names: Record<string, string[] | string[][]>;
  /** The local port that serves `<address> <port>`. `*` serves each other one. */
  ports: Record<string, number>;
}

/** The folder shows the other test processes that a port is taken, also before its server runs. */
function portFolder(port: number): string {
  return join(tmpdir(), `docket-test-port-${port}`);
}

/** Below the ports that the system gives to outgoing connections. */
async function takePort(): Promise<number> {
  for (;;) {
    const port = randomInt(20_000, 32_000);
    try {
      mkdirSync(portFolder(port));
    } catch (error) {
      if (existsSync(portFolder(port))) {
        continue;
      }
      throw error;
    }
    const isFree = await new Promise<boolean>((resolve) => {
      const probe = createServer();
      probe.once('error', () => {
        resolve(false);
      });
      probe.listen(port, '127.0.0.1', () => {
        probe.close(() => {
          resolve(true);
        });
      });
    });
    if (isFree) {
      return port;
    }
    rmSync(portFolder(port), { recursive: true });
  }
}

export interface Answer {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  text: string;
  json: () => unknown;
}

export interface Call {
  method?: string;
  host?: string;
  headers?: Record<string, string>;
  body?: unknown;
}

/** The only answers that may contain a new secret of each kind. */
const CREATORS = [
  { kind: /dkt_[\w-]{40,}/g, in: ['POST /api/keys'] },
  { kind: /clm_[\w-]{40,}/g, in: ['next_task', 'start_task'] },
  { kind: /(?<=\/once\/)[\w-]{40,}/g, in: ['prepare_upload', 'get_file'] },
];

export class Docket {
  readonly folder = mkdtempSync(join(tmpdir(), 'docket-test-'));
  private child: ChildProcess | undefined;
  /** What no answer and no log may contain. */
  private readonly secrets = new Set([PASSWORD, TOKEN]);
  /** The log after `stop`, which removes its file. */
  private lastLog: string | undefined;
  /** What the open pages got as live updates. */
  private readonly streams: (() => string)[] = [];
  private time = START;

  private constructor(
    readonly port: number,
    private readonly extra: Record<string, string>,
    private readonly containerArgs: string[],
    private readonly hasDefaultCheck: boolean,
    private readonly main = MAIN,
  ) {}

  static async start(
    options: {
      password?: boolean;
      env?: Record<string, string>;
      database?: string;
      statements?: string;
      /** A folder with a copy that Docket made. It becomes the data folder. */
      restore?: string;
      /** A database file that becomes the one of this Docket. */
      restoreFile?: string;
      /** The server of an earlier release, from `buildRelease`. */
      main?: string;
      /** The time of the server at the start. */
      time?: Date;
      containerArgs?: string[];
      /** With the default of the check for a new version, which is on. Only with a fake GitHub. */
      defaultCheck?: boolean;
      /** With a folder for the daily copies. */
      backup?: boolean;
      /** One more address of this Docket. */
      origin?: string;
      net?: Net;
    } = {},
  ): Promise<Docket> {
    const docket = new Docket(
      await takePort(),
      { ...options.env },
      options.containerArgs ?? [],
      options.defaultCheck === true,
      options.main,
    );
    if (options.backup === true) {
      mkdirSync(docket.backup);
      docket.extra['DOCKET_BACKUP'] = docket.backup;
    }
    if (options.origin !== undefined) {
      docket.extra['DOCKET_ORIGINS'] = `${docket.origin},${options.origin}`;
    }
    docket.time = options.time?.getTime() ?? START;
    docket.writeClock();
    docket.setNet(options.net ?? { names: {}, ports: {} });
    if (options.restore !== undefined) {
      cpSync(options.restore, docket.data, { recursive: true });
    }
    if (options.restoreFile !== undefined) {
      mkdirSync(docket.data, { mode: 0o700 });
      cpSync(options.restoreFile, join(docket.data, 'docket.db'));
    }
    if (options.database !== undefined) {
      docket.loadDatabase(options.database, options.statements);
    }
    if (options.password !== false) {
      docket.setFirstPassword();
    }
    await docket.run();
    return docket;
  }

  /**
   * The command takes half of the time of a start. So a new database is a copy of what it made for
   * the first test. Data that a test brings gets the command itself.
   */
  private setFirstPassword(): void {
    const database = join(this.data, 'docket.db');
    const isNew = !existsSync(this.data);
    if (isNew && withPassword !== undefined) {
      mkdirSync(this.data, { mode: 0o700 });
      writeFileSync(database, withPassword);
      return;
    }
    const result = this.command(['set-password'], `${PASSWORD}\n`);
    if (result.status !== 0) {
      throw new Error(`set-password failed: ${result.stderr}`);
    }
    // Only when the database is all that the command left.
    if (isNew && readdirSync(this.data).join() === 'docket.db') {
      withPassword = readFileSync(database);
    }
  }

  /**
   * AC-059 for each test: a key, a `claim_id` or a one-time address is only in the answer that
   * creates it, and the other secrets are in none.
   */
  checkAnswer(text: string, what: string): void {
    for (const secret of this.secrets) {
      if (text.includes(secret)) {
        throw new Error(`The answer to ${what} contains the secret ${secret}.`);
      }
    }
    for (const { kind, in: creators } of CREATORS) {
      for (const [secret] of text.matchAll(kind)) {
        if (!creators.includes(what)) {
          throw new Error(`The answer to ${what} contains the new secret ${secret}.`);
        }
        this.secrets.add(secret);
      }
    }
  }

  checkStream(text: () => string): void {
    this.streams.push(text);
  }

  get origin(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  /** The server writes into a file, so each line is here before its answer. A pipe takes a moment. */
  get log(): string {
    return this.lastLog ?? readFileSync(this.logFile, 'utf8');
  }

  private get logFile(): string {
    return join(this.folder, 'log');
  }

  get data(): string {
    return join(this.folder, 'data');
  }

  get backup(): string {
    return join(this.folder, 'backup');
  }

  private get env(): Record<string, string> {
    const env: Record<string, string> = {
      DOCKET_DATA: this.data,
      DOCKET_LISTEN: `127.0.0.1:${this.port}`,
      DOCKET_ORIGINS: `${this.origin},${SECURE_ORIGIN}`,
      DOCKET_TIME_ZONE: 'Europe/Prague',
      // No test asks the real GitHub. Those of the check turn it on, with a fake one.
      DOCKET_UPDATE_CHECK: 'off',
      DOCKET_TEST_CLOCK: join(this.folder, 'clock'),
      DOCKET_TEST_NET: join(this.folder, 'net'),
      ...this.extra,
    };
    if (this.hasDefaultCheck) {
      delete env['DOCKET_UPDATE_CHECK'];
    }
    return env;
  }

  /** In one step. A server that reads an empty clock can stop. */
  private writeClock(): void {
    const next = join(this.folder, 'clock-next');
    writeFileSync(next, new Date(this.time).toISOString());
    renameSync(next, join(this.folder, 'clock'));
  }

  /** Changes the pretended internet, also of a server that runs. */
  setNet(net: Net): void {
    const next = join(this.folder, 'net-next');
    writeFileSync(next, JSON.stringify(net));
    renameSync(next, join(this.folder, 'net'));
  }

  /** Puts a database of an earlier version into the data folder, before the first start. */
  loadDatabase(fixture: string, statements = ''): void {
    rmSync(this.data, { recursive: true, force: true });
    mkdirSync(this.data);
    const db = new Database(join(this.data, 'docket.db'));
    db.pragma('foreign_keys = OFF');
    db.exec(readFileSync(join(import.meta.dirname, '../fixtures', fixture), 'utf8'));
    db.exec(statements);
    db.close();
  }

  /** The time of the server. */
  get now(): Date {
    return new Date(this.time);
  }

  /** Moves the clock of the server forward. */
  advance(minutes: number): void {
    this.time += minutes * 60_000;
    this.writeClock();
  }

  command(
    args: string[],
    input = '',
    env: Record<string, string> = {},
  ): { status: number | null; stdout: string; stderr: string } {
    const [program, words] = this.program(args, { ...this.env, ...env });
    const result = spawnSync(program, words, {
      env: { PATH: process.env['PATH'], HOME: process.env['HOME'], ...this.env, ...env },
      input,
      encoding: 'utf8',
      timeout: 15_000,
    });
    if (args[0] === 'set-password' && result.status === 0) {
      this.secrets.add(input.trim());
    }
    return result;
  }

  get container(): string {
    return `docket-test-${this.port}`;
  }

  private program(
    args: string[],
    env: Record<string, string>,
    containerArgs: string[] = [],
  ): [string, string[]] {
    if (IMAGE === undefined) {
      return [process.execPath, ['--throw-deprecation', this.main, ...args]];
    }
    return [
      CONTAINER_CLI,
      [
        'run',
        '--rm',
        '--interactive',
        '--read-only',
        '--network=host',
        '--security-opt=label=disable',
        `--volume=${this.folder}:${this.folder}`,
        // The folder of the test belongs to the user who runs it, and the image has another one.
        `--user=${process.getuid?.() ?? 0}:${process.getgid?.() ?? 0}`,
        // Podman alone gives a read-only container a folder for temporary files.
        ...(CONTAINER_CLI === 'podman' ? ['--userns=keep-id', '--read-only-tmpfs=false'] : []),
        ...containerArgs,
        // The image refuses the clock of the tests in production.
        ...Object.entries({ ...env, NODE_ENV: 'test' }).map((pair) => `--env=${pair.join('=')}`),
        IMAGE,
        ...args,
      ],
    ];
  }

  private async run(): Promise<void> {
    const [program, words] = this.program(['serve'], this.env, [
      `--name=${this.container}`,
      ...this.containerArgs,
    ]);
    const log = openSync(this.logFile, 'a');
    const child = spawn(program, words, {
      env: { PATH: process.env['PATH'], HOME: process.env['HOME'], ...this.env },
      stdio: ['ignore', log, log],
    });
    closeSync(log);
    this.child = child;
    for (let attempt = 0; attempt < 200; attempt++) {
      if (child.exitCode !== null) {
        throw new Error(`The server stopped: ${this.log}`);
      }
      const up = await this.call('/api/login').then(
        (answer) => answer.status === 200,
        () => false,
      );
      if (up) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(`The server did not start: ${this.log}`);
  }

  private async halt(signal: NodeJS.Signals): Promise<void> {
    const child = this.child;
    if (child?.exitCode !== null || child.signalCode !== null) {
      return;
    }
    await new Promise((resolve) => {
      child.once('exit', resolve);
      this.signal(signal);
    });
  }

  private signal(signal: NodeJS.Signals): void {
    if (IMAGE === undefined) {
      this.child?.kill(signal);
    } else {
      spawnSync(CONTAINER_CLI, ['kill', `--signal=${signal}`, this.container]);
    }
  }

  /** The server keeps its connections and answers nothing, until `wake`. */
  hang(): void {
    this.signal('SIGSTOP');
  }

  wake(): void {
    this.signal('SIGCONT');
  }

  async restart(): Promise<void> {
    await this.halt('SIGTERM');
    await this.run();
  }

  /** Starts the server after `crash`, as another version. */
  async becomes(version: string): Promise<void> {
    this.extra['DOCKET_TEST_VERSION'] = version;
    await this.run();
  }

  /** Ends the server like a crash as soon as a file exists. Another process is fast enough for it. */
  crashAt(file: string): void {
    const kill = `until [ -e "$0" ]; do :; done; kill -9 ${this.child?.pid ?? 0}`;
    spawn('sh', ['-c', kill, file], { stdio: 'ignore' });
  }

  /** Ends the server like a crash, at any moment, and leaves its data. */
  async crash(): Promise<void> {
    await this.halt('SIGKILL');
  }

  /** Starts the server again after `crash` or `command`. */
  async resume(): Promise<void> {
    await this.run();
  }

  async stop(): Promise<void> {
    await this.halt('SIGKILL');
    this.lastLog = existsSync(this.logFile) ? this.log : '';
    rmSync(this.folder, { recursive: true, force: true });
    rmSync(portFolder(this.port), { recursive: true, force: true });
    const leaked = [...this.secrets].filter((secret) => this.log.includes(secret));
    if (leaked.length > 0) {
      throw new Error(`The log contains the secrets ${leaked.join(', ')}.`);
    }
    for (const text of this.streams) {
      this.checkAnswer(text(), 'GET /api/events');
    }
  }

  /** One raw HTTP request, so that a test controls each header. */
  async call(path: string, call: Call = {}): Promise<Answer> {
    const body = call.body === undefined ? undefined : JSON.stringify(call.body);
    return this.request(call.method ?? 'GET', path, body, {
      host: call.host ?? `127.0.0.1:${this.port}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...call.headers,
    });
  }

  /** Sends bytes to an address that an agent got, or reads them, without a cookie or a key. */
  async bytes(
    method: string,
    address: string,
    body?: Buffer,
    headers: Record<string, string> = {},
  ): Promise<Answer & { bytes: Buffer }> {
    const { host, pathname, search } = new URL(address);
    return this.request(method, pathname + search, body, { host, ...headers });
  }

  private async request(
    method: string,
    path: string,
    body: Buffer | string | undefined,
    headers: Record<string, string>,
  ): Promise<Answer & { bytes: Buffer }> {
    const incoming = await new Promise<IncomingMessage>((resolve, reject) => {
      const outgoing = request(
        {
          host: '127.0.0.1',
          port: this.port,
          path,
          method,
          headers: {
            // Without its length, Node.js sends the body of a DELETE as a request of its own.
            ...(body === undefined ? {} : { 'content-length': Buffer.byteLength(body) }),
            ...headers,
          },
        },
        resolve,
      );
      outgoing.on('error', reject);
      outgoing.end(body);
    });
    const chunks: Buffer[] = [];
    for await (const chunk of incoming) {
      chunks.push(chunk as Buffer);
    }
    const bytes = Buffer.concat(chunks);
    const text = bytes.toString('utf8');
    const { 'set-cookie': cookies = [], ...others } = incoming.headers;
    // A session is only in the cookie that creates it.
    for (const cookie of cookies) {
      const session = cookie.split(';')[0]?.split('=')[1] ?? '';
      if (session !== '') {
        this.secrets.add(session);
      }
    }
    this.checkAnswer(`${JSON.stringify(others)}\n${text}`, `${method} ${path}`);
    return {
      status: incoming.statusCode ?? 0,
      headers: incoming.headers,
      text,
      json: () => JSON.parse(text) as unknown,
      bytes,
    };
  }

  /** Logs in on one of the two addresses and returns a caller with the session. */
  async login(origin = this.origin): Promise<Owner> {
    const owner = new Owner(this, origin);
    const answer = await owner.post('/api/login', { password: PASSWORD });
    if (answer.status !== 200) {
      throw new Error(`Login failed: ${answer.status} ${answer.text}`);
    }
    owner.takeCookie(answer);
    return owner;
  }

  /** Reads the database like another program, until the returned function is called. */
  holdDatabase(): () => void {
    const db = new Database(join(this.data, 'docket.db'));
    db.exec('BEGIN; SELECT count(*) FROM tasks');
    db.prepare('SELECT count(*) FROM tasks').get();
    return () => db.close();
  }

  /** All bytes of the data folder, to look for text that must not be there. */
  storedBytes(): string {
    const { data } = this;
    return readdirSync(data, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => readFileSync(join(entry.parentPath, entry.name), 'latin1'))
      .join('\n');
  }
}

export class Owner {
  cookie = '';

  constructor(
    private readonly docket: Docket,
    readonly origin: string,
  ) {}

  takeCookie(answer: Answer): void {
    this.cookie = setCookie(answer).split(';')[0] ?? '';
  }

  private get headers(): Record<string, string> {
    return this.cookie === '' ? {} : { cookie: this.cookie };
  }

  async get(path: string): Promise<Answer> {
    return this.docket.call(path, { host: new URL(this.origin).host, headers: this.headers });
  }

  /** Opens the live updates of a page. */
  async live(): Promise<LiveUpdates> {
    return new Promise((resolve, reject) => {
      const outgoing = request(
        {
          host: '127.0.0.1',
          port: this.docket.port,
          path: '/api/events',
          headers: { ...this.headers, host: new URL(this.origin).host },
        },
        (incoming) => {
          let text = '';
          let isOpen = true;
          incoming.setEncoding('utf8');
          incoming.on('data', (chunk: string) => (text += chunk));
          this.docket.checkStream(() => `${JSON.stringify(incoming.headers)}\n${text}`);
          incoming.on('error', () => (isOpen = false));
          incoming.on('close', () => (isOpen = false));
          resolve({
            status: incoming.statusCode ?? 0,
            text: () => text,
            isOpen: () => isOpen,
            close: () => {
              outgoing.destroy();
            },
          });
        },
      );
      outgoing.on('error', reject);
      outgoing.end();
    });
  }

  async send(method: string, path: string, body: unknown = {}): Promise<Answer> {
    return this.docket.call(path, {
      method,
      body,
      host: new URL(this.origin).host,
      headers: { ...this.headers, origin: this.origin },
    });
  }

  /** Sends a file like the page of a task. */
  async upload(task: string, name: string, body: Buffer): Promise<Answer> {
    const path = `/api/tasks/${task}/images?name=${encodeURIComponent(name)}`;
    return this.docket.bytes('POST', `${this.origin}${path}`, body, {
      ...this.headers,
      origin: this.origin,
    });
  }

  async bytes(path: string): Promise<Answer & { bytes: Buffer }> {
    return this.docket.bytes('GET', `${this.origin}${path}`, undefined, this.headers);
  }

  async post(path: string, body: unknown = {}): Promise<Answer> {
    return this.send('POST', path, body);
  }

  /** Creates a key and returns its number and its text. */
  async key(name: string): Promise<{ number: number; key: string }> {
    const answer = await this.post('/api/keys', { name });
    if (answer.status !== 201) {
      throw new Error(`Key failed: ${answer.status} ${answer.text}`);
    }
    return answer.json() as { number: number; key: string };
  }

  async project(name: string, key: string): Promise<void> {
    const answer = await this.post('/api/projects', { name, key });
    if (answer.status !== 201) {
      throw new Error(`Project failed: ${answer.status} ${answer.text}`);
    }
  }

  /** A new task in Next, so that an agent can start it. */
  async task(
    project: string,
    title: string,
    description = '',
    more: {
      priority?: string;
      due?: string;
      state?: string;
      milestone?: number;
      labels?: string[];
      for_owner?: boolean;
    } = {},
  ): Promise<string> {
    const task = { project, title, description, state: 'next', ...more };
    const answer = await this.post('/api/tasks', task);
    if (answer.status !== 201) {
      throw new Error(`Task failed: ${answer.status} ${answer.text}`);
    }
    return (answer.json() as { id: string }).id;
  }
}

/** An open connection for live updates. */
export interface LiveUpdates {
  status: number;
  /** All that the server sent. */
  text: () => string;
  isOpen: () => boolean;
  close: () => void;
}

export function setCookie(answer: Answer): string {
  const header = answer.headers['set-cookie'];
  return Array.isArray(header) ? (header[0] ?? '') : (header ?? '');
}

interface TaskData {
  id: string;
  state: string;
  description: string;
  priority: string;
  due: string | null;
  version: number;
  /** The name of a new task in its call. */
  ref?: string;
}

export interface Item {
  id: number;
  text: string;
  done: boolean;
}

interface ImageData {
  file: number;
  type: string;
  size: number;
  width: number;
  height: number;
  preview: boolean;
  by: { kind: string; name?: string; claim?: number };
  at: string;
  untrusted: { name: string };
}

interface NoteData {
  by: { kind: string; name?: string; claim?: number };
  at: string;
  text: string;
}

/** The fields that the tests read. Which ones are present depends on the tool. */
interface ToolData {
  task: TaskData | null;
  tasks: [TaskData, ...TaskData[]];
  claim_id: string;
  state: string;
  version: number;
  checklist: Item[];
  labels: string[];
  links: unknown[];
  blocked_by: unknown[];
  /** Reads the rest of a long answer. */
  cursor: string | null;
  submission: number;
  review: unknown;
  pull_requests: unknown[];
  /** The newest first. A long text comes in parts, which start at `from`. */
  comments: (NoteData & { number: number; from?: number })[];
  comments_left_out: number;
  images: ImageData[];
  /** The last reopening by an agent. */
  reopening: unknown;
  comment: number;
  file: number;
  /** The one-time address of a file. */
  address: string;
  /** The newest first. */
  notes: NoteData[];
  notes_left_out: number;
  /** The last answer or send-back comment of the owner. */
  owner_reply: unknown;
  open_question: unknown;
  cancellation: unknown;
  /** The parts that did not fit into the answer. */
  left_out: string[];
  stale: { id: string }[];
  stale_total: number;
  /** The found tasks of `find`. */
  total: number;
  next: string;
  error: { code: string; message: string; next: string; current?: unknown };
}

export interface ToolResult {
  ok: boolean;
  data: ToolData;
  /** The images of the answer. */
  pictures: { type: string; bytes: Buffer }[];
}

export class Agent {
  private constructor(
    private readonly docket: Docket,
    private readonly client: Client,
  ) {}

  static async connect(docket: Docket, key: string): Promise<Agent> {
    const client = new Client({ name: 'docket-test', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(`${docket.origin}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${key}` } },
    });
    // The SDK's own types do not agree under exactOptionalPropertyTypes.
    await client.connect(transport);
    docket.checkAnswer(client.getInstructions() ?? '', 'initialize');
    return new Agent(docket, client);
  }

  get instructions(): string {
    return this.client.getInstructions() ?? '';
  }

  async tools(): Promise<{ name: string; inputSchema: unknown }[]> {
    const { tools } = await this.client.listTools();
    this.docket.checkAnswer(JSON.stringify(tools), 'tools/list');
    return tools;
  }

  async use(name: string, input: Record<string, unknown> = {}): Promise<ToolResult> {
    const result = await this.client.callTool({ name, arguments: input });
    const content = result.content as {
      type: string;
      text: string;
      data: string;
      mimeType: string;
    }[];
    const text = content.map((part) => part.text).join('\n');
    this.docket.checkAnswer(text, name);
    const data = JSON.parse(content[0]?.text ?? 'null') as ToolData;
    const known = Object.entries(TOOL_ERRORS).find(([tool]) => tool === name)?.[1];
    if (result.isError === true && known?.every((code) => code !== data.error.code) === true) {
      throw new Error(`${name} returned ${data.error.code}, which TOOL_ERRORS does not have.`);
    }
    // AC-013: each error of the whole suite has its three parts.
    const { message, next } =
      (data as { error?: { message?: unknown; next?: unknown } }).error ?? {};
    const isText = (part: unknown): boolean => typeof part === 'string' && /\w/.test(part);
    if (result.isError === true && !(isText(message) && isText(next))) {
      throw new Error(`${name} returned an error without a message or a next step.`);
    }
    return {
      ok: result.isError !== true,
      data,
      pictures: content
        .filter(({ type }) => type === 'image')
        .map(({ data, mimeType }) => ({ type: mimeType, bytes: Buffer.from(data, 'base64') })),
    };
  }

  async close(): Promise<void> {
    await this.client.close();
  }
}
