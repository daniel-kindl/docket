import { mkdirSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { Days } from './days.ts';

export interface Config {
  database: string;
  /** The folder of the uploaded files. */
  files: string;
  ideaFiles: string;

  host: string;
  port: number;
  /** The addresses under which Docket answers, by their Host value. */
  origins: Map<string, URL>;
  /** Without it, each visitor of the pages is the owner. */
  login: boolean;
  /** Where messages to the owner go, and the origin of their links. Without it, there are none. */
  /** Where Docket reads pull requests. The token file is read later, for each query. */
  github: { api: URL; tokenFile: string | undefined };
  days: Days;
  /** Where the daily copy goes, and its local time, such as 03:00. */
  backup: { folder: string; time: string } | undefined;
  /** Whether Docket looks for a new version of itself. */
  updateCheck: boolean;
  /** Where Docket and the helper that updates it write for each other. */
  updateFolder: string | undefined;
}

function readBackup(env: NodeJS.ProcessEnv, data: string): Config['backup'] {
  const folder = env['DOCKET_BACKUP'];
  const time = env['DOCKET_BACKUP_TIME'] ?? '03:00';
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    throw new Error(`DOCKET_BACKUP_TIME must be a time such as 03:00, not "${time}".`);
  }
  if (folder === undefined) {
    return undefined;
  }
  if (`${resolve(folder)}${sep}`.startsWith(`${resolve(data)}${sep}`)) {
    throw new Error('DOCKET_BACKUP must be a folder outside of DOCKET_DATA.');
  }
  return { folder, time };
}

function readSwitch(env: NodeJS.ProcessEnv, name: string): boolean {
  const text = env[name] ?? 'on';
  if (text !== 'on' && text !== 'off') {
    throw new Error(`${name} must be on or off, not "${text}".`);
  }
  return text === 'on';
}

function readUpdateFolder(env: NodeJS.ProcessEnv): string | undefined {
  const folder = env['DOCKET_UPDATE_DIR'];
  const isFolder = (path: string): boolean =>
    statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
  if (
    folder !== undefined &&
    !(isFolder(join(folder, 'request')) && isFolder(join(folder, 'status')))
  ) {
    throw new Error('DOCKET_UPDATE_DIR must be a folder with the folders request and status.');
  }
  return folder;
}

function readDays(env: NodeJS.ProcessEnv): Days {
  const zone = env['DOCKET_TIME_ZONE'];
  if (zone === undefined) {
    const { timeZone } = new Intl.DateTimeFormat().resolvedOptions();
    return new Days(timeZone === 'Etc/Unknown' ? 'UTC' : timeZone);
  }
  try {
    return new Days(zone);
  } catch {
    throw new Error(`DOCKET_TIME_ZONE must be a time zone such as Europe/Prague, not "${zone}".`);
  }
}

function readGitHub(env: NodeJS.ProcessEnv): Config['github'] {
  const text = env['DOCKET_GITHUB_API'] ?? 'https://api.github.com';
  const api = URL.canParse(text) ? new URL(text) : undefined;
  // The token must not leave this machine without encryption.
  const isSafe =
    api?.protocol === 'https:' ||
    (api?.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(api.hostname));
  if (api === undefined || !isSafe || api.origin !== text.replace(/\/$/, '')) {
    throw new Error('DOCKET_GITHUB_API must be an HTTPS address such as https://api.github.com.');
  }
  return { api, tokenFile: env['DOCKET_GITHUB_TOKEN_FILE'] };
}

export function readConfig(env: NodeJS.ProcessEnv): Config {
  const data = env['DOCKET_DATA'] ?? '.data';
  mkdirSync(data, { recursive: true, mode: 0o700 });
  const listen = env['DOCKET_LISTEN'] ?? '127.0.0.1:8420';
  const match = /^(.+):(\d{1,5})$/.exec(listen);
  const host = match?.[1];
  const port = Number(match?.[2]);
  if (host === undefined || port > 65_535) {
    throw new Error(`DOCKET_LISTEN must be <address>:<port>, not "${listen}".`);
  }
  const origins = new Map<string, URL>();
  for (const part of (env['DOCKET_ORIGINS'] ?? `http://localhost:${port}`).split(',')) {
    const text = part.trim();
    const url = URL.canParse(text) ? new URL(text) : undefined;
    if (url === undefined || !/^https?:$/.test(url.protocol) || url.origin !== text) {
      throw new Error(
        `DOCKET_ORIGINS must list addresses such as https://docket.example, not "${text}".`,
      );
    }
    if (origins.has(url.host)) {
      throw new Error(`DOCKET_ORIGINS lists the host ${url.host} twice.`);
    }
    origins.set(url.host, url);
  }
  return {
    database: join(data, 'docket.db'),
    files: join(data, 'files'),
    ideaFiles: join(data, 'idea-files'),
    host,
    port,
    origins,
    login: readSwitch(env, 'DOCKET_LOGIN'),
    github: readGitHub(env),
    days: readDays(env),
    backup: readBackup(env, data),
    updateCheck: readSwitch(env, 'DOCKET_UPDATE_CHECK'),
    updateFolder: readUpdateFolder(env),
  };
}
