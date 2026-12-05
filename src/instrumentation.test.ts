import { describe, it, expect, vi, afterEach } from 'vitest'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

function stub(env: Record<string, string>) {
  vi.stubEnv('NEXT_RUNTIME', 'nodejs')
  vi.stubEnv('PUSH_PROVIDER', '')
  vi.stubEnv('APPLE_REVOKE_PROVIDER', '')
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v)
  vi.resetModules()
}

describe('register (server start)', () => {
  it('a production server starts quietly with no Twilio variable, even with a leftover SMS_PROVIDER (ADR 0110)', async () => {
    stub({ NODE_ENV: 'production', SMS_PROVIDER: 'fake' })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { register } = await import('./instrumentation')
    await expect(register()).resolves.toBeUndefined()
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it('a production server with a fake provider refuses to start (ADR 0056)', async () => {
    stub({ NODE_ENV: 'production', PUSH_PROVIDER: 'fake' })
    const { register } = await import('./instrumentation')
    await expect(register()).rejects.toThrow('fake push provider is not allowed in production')
  })

  it('starts a dev server on the fakes', async () => {
    stub({ NODE_ENV: 'development' })
    const { register } = await import('./instrumentation')
    await expect(register()).resolves.toBeUndefined()
  })
})
