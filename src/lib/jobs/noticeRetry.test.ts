import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/notices', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/notices')>()),
  dueForRetry: vi.fn(),
  retake: vi.fn(),
  markGivenUp: vi.fn(),
}))
vi.mock('@/lib/notify', () => ({ resendNotice: vi.fn() }))
vi.mock('@/lib/email', () => ({ resendEmail: vi.fn() }))
vi.mock('@/lib/noticeTruth', () => ({ staleReason: vi.fn() }))

import { dueForRetry, markGivenUp, retake, MAX_RESEND_AGE_MS } from '@/lib/notices'
import { resendNotice } from '@/lib/notify'
import { resendEmail } from '@/lib/email'
import { staleReason } from '@/lib/noticeTruth'
import { retryNotices, RETRY_BUDGET_MS } from './noticeRetry'

const NOW = new Date('2026-12-05T18:00:00Z')
const push = { title: 'Visit cancelled', body: 'Fri 4 Dec', route: '/bookings/b1', collapseId: 'booking-cancel:b1' }
const notifyPayload = { kind: 'notify', to: 'persona_l1', event: 'booking_cancelled_by_owner', push, line: 'Cancelled.' }
const emailPayload = { kind: 'email', to: 'dev@example.com', subject: 'Report rep_1', text: 'Report: rep_1' }

const row = (id: string, payload: unknown, over: object = {}) => ({
  id,
  key: `booking-cancel:${id}`,
  channel: 'push',
  status: 'failed',
  attempts: 1,
  payload,
  createdAt: new Date('2026-12-05T17:30:00Z'),
  updatedAt: new Date('2026-12-05T17:30:00Z'),
  ...over,
})

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(retake).mockImplementation(async (r) => ({ ...r, status: 'claimed' }) as never)
  vi.mocked(staleReason).mockResolvedValue(null)
  vi.spyOn(console, 'info').mockImplementation(() => {})
})

describe('retryNotices: the tick resends failed and stuck notices that are still true (ADR 0117)', () => {
  it('asks for what is due at the tick’s now', async () => {
    vi.mocked(dueForRetry).mockResolvedValue([])
    expect(await retryNotices(NOW)).toEqual({ sent: 0, skipped: 0, failed: 0 })
    expect(dueForRetry).toHaveBeenCalledWith(NOW)
  })

  it('resends a push or record through notify and an email through email, each from its own row', async () => {
    const a = row('a', notifyPayload)
    const b = row('b', emailPayload, { key: 'report-email:rep_1', channel: 'email' })
    vi.mocked(dueForRetry).mockResolvedValue([a, b] as never)
    vi.mocked(resendNotice).mockResolvedValue({ status: 'sent', channels: ['push'] })
    vi.mocked(resendEmail).mockResolvedValue({ status: 'sent' })

    expect(await retryNotices(NOW)).toEqual({ sent: 2, skipped: 0, failed: 0 })
    expect(resendNotice).toHaveBeenCalledWith(expect.objectContaining({ id: 'a', status: 'claimed' }), notifyPayload)
    expect(resendEmail).toHaveBeenCalledWith(expect.objectContaining({ id: 'b', status: 'claimed' }), emailPayload)
    expect(staleReason).toHaveBeenCalledWith('booking-cancel:a', NOW)
  })

  it('a notice no longer true is given up quietly and never resent', async () => {
    vi.mocked(dueForRetry).mockResolvedValue([row('a', notifyPayload, { key: 'booking-change:b1:1' })] as never)
    vi.mocked(staleReason).mockResolvedValue('stale: booking changed again since')

    expect(await retryNotices(NOW)).toEqual({ sent: 0, skipped: 1, failed: 0 })
    expect(markGivenUp).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'a' }),
      'stale: booking changed again since',
      { loud: false }
    )
    expect(resendNotice).not.toHaveBeenCalled()
  })

  it(`never resends a notice older than ${MAX_RESEND_AGE_MS / 3_600_000} hours: given up quietly`, async () => {
    const old = new Date(NOW.getTime() - MAX_RESEND_AGE_MS - 1)
    vi.mocked(dueForRetry).mockResolvedValue([row('a', notifyPayload, { createdAt: old })] as never)

    expect(await retryNotices(NOW)).toEqual({ sent: 0, skipped: 1, failed: 0 })
    expect(markGivenUp).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }), 'stale: too old to resend', { loud: false })
    expect(staleReason).not.toHaveBeenCalled()
    expect(resendNotice).not.toHaveBeenCalled()
  })

  it('a report email too old to resend is given up loudly: someone must read that report', async () => {
    const old = new Date(NOW.getTime() - MAX_RESEND_AGE_MS - 1)
    vi.mocked(dueForRetry).mockResolvedValue([
      row('b', emailPayload, { key: 'report-email:rep_1', channel: 'email', createdAt: old }),
    ] as never)

    await retryNotices(NOW)
    expect(markGivenUp).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }), 'stale: too old to resend', { loud: true })
    expect(resendEmail).not.toHaveBeenCalled()
  })

  it('a row another run took first is skipped and sends nothing', async () => {
    vi.mocked(dueForRetry).mockResolvedValue([row('a', notifyPayload)] as never)
    vi.mocked(retake).mockResolvedValue(null)

    expect(await retryNotices(NOW)).toEqual({ sent: 0, skipped: 1, failed: 0 })
    expect(resendNotice).not.toHaveBeenCalled()
  })

  it('counts a resend that failed again', async () => {
    vi.mocked(dueForRetry).mockResolvedValue([
      row('a', notifyPayload),
      row('b', emailPayload, { key: 'report-email:rep_1', channel: 'email' }),
    ] as never)
    vi.mocked(resendNotice).mockResolvedValue({ status: 'failed', channels: ['push'], delivered: [], error: 'push: x' })
    vi.mocked(resendEmail).mockResolvedValue({ status: 'failed', error: 'timeout' })

    expect(await retryNotices(NOW)).toEqual({ sent: 0, skipped: 0, failed: 2 })
  })

  it('a taken row whose payload cannot be read is given up loudly, not left claimed', async () => {
    vi.mocked(dueForRetry).mockResolvedValue([row('a', { kind: 'fax' })] as never)

    expect(await retryNotices(NOW)).toEqual({ sent: 0, skipped: 0, failed: 1 })
    expect(markGivenUp).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }), 'payload unreadable', { loud: true })
    expect(resendNotice).not.toHaveBeenCalled()
  })

  it('one row that throws is one failure and never stops the rest', async () => {
    vi.mocked(dueForRetry).mockResolvedValue([
      row('a', notifyPayload),
      row('b', emailPayload, { key: 'report-email:rep_1', channel: 'email' }),
    ] as never)
    vi.mocked(resendNotice).mockRejectedValue(new Error('db down'))
    vi.mocked(resendEmail).mockResolvedValue({ status: 'sent' })
    vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(await retryNotices(NOW)).toEqual({ sent: 1, skipped: 0, failed: 1 })
  })

  it(`stops taking rows once ${RETRY_BUDGET_MS / 1000} s of wall clock have gone, leaving the rest for the next tick`, async () => {
    expect(RETRY_BUDGET_MS).toBe(30_000)
    vi.mocked(dueForRetry).mockResolvedValue([row('a', notifyPayload), row('b', notifyPayload), row('c', notifyPayload)] as never)
    // Each resend takes 20 s of wall clock: the third row is never started.
    let wall = 1_000_000
    vi.mocked(resendNotice).mockImplementation(async () => {
      wall += 20_000
      return { status: 'sent', channels: ['push'] }
    })

    expect(await retryNotices(NOW, { elapsedClock: () => wall })).toEqual({ sent: 2, skipped: 0, failed: 0 })
    expect(retake).toHaveBeenCalledTimes(2)
    expect(vi.mocked(retake).mock.calls.map(([r]) => r.id)).toEqual(['a', 'b'])
  })
})
