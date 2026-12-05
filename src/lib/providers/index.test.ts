import { describe, it, expect, vi, afterEach } from 'vitest'
import { selectProviders } from './index'
import { fakePush } from './fake/push'
import { appleRevoke } from './appleRevoke'
import { fakeAppleRevoke } from './fake/appleRevoke'
import { apnsPush } from './apns'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

const dev = { NODE_ENV: 'development' }
const prod = { NODE_ENV: 'production' }

describe('selectProviders', () => {
  it('defaults to every fake outside production', () => {
    const p = selectProviders(dev)
    expect(p.push).toBe(fakePush)
    expect(p.appleRevoke).toBe(fakeAppleRevoke)
  })

  it('treats an empty value as unset', () => {
    expect(selectProviders({ ...dev, PUSH_PROVIDER: '' }).push).toBe(fakePush)
  })

  it('defaults to the real providers in production', () => {
    const p = selectProviders(prod)
    expect(p.push).not.toBe(fakePush)
    expect(p.appleRevoke).toBe(appleRevoke)
  })

  it('lets one real provider be switched on locally', () => {
    const p = selectProviders({ ...dev, PUSH_PROVIDER: 'apns' })
    expect(p.push).not.toBe(fakePush)
    expect(p.appleRevoke).toBe(fakeAppleRevoke)
  })

  it('refuses PUSH_PROVIDER=fake in production', () => {
    expect(() => selectProviders({ ...prod, PUSH_PROVIDER: 'fake' })).toThrow(
      'fake push provider is not allowed in production'
    )
  })

  it('refuses an unknown provider name rather than guessing', () => {
    expect(() => selectProviders({ ...dev, PUSH_PROVIDER: 'apn' })).toThrow(/PUSH_PROVIDER/)
    expect(() => selectProviders({ ...prod, PUSH_PROVIDER: 'fcm' })).toThrow(/PUSH_PROVIDER/)
  })

  it('the real push provider is APNs (S11.1), in production and when switched on locally', () => {
    expect(selectProviders(prod).push).toBe(apnsPush)
    expect(selectProviders({ ...dev, PUSH_PROVIDER: 'apns' }).push).toBe(apnsPush)
  })

  it('the real APNs provider without its variables answers not_configured on that send, and does not throw', async () => {
    for (const name of ['APNS_KEY_ID', 'APNS_TEAM_ID', 'APNS_PRIVATE_KEY', 'APNS_BUNDLE_ID']) vi.stubEnv(name, '')
    const p = selectProviders(prod)
    await expect(
      p.push.sendPush({ token: 't', apnsEnv: 'production' }, { title: 't', body: 'b', route: '/messages' })
    ).resolves.toEqual({ ok: false, unregistered: false, error: 'not_configured' })
  })

  it('Apple token revocation is fake by default outside production, real in it (S12.1)', () => {
    expect(selectProviders(dev).appleRevoke).toBe(fakeAppleRevoke)
    expect(selectProviders(prod).appleRevoke).toBe(appleRevoke)
    expect(selectProviders({ ...dev, APPLE_REVOKE_PROVIDER: 'apple' }).appleRevoke).toBe(appleRevoke)
    expect(() => selectProviders({ ...prod, APPLE_REVOKE_PROVIDER: 'fake' })).toThrow(
      'fake Apple revoke provider is not allowed in production'
    )
    expect(() => selectProviders({ ...dev, APPLE_REVOKE_PROVIDER: 'appel' })).toThrow(/APPLE_REVOKE_PROVIDER/)
  })

  it('there is no LLM provider, and a leftover LLM_PROVIDER is ignored, even "fake" in production (ADR 0111)', () => {
    for (const env of [prod, { ...prod, LLM_PROVIDER: 'fake' }, { ...dev, LLM_PROVIDER: 'anthropic' }]) {
      expect(selectProviders(env)).not.toHaveProperty('llm')
    }
  })

  // A production that still has SMS_PROVIDER set from before must keep
  // starting: the setting is gone, not refused.
  it('there is no text or code provider, and a leftover SMS_PROVIDER is ignored, even "fake" in production (ADR 0110)', () => {
    for (const env of [
      prod,
      { ...prod, SMS_PROVIDER: 'fake' },
      { ...prod, SMS_PROVIDER: 'twilio' },
      { ...dev, SMS_PROVIDER: 'twillio' },
    ]) {
      const p = selectProviders(env)
      expect(p).not.toHaveProperty('sms')
      expect(p).not.toHaveProperty('verify')
      expect(Object.keys(p).sort()).toEqual(['appleRevoke', 'push'])
    }
  })
})

describe('providers module', () => {
  it('throws when it loads in production with PUSH_PROVIDER=fake', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('PUSH_PROVIDER', 'fake')
    vi.resetModules()

    await expect(import('./index')).rejects.toThrow('fake push provider is not allowed in production')
  })

  it('loads in production with a leftover SMS_PROVIDER=fake', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('SMS_PROVIDER', 'fake')
    vi.stubEnv('PUSH_PROVIDER', '')
    vi.stubEnv('APPLE_REVOKE_PROVIDER', '')
    vi.resetModules()

    await expect(import('./index')).resolves.toHaveProperty('getProviders')
  })

  it('getProviders() hands out the fakes in development', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('PUSH_PROVIDER', '')
    vi.resetModules()

    const { getProviders } = await import('./index')
    const { fakePush: reloadedFakePush } = await import('./fake/push')

    expect(getProviders().push).toBe(reloadedFakePush)
  })
})
