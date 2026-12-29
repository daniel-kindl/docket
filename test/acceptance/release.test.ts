// The check before a release: the version is new, and the change log has its notes.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '../..');

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'docket-release-'));
});

afterEach(() => {
  rmSync(folder, { recursive: true });
});

const CHANGES = `# Changes

## 0.10.0

The harbor has a light.

- **Tides:** each day

### Ships

One more.

## 0.9.0

The first one.
`;

function prepare(version: string, changes = CHANGES): void {
  writeFileSync(join(folder, 'package.json'), JSON.stringify({ version }));
  writeFileSync(join(folder, 'CHANGELOG.md'), changes);
}

function run(...args: string[]): { status: number | null; stdout: string; stderr: string } {
  return spawnSync(process.execPath, [join(ROOT, 'scripts/release.ts'), ...args], {
    cwd: folder,
    encoding: 'utf8',
  });
}

function runWithTags(...tags: string[]): ReturnType<typeof run> {
  const file = join(folder, 'tags');
  writeFileSync(file, tags.map((tag) => `${tag}\n`).join(''));
  return run('--tags', file);
}

it('accepts the version and the notes of this repository', () => {
  for (const name of ['package.json', 'CHANGELOG.md']) {
    cpSync(join(ROOT, name), join(folder, name));
  }
  expect(run()).toMatchObject({ status: 0, stderr: '' });
});

it('prints the version, and writes only its own notes', () => {
  prepare('0.10.0');
  const notes = join(folder, 'notes.md');
  expect(run('--notes', notes)).toMatchObject({ status: 0, stdout: '0.10.0\n', stderr: '' });
  expect(readFileSync(notes, 'utf8')).toBe(
    'The harbor has a light.\n\n- **Tides:** each day\n\n### Ships\n\nOne more.\n',
  );
});

it('accepts a version that is higher than each released one', () => {
  prepare('0.10.0');
  expect(runWithTags('v0.9.0', 'v0.9.12', 'vessel')).toMatchObject({ status: 0, stderr: '' });
  expect(runWithTags()).toMatchObject({ status: 0, stderr: '' });
});

it.each([
  ['the same version', 'v0.10.0'],
  ['a higher patch', 'v0.10.1'],
  ['a higher minor', 'v0.11.0'],
  ['a higher major', 'v1.0.0'],
])('refuses a release after %s', (_, tag) => {
  prepare('0.10.0');
  const { status, stdout, stderr } = runWithTags('v0.9.0', tag);
  expect({ status, stdout }).toEqual({ status: 1, stdout: '' });
  expect(stderr).toContain(tag);
});

it.each(['0.10', '0.10.0-beta.1', '00.10.0', 'v0.10.0', ''])(
  'refuses %j, which is no version of a release',
  (version) => {
    prepare(version, `# Changes\n\n## ${version}\n\nText\n`);
    const { status, stderr } = run();
    expect(status).toBe(1);
    expect(stderr).toContain('MAJOR.MINOR.PATCH');
  },
);

it.each([
  ['no notes', '# Changes\n\n## 0.9.0\n\nThe first one.\n'],
  ['empty notes', '# Changes\n\n## 0.10.0\n\n## 0.9.0\n\nThe first one.\n'],
  ['notes of a similar version', '# Changes\n\n## 0.10.01\n\nText\n\n## 0x10.0\n\nText\n'],
])('refuses a version with %s', (_, changes) => {
  prepare('0.10.0', changes);
  const { status, stderr } = run();
  expect(status).toBe(1);
  expect(stderr).toContain('CHANGELOG.md');
});
