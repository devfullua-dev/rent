import { defineConfig } from '@playwright/test'
import { WEB_URL } from './e2e/settings.ts'

/** Run against a freshly seeded compose stack with infra/compose.e2e.yaml. */
export default defineConfig({
  testDir: 'e2e',
  // One scenario that changes the data step by step: no parallel runs and no retries.
  workers: 1,
  retries: 0,
  timeout: 600_000,
  expect: { timeout: 15_000 },
  reporter: 'list',
  use: {
    baseURL: WEB_URL,
    browserName: 'chromium',
    javaScriptEnabled: false,
    locale: 'uk-UA',
    trace: 'retain-on-failure',
  },
})
