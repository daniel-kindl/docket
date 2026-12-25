import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'test/browser',
  forbidOnly: process.env['CI'] !== undefined,
  fullyParallel: true,
  workers: 3,
  reporter: 'list',
  use: { trace: 'retain-on-failure' },
});
