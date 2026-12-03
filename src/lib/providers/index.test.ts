import { describe, it, expect, vi, afterEach } from 'vitest'
import { selectProviders } from './index'
import { fakeVerify } from './fake/verify'
import { fakeSms } from './fake/sms'
import { fakePush } from './fake/push'
import { fakeLlm } from './fake/llm'
import { anthropicLlm } from './anthropic'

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

  it('the real Twilio and APNs providers are stubs that throw "not configured" when used', async () => {
    const p = selectProviders(prod)
    await expect(p.verify.startVerification('+15555550104')).rejects.toThrow(/not configured/)
    await expect(p.verify.checkVerification('+15555550104', '000000')).rejects.toThrow(/not configured/)
    await expect(p.sms.sendText('+15555550101', 'Nail Spa: hi', 'k')).rejects.toThrow(/not configured/)
    await expect(
      p.push.sendPush({ token: 't', apnsEnv: 'production' }, { title: 't', body: 'b', route: '/messages' })
    ).rejects.toThrow(/not configured/)
  })

  it('the real LLM is the Anthropic provider (S7.3)', () => {
    expect(selectProviders(prod).llm).toBe(anthropicLlm)
    expect(selectProviders({ ...dev, LLM_PROVIDER: 'anthropic' }).llm).toBe(anthropicLlm)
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
