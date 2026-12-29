// Checks the version of package.json before its release, and prints it.
// With `--tags <file>`, it must be higher than each release tag in the file, one on each line.
// With `--notes <file>`, its part of CHANGELOG.md is written there.
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function parse(version: string): number[] | undefined {
  return VERSION.exec(version)?.slice(1).map(Number);
}

/** Whether the first version is higher. Both have three numbers. */
function isHigher(first: number[], second: number[]): boolean {
  const index = first.findIndex((number, place) => number !== second[place]);
  return index >= 0 && (first[index] ?? 0) > (second[index] ?? 0);
}

/** The text between the heading of this version and the next one. */
function readNotes(version: string): string {
  const [, ...parts] = `\n${readFileSync('CHANGELOG.md', 'utf8')}`.split('\n## ');
  const part = parts.find((text) => text.split('\n', 1)[0]?.trim() === version) ?? '';
  return part.split('\n').slice(1).join('\n').trim();
}

const { tags: tagFile, notes: notesFile } = parseArgs({
  options: { tags: { type: 'string' }, notes: { type: 'string' } },
}).values;
const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
const problems: string[] = [];

const numbers = parse(version);
if (numbers === undefined) {
  problems.push(`package.json: "${version}" is not MAJOR.MINOR.PATCH`);
} else if (tagFile !== undefined) {
  for (const tag of readFileSync(tagFile, 'utf8').split('\n')) {
    const released = tag.startsWith('v') ? parse(tag.slice(1)) : undefined;
    if (released !== undefined && !isHigher(numbers, released)) {
      problems.push(`package.json: ${version} is not higher than the release ${tag}`);
    }
  }
}
const notes = readNotes(version);
if (notes === '') {
  problems.push(`CHANGELOG.md: the version ${version} has no notes`);
}

if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exitCode = 1;
} else {
  if (notesFile !== undefined) {
    writeFileSync(notesFile, `${notes}\n`);
  }
  process.stdout.write(`${version}\n`);
}
