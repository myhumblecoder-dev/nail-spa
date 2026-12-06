import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/db', () => ({
  prisma: {
    booking: { findUnique: vi.fn() },
    joinRequest: { findUnique: vi.fn() },
    invite: { findUnique: vi.fn() },
    message: { findUnique: vi.fn() },
  },
}))
vi.mock('@/lib/settings', () => ({ getSettings: vi.fn() }))

import { prisma } from '@/lib/db'
import { getSettings } from '@/lib/settings'
import { bookingNoticeStale, staleReason, type BookingFacts } from './noticeTruth'

const db = vi.mocked(prisma, true)
const NOW = new Date('2026-12-05T15:00:00Z') // 10:00 in New York
const future = new Date('2026-12-07T15:00:00Z')
const past = new Date('2026-12-04T15:00:00Z')
const facts = (over: Partial<BookingFacts> = {}): BookingFacts => ({
  status: 'BOOKED',
  changeCount: 0,
  visitStart: future,
  clientPaused: false,
  ...over,
})

describe('bookingNoticeStale: whether a booking notice is still true now (ADR 0117)', () => {
  it.each([
    ['booking-confirm', null, facts(), null],
    ['booking-confirm', null, facts({ status: 'CANCELLED' }), 'stale: booking no longer booked'],
    // "You're booked Thursday" after a move to Friday would name the wrong day.
    ['booking-confirm', null, facts({ changeCount: 1 }), 'stale: booking changed since'],
    ['booking-confirm', null, facts({ visitStart: past }), 'stale: visit has passed'],
    ['owner-new-booking', null, facts({ changeCount: 1 }), 'stale: booking changed since'],
    ['booking-change', 2, facts({ changeCount: 2 }), null],
    ['booking-change', 1, facts({ changeCount: 2 }), 'stale: booking changed again since'],
    ['booking-change', 2, facts({ changeCount: 2, status: 'CANCELLED' }), 'stale: booking no longer booked'],
    ['owner-booking-moved', 1, facts({ changeCount: 2 }), 'stale: booking changed again since'],
    ['booking-cancel', null, facts({ status: 'CANCELLED' }), null],
    ['booking-cancel', null, facts({ status: 'CANCELLED', visitStart: past }), 'stale: visit has passed'],
    ['owner-booking-cancelled', null, facts({ status: 'BOOKED' }), 'stale: booking not cancelled'],
    // A no-show is in the past by definition: what must still hold is the pause.
    ['booking-paused', null, facts({ status: 'NO_SHOW', clientPaused: true, visitStart: past }), null],
    ['booking-paused', null, facts({ status: 'NO_SHOW', clientPaused: false, visitStart: past }), 'stale: client no longer paused'],
  ] as const)('%s (change %s): %j → %s', (kind, n, f, expected) => {
    expect(bookingNoticeStale(kind, n, f, NOW)).toBe(expected)
  })

  it('a booking that is gone is stale', () => {
    expect(bookingNoticeStale('booking-confirm', null, null, NOW)).toBe('stale: booking gone')
  })
})

describe('staleReason: the check per key, against current data', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(getSettings).mockResolvedValue({ timezone: 'America/New_York' } as never)
  })

  const booking = (over: object = {}) => ({
    status: 'BOOKED',
    changeCount: 0,
    date: '2026-12-07',
    startMinute: 600,
    client: { bookingPaused: false },
    ...over,
  })

  it('a booking key reads the booking and its client, and the visit time in studio time', async () => {
    db.booking.findUnique.mockResolvedValue(booking({ changeCount: 2 }) as never)

    expect(await staleReason('booking-change:b1:1', NOW)).toBe('stale: booking changed again since')
    expect(await staleReason('booking-change:b1:2', NOW)).toBeNull()
    expect(db.booking.findUnique).toHaveBeenCalledWith({
      where: { id: 'b1' },
      select: { status: true, changeCount: true, date: true, startMinute: true, client: { select: { bookingPaused: true } } },
    })
  })

  it('a visit earlier today (studio time) has passed', async () => {
    db.booking.findUnique.mockResolvedValue(booking({ date: '2026-12-05', startMinute: 9 * 60 }) as never)
    expect(await staleReason('booking-confirm:b1', NOW)).toBe('stale: visit has passed')
  })

  it('a booking that no longer exists is stale', async () => {
    db.booking.findUnique.mockResolvedValue(null)
    expect(await staleReason('owner-booking-cancelled:b1', NOW)).toBe('stale: booking gone')
  })

  it.each([
    ['APPROVED', 'ACTIVE', null],
    ['APPROVED', 'REMOVED', 'stale: request no longer approved'],
    ['DECLINED', 'PENDING', 'stale: request no longer approved'],
  ])('request-approved with the request %s and the requester %s → %s', async (status, requester, expected) => {
    db.joinRequest.findUnique.mockResolvedValue({ status, requester: { status: requester } } as never)
    expect(await staleReason('request-approved:r1', NOW)).toBe(expected)
  })

  it.each([
    ['DECLINED', 'PENDING', null],
    ['DECLINED', 'ACTIVE', 'stale: request no longer declined'],
    ['APPROVED', 'ACTIVE', 'stale: request no longer declined'],
  ])('request-declined with the request %s and the requester %s → %s', async (status, requester, expected) => {
    db.joinRequest.findUnique.mockResolvedValue({ status, requester: { status: requester } } as never)
    expect(await staleReason('request-declined:r1', NOW)).toBe(expected)
  })

  it.each([
    [{ usedBy: { status: 'ACTIVE' } }, null],
    [{ usedBy: { status: 'REMOVED' } }, 'stale: member no longer active'],
    [{ usedBy: null }, 'stale: member no longer active'],
    [null, 'stale: member no longer active'],
  ])('owner-new-member with %j → %s', async (invite, expected) => {
    db.invite.findUnique.mockResolvedValue(invite as never)
    expect(await staleReason('owner-new-member:i1', NOW)).toBe(expected)
  })

  it('a message notice holds while the message exists (an account deletion wipes the thread)', async () => {
    db.message.findUnique.mockResolvedValue({ id: 'm1' } as never)
    expect(await staleReason('message:m1', NOW)).toBeNull()
    db.message.findUnique.mockResolvedValue(null)
    expect(await staleReason('message:m1', NOW)).toBe('stale: message gone')
  })

  it("the report email is always still owed: it is the developer's only trace once a deletion takes the report", async () => {
    expect(await staleReason('report-email:rep_1', NOW)).toBeNull()
    expect(db.booking.findUnique).not.toHaveBeenCalled()
  })

  it.each(['reminder:b1:2026-12-04', 'vouch-ask:c1', 'retry-1'])('%s is not the tick’s to resend', async (key) => {
    expect(await staleReason(key, NOW)).toBe('stale: not resent by the tick')
  })
})
