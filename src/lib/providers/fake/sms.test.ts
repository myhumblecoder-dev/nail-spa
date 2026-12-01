import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { fakeSms } from './sms'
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
})
