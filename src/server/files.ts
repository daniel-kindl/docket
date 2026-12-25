import { readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';

const TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.js': 'text/javascript; charset=utf-8',
  '.woff2': 'font/woff2',
};

export interface UiFiles {
  page: string;
  /** The files of the build, by their path. They contain no data of the owner. */
  assets: Map<string, { type: string; bytes: Uint8Array<ArrayBuffer> }>;
}

/** The page shows each time in the time zone of Docket, not in the one of the browser. */
export function readUi(folder: string, zone: string): UiFiles {
  const assets: UiFiles['assets'] = new Map();
  for (const name of readdirSync(join(folder, 'assets'))) {
    const type = TYPES[extname(name)];
    if (type === undefined) {
      throw new Error(`The UI has a file of an unknown type: ${name}`);
    }
    const bytes = new Uint8Array(readFileSync(join(folder, 'assets', name)));
    assets.set(`/assets/${name}`, { type, bytes });
  }
  const page = readFileSync(join(folder, 'index.html'), 'utf8').replace(
    '<html',
    `<html data-time-zone="${zone}"`,
  );
  return { page, assets };
}
