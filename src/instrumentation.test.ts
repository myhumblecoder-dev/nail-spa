import { describe, it, expect, vi, afterEach } from 'vitest'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

const TWILIO = {
  TWILIO_ACCOUNT_SID: 'AC00000000000000000000000000000000',
  TWILIO_AUTH_TOKEN: 'not-a-real-token',
  TWILIO_VERIFY_SERVICE_SID: 'VA00000000000000000000000000000000',
  TWILIO_MESSAGING_SERVICE_SID: 'MG00000000000000000000000000000000',
}

function stub(env: Record<string, string>) {
  vi.stubEnv('NEXT_RUNTIME', 'nodejs')
  vi.stubEnv('PUSH_PROVIDER', '')
  vi.stubEnv('LLM_PROVIDER', '')
  for (const k of Object.keys(TWILIO)) vi.stubEnv(k, '')
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v)
  vi.resetModules()
}

describe('register (server start)', () => {
  it('refuses to start a production server without the Twilio variables', async () => {
    stub({ NODE_ENV: 'production', SMS_PROVIDER: '' })
    const { register } = await import('./instrumentation')
    await expect(register()).rejects.toThrow(/needs TWILIO_ACCOUNT_SID/)
  })

  it('starts a production server that has them', async () => {
    stub({ NODE_ENV: 'production', SMS_PROVIDER: '', ...TWILIO })
    const { register } = await import('./instrumentation')
    await expect(register()).resolves.toBeUndefined()
  })

  it('starts a dev server on the fakes with no Twilio variables', async () => {
    stub({ NODE_ENV: 'development', SMS_PROVIDER: '' })
    const { register } = await import('./instrumentation')
    await expect(register()).resolves.toBeUndefined()
  })
})
