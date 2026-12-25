import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

export interface Config {
  database: string;
  host: string;
  port: number;
  /** The addresses under which Docket answers, by their Host value. */
  origins: Map<string, URL>;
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
  return { database: join(data, 'docket.db'), host, port, origins };
}
