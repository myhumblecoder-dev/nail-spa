// @vitest-environment node
/**
 * `pnpm db:reset` as a process. Only the failure paths: the happy path wipes
 * a real database and is what `pnpm db:reset` itself exercises.
 */
import { describe, it, expect } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const script = join(root, 'scripts', 'db-reset.mjs')

const reset = (env: Record<string, string>) => {
  // A PATH holding only node, so `prisma` cannot be found.
  const bin = mkdtempSync(join(tmpdir(), 'db-reset-'))
  symlinkSync(process.execPath, join(bin, 'node'))
  return spawnSync(process.execPath, [script], {
    cwd: root,
    env: { NODE_ENV: 'test', PATH: bin, ...env },
    encoding: 'utf8',
  })
}

describe('db-reset', () => {
  it('refuses a remote DATABASE_URL before running anything', () => {
    const out = reset({ DATABASE_URL: 'postgresql://u:p@ep-x.neon.tech/db' })
    expect(out.status).toBe(1)
    expect(out.stderr).toContain('Refusing: db:reset only runs against localhost')
  })

  it('says why when a step cannot start at all (no exit status, e.g. ENOENT)', () => {
    const out = reset({ DATABASE_URL: 'postgresql://postgres:postgres@localhost:5433/nail_spa' })
    expect(out.status).toBe(1)
    expect(out.stderr).toMatch(/ENOENT/)
  })
})
