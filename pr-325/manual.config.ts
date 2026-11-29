import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir: '.',
  testMatch: ['manual.spec.ts'],
  workers: 1,
  use: { baseURL: 'http://localhost:3000', ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
});
