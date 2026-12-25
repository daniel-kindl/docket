// Builds the image and tests it. This needs podman or docker.
import { spawnSync } from 'node:child_process';

const IMAGE = 'localhost/docket-test';

const cli = ['podman', 'docker'].find(
  (name) => spawnSync(name, ['version'], { stdio: 'ignore' }).status === 0,
);
if (cli === undefined) {
  throw new Error('This needs podman or docker.');
}
const env = { ...process.env, DOCKET_TEST_IMAGE: IMAGE, DOCKET_TEST_CONTAINER_CLI: cli };
for (const [program, args] of [
  [cli, ['build', '--tag', IMAGE, '.']],
  ['npm', ['run', 'container:test']],
] as const) {
  const { status } = spawnSync(program, args, { env, stdio: 'inherit' });
  if (status !== 0) {
    process.exit(1);
  }
}
