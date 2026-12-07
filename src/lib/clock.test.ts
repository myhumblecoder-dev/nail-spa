import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { now, setNow, resetNow, parseInstant } from './clock'

const DEV_INSTANT = '2026-12-01T22:05:00.000Z'

function devTools(on: boolean) {
  vi.stubEnv('NODE_ENV', on ? 'development' : 'production')
  vi.stubEnv('DEV_AUTH', '1')
}

beforeEach(() => {
  vi.stubEnv('DEV_NOW', '')
  resetNow()
})

afterEach(() => {
  resetNow()
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

describe('now', () => {
  it('is the real time by default', () => {
    devTools(true)
    vi.useFakeTimers({ now: new Date('2030-01-01T00:00:00Z') })
    expect(now().toISOString()).toBe('2030-01-01T00:00:00.000Z')
  })

  it('returns a fresh Date each call, so a caller mutating it cannot move the clock', () => {
    devTools(true)
    setNow(new Date(DEV_INSTANT))
    now().setFullYear(1999)
    expect(now().toISOString()).toBe(DEV_INSTANT)
  })
})

describe('DEV_NOW', () => {
  it('fixes the clock when dev tools are on', () => {
    devTools(true)
    vi.stubEnv('DEV_NOW', '2026-12-01T17:05:00-05:00')
    expect(now().toISOString()).toBe(DEV_INSTANT)
  })

  it('is ignored in production', () => {
    devTools(false)
    vi.stubEnv('DEV_NOW', '2026-12-01T17:05:00-05:00')
    vi.useFakeTimers({ now: new Date('2030-01-01T00:00:00Z') })
    expect(now().toISOString()).toBe('2030-01-01T00:00:00.000Z')
  })

  it('fails loudly on an instant without a zone, which would depend on the host zone', () => {
    devTools(true)
    vi.stubEnv('DEV_NOW', '2026-12-01T17:05:00')
    expect(() => now()).toThrow(/DEV_NOW is not a valid instant/)
  })

  it('accepts Z as the zone', () => {
    devTools(true)
    vi.stubEnv('DEV_NOW', '2026-12-01T22:05:00Z')
    expect(now().toISOString()).toBe(DEV_INSTANT)
  })

  it('fails loudly when unparseable, rather than silently using the real time', () => {
    devTools(true)
    vi.stubEnv('DEV_NOW', 'tomorrow')
    expect(() => now()).toThrow(/DEV_NOW/)
  })
})

describe('runtime override', () => {
  it('holds until reset, then falls back to DEV_NOW', () => {
    devTools(true)
    vi.stubEnv('DEV_NOW', '2026-06-01T12:00:00Z')

    setNow(new Date(DEV_INSTANT))
    expect(now().toISOString()).toBe(DEV_INSTANT)
    expect(now().toISOString()).toBe(DEV_INSTANT)

    resetNow()
    expect(now().toISOString()).toBe('2026-06-01T12:00:00.000Z')
  })

  it('is ignored in production even if something set it', () => {
    devTools(true)
    setNow(new Date(DEV_INSTANT))
    devTools(false)
    vi.useFakeTimers({ now: new Date('2030-01-01T00:00:00Z') })
    expect(now().toISOString()).toBe('2030-01-01T00:00:00.000Z')
  })

  it('lives on globalThis, so a re-imported module (hot reload) sees the same override', async () => {
    devTools(true)
    setNow(new Date(DEV_INSTANT))
    vi.resetModules()
    const fresh = await import('./clock')
    expect(fresh.now().toISOString()).toBe(DEV_INSTANT)
  })

  it('refuses an invalid Date', () => {
    devTools(true)
    expect(() => setNow(new Date('nope'))).toThrow()
  })
})

describe('parseInstant', () => {
  it.each([
    ['2026-12-01T17:05:00-05:00', '2026-12-01T22:05:00.000Z'],
    ['2026-12-01T22:05Z', '2026-12-01T22:05:00.000Z'],
    ['2026-12-01T22:05:00.250+00:00', '2026-12-01T22:05:00.250Z'],
  ])('parses %s', (input, iso) => {
    expect(parseInstant(input)?.toISOString()).toBe(iso)
  })

  it.each(['2026-12-01T17:05:00', '2026-12-01', 'tomorrow', '2026-13-45T99:99Z', ''])(
    'rejects %j',
    (input) => {
      expect(parseInstant(input)).toBeNull()
    }
  )
})
