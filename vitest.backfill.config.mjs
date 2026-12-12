// RETAIN.4 — separate vitest config for the member record backfill, which reads and writes
// the LIVE database. Not part of `npm test` / CI: the main config only collects
// *.test.js / *.spec.js under src/, shared/, tests/ and mobile/lib/, and this runner is
// scripts/backfill-member-days.run.js. Invoke via: npm run backfill:member-days (see the
// runner's header for its environment).
import { defineConfig } from 'vitest/config'
import path from 'node:path'

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
      '@shared': path.resolve(import.meta.dirname, './shared'),
    },
  },
  test: {
    environment: 'node',
    include: ['scripts/backfill-member-days.run.js'],
    setupFiles: ['evals/setup-env.js'],
    // One studio, one run; a rebuild of months reads and writes for minutes.
    fileParallelism: false,
    testTimeout: 30 * 60_000,
    hookTimeout: 30_000,
  },
})
