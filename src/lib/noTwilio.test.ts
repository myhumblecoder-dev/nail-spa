import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

// There are no texts and no phone codes (ADR 0110): every notice is a push
// plus an in-app record. These checks keep Twilio from coming back; the
// lint rule that kept it behind the provider seam went with it.

const ROOT = join(__dirname, '..', '..')
const SELF = relative(ROOT, __filename)

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (name === 'node_modules' || name.startsWith('.')) return []
    if (statSync(path).isDirectory()) return sourceFiles(path)
    return /\.(ts|tsx|mjs|js|cjs)$/.test(name) ? [path] : []
  })
}

const files = ['src', 'scripts', 'prisma']
  .flatMap((dir) => sourceFiles(join(ROOT, dir)))
  .concat([join(ROOT, 'eslint.config.mjs')])
  .filter((f) => relative(ROOT, f) !== SELF)

const offenders = (pattern: RegExp) => files.filter((f) => pattern.test(readFileSync(f, 'utf8'))).map((f) => relative(ROOT, f))

// Built from parts so this file never matches itself.
const TWILIO = ['twi', 'lio'].join('')

describe('there is no Twilio (ADR 0110)', () => {
  it('no module imports Twilio or reads a Twilio or SMS variable', () => {
    expect(offenders(new RegExp(`(from|import\\(|require\\()\\s*['"]${TWILIO}(/[^'"]*)?['"]`))).toEqual([])
    // Tests may still pass a leftover SMS_PROVIDER to prove it is ignored.
    const read = new RegExp(`(env\\.|env\\[\\s*|['"])(${TWILIO.toUpperCase()}_|SMS_PROVIDER)`)
    expect(offenders(read).filter((f) => !/\.test\.tsx?$/.test(f))).toEqual([])
  })

  it('Twilio is not a dependency', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as Record<string, Record<string, string>>
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })
    expect(deps.filter((d) => d.toLowerCase().includes(TWILIO))).toEqual([])
  })

  it('the Twilio providers and the text and code fakes are gone', () => {
    for (const path of [
      'src/lib/providers/twilio.ts',
      'src/lib/providers/twilioSms.ts',
      'src/lib/providers/twilioVerify.ts',
      'src/lib/providers/fake/sms.ts',
      'src/lib/providers/fake/verify.ts',
    ]) {
      expect(existsSync(join(ROOT, path)), path).toBe(false)
    }
  })

  it('.env.example asks for no Twilio variable and no SMS provider', () => {
    const env = readFileSync(join(ROOT, '.env.example'), 'utf8')
    expect(env).not.toMatch(new RegExp(`${TWILIO.toUpperCase()}_`))
    expect(env).not.toContain('SMS_PROVIDER')
  })
})
