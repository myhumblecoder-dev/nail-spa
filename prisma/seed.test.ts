// @vitest-environment node
/**
 * The seed's refusal path, as a process. Needs no database, so it runs in the
 * default suite and CI; the happy path is prisma/seed.db.test.ts.
 */
import { describe, it, expect } from 'vitest'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

describe('db:seed', () => {
  it('refuses a remote DATABASE_URL and exits non-zero before connecting', () => {
    const out = spawnSync(join(root, 'node_modules', '.bin', 'tsx'), ['prisma/seed.ts'], {
      cwd: root,
      // An inline URL wins over .env.local, as it does for a developer.
      env: { ...process.env, DATABASE_URL: 'postgresql://u:p@ep-x.neon.tech/db' },
      encoding: 'utf8',
    })
    expect(out.status).toBe(1)
    expect(out.stderr).toContain('Refusing: db:seed only runs against localhost')
    expect(out.stdout).not.toContain('DEVINVITE')
  }, 30_000)
})
