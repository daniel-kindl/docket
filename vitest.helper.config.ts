import { defineConfig } from 'vitest/config';

// Runs inside the server of scripts/helper.ts, which cannot write to the repository.
export default defineConfig({
  cacheDir: '/tmp/vite',
  test: {
    include: ['test/helper/**/*.test.ts'],
    maxConcurrency: 4,
    maxWorkers: 1,
    // An image that gives no sign ends only after 2 minutes.
    testTimeout: 240_000,
    hookTimeout: 120_000,
  },
});
