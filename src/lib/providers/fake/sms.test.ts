import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { FAKE_OPTED_OUT_PHONE, fakeSms } from './sms'
import { clear, list } from '@/lib/outbox'

beforeEach(() => {
  clear()
  vi.spyOn(console, 'info').mockImplementation(() => {})
})
afterEach(() => {
  clear()
  vi.restoreAllMocks()
})

describe('fake sms', () => {
  it('lands the text in the outbox with its idempotency key', async () => {
    await expect(fakeSms.sendText('+15555550101', 'Nail Spa: hello', 'test:1')).resolves.toEqual({ ok: true })

    expect(list({ to: '+15555550101' })).toEqual([
      expect.objectContaining({ kind: 'sms', to: '+15555550101', body: 'Nail Spa: hello', key: 'test:1' }),
    ])
  })

  it("answers like Twilio's 21610 for its STOP number, and sends nothing", async () => {
    expect(FAKE_OPTED_OUT_PHONE).toBe('+15005550004')
    await expect(fakeSms.sendText(FAKE_OPTED_OUT_PHONE, 'Nail Spa: hello', 'test:2')).resolves.toEqual({
      ok: false,
      optedOut: true,
      error: 'opted_out',
    })
    expect(list({ to: FAKE_OPTED_OUT_PHONE })).toEqual([])
  })
})
