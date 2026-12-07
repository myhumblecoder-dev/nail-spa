import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

vi.mock('./simctl', () => ({ simctlPush: vi.fn(async () => {}) }))

import { FAKE_PUSH_FAILING_TOKEN, FAKE_PUSH_UNREGISTERED_TOKEN, fakePush } from './push'
import { simctlPush } from './simctl'
import { clear, list } from '@/lib/outbox'

const device = { token: 'devtoken-abc', apnsEnv: 'sandbox' }

beforeEach(() => {
  clear()
  vi.mocked(simctlPush).mockReset()
  vi.mocked(simctlPush).mockResolvedValue()
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.stubEnv('SIM_PUSH', '')
  vi.stubEnv('APNS_BUNDLE_ID', '')
})
afterEach(() => {
  clear()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('fake push', () => {
  it('lands the push in the outbox with its route', async () => {
    const result = await fakePush.sendPush(device, { title: 'Nail Spa', body: 'New message', route: '/messages' })

    expect(result).toEqual({ ok: true, unregistered: false })
    expect(list({ to: 'devtoken-abc' })).toEqual([
      expect.objectContaining({ kind: 'push', to: 'devtoken-abc', body: 'Nail Spa: New message', route: '/messages' }),
    ])
  })

  it(`answers 410 Unregistered for the token "${'dead'.repeat(2)}…", so the dead-token path runs locally (S11.1)`, async () => {
    const result = await fakePush.sendPush(
      { token: FAKE_PUSH_UNREGISTERED_TOKEN, apnsEnv: 'sandbox' },
      { title: 'Nail Spa', body: 'x', route: '/messages' }
    )

    expect(FAKE_PUSH_UNREGISTERED_TOKEN).toBe('dead'.repeat(16))
    expect(result).toEqual({ ok: false, unregistered: true, error: 'Unregistered' })
    expect(list()).toEqual([])
  })

  it(`refuses every send to the token "${'fa11'.repeat(2)}…" without unregistering it, so a retry can be watched locally (ADR 0117)`, async () => {
    const result = await fakePush.sendPush(
      { token: FAKE_PUSH_FAILING_TOKEN, apnsEnv: 'sandbox' },
      { title: 'Nail Spa', body: 'x', route: '/messages' }
    )

    expect(FAKE_PUSH_FAILING_TOKEN).toBe('fa11'.repeat(16))
    expect(result).toEqual({ ok: false, unregistered: false, error: 'fake_failure' })
    expect(list()).toEqual([])
  })

  it('does not touch the Simulator unless SIM_PUSH=1', async () => {
    await fakePush.sendPush(device, { title: 'Nail Spa', body: 'x', route: '/messages' })

    expect(simctlPush).not.toHaveBeenCalled()
  })

  it('with SIM_PUSH=1, pushes the APNs payload, route included, to the booted Simulator', async () => {
    vi.stubEnv('SIM_PUSH', '1')

    await fakePush.sendPush(device, {
      title: 'Nail Spa',
      body: 'Kara asked to join',
      route: '/owner/requests/clx123',
      threadId: 'request',
      collapseId: 'request:clx123',
    })

    expect(simctlPush).toHaveBeenCalledWith('dev.myhumblecoder.nailspa', {
      aps: { alert: { title: 'Nail Spa', body: 'Kara asked to join' }, sound: 'default', 'thread-id': 'request' },
      route: '/owner/requests/clx123',
    })
  })

  it('leaves thread-id out when there is none', async () => {
    vi.stubEnv('SIM_PUSH', '1')

    await fakePush.sendPush(device, { title: 't', body: 'b', route: '/messages' })

    expect(vi.mocked(simctlPush).mock.calls[0][1]).toEqual({
      aps: { alert: { title: 't', body: 'b' }, sound: 'default' },
      route: '/messages',
    })
  })

  it('uses APNS_BUNDLE_ID when set', async () => {
    vi.stubEnv('SIM_PUSH', '1')
    vi.stubEnv('APNS_BUNDLE_ID', 'dev.example.other')

    await fakePush.sendPush(device, { title: 't', body: 'b', route: '/messages' })

    expect(vi.mocked(simctlPush).mock.calls[0][0]).toBe('dev.example.other')
  })

  it('still succeeds when no Simulator is booted: the outbox is the record', async () => {
    vi.stubEnv('SIM_PUSH', '1')
    vi.mocked(simctlPush).mockRejectedValue(new Error('No devices are booted.'))

    await expect(fakePush.sendPush(device, { title: 't', body: 'b', route: '/messages' })).resolves.toEqual({
      ok: true,
      unregistered: false,
    })
    expect(list()).toHaveLength(1)
    expect(console.warn).toHaveBeenCalled()
  })
})
