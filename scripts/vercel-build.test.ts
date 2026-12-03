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

// Made-up shapes, not credentials. The same four names as TWILIO_ENV in
// src/lib/providers/twilio.ts (pinned by twilioVerify.test.ts; scripts may
// not import from providers, per the lint rule).
const TWILIO = {
  TWILIO_ACCOUNT_SID: 'AC00000000000000000000000000000000',
  TWILIO_AUTH_TOKEN: 'not-a-real-token',
  TWILIO_VERIFY_SERVICE_SID: 'VA00000000000000000000000000000000',
  TWILIO_MESSAGING_SERVICE_SID: 'MG00000000000000000000000000000000',
}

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
  it('a production build missing a Twilio variable fails before the schema push, so it is never promoted', () => {
    const rest: Record<string, string> = { ...TWILIO }
    delete rest.TWILIO_AUTH_TOKEN
    const out = build({ VERCEL_ENV: 'production', ...rest })
    expect(out.status).not.toBe(0)
    expect(out.stderr).toContain('TWILIO_AUTH_TOKEN')
    expect(out.calls).not.toContain('prisma db push --accept-data-loss')
    expect(out.calls).not.toContain('next build')
  })

  it.each(Object.keys(TWILIO))('refuses a production build without %s', (name) => {
    const out = build({ VERCEL_ENV: 'production', ...TWILIO, [name]: '' })
    expect(out.status).not.toBe(0)
    expect(out.stderr).toContain(name)
  })

  it('names every missing variable, and treats a blank one as missing', () => {
    const out = build({ VERCEL_ENV: 'production', ...TWILIO, TWILIO_VERIFY_SERVICE_SID: ' ', TWILIO_ACCOUNT_SID: '' })
    expect(out.status).not.toBe(0)
    expect(out.stderr).toMatch(/TWILIO_ACCOUNT_SID, TWILIO_VERIFY_SERVICE_SID/)
  })

  it('a production build with all four pushes the schema and builds', () => {
    const out = build({ VERCEL_ENV: 'production', ...TWILIO })
    expect(out.status).toBe(0)
    expect(out.calls).toEqual(['prisma generate', 'prisma db push --accept-data-loss', 'next build'])
  })

  it('a preview build is not checked and never pushes the schema', () => {
    const out = build({ VERCEL_ENV: 'preview' })
    expect(out.status).toBe(0)
    expect(out.calls).toEqual(['prisma generate', 'next build'])
  })
})
