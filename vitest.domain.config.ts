import { defineConfig } from 'vitest/config'

/** What mutation testing runs: the domain and nothing that needs a container. */
export default defineConfig({
  test: {
    include: ['packages/domain/src/**/*.test.ts'],
    testTimeout: 30_000,
  },
})
