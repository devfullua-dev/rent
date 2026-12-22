import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['{apps,packages}/*/src/**/*.test.ts', 'scripts/**/*.test.ts'],
    testTimeout: 30_000,
    coverage: {
      include: ['packages/domain/src/**/*.ts'],
      thresholds: { lines: 90 },
    },
  },
})
