import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // The target machine has 4 cores; more processes only compete with the containers.
    maxWorkers: 4,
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
          include: ['{apps,packages}/*/src/**/*.integration.test.ts', 'tests/**/*.integration.test.ts'],
          globalSetup: ['packages/db/src/testing/global-setup.ts'],
          // Container start and the seed happen once, outside of these limits.
          testTimeout: 120_000,
          hookTimeout: 120_000,
        },
      },
    ],
  },
})
