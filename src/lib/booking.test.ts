import { describe, it, expect } from 'vitest'
import {
  addDays,
  formatTime,
  startTimes,
  bookableDates,
  canBook,
  dayHoldFor,
  holdState,
  applyNoShow,
  canClientChange,
  ownerTransition,
  undoNoShow,
  undoneNoShowState,
  clearPause,
  missCountsSinceClear,
  cancelledOnRemoval,
} from './booking'

describe('undoNoShow', () => {
  it('takes the miss back off the count', () => {
    expect(undoNoShow({ noShowCount: 1, bookingPaused: false }, 2)).toEqual({ noShowCount: 0, bookingPaused: false })
  })

  it('clears the pause when the count drops below the limit', () => {
    expect(undoNoShow({ noShowCount: 2, bookingPaused: true }, 2)).toEqual({ noShowCount: 1, bookingPaused: false })
  })

  it('keeps the pause while the count is still at or over the limit', () => {
    expect(undoNoShow({ noShowCount: 3, bookingPaused: true }, 2)).toEqual({ noShowCount: 2, bookingPaused: true })
  })

  it('never goes below 0 (a cleared client already had a fresh start)', () => {
    expect(undoNoShow({ noShowCount: 0, bookingPaused: false }, 2)).toEqual({ noShowCount: 0, bookingPaused: false })
  })

  it('never pauses anyone', () => {
    expect(undoNoShow({ noShowCount: 5, bookingPaused: false }, 2)).toEqual({ noShowCount: 4, bookingPaused: false })
  })
})

describe('undoneNoShowState', () => {
  it('is COMPLETED without re-holding the day: someone may have booked it since', () => {
    expect(undoneNoShowState()).toEqual({ status: 'COMPLETED', dayHold: null })
  })
})

describe('addDays', () => {
  it('moves within a month', () => {
    expect(addDays('2026-12-01', 3)).toBe('2026-12-04')
  })

  it('crosses month and year ends', () => {
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
  })

  it('handles leap days and going backwards', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29')
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28')
  })

  it('is unaffected by DST changes in the host time zone', () => {
    expect(addDays('2026-03-07', 2)).toBe('2026-03-09')
    expect(addDays('2026-10-31', 2)).toBe('2026-11-02')
  })

  it('rejects malformed dates', () => {
    expect(() => addDays('2026-2-1', 1)).toThrow()
  })
})

describe('formatTime', () => {
  it('formats morning, noon and afternoon times the way clients read them', () => {
    expect(formatTime(9 * 60)).toBe('9:00am')
    expect(formatTime(10 * 60 + 30)).toBe('10:30am')
    expect(formatTime(12 * 60)).toBe('12:00pm')
    expect(formatTime(13 * 60 + 30)).toBe('1:30pm')
    expect(formatTime(0)).toBe('12:00am')
  })
})

describe('startTimes', () => {
  const day = { dayStartMinute: 9 * 60, dayEndMinute: 14 * 60, stepMinutes: 30 }

  it('offers every step whose service ends by close', () => {
    expect(startTimes({ ...day, durationMinutes: 60 })).toEqual([540, 570, 600, 630, 660, 690, 720, 750, 780])
  })

  it('allows a service to end exactly at close', () => {
    expect(startTimes({ ...day, durationMinutes: 90 }).at(-1)).toBe(12 * 60 + 30)
  })

  it('offers nothing when the service is longer than the working day', () => {
    expect(startTimes({ ...day, durationMinutes: 6 * 60 })).toEqual([])
  })

  it('respects the step size', () => {
    expect(startTimes({ ...day, stepMinutes: 60, durationMinutes: 60 })).toEqual([540, 600, 660, 720, 780])
  })
})

describe('bookableDates', () => {
  const base = { today: '2026-11-30', windowDays: 3, closedDays: new Set<string>(), heldDays: new Set<string>() }

  it('runs from tomorrow through today + windowDays', () => {
    expect(bookableDates(base)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03'])
  })

  it('never offers today, so Yoyo is not surprised by a same-day booking', () => {
    expect(bookableDates(base)).not.toContain('2026-11-30')
  })

  it('leaves out closed days and days already held by a booking', () => {
    expect(
      bookableDates({ ...base, closedDays: new Set(['2026-12-01']), heldDays: new Set(['2026-12-03']) }),
    ).toEqual(['2026-12-02'])
  })

  it('offers nothing for a zero-day window', () => {
    expect(bookableDates({ ...base, windowDays: 0 })).toEqual([])
  })

  it('spans a month boundary with the default 28-day window', () => {
    const dates = bookableDates({ ...base, windowDays: 28 })
    expect(dates).toHaveLength(28)
    expect(dates.at(-1)).toBe('2026-12-28')
  })
})

describe('canBook', () => {
  const client = { status: 'ACTIVE' as const, bookingPaused: false, upcomingCount: 0 }
  const ctx = {
    today: '2026-11-30',
    windowDays: 28,
    closedDays: new Set(['2026-12-05']),
    heldDays: new Set(['2026-12-06']),
    maxUpcoming: 1,
    dayStartMinute: 9 * 60,
    dayEndMinute: 14 * 60,
    stepMinutes: 30,
    date: '2026-12-04',
    startMinute: 10 * 60 + 30,
    durationMinutes: 60,
  }

  it('allows an active client to book an open day and time', () => {
    expect(canBook(client, ctx)).toEqual({ ok: true })
  })

  it('refuses clients who are not active members', () => {
    expect(canBook({ ...client, status: 'PENDING' }, ctx)).toEqual({ ok: false, reason: 'not_active' })
    expect(canBook({ ...client, status: 'REMOVED' }, ctx)).toEqual({ ok: false, reason: 'not_active' })
    expect(canBook({ ...client, status: 'DELETED' }, ctx)).toEqual({ ok: false, reason: 'not_active' })
  })

  it('refuses a paused client', () => {
    expect(canBook({ ...client, bookingPaused: true }, ctx)).toEqual({ ok: false, reason: 'paused' })
  })

  it('refuses once the client holds the maximum upcoming bookings', () => {
    expect(canBook({ ...client, upcomingCount: 1 }, ctx)).toEqual({ ok: false, reason: 'has_upcoming' })
    expect(canBook({ ...client, upcomingCount: 1 }, { ...ctx, maxUpcoming: 2 })).toEqual({ ok: true })
  })

  it('refuses closed and already-held days', () => {
    expect(canBook(client, { ...ctx, date: '2026-12-05' })).toEqual({ ok: false, reason: 'day_unavailable' })
    expect(canBook(client, { ...ctx, date: '2026-12-06' })).toEqual({ ok: false, reason: 'day_unavailable' })
  })

  it('refuses today, the past and days beyond the booking window', () => {
    expect(canBook(client, { ...ctx, date: '2026-11-30' })).toEqual({ ok: false, reason: 'outside_window' })
    expect(canBook(client, { ...ctx, date: '2026-11-01' })).toEqual({ ok: false, reason: 'outside_window' })
    expect(canBook(client, { ...ctx, date: '2026-12-28' })).toEqual({ ok: true })
    expect(canBook(client, { ...ctx, date: '2026-12-29' })).toEqual({ ok: false, reason: 'outside_window' })
  })

  it('refuses a start time that is off the grid or outside working hours', () => {
    expect(canBook(client, { ...ctx, startMinute: 10 * 60 + 15 })).toEqual({ ok: false, reason: 'outside_window' })
    expect(canBook(client, { ...ctx, startMinute: 8 * 60 + 30 })).toEqual({ ok: false, reason: 'outside_window' })
  })

  it('refuses a service that would end after close', () => {
    expect(canBook(client, { ...ctx, startMinute: 13 * 60 + 30 })).toEqual({ ok: false, reason: 'too_long' })
    expect(canBook(client, { ...ctx, startMinute: 13 * 60 })).toEqual({ ok: true })
  })

  describe('moving a visit', () => {
    // Kara's only upcoming visit is on Dec 10, so her own booking holds that day.
    const kara = { ...client, upcomingCount: 1 }
    const withKara = { ...ctx, heldDays: new Set(['2026-12-06', '2026-12-10']), moving: { date: '2026-12-10' } }

    it('lets Kara move her only upcoming visit to another free day', () => {
      expect(canBook(kara, { ...withKara, date: '2026-12-04' })).toEqual({ ok: true })
    })

    it('lets her keep the day and change the time, since the held day is her own', () => {
      expect(canBook(kara, { ...withKara, date: '2026-12-10', startMinute: 12 * 60 })).toEqual({ ok: true })
    })

    it('refuses moving onto a day another booking holds', () => {
      expect(canBook(kara, { ...withKara, date: '2026-12-06' })).toEqual({ ok: false, reason: 'day_unavailable' })
    })

    it('still refuses a new booking when she is not moving one', () => {
      expect(canBook(kara, { ...withKara, moving: undefined, date: '2026-12-04' })).toEqual({
        ok: false,
        reason: 'has_upcoming',
      })
    })
  })

  it('reports who-you-are problems before what-you-picked problems', () => {
    expect(canBook({ ...client, bookingPaused: true }, { ...ctx, date: '2026-12-05' })).toEqual({
      ok: false,
      reason: 'paused',
    })
  })
})

describe('dayHoldFor', () => {
  const real = { demo: false }

  it('holds the day for bookings that occupy the chair', () => {
    expect(dayHoldFor('BOOKED', '2026-12-04', real)).toBe('2026-12-04')
    expect(dayHoldFor('COMPLETED', '2026-12-04', real)).toBe('2026-12-04')
  })

  it('releases the day for cancelled and no-show bookings', () => {
    expect(dayHoldFor('CANCELLED', '2026-12-04', real)).toBeNull()
    expect(dayHoldFor('NO_SHOW', '2026-12-04', real)).toBeNull()
  })

  it('never holds a day for a demo user, so App Review cannot take a real client\'s day', () => {
    expect(dayHoldFor('BOOKED', '2026-12-04', { demo: true })).toBeNull()
    expect(dayHoldFor('COMPLETED', '2026-12-04', { demo: true })).toBeNull()
  })
})

describe('applyNoShow', () => {
  it('counts the no-show without pausing below the limit', () => {
    expect(applyNoShow({ noShowCount: 0, bookingPaused: false }, 2)).toEqual({ noShowCount: 1, bookingPaused: false })
  })

  it('pauses booking when the count reaches the limit', () => {
    expect(applyNoShow({ noShowCount: 1, bookingPaused: false }, 2)).toEqual({ noShowCount: 2, bookingPaused: true })
  })

  it('keeps a pause in place on further no-shows', () => {
    expect(applyNoShow({ noShowCount: 2, bookingPaused: true }, 2)).toEqual({ noShowCount: 3, bookingPaused: true })
  })

  it('re-pauses after Yoyo cleared it if the client is still at or over the limit', () => {
    expect(applyNoShow({ noShowCount: 2, bookingPaused: false }, 2)).toEqual({ noShowCount: 3, bookingPaused: true })
  })
})

describe('canClientChange', () => {
  const today = '2026-11-30'

  it('allows changing a booked visit on a later day', () => {
    expect(canClientChange({ status: 'BOOKED', date: '2026-12-04' }, today)).toBe(true)
  })

  it('refuses visits that are today or in the past', () => {
    expect(canClientChange({ status: 'BOOKED', date: '2026-11-30' }, today)).toBe(false)
    expect(canClientChange({ status: 'BOOKED', date: '2026-11-29' }, today)).toBe(false)
  })

  it('refuses visits that are no longer booked', () => {
    expect(canClientChange({ status: 'CANCELLED', date: '2026-12-04' }, today)).toBe(false)
    expect(canClientChange({ status: 'COMPLETED', date: '2026-12-04' }, today)).toBe(false)
  })
})

describe('holdState', () => {
  // The only shape bookingService writes: status and dayHold always travel together (ADR 0045).
  it('pairs each status with the dayHold dayHoldFor gives it', () => {
    expect(holdState('BOOKED', '2026-12-04', { demo: false })).toEqual({ status: 'BOOKED', dayHold: '2026-12-04' })
    expect(holdState('CANCELLED', '2026-12-04', { demo: false })).toEqual({ status: 'CANCELLED', dayHold: null })
    expect(holdState('NO_SHOW', '2026-12-04', { demo: false })).toEqual({ status: 'NO_SHOW', dayHold: null })
  })

  it('never holds a day for the demo account', () => {
    expect(holdState('BOOKED', '2026-12-04', { demo: true })).toEqual({ status: 'BOOKED', dayHold: null })
  })
})

describe('ownerTransition', () => {
  const TODAY = '2026-12-01'
  // Noon in the studio.
  const AT = { today: TODAY, minute: 720 }
  type S = 'BOOKED' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW'
  const visit = (status: S, date = TODAY, paid = false, startMinute = 600) => ({ status, date, startMinute, paid })

  it('cancel: a BOOKED visit today or later becomes CANCELLED', () => {
    expect(ownerTransition(visit('BOOKED', TODAY), 'cancel', AT)).toEqual({ kind: 'status', to: 'CANCELLED' })
    expect(ownerTransition(visit('BOOKED', '2026-12-09'), 'cancel', AT)).toEqual({ kind: 'status', to: 'CANCELLED' })
  })

  it('cancel: a past BOOKED visit is marked done or missed instead, never cancelled', () => {
    expect(ownerTransition(visit('BOOKED', '2026-11-30'), 'cancel', AT)).toEqual({ kind: 'refused' })
  })

  it('complete and no_show: only a BOOKED visit whose start time has passed (owner ruling)', () => {
    for (const action of ['complete', 'no_show'] as const) {
      const to = action === 'complete' ? 'COMPLETED' : 'NO_SHOW'
      // Earlier days, any time.
      expect(ownerTransition(visit('BOOKED', '2026-11-20', false, 780), action, AT)).toEqual({ kind: 'status', to })
      // Today: from its start minute on.
      expect(ownerTransition(visit('BOOKED', TODAY, false, 600), action, AT)).toEqual({ kind: 'status', to })
      expect(ownerTransition(visit('BOOKED', TODAY, false, 720), action, AT)).toEqual({ kind: 'status', to })
      // Today but not started yet, or a later day.
      expect(ownerTransition(visit('BOOKED', TODAY, false, 750), action, AT)).toEqual({ kind: 'refused' })
      expect(ownerTransition(visit('BOOKED', '2026-12-02', false, 540), action, AT)).toEqual({ kind: 'refused' })
    }
  })

  it('repeating the state a visit is already in is a no-op, so a double tap never counts a second no-show', () => {
    expect(ownerTransition(visit('CANCELLED'), 'cancel', AT)).toEqual({ kind: 'noop' })
    expect(ownerTransition(visit('COMPLETED'), 'complete', AT)).toEqual({ kind: 'noop' })
    expect(ownerTransition(visit('NO_SHOW'), 'no_show', AT)).toEqual({ kind: 'noop' })
    expect(ownerTransition(visit('COMPLETED', TODAY, true), 'paid', AT)).toEqual({ kind: 'noop' })
    expect(ownerTransition(visit('COMPLETED', TODAY, false), 'unpaid', AT)).toEqual({ kind: 'noop' })
  })

  it('a settled visit cannot jump to another outcome, except undoing a no-show', () => {
    for (const from of ['COMPLETED', 'CANCELLED', 'NO_SHOW'] as const) {
      for (const action of ['cancel', 'complete', 'no_show'] as const) {
        if ((from === 'COMPLETED' && action === 'complete') || (from === 'CANCELLED' && action === 'cancel') || (from === 'NO_SHOW' && action === 'no_show')) continue
        if (from === 'NO_SHOW' && action === 'complete') continue
        expect(ownerTransition(visit(from), action, AT)).toEqual({ kind: 'refused' })
      }
    }
  })

  it('complete on a NO_SHOW is the undo of a mistaken no-show (owner ruling, ADR 0083)', () => {
    expect(ownerTransition(visit('NO_SHOW', '2026-11-20'), 'complete', AT)).toEqual({ kind: 'undo_no_show' })
    expect(ownerTransition(visit('NO_SHOW', TODAY), 'complete', AT)).toEqual({ kind: 'undo_no_show' })
  })

  it('paid: a BOOKED or COMPLETED visit whose day has come; no prepayment, never a cancelled or missed one (owner ruling)', () => {
    expect(ownerTransition(visit('COMPLETED', '2026-11-24'), 'paid', AT)).toEqual({ kind: 'paid', paid: true })
    // Today counts even before the start: she may take payment at the door.
    expect(ownerTransition(visit('BOOKED', TODAY, false, 780), 'paid', AT)).toEqual({ kind: 'paid', paid: true })
    expect(ownerTransition(visit('BOOKED', '2026-12-05'), 'paid', AT)).toEqual({ kind: 'refused' })
    expect(ownerTransition(visit('CANCELLED'), 'paid', AT)).toEqual({ kind: 'refused' })
    expect(ownerTransition(visit('NO_SHOW'), 'paid', AT)).toEqual({ kind: 'refused' })
  })

  it('unpaid: clears a mark made by mistake, whatever the status', () => {
    expect(ownerTransition(visit('COMPLETED', TODAY, true), 'unpaid', AT)).toEqual({ kind: 'paid', paid: false })
    expect(ownerTransition(visit('CANCELLED', TODAY, true), 'unpaid', AT)).toEqual({ kind: 'paid', paid: false })
  })
})

describe('clearPause (ADR 0006, 0088)', () => {
  it('resets both the count and the pause, and records when, for a fresh start', () => {
    const at = new Date('2026-12-01T15:00:00Z')
    expect(clearPause(at)).toEqual({ noShowCount: 0, bookingPaused: false, pauseClearedAt: at })
  })

  it('a no-show after a clear counts from zero again: one miss does not re-pause', () => {
    const cleared = clearPause(new Date('2026-12-01T15:00:00Z'))
    expect(applyNoShow(cleared, 2)).toEqual({ noShowCount: 1, bookingPaused: false })
  })
})

describe('missCountsSinceClear (ADR 0088)', () => {
  const cleared = new Date('2026-11-20T12:00:00Z')

  it('counts every miss when the pause was never cleared', () => {
    expect(missCountsSinceClear(new Date('2026-11-01T12:00:00Z'), null)).toBe(true)
    expect(missCountsSinceClear(null, null)).toBe(true)
  })

  it('counts a miss marked after the last clear', () => {
    expect(missCountsSinceClear(new Date('2026-11-25T12:00:00Z'), cleared)).toBe(true)
  })

  it('does not count a miss marked before the last clear: the clear already forgave it', () => {
    expect(missCountsSinceClear(new Date('2026-11-10T12:00:00Z'), cleared)).toBe(false)
  })

  it('a miss with no mark time predates the field, so it predates any recorded clear', () => {
    expect(missCountsSinceClear(null, cleared)).toBe(false)
  })

  it('miss A, B (paused) → clear → miss C (count 1) → undo A: the count stays 1', () => {
    const limit = 2
    const tA = new Date('2026-11-01T12:00:00Z')
    const tB = new Date('2026-11-08T12:00:00Z')
    const tClear = new Date('2026-11-10T12:00:00Z')
    const tC = new Date('2026-11-15T12:00:00Z')
    let client = { noShowCount: 0, bookingPaused: false, pauseClearedAt: null as Date | null }
    client = { ...client, ...applyNoShow(client, limit) } // A
    client = { ...client, ...applyNoShow(client, limit) } // B
    expect(client).toMatchObject({ noShowCount: 2, bookingPaused: true })
    client = { ...client, ...clearPause(tClear) }
    client = { ...client, ...applyNoShow(client, limit) } // C
    expect(client.noShowCount).toBe(1)
    // Undo A: only a miss newer than the clear comes off the count.
    if (missCountsSinceClear(tA, client.pauseClearedAt)) client = { ...client, ...undoNoShow(client, limit) }
    expect(client).toMatchObject({ noShowCount: 1, bookingPaused: false })
    // Undo C does come off.
    if (missCountsSinceClear(tC, client.pauseClearedAt)) client = { ...client, ...undoNoShow(client, limit) }
    expect(client.noShowCount).toBe(0)
    void tB
  })
})

describe('cancelledOnRemoval', () => {
  const at = { today: '2026-12-01', minute: 600 } // 10:00
  const visit = (over: Partial<{ status: 'BOOKED' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW'; date: string; startMinute: number }>) => ({
    status: 'BOOKED' as const,
    date: '2026-12-04',
    startMinute: 630,
    ...over,
  })

  it('cancels a booked visit on a later day', () => {
    expect(cancelledOnRemoval(visit({}), at)).toBe(true)
  })

  it('cancels a booked visit later today that has not started', () => {
    expect(cancelledOnRemoval(visit({ date: '2026-12-01', startMinute: 630 }), at)).toBe(true)
  })

  it("leaves a visit that has started or passed for Yoyo to mark: it isn't upcoming", () => {
    expect(cancelledOnRemoval(visit({ date: '2026-12-01', startMinute: 600 }), at)).toBe(false)
    expect(cancelledOnRemoval(visit({ date: '2026-11-30' }), at)).toBe(false)
  })

  it('leaves settled visits alone', () => {
    for (const status of ['COMPLETED', 'CANCELLED', 'NO_SHOW'] as const) {
      expect(cancelledOnRemoval(visit({ status }), at)).toBe(false)
    }
  })
})
