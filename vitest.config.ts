import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    coverage: {
      include: ['packages/domain/src/**/*.ts'],
      thresholds: { lines: 90 },
    },
    projects: [
      {
        test: {
          name: 'unit',
          include: ['{apps,packages}/*/src/**/*.test.ts', 'scripts/**/*.test.ts'],
          exclude: ['**/*.integration.test.ts'],
          testTimeout: 30_000,
        },
      },
      {
        test: {
          name: 'integration',
          include: ['{apps,packages}/*/src/**/*.integration.test.ts'],
          globalSetup: ['packages/db/src/testing/global-setup.ts'],
          // Container start and the seed happen once, outside of these limits.
          testTimeout: 120_000,
          hookTimeout: 120_000,
        },
      },
    ],
  },
})
