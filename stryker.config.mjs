export default {
  testRunner: 'vitest',
  plugins: ['@stryker-mutator/vitest-runner'],
  mutate: ['packages/domain/src/**/*.ts', '!packages/domain/src/**/*.test.ts'],
  // A loaded machine must not turn real results into timeouts, which are not scored.
  concurrency: 4,
  timeoutMS: 30000,
  reporters: ['clear-text', 'progress', 'json'],
  jsonReporter: { fileName: 'reports/mutation/mutation.json' },
  // The score is computed by scripts/mutation-score.ts, which leaves timeouts out.
  thresholds: { high: 90, low: 85, break: null },
}
