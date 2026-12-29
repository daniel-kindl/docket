// The image as the owner runs it, with its own defaults. The other tests of this run use the
// harness, which moves the clock.
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { Agent, type Answer, CONTAINER_CLI, Docket, PASSWORD } from '../support/docket.ts';
import { picture } from '../support/pictures.ts';

const IMAGE = process.env['DOCKET_TEST_IMAGE'] ?? '';
const NAME = `docket-test-${randomUUID()}`;

let docket: Docket | undefined;

function cli(args: string[], input = ''): { status: number | null; out: string } {
  const result = spawnSync(CONTAINER_CLI, args, { input, encoding: 'utf8', timeout: 50_000 });
  return { status: result.status, out: result.stdout + result.stderr };
}

afterEach(async () => {
  await docket?.stop();
  docket = undefined;
  cli(['rm', '--force', '--volumes', NAME]);
  cli(['volume', 'rm', '--force', NAME]);
});

async function call(
  port: number,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const outgoing = request(
      {
        host: '127.0.0.1',
        port,
        path,
        method,
        headers: {
          host: 'localhost:8420',
          origin: 'http://localhost:8420',
          'content-type': 'application/json',
        },
      },
      (incoming) => {
        let text = '';
        incoming.on('data', (chunk: Buffer) => (text += chunk.toString()));
        incoming.on('end', () => {
          resolve({ status: incoming.statusCode ?? 0, text });
        });
      },
    );
    outgoing.on('error', reject);
    outgoing.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

/** Starts the image with its defaults, and returns the port on this computer. */
async function run(): Promise<number> {
  const started = cli([
    'run',
    '--detach',
    `--name=${NAME}`,
    '--read-only',
    '--cap-drop=all',
    '--security-opt=no-new-privileges',
    '--publish=127.0.0.1::8420',
    `--volume=${NAME}:/data`,
    IMAGE,
  ]);
  expect(started.status, started.out).toBe(0);
  const port = Number(/:(\d+)\s*$/.exec(cli(['port', NAME, '8420/tcp']).out)?.[1]);
  await expect
    .poll(
      async () =>
        call(port, 'GET', '/api/login').then(
          ({ status }) => status,
          () => 0,
        ),
      { timeout: 20_000 },
    )
    .toBe(200);
  return port;
}

it('AC-060: runs without root and keeps its data in the one folder', async () => {
  const port = await run();
  expect(cli(['exec', NAME, 'node', '-p', 'process.getuid()']).out.trim()).not.toBe('0');
  // While the server runs, as the documentation says.
  const set = ['exec', '--interactive', NAME, 'node', 'dist/server/main.js', 'set-password'];
  expect(cli(set, `${PASSWORD}\n`).status).toBe(0);
  expect((await call(port, 'POST', '/api/login', { password: PASSWORD })).status).toBe(200);
  // The server ends itself on SIGTERM. Otherwise the stop takes ten seconds and ends with 137.
  expect(cli(['stop', NAME]).status).toBe(0);
  expect(cli(['inspect', '--format', '{{.State.ExitCode}}', NAME]).out.trim()).toBe('0');
  // A new container, as after an update, has the same data.
  expect(cli(['rm', NAME]).status).toBe(0);
  const next = await run();
  expect((await call(next, 'POST', '/api/login', { password: PASSWORD })).status).toBe(200);
});

it.each(['DOCKET_TEST_CLOCK=/tmp/clock', 'DOCKET_TEST_VERSION=1.0.0'])(
  'C-005: refuses the setting %s of the tests',
  (setting) => {
    const { status, out } = cli(['run', '--rm', `--env=${setting}`, IMAGE]);
    expect(status).toBe(1);
    expect(out).toContain(`${setting.split('=', 1).join()} is for tests only`);
  },
);

it('has only what the server needs', () => {
  const script = `
    const names = require('node:fs').readdirSync('.', { recursive: true });
    console.log(JSON.stringify(names.filter((name) => !name.startsWith('node_modules/'))));
    console.log(JSON.stringify(['typescript', 'vite', 'vitest', '@playwright/test'].filter(
      (name) => names.includes('node_modules/' + name))));`;
  const { out } = cli(['run', '--rm', '--entrypoint=node', IMAGE, '-e', script]);
  const [names = '', tools = ''] = out.trim().split('\n');
  expect(names).toContain('dist/server/main.js');
  for (const license of ['LICENSE', 'licenses/OFL.txt', 'licenses/LICENSE-lobe-icons.txt']) {
    expect(JSON.parse(names)).toContain(license);
  }
  for (const other of ['src', 'test', '.git', 'dist/ui-dev']) {
    expect(JSON.parse(names)).not.toContain(other);
  }
  expect(JSON.parse(tools)).toEqual([]);
});

it('AC-081 in part: reads the licenses of its packages', () => {
  const script = `
    import('/app/dist/server/licenses.js').then(({ readLicenses }) => console.log(readLicenses()));`;
  const { out } = cli(['run', '--rm', '--entrypoint=node', IMAGE, '-e', script]);
  for (const name of ['hono', 'better-sqlite3', 'react']) {
    expect(out).toMatch(new RegExp(`^${name} \\d\\S*: MIT$`, 'm'));
  }
  expect(out).not.toMatch(/^typescript \d/m);
});

it('AC-061: a full disk keeps the old copy and shows the failure', async () => {
  // The first copy fits, and one with the pictures does not.
  docket = await Docket.start({
    env: { DOCKET_BACKUP: '/backup', DOCKET_BACKUP_TIME: '03:00' },
    containerArgs: ['--tmpfs=/backup:rw,size=2m,mode=1777'],
  });
  const owner = await docket.login();
  const status = async (): Promise<unknown> =>
    ((await owner.get('/api/home')).json() as { backup: unknown }).backup;
  const at = '2027-01-04T09:00:00.000Z';
  await expect.poll(status, { timeout: 10_000 }).toEqual({ at, failed: false });
  const list = (): string => cli(['exec', docket?.container ?? '', 'ls', '-R', '/backup']).out;
  const before = list();
  expect(before).toContain('docket.db');
  await owner.project('Harbor', 'HARB');
  const id = await owner.task('HARB', 'Show tide times');
  const image = Buffer.concat([await picture(10, 10), Buffer.alloc(3_000_000, 7)]);
  expect((await owner.upload(id, 'big.png', image)).status).toBe(201);
  docket.advance(17 * 60);
  await expect.poll(status, { timeout: 20_000 }).toEqual({ at, failed: true });
  expect(list()).toBe(before);
  expect(docket.log).toContain('"result":"ENOSPC"');
  // Docket itself goes on, because its data is on another disk.
  await owner.task('HARB', 'After the failure');
  expect(readdirSync(join(docket.data, 'files'))).not.toHaveLength(0);
  expect(readFileSync(join(docket.data, 'docket.db')).length).toBeGreaterThan(0);
});

it('AC-061: a full disk refuses what it cannot save, and shows the rest', async () => {
  docket = await Docket.start({
    env: { DOCKET_DATA: '/small', DOCKET_LOGIN: 'on' },
    containerArgs: ['--tmpfs=/small:rw,size=3m,mode=1777'],
    // This command would run in another container, which has another disk.
    password: false,
  });
  const node = ['exec', '--interactive', docket.container, 'node'];
  expect(cli([...node, 'dist/server/main.js', 'set-password'], `${PASSWORD}\n`).status).toBe(0);
  const owner = await docket.login();
  await owner.project('Harbor', 'HARB');
  const id = await owner.task('HARB', 'Show tide times');
  const agent = await Agent.connect(docket, (await owner.key('Claude')).key);
  const fill = `
    const file = require('node:fs').openSync('/small/other', 'w');
    try {
      for (;;) require('node:fs').writeSync(file, Buffer.alloc(1024));
    } catch (error) {
      console.log(error.code);
    }`;
  expect(cli([...node, '-e', fill]).out.trim()).toBe('ENOSPC');
  const add = async (): Promise<Answer> =>
    owner.post('/api/tasks', { project: 'HARB', title: 'One more' });
  // The files of the database can still have a little space.
  let answer = await add();
  for (let count = 0; count < 200 && answer.status === 201; count++) {
    answer = await add();
  }
  expect(answer.status).toBe(507);
  expect(answer.json()).toMatchObject({
    error: { message: expect.stringContaining('disk') as string },
  });
  // The log takes a moment through the pipe.
  await expect.poll(() => docket?.log).toContain('"result":"disk_full"');
  const image = Buffer.concat([await picture(10, 10), Buffer.alloc(900_000)]);
  expect((await owner.upload(id, 'pier.png', image)).status).toBe(507);
  await expect(
    agent.use('create_tasks', {
      tasks: Array.from({ length: 20 }, () => ({
        project: 'HARB',
        title: 'From an agent',
        description: 'x'.repeat(10_000),
      })),
    }),
  ).rejects.toThrow('disk');
  await expect.poll(() => docket?.log).toContain('"action":"create_tasks","result":"disk_full"');
  // Each of these wants to store the last use, which takes the rest of the space.
  for (let count = 0; count < 20; count++) {
    docket.advance(2);
    expect((await owner.get(`/api/tasks/${id}`)).status).toBe(200);
    expect((await agent.use('get_task', { task: id })).ok).toBe(true);
  }
  expect(cli([...node, '-e', `require('node:fs').rmSync('/small/other')`]).status).toBe(0);
  expect((await add()).status).toBe(201);
});

it('AC-060: saves a large change without a folder for temporary files', async () => {
  docket = await Docket.start();
  const owner = await docket.login();
  await owner.project('Harbor', 'HARB');
  const agent = await Agent.connect(docket, (await owner.key('Claude')).key);
  const tasks = Array.from({ length: 50 }, (_, index) => ({
    project: 'HARB',
    title: `Read tide ${index}`,
    description: 'The harbor master writes down the height of the water. '.repeat(100),
  }));
  expect((await agent.use('create_tasks', { tasks })).data.tasks).toHaveLength(50);
});
