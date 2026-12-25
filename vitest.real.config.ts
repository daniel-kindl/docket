import { defineConfig } from 'vitest/config';

// Not a part of the gate, because it needs the network and a token.
export default defineConfig({
  test: { include: ['test/real/**/*.test.ts'], testTimeout: 30_000, hookTimeout: 20_000 },
});
