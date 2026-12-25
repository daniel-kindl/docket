import { defineConfig } from 'vitest/config';

// The container image, which scripts/container.ts builds first. The two acceptance files run
// against the image too. One server at a time, because each start of a container is slow.
export default defineConfig({
  test: {
    include: [
      'test/container/**/*.test.ts',
      'test/acceptance/flow.test.ts',
      'test/acceptance/backup.test.ts',
      'test/acceptance/crash.test.ts',
    ],
    maxWorkers: 2,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
