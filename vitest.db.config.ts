import { configDefaults, defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

/**
 * `pnpm test:db`: tests that talk to the local Docker Postgres. Kept out of the
 * default run (and CI), which has no database; everything there mocks prisma.
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['**/*.db.test.ts'],
    exclude: [...configDefaults.exclude, '.claude/worktrees/**'],
    // One database with shared state: files must not race each other.
    fileParallelism: false,
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
});
