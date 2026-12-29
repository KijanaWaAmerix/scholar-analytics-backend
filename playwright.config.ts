import { defineConfig } from '@playwright/test';

// End-to-end smoke tests run against the production build (pnpm build, then pnpm start).
export default defineConfig({
  testDir: './e2e',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000',
    // Optional: point at a browser you already have (PW_CHROMIUM_PATH) instead of `playwright install`.
    launchOptions: process.env.PW_CHROMIUM_PATH
      ? { executablePath: process.env.PW_CHROMIUM_PATH }
      : {},
  },
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: 'pnpm start',
        url: 'http://localhost:3000/api/health',
        reuseExistingServer: true,
        timeout: 60_000,
      },
});
