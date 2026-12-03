import { describe, it, expect, vi, afterEach } from 'vitest'
import { assertProviderConfig, selectProviders } from './index'
import { fakeVerify } from './fake/verify'
import { fakeSms } from './fake/sms'
import { fakePush } from './fake/push'
import { fakeLlm } from './fake/llm'
import { anthropicLlm } from './anthropic'
import { twilioSms } from './twilioSms'
import { twilioVerify } from './twilioVerify'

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

describe('assertProviderConfig (server start)', () => {
  it('refuses to start Twilio without every TWILIO_* variable, naming the missing ones', () => {
    expect(() => assertProviderConfig({ ...prod })).toThrow(
      'SMS_PROVIDER=twilio needs TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_VERIFY_SERVICE_SID, TWILIO_MESSAGING_SERVICE_SID'
    )
    expect(() => assertProviderConfig({ ...prod, ...TWILIO, TWILIO_MESSAGING_SERVICE_SID: ' ' })).toThrow(
      /needs TWILIO_MESSAGING_SERVICE_SID$/
    )
  })

  it('applies to a local SMS_PROVIDER=twilio too', () => {
    expect(() => assertProviderConfig({ ...dev, SMS_PROVIDER: 'twilio' })).toThrow(/TWILIO_AUTH_TOKEN/)
  })

  it('starts with every TWILIO_* variable set', () => {
    expect(() => assertProviderConfig({ ...prod, ...TWILIO })).not.toThrow()
    expect(() => assertProviderConfig({ ...dev, SMS_PROVIDER: 'twilio', ...TWILIO })).not.toThrow()
  })

  it('needs nothing from Twilio while the fakes are in use', () => {
    expect(() => assertProviderConfig(dev)).not.toThrow()
  })

  it('still refuses a fake in production', () => {
    expect(() => assertProviderConfig({ ...prod, ...TWILIO, SMS_PROVIDER: 'fake' })).toThrow(
      'fake SMS provider is not allowed in production'
    )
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
