// Starts the built server as a separate process. The tests use only its public
// boundaries: the command line, HTTP, MCP and a browser.
import { randomInt } from 'node:crypto';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import Database from 'better-sqlite3';

export const PASSWORD = 'correct horse battery staple';
export const SECURE_ORIGIN = 'https://docket.example';
const MAIN = join(import.meta.dirname, '../../dist/server/main.js');
const START = Date.parse('2027-01-04T09:00:00Z');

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

export class Docket {
  readonly folder = mkdtempSync(join(tmpdir(), 'docket-test-'));
  log = '';
  private child: ChildProcess | undefined;
  private time = START;

  private constructor(
    readonly port: number,
    private readonly extra: Record<string, string>,
  ) {}

  static async start(
    options: {
      password?: boolean;
      env?: Record<string, string>;
      database?: string;
      statements?: string;
    } = {},
  ): Promise<Docket> {
    const docket = new Docket(await takePort(), options.env ?? {});
    docket.writeClock();
    if (options.database !== undefined) {
      docket.loadDatabase(options.database, options.statements);
    }
    if (options.password !== false) {
      const result = docket.command(['set-password'], `${PASSWORD}\n`);
      if (result.status !== 0) {
        throw new Error(`set-password failed: ${result.stderr}`);
      }
    }
    await docket.run();
    return docket;
  }

  get origin(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  private get env(): NodeJS.ProcessEnv {
    return {
      PATH: process.env['PATH'],
      DOCKET_DATA: join(this.folder, 'data'),
      DOCKET_LISTEN: `127.0.0.1:${this.port}`,
      DOCKET_ORIGINS: `${this.origin},${SECURE_ORIGIN}`,
      DOCKET_TIME_ZONE: 'Europe/Prague',
      DOCKET_TEST_CLOCK: join(this.folder, 'clock'),
      ...this.extra,
    };
  }

  private writeClock(): void {
    writeFileSync(join(this.folder, 'clock'), new Date(this.time).toISOString());
  }

  /** Puts a database of an earlier version into the data folder, before the first start. */
  private loadDatabase(fixture: string, statements = ''): void {
    const data = join(this.folder, 'data');
    mkdirSync(data);
    const db = new Database(join(data, 'docket.db'));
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
    return spawnSync(process.execPath, [MAIN, ...args], {
      env: { ...this.env, ...env },
      input,
      encoding: 'utf8',
      timeout: 15_000,
    });
  }

  private async run(): Promise<void> {
    const child = spawn(process.execPath, ['--throw-deprecation', MAIN, 'serve'], {
      env: this.env,
    });
    this.child = child;
    const collect = (chunk: Buffer): void => {
      this.log += chunk.toString();
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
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
    if (child?.exitCode !== null) {
      return;
    }
    await new Promise((resolve) => {
      child.once('exit', resolve);
      child.kill(signal);
    });
  }

  async restart(): Promise<void> {
    await this.halt('SIGTERM');
    await this.run();
  }

  async stop(): Promise<void> {
    await this.halt('SIGKILL');
    rmSync(this.folder, { recursive: true, force: true });
    rmSync(portFolder(this.port), { recursive: true, force: true });
  }

  /** One raw HTTP request, so that a test controls each header. */
  async call(path: string, call: Call = {}): Promise<Answer> {
    const body = call.body === undefined ? undefined : JSON.stringify(call.body);
    return new Promise((resolve, reject) => {
      const outgoing = request(
        {
          host: '127.0.0.1',
          port: this.port,
          path,
          method: call.method ?? 'GET',
          headers: {
            host: call.host ?? `127.0.0.1:${this.port}`,
            // Without its length, Node.js sends the body of a DELETE as a request of its own.
            ...(body === undefined
              ? {}
              : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) }),
            ...call.headers,
          },
        },
        (incoming) => {
          let text = '';
          incoming.setEncoding('utf8');
          incoming.on('data', (chunk: string) => (text += chunk));
          incoming.on('end', () => {
            resolve({
              status: incoming.statusCode ?? 0,
              headers: incoming.headers,
              text,
              json: () => JSON.parse(text) as unknown,
            });
          });
        },
      );
      outgoing.on('error', reject);
      outgoing.end(body);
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
    return new Promise((resolve, reject) => {
      const outgoing = request(
        {
          host: '127.0.0.1',
          port: this.port,
          path: pathname + search,
          method,
          headers: {
            host,
            ...(body === undefined ? {} : { 'content-length': body.length }),
            ...headers,
          },
        },
        (incoming) => {
          const chunks: Buffer[] = [];
          incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
          incoming.on('end', () => {
            const bytes = Buffer.concat(chunks);
            resolve({
              status: incoming.statusCode ?? 0,
              headers: incoming.headers,
              text: bytes.toString('utf8'),
              json: () => JSON.parse(bytes.toString('utf8')) as unknown,
              bytes,
            });
          });
        },
      );
      outgoing.on('error', reject);
      outgoing.end(body);
    });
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
    const db = new Database(join(this.folder, 'data', 'docket.db'));
    db.exec('BEGIN; SELECT count(*) FROM tasks');
    db.prepare('SELECT count(*) FROM tasks').get();
    return () => db.close();
  }

  /** All bytes of the data folder, to look for text that must not be there. */
  storedBytes(): string {
    const data = join(this.folder, 'data');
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

  async task(
    project: string,
    title: string,
    description = '',
    more: { priority?: string; due?: string } = {},
  ): Promise<string> {
    const answer = await this.post('/api/tasks', { project, title, description, ...more });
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
  category: string;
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
  category: string;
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
  private constructor(private readonly client: Client) {}

  static async connect(docket: Docket, key: string): Promise<Agent> {
    const client = new Client({ name: 'docket-test', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(`${docket.origin}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${key}` } },
    });
    // The SDK's own types do not agree under exactOptionalPropertyTypes.
    await client.connect(transport);
    return new Agent(client);
  }

  get instructions(): string {
    return this.client.getInstructions() ?? '';
  }

  async tools(): Promise<{ name: string; inputSchema: unknown }[]> {
    return (await this.client.listTools()).tools;
  }

  async use(name: string, input: Record<string, unknown> = {}): Promise<ToolResult> {
    const result = await this.client.callTool({ name, arguments: input });
    const content = result.content as {
      type: string;
      text: string;
      data: string;
      mimeType: string;
    }[];
    return {
      ok: result.isError !== true,
      data: JSON.parse(content[0]?.text ?? 'null') as ToolData,
      pictures: content
        .filter(({ type }) => type === 'image')
        .map(({ data, mimeType }) => ({ type: mimeType, bytes: Buffer.from(data, 'base64') })),
    };
  }

  async close(): Promise<void> {
    await this.client.close();
  }
}
