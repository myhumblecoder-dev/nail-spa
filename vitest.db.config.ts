import { configDefaults, defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

/**
 * `pnpm test:db`: tests that talk to a real Postgres (the local Docker one, or
 * the service container in CI's `db` job, ADR 0106). Kept out of the default
 * run, which has no database; everything there mocks prisma.
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['**/*.db.test.ts'],
    exclude: [...configDefaults.exclude, '.claude/worktrees/**'],
    // One database with shared state: files must not race each other.
    fileParallelism: false,
    // ...and runs must not race each other on one database either.
    globalSetup: ['./vitest.db.setup.ts'],
    // Real Postgres round trips, and races that open a connection per racer:
    // vitest's 5 s default has been hit on a loaded machine (issue #105). A
    // deadlock or a lost wake-up still fails, just later.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
});
