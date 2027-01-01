// Builds the server of an earlier release from its tag, to prove that it opens a file of its own.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '../..');

function run(program: string, args: string[], folder: string): void {
  const { status, stdout, stderr } = spawnSync(program, args, { cwd: folder, encoding: 'utf8' });
  if (status !== 0) {
    throw new Error(`${program} ${args.join(' ')} failed: ${stdout}${stderr}`);
  }
}

/** Returns the main file of the server. It uses the installed packages of today. */
export function buildRelease(tag: string): string {
  const folder = mkdtempSync(join(tmpdir(), 'docket-release-'));
  process.once('exit', () => {
    rmSync(folder, { recursive: true, force: true });
  });
  const archive = join(folder, 'source.tar');
  run('git', ['archive', `--output=${archive}`, tag], ROOT);
  run('tar', ['--extract', `--file=${archive}`], folder);
  symlinkSync(join(ROOT, 'node_modules'), join(folder, 'node_modules'));
  run(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.server.json'], folder);
  // The server reads the page at its start. The tests of an earlier release ask only the API.
  mkdirSync(join(folder, 'dist/ui/assets'), { recursive: true });
  writeFileSync(join(folder, 'dist/ui/index.html'), '');
  return join(folder, 'dist/server/main.js');
}
