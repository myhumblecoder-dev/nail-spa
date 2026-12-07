import { configDefaults, defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./vitest.setup.ts'],
    // The agent guard's tests live beside it in .claude/hooks; named
    // explicitly so a dot-directory never silently drops out of the run.
    include: [...configDefaults.include, '.claude/hooks/*.test.ts'],
    exclude: [
      ...configDefaults.exclude,
      // Agent worktrees are whole copies of the repo; running their tests here
      // would run every test once per open agent.
      '.claude/worktrees/**',
      // These need a live Postgres: `pnpm test:db` (vitest.db.config.ts).
      '**/*.db.test.ts',
    ],
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
});
