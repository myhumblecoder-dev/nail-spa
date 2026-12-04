import { describe, it, expect, vi, afterEach } from 'vitest'
import { providerConfigWarnings, selectProviders } from './index'
import { fakeVerify } from './fake/verify'
import { fakeSms } from './fake/sms'
import { fakePush } from './fake/push'
import { fakeLlm } from './fake/llm'
import { anthropicLlm } from './anthropic'
import { twilioSms } from './twilioSms'
import { twilioVerify } from './twilioVerify'
import { appleRevoke } from './appleRevoke'
import { fakeAppleRevoke } from './fake/appleRevoke'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

const dev = { NODE_ENV: 'development' }
const prod = { NODE_ENV: 'production' }

describe('selectProviders', () => {
  it('defaults to every fake outside production', () => {
    const p = selectProviders(dev)
    expect(p.verify).toBe(fakeVerify)
    expect(p.sms).toBe(fakeSms)
    expect(p.push).toBe(fakePush)
    expect(p.llm).toBe(fakeLlm)
  })

  it('treats an empty value as unset', () => {
    expect(selectProviders({ ...dev, SMS_PROVIDER: '' }).sms).toBe(fakeSms)
  })

  it('defaults to the real providers in production', () => {
    const p = selectProviders(prod)
    expect(p.verify).not.toBe(fakeVerify)
    expect(p.sms).not.toBe(fakeSms)
    expect(p.push).not.toBe(fakePush)
    expect(p.llm).not.toBe(fakeLlm)
  })

  it('lets one real provider be switched on locally', () => {
    const p = selectProviders({ ...dev, SMS_PROVIDER: 'twilio' })
    expect(p.sms).not.toBe(fakeSms)
    expect(p.verify).not.toBe(fakeVerify)
    expect(p.push).toBe(fakePush)
    expect(p.llm).toBe(fakeLlm)
  })

  it.each([
    ['SMS_PROVIDER', 'fake SMS provider is not allowed in production'],
    ['PUSH_PROVIDER', 'fake push provider is not allowed in production'],
    ['LLM_PROVIDER', 'fake LLM provider is not allowed in production'],
  ])('refuses %s=fake in production', (name, message) => {
    expect(() => selectProviders({ ...prod, [name]: 'fake' })).toThrow(message)
  })

  it('refuses an unknown provider name rather than guessing', () => {
    expect(() => selectProviders({ ...dev, SMS_PROVIDER: 'twillio' })).toThrow(/SMS_PROVIDER/)
    expect(() => selectProviders({ ...prod, PUSH_PROVIDER: 'fcm' })).toThrow(/PUSH_PROVIDER/)
  })

  it('the real APNs provider is a stub that throws "not configured" when used', async () => {
    const p = selectProviders(prod)
    await expect(
      p.push.sendPush({ token: 't', apnsEnv: 'production' }, { title: 't', body: 'b', route: '/messages' })
    ).rejects.toThrow(/not configured/)
  })

  it('the real codes and texts are the Twilio providers (S11.6)', () => {
    for (const env of [prod, { ...dev, SMS_PROVIDER: 'twilio' }]) {
      const p = selectProviders(env)
      expect(p.verify).toBe(twilioVerify)
      expect(p.sms).toBe(twilioSms)
    }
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

  it('the real LLM is the Anthropic provider (S7.3)', () => {
    expect(selectProviders(prod).llm).toBe(anthropicLlm)
    expect(selectProviders({ ...dev, LLM_PROVIDER: 'anthropic' }).llm).toBe(anthropicLlm)
  })
})

const TWILIO = {
  TWILIO_ACCOUNT_SID: 'AC00000000000000000000000000000000',
  TWILIO_AUTH_TOKEN: 'not-a-real-token',
  TWILIO_VERIFY_SERVICE_SID: 'VA00000000000000000000000000000000',
  TWILIO_MESSAGING_SERVICE_SID: 'MG00000000000000000000000000000000',
}

describe('providerConfigWarnings (server start, warn only)', () => {
  // A missing variable must not take the whole server down (the live iOS app
  // calls routes that never text): the production build refuses it instead
  // (scripts/vercel-build.mjs), and each send refuses it (twilioConfig).
  it('names every missing TWILIO_* variable when Twilio is selected, without throwing', () => {
    expect(providerConfigWarnings({ ...prod })).toEqual([
      'SMS_PROVIDER=twilio needs TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_VERIFY_SERVICE_SID, TWILIO_MESSAGING_SERVICE_SID',
    ])
    expect(providerConfigWarnings({ ...prod, ...TWILIO, TWILIO_MESSAGING_SERVICE_SID: ' ' })).toEqual([
      'SMS_PROVIDER=twilio needs TWILIO_MESSAGING_SERVICE_SID',
    ])
    expect(providerConfigWarnings({ ...dev, SMS_PROVIDER: 'twilio' })).toHaveLength(1)
  })

  it('is empty when every variable is set, or the fakes are in use', () => {
    expect(providerConfigWarnings({ ...prod, ...TWILIO })).toEqual([])
    expect(providerConfigWarnings({ ...dev, SMS_PROVIDER: 'twilio', ...TWILIO })).toEqual([])
    expect(providerConfigWarnings(dev)).toEqual([])
  })
})

describe('providers module', () => {
  it('throws when it loads in production with SMS_PROVIDER=fake', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('SMS_PROVIDER', 'fake')
    vi.resetModules()

    await expect(import('./index')).rejects.toThrow('fake SMS provider is not allowed in production')
  })

  it('getProviders() hands out the fakes in development', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('SMS_PROVIDER', '')
    vi.stubEnv('PUSH_PROVIDER', '')
    vi.stubEnv('LLM_PROVIDER', '')
    vi.resetModules()

    const { getProviders } = await import('./index')
    const { fakeSms: reloadedFakeSms } = await import('./fake/sms')

    expect(getProviders().sms).toBe(reloadedFakeSms)
  })
})
