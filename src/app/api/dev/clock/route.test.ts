import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { POST } from './route'
import { now, resetNow } from '@/lib/clock'

const post = (body: unknown) =>
  POST(
    new Request('http://localhost:3000/api/dev/clock', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  )

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'development')
  vi.stubEnv('DEV_AUTH', '1')
  vi.stubEnv('DEV_NOW', '')
  resetNow()
})

afterEach(() => {
  resetNow()
  vi.unstubAllEnvs()
})

describe('POST /api/dev/clock', () => {
  it('sets the clock and returns the instant', async () => {
    const res = await post({ now: '2026-12-01T17:05:00-05:00' })

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({ now: '2026-12-01T22:05:00.000Z' })
    expect(now().toISOString()).toBe('2026-12-01T22:05:00.000Z')
  })

  it('resets to the real time', async () => {
    await post({ now: '2026-12-01T17:05:00-05:00' })

    const before = Date.now()
    const res = await post({ reset: true })

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(Date.parse(body.now)).toBeGreaterThanOrEqual(before)
    expect(now().getTime()).toBeGreaterThanOrEqual(before)
  })

  it.each([
    ['an unparseable instant', { now: 'next tuesday' }],
    ['an instant without a zone (host-dependent)', { now: '2026-12-01T17:05:00' }],
    ['a date with no time', { now: '2026-12-01' }],
    ['a non-string', { now: 1764626700000 }],
    ['reset that is not true', { reset: false }],
    ['an empty body', {}],
    ['invalid JSON', '{now:'],
  ])('answers 400 for %s and leaves the clock alone', async (_label, body) => {
    await post({ now: '2026-12-01T17:05:00-05:00' })

    const res = await post(body)

    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toEqual({ error: 'invalid_now' })
    expect(now().toISOString()).toBe('2026-12-01T22:05:00.000Z')
  })

  it('is 404 in production even with DEV_AUTH=1, and does not move the clock', async () => {
    vi.stubEnv('NODE_ENV', 'production')

    const res = await post({ now: '2026-12-01T17:05:00-05:00' })

    expect(res.status).toBe(404)
    vi.stubEnv('NODE_ENV', 'development')
    expect(now().toISOString()).not.toBe('2026-12-01T22:05:00.000Z')
  })

  it('is 404 in development without DEV_AUTH=1', async () => {
    vi.stubEnv('DEV_AUTH', '')

    expect((await post({ now: '2026-12-01T17:05:00-05:00' })).status).toBe(404)
  })
})
