// The licenses of the packages that Docket runs with, for the page About (SPEC.md, R-081).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '../..');
/** npm keeps what it installed in this file. */
const INSTALLED = 'node_modules/.package-lock.json';

interface Installed {
  packages: Record<string, { version: string; license?: string; dev?: boolean }>;
}

function textsOf(path: string): string[] {
  const folder = join(ROOT, path);
  return (existsSync(folder) ? readdirSync(folder) : [])
    .filter((name) => /^(?:licen[cs]e|copying|notice)/i.test(name))
    .map((name) => readFileSync(join(folder, name), 'utf8').trim());
}

/** The name, the version and the license of each package, with the texts that it brings. */
export function readLicenses(): string {
  const { packages } = JSON.parse(readFileSync(join(ROOT, INSTALLED), 'utf8')) as Installed;
  return Object.entries(packages)
    .filter(([, { dev }]) => dev !== true)
    .map(([path, { version, license = 'No license named' }]) => {
      const name = path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length);
      return [`${name} ${version}: ${license}`, ...textsOf(path)].join('\n\n');
    })
    .join(`\n\n${'-'.repeat(80)}\n\n`);
}
