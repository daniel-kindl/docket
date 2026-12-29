import { readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';

const PAGE = 'index.html';
/** The build writes it. */
const LICENSES = 'licenses.txt';
const TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.js': 'text/javascript; charset=utf-8',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
};

type UiFolder = Map<string, { type: string; bytes: Uint8Array<ArrayBuffer> }>;

export interface UiFiles {
  page: string;
  /** The files of the build, by their path. They contain no data of the owner. */
  assets: UiFolder;
  /** Those with a fixed name: the worker, the manifest and its icons. */
  fixed: UiFolder;
  /** The licenses of the packages in the UI. */
  licenses: string;
}

function readFolder(folder: string, path: string): UiFolder {
  const files: UiFolder = new Map();
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const { name } = entry;
    if (entry.isDirectory() || name === PAGE || name === LICENSES) {
      continue;
    }
    const type = TYPES[extname(name)];
    if (type === undefined) {
      throw new Error(`The UI has a file of an unknown type: ${name}`);
    }
    files.set(path + name, { type, bytes: new Uint8Array(readFileSync(join(folder, name))) });
  }
  return files;
}

/** The page shows each time in the time zone of Docket, not in the one of the browser. */
export function readUi(folder: string, zone: string): UiFiles {
  const page = readFileSync(join(folder, PAGE), 'utf8').replace(
    '<html',
    `<html data-time-zone="${zone}"`,
  );
  return {
    page,
    assets: readFolder(join(folder, 'assets'), '/assets/'),
    fixed: readFolder(folder, '/'),
    licenses: readFileSync(join(folder, LICENSES), 'utf8'),
  };
}
