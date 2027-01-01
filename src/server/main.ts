import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { serve } from '@hono/node-server';
import { z } from 'zod';
import { Access } from './access.ts';
import { Backup } from './backup.ts';
import { createClock } from './clock.ts';
import { readConfig } from './config.ts';
import { openDatabase } from './database.ts';
import { readUi } from './files.ts';
import { GitHub } from './github.ts';
import { FileStore } from './images.ts';

import { Live } from './live.ts';
import { createLog } from './log.ts';
import { createNetwork } from './network.ts';
import { Notifier } from './notifier.ts';
import { Rules } from './rules.ts';
import { TimeLog } from './time.ts';
import { TitleReader } from './titles.ts';
import { Updates } from './updates.ts';
import { Versions } from './versions.ts';
import { Watcher } from './watcher.ts';
import { createWeb } from './web.ts';

const STOP_AFTER = 1_000;

const USAGE = `Usage:
  docket serve          Starts the server
  docket set-password   Reads the password of the owner from the terminal or the standard input

Settings:
  DOCKET_DATA      Folder for all data. Default: .data
  DOCKET_LISTEN    Address and port. Default: 127.0.0.1:8420
  DOCKET_ORIGINS   Addresses of the UI, with commas between them. Default: http://localhost:<port>
  DOCKET_LOGIN     on or off. With off, each visitor of the UI is the owner. Default: on
  DOCKET_TIME_ZONE Time zone of the days, such as Europe/Prague. Default: the one of the system
  DOCKET_BACKUP    Folder for a complete copy each day. It must exist
  DOCKET_BACKUP_TIME
                   Time of the daily copy. Default: 03:00
  DOCKET_NTFY_FILE File with the ntfy address for questions to you. It needs an HTTPS origin
  DOCKET_GITHUB_TOKEN_FILE
                   File with a GitHub token that can read your pull requests
  DOCKET_GITHUB_API
                   Address of the GitHub API. Default: https://api.github.com
  DOCKET_UPDATE_CHECK
                   on or off. Whether Docket looks for a new version once a day. Default: on
  DOCKET_UPDATE_DIR
                   Folder that Docket shares with docket-helper, which installs new versions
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

/** The version of this Docket, or one that a test pretends. */
function readVersion(env: NodeJS.ProcessEnv): string {
  const pretended = env['DOCKET_TEST_VERSION'];
  if (pretended !== undefined) {
    if (env['NODE_ENV'] === 'production') {
      throw new Error('DOCKET_TEST_VERSION is for tests only. Remove it in production.');
    }
    return pretended;
  }
  const file = join(import.meta.dirname, '../../package.json');
  return z.object({ version: z.string() }).parse(JSON.parse(readFileSync(file, 'utf8'))).version;
}

function startServer(): void {
  const now = createClock(process.env);
  const network = createNetwork(process.env);
  const config = readConfig(process.env);
  const db = openDatabase(config.database, config.backup?.folder);
  const log = createLog(now);
  const live = new Live();
  const notifier = new Notifier(db, config.ntfy, log, live.changed);
  notifier.wake();
  const titles = new TitleReader(db, network, now, log, live.changed);
  const files = new FileStore(config.files);
  const ideaFiles = new FileStore(config.ideaFiles);
  const rules = new Rules(
    db,
    now,
    files,
    ideaFiles,
    new TimeLog(db, config.days),
    config.days,
    () => {
      notifier.wake();
      titles.wake();
      live.changed();
    },
  );
  files.clean(rules.listImageNumbers());
  ideaFiles.clean(rules.ideas.listFileNumbers());
  const github = new GitHub(config.github, now, (problem) => {
    // Without the setting, the owner does not use GitHub.
    if (config.github.tokenFile !== undefined) {
      log({ actor: 'system', action: 'read_github', result: problem ?? 'ok' });
    }
    live.changed();
  });
  const backup = new Backup(
    db,
    { images: files, idea_files: ideaFiles },
    config,
    now,
    log,
    live.changed,
  );
  const version = readVersion(process.env);
  const versions = new Versions(db, version, config, now, log, live.changed);
  const updates = new Updates(db, version, config.updateFolder, versions, now, log, live.changed);
  const watcher = new Watcher(rules, github, now, log, live.changed);
  const app = createWeb({
    versions,
    updates,
    origins: config.origins,
    login: config.login,
    access: new Access(db, now, live.changed),
    rules,
    files,
    ideaFiles,
    github,
    watcher,
    backup,
    notifier,
    live,
    log,
    ui: readUi(join(import.meta.dirname, '../ui'), config.days.zone),
  });
  const server = serve({ fetch: app.fetch, hostname: config.host, port: config.port }, () => {
    log({ actor: 'system', action: 'start', result: 'ok' });
    updates.ready().catch(() => {
      log({ actor: 'system', action: 'update_docket', result: 'no_sign' });
    });
    titles.wake();
  });
  const stop = (): void => {
    const lastCopy = backup.stop();
    watcher.stop();
    versions.stop();
    updates.stop();
    github.stop();
    notifier.stop();
    titles.stop();
    live.stop();
    server.close(() => {
      void lastCopy.then(() => {
        db.close();
      });
    });
    if ('closeIdleConnections' in server) {
      server.closeIdleConnections();
      // The connections of the open pages end now. One that does not must not hold the stop.
      setTimeout(() => {
        server.closeAllConnections();
      }, STOP_AFTER).unref();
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
      const { database, backup } = readConfig(process.env);
      const db = openDatabase(database, backup?.folder);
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
