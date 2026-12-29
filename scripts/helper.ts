// Tests docket-helper with real containers. This needs podman or docker, dist/docket-helper, and the
// image of scripts/container.ts.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const IMAGE = process.env['DOCKET_TEST_IMAGE'] ?? 'localhost/docket-test';
const SERVER = 'localhost/docket-helper-server';

const cli = ['podman', 'docker'].find(
  (name) => spawnSync(name, ['version'], { stdio: 'ignore' }).status === 0,
);
if (cli === undefined) {
  throw new Error('This needs podman or docker.');
}

function run(args: string[]): void {
  const { status } = spawnSync(cli ?? '', args, { stdio: 'inherit' });
  if (status !== 0) {
    throw new Error(`${args.slice(0, 2).join(' ')} failed.`);
  }
}

const root = process.cwd();
const folder = mkdtempSync(join(tmpdir(), 'docket-helper-'));
const image = join(folder, 'image.tar');
try {
  run(['build', '--tag', SERVER, 'test/helper']);
  run(['save', '--output', image, IMAGE]);
  run([
    'run',
    '--rm',
    '--init',
    '--privileged',
    '--security-opt=label=disable',
    `--volume=${root}:${root}:ro`,
    `--volume=${image}:/image.tar:ro`,
    `--workdir=${root}`,
    // A disk that is easy to fill.
    '--tmpfs=/small:size=200m,mode=1777',
    `--env=DOCKET_TEST_IMAGE=${IMAGE}`,
    SERVER,
    'npx',
    'vitest',
    'run',
    '--configLoader=native',
    '--config',
    'vitest.helper.config.ts',
    ...process.argv.slice(2),
  ]);
} finally {
  rmSync(folder, { recursive: true });
}
