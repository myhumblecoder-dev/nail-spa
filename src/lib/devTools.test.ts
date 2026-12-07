import { describe, it, expect, vi, afterEach } from 'vitest'
import { devToolsEnabled, devOnly } from './devTools'

afterEach(() => vi.unstubAllEnvs())

describe('devToolsEnabled', () => {
  it('is on in development with DEV_AUTH=1', () => {
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('DEV_AUTH', '1')
    expect(devToolsEnabled()).toBe(true)
  })

  it('is off in production even with DEV_AUTH=1', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('DEV_AUTH', '1')
    expect(devToolsEnabled()).toBe(false)
  })

  it.each([undefined, '', '0', 'true', 'yes'])('is off when DEV_AUTH is %j', (value) => {
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('DEV_AUTH', value as string)
    expect(devToolsEnabled()).toBe(false)
  })
})

describe('devOnly', () => {
  const handler = vi.fn(async () => Response.json({ ok: true }))
  const request = () => new Request('http://localhost/api/dev/x', { method: 'POST' })

  afterEach(() => handler.mockClear())

  it('runs the handler when dev tools are on', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('DEV_AUTH', '1')

    const res = await devOnly(handler)(request())

    expect(res.status).toBe(200)
    expect(handler).toHaveBeenCalledOnce()
  })

  it('answers 404 without calling the handler in production', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('DEV_AUTH', '1')

    const res = await devOnly(handler)(request())

    expect(res.status).toBe(404)
    expect(handler).not.toHaveBeenCalled()
  })

  it('checks the guard per request, not when the route module loads', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('DEV_AUTH', '1')
    const wrapped = devOnly(handler)
    vi.stubEnv('DEV_AUTH', '0')

    expect((await wrapped(request())).status).toBe(404)
  })
})
