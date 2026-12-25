import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { serve } from '@hono/node-server';
import { z } from 'zod';
import { Access } from './access.ts';
import { createClock } from './clock.ts';
import { readConfig } from './config.ts';
import { openDatabase } from './database.ts';
import { readUi } from './files.ts';
import { createLog } from './log.ts';
import { Rules } from './rules.ts';
import { createWeb } from './web.ts';

const USAGE = `Usage:
  docket serve          Starts the server
  docket set-password   Reads the password of the owner from the terminal or the standard input

Settings:
  DOCKET_DATA      Folder for all data. Default: .data
  DOCKET_LISTEN    Address and port. Default: 127.0.0.1:8420
  DOCKET_ORIGINS   Addresses of the UI, with commas between them. Default: http://localhost:<port>
`;

/** Reads one line. On a terminal, it does not show what is typed. */
async function readPassword(): Promise<string> {
  const isTerminal = process.stdin.isTTY;
  if (isTerminal) {
    process.stderr.write('New password: ');
  }
  const silent = new Writable({
    write: (_chunk, _encoding, done) => {
      done();
    },
  });
  const lines = createInterface({ input: process.stdin, output: silent, terminal: isTerminal });
  const line = await new Promise<string>((resolve) => {
    lines.once('line', resolve);
    lines.once('close', () => {
      resolve('');
    });
  });
  lines.close();
  if (isTerminal) {
    process.stderr.write('\n');
  }
  return line;
}

function readVersion(): string {
  const file = join(import.meta.dirname, '../../package.json');
  return z.object({ version: z.string() }).parse(JSON.parse(readFileSync(file, 'utf8'))).version;
}

function startServer(): void {
  const now = createClock(process.env);
  const config = readConfig(process.env);
  const db = openDatabase(config.database);
  const log = createLog(now);
  const app = createWeb({
    version: readVersion(),
    origins: config.origins,
    access: new Access(db, now),
    rules: new Rules(db, now),
    log,
    ui: readUi(join(import.meta.dirname, '../ui')),
  });
  const server = serve({ fetch: app.fetch, hostname: config.host, port: config.port }, () => {
    log({ actor: 'system', action: 'start', result: 'ok' });
  });
  const stop = (): void => {
    server.close(() => {
      db.close();
    });
    if ('closeIdleConnections' in server) {
      server.closeIdleConnections();
    }
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}

async function run(command: string | undefined): Promise<void> {
  switch (command) {
    case 'serve':
      startServer();
      return;
    case 'set-password': {
      const db = openDatabase(readConfig(process.env).database);
      new Access(db, createClock(process.env)).setPassword(await readPassword());
      db.close();
      process.stderr.write('The password is set. All sessions have ended.\n');
      return;
    }
    case undefined:
    default:
      process.stderr.write(USAGE);
      process.exitCode = 2;
  }
}

run(process.argv[2]).catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
