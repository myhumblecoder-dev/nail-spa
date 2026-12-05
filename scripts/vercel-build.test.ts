// @vitest-environment node
/**
 * `pnpm vercel-build` as a process, with `prisma` and `next` replaced by stubs
 * that only record how they were called: nothing touches a database or builds.
 */
import { describe, it, expect } from 'vitest'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const script = join(root, 'scripts', 'vercel-build.mjs')

// Made-up shapes, not credentials. The same four names push.ts reads
// (readConfig); scripts may not import from src/lib, per the lint rule.
const APNS = {
  APNS_KEY_ID: 'ABC123DEFG',
  APNS_TEAM_ID: 'TEAM123456',
  APNS_PRIVATE_KEY: 'not-a-real-key',
  APNS_BUNDLE_ID: 'dev.myhumblecoder.nailspa',
}

// One of the two owner variables is enough (ownerBootstrap.ts).
const OWNER = { OWNER_EMAIL: 'owner@example.com' }

const READY = { ...APNS, ...OWNER }

function build(env: Record<string, string>) {
  const bin = mkdtempSync(join(tmpdir(), 'vercel-build-'))
  const log = join(bin, 'calls.log')
  symlinkSync(process.execPath, join(bin, 'node'))
  for (const tool of ['prisma', 'next']) {
    writeFileSync(join(bin, tool), `#!/bin/sh\necho "${tool} $*" >> "${log}"\n`)
    chmodSync(join(bin, tool), 0o755)
  }
  const out = spawnSync(process.execPath, [script], {
    cwd: root,
    env: { NODE_ENV: 'production', PATH: `${bin}:/usr/bin:/bin`, ...env },
    encoding: 'utf8',
  })
  const calls = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []
  return { ...out, calls }
}

describe('vercel-build', () => {
  it('a production build with the APNs variables and an owner pushes the schema and builds, with no Twilio variable (ADR 0110)', () => {
    const out = build({ VERCEL_ENV: 'production', ...READY })
    expect(out.status).toBe(0)
    expect(out.calls).toEqual(['prisma generate', 'prisma db push --accept-data-loss', 'next build'])
    expect(`${out.stdout}${out.stderr}`).not.toMatch(/TWILIO/)
  })

  it('a production build with neither OWNER_EMAIL nor OWNER_APPLE_SUB fails before the schema push, so it is never promoted', () => {
    // Nobody could ever become the owner: the bootstrap matches nothing.
    const out = build({ VERCEL_ENV: 'production', ...APNS, OWNER_EMAIL: ' ', OWNER_APPLE_SUB: '' })
    expect(out.status).not.toBe(0)
    expect(out.stderr).toMatch(/OWNER_EMAIL or OWNER_APPLE_SUB/)
    expect(out.calls).toEqual(['prisma generate'])
  })

  it('either owner variable alone is enough', () => {
    expect(build({ VERCEL_ENV: 'production', ...APNS, OWNER_EMAIL: 'owner@example.com' }).status).toBe(0)
    expect(build({ VERCEL_ENV: 'production', ...APNS, OWNER_APPLE_SUB: '001.owner' }).status).toBe(0)
  })

  it.each(Object.keys(APNS))('refuses a production build without %s, before the schema push', (name) => {
    const out = build({ VERCEL_ENV: 'production', ...READY, [name]: '' })
    expect(out.status).not.toBe(0)
    expect(out.stderr).toContain(name)
    expect(out.calls).toEqual(['prisma generate'])
  })

  it('names everything missing at once, and treats a blank value as missing', () => {
    const out = build({ VERCEL_ENV: 'production', ...APNS, APNS_KEY_ID: ' ', APNS_BUNDLE_ID: '' })
    expect(out.status).not.toBe(0)
    expect(out.stderr).toMatch(/APNS_KEY_ID, APNS_BUNDLE_ID, OWNER_EMAIL or OWNER_APPLE_SUB/)
  })

  it('a preview build is not checked and never pushes the schema', () => {
    const out = build({ VERCEL_ENV: 'preview' })
    expect(out.status).toBe(0)
    expect(out.calls).toEqual(['prisma generate', 'next build'])
  })
})
