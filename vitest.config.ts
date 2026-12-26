import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/acceptance/**/*.test.ts'],
    testTimeout: 20_000,
    hookTimeout: 20_000,
    // The default of 1 second is too short on a busy machine of CI. A wait ends as soon as it can.
    expect: { poll: { timeout: 5_000 } },
  },
});
