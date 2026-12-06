import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/notices', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/notices')>()),
  dueForRetry: vi.fn(),
  retake: vi.fn(),
  markGivenUp: vi.fn(),
}))
vi.mock('@/lib/notify', () => ({ resendNotice: vi.fn() }))
vi.mock('@/lib/email', () => ({ resendEmail: vi.fn() }))

import { dueForRetry, markGivenUp, retake } from '@/lib/notices'
import { resendNotice } from '@/lib/notify'
import { resendEmail } from '@/lib/email'
import { retryNotices } from './noticeRetry'

const NOW = new Date('2026-12-05T18:00:00Z')
const push = { title: 'Visit cancelled', body: 'Fri 4 Dec', route: '/bookings/b1', collapseId: 'booking-cancel:b1' }
const notifyPayload = { kind: 'notify', to: 'persona_l1', event: 'booking_cancelled_by_owner', push, line: 'Cancelled.' }
const emailPayload = { kind: 'email', to: 'dev@example.com', subject: 'Report rep_1', text: 'Report: rep_1' }

const row = (id: string, payload: unknown, status = 'failed') => ({
  id,
  key: `k:${id}`,
  channel: 'push',
  status,
  attempts: 1,
  payload,
  updatedAt: new Date('2026-12-05T17:00:00Z'),
})

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(retake).mockImplementation(async (r) => ({ ...r, status: 'claimed' }) as never)
})

describe('retryNotices: the tick resends failed and stuck notices (ADR 0117)', () => {
  it('asks for what is due at the tick’s now', async () => {
    vi.mocked(dueForRetry).mockResolvedValue([])
    expect(await retryNotices(NOW)).toEqual({ sent: 0, skipped: 0, failed: 0 })
    expect(dueForRetry).toHaveBeenCalledWith(NOW)
  })

  it('resends a push or record through notify and an email through email, each from its own row', async () => {
    const a = row('a', notifyPayload)
    const b = row('b', emailPayload)
    vi.mocked(dueForRetry).mockResolvedValue([a, b] as never)
    vi.mocked(resendNotice).mockResolvedValue({ status: 'sent', channels: ['push'] })
    vi.mocked(resendEmail).mockResolvedValue({ status: 'sent' })

    expect(await retryNotices(NOW)).toEqual({ sent: 2, skipped: 0, failed: 0 })
    expect(resendNotice).toHaveBeenCalledWith(expect.objectContaining({ id: 'a', status: 'claimed' }), notifyPayload)
    expect(resendEmail).toHaveBeenCalledWith(expect.objectContaining({ id: 'b', status: 'claimed' }), emailPayload)
  })

  it('a row another run took first is skipped and sends nothing', async () => {
    vi.mocked(dueForRetry).mockResolvedValue([row('a', notifyPayload)] as never)
    vi.mocked(retake).mockResolvedValue(null)

    expect(await retryNotices(NOW)).toEqual({ sent: 0, skipped: 1, failed: 0 })
    expect(resendNotice).not.toHaveBeenCalled()
  })

  it('counts a resend that failed again', async () => {
    vi.mocked(dueForRetry).mockResolvedValue([row('a', notifyPayload), row('b', emailPayload)] as never)
    vi.mocked(resendNotice).mockResolvedValue({ status: 'failed', channels: ['push'], delivered: [], error: 'push: x' })
    vi.mocked(resendEmail).mockResolvedValue({ status: 'failed', error: 'timeout' })

    expect(await retryNotices(NOW)).toEqual({ sent: 0, skipped: 0, failed: 2 })
  })

  it('a taken row whose payload cannot be read is given up, not left claimed', async () => {
    vi.mocked(dueForRetry).mockResolvedValue([row('a', { kind: 'fax' })] as never)

    expect(await retryNotices(NOW)).toEqual({ sent: 0, skipped: 0, failed: 1 })
    expect(markGivenUp).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }), 'payload unreadable')
    expect(resendNotice).not.toHaveBeenCalled()
  })

  it('one row that throws is one failure and never stops the rest', async () => {
    vi.mocked(dueForRetry).mockResolvedValue([row('a', notifyPayload), row('b', emailPayload)] as never)
    vi.mocked(resendNotice).mockRejectedValue(new Error('db down'))
    vi.mocked(resendEmail).mockResolvedValue({ status: 'sent' })
    vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(await retryNotices(NOW)).toEqual({ sent: 1, skipped: 0, failed: 1 })
  })
})
