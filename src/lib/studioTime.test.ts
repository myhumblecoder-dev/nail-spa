import { describe, it, expect } from 'vitest'
import * as booking from './booking'
import {
  todayInStudio,
  studioInstant,
  studioDateAndMinute,
  formatStudioDate,
  addDays,
  formatTime,
  isStudioDate,
  studioMonthStart,
} from './studioTime'

const NY = 'America/New_York'

describe('studioInstant', () => {
  it('keeps 10:00 at 10:00 across the March 2026 spring-forward', () => {
    // Clocks jump 02:00 → 03:00 on 8 Mar 2026; 10:00 that day is EDT (-04:00).
    expect(studioInstant('2026-03-07', 600, NY).toISOString()).toBe('2026-03-07T15:00:00.000Z')
    expect(studioInstant('2026-03-08', 600, NY).toISOString()).toBe('2026-03-08T14:00:00.000Z')
  })

  it('keeps 10:00 at 10:00 across the November 2026 fall-back', () => {
    // Clocks fall 02:00 → 01:00 on 1 Nov 2026; 10:00 that day is EST (-05:00).
    expect(studioInstant('2026-10-31', 600, NY).toISOString()).toBe('2026-10-31T14:00:00.000Z')
    expect(studioInstant('2026-11-01', 600, NY).toISOString()).toBe('2026-11-01T15:00:00.000Z')
  })

  it('converts a time just after the spring-forward gap with the new offset', () => {
    // 03:30 on 8 Mar 2026 is EDT, but the same wall time read as UTC (03:30Z)
    // is still EST in New York. A one-step offset lookup gives 08:30Z.
    expect(studioInstant('2026-03-08', 210, NY).toISOString()).toBe('2026-03-08T07:30:00.000Z')
  })

  it('takes the first occurrence of a time repeated by the fall-back', () => {
    // 01:30 on 1 Nov 2026 happens twice: 05:30Z (EDT) and 06:30Z (EST).
    expect(studioInstant('2026-11-01', 90, NY).toISOString()).toBe('2026-11-01T05:30:00.000Z')
  })

  it('converts a time just after the fall-back with the new offset', () => {
    // 03:00 on 1 Nov 2026 is EST, but 03:00Z is still EDT in New York. A
    // one-step offset lookup gives 07:00Z (02:00 EST).
    expect(studioInstant('2026-11-01', 180, NY).toISOString()).toBe('2026-11-01T08:00:00.000Z')
  })

  it('handles midnight and the last minute of the day', () => {
    expect(studioInstant('2026-12-01', 0, NY).toISOString()).toBe('2026-12-01T05:00:00.000Z')
    expect(studioInstant('2026-12-01', 1439, NY).toISOString()).toBe('2026-12-02T04:59:00.000Z')
  })

  it('uses the zone it is given', () => {
    expect(studioInstant('2026-07-01', 540, 'Europe/London').toISOString()).toBe(
      '2026-07-01T08:00:00.000Z'
    )
  })

  it('rejects a malformed date or an out-of-range minute', () => {
    expect(() => studioInstant('2026-3-8', 600, NY)).toThrow()
    expect(() => studioInstant('2026-03-08', 1440, NY)).toThrow()
    expect(() => studioInstant('2026-03-08', -1, NY)).toThrow()
    expect(() => studioInstant('2026-03-08', 1.5, NY)).toThrow()
  })
})

describe('studioDateAndMinute', () => {
  it('is the inverse of studioInstant on both DST days', () => {
    for (const date of ['2026-03-08', '2026-11-01']) {
      expect(studioDateAndMinute(studioInstant(date, 600, NY), NY)).toEqual({ date, minute: 600 })
    }
  })

  it('maps the instants either side of studio midnight to different days', () => {
    expect(studioDateAndMinute(new Date('2026-12-02T04:59:59Z'), NY)).toEqual({
      date: '2026-12-01',
      minute: 1439,
    })
    expect(studioDateAndMinute(new Date('2026-12-02T05:00:00Z'), NY)).toEqual({
      date: '2026-12-02',
      minute: 0,
    })
  })

  it('reads the wall clock straight through the DST jumps', () => {
    // 06:59Z on 8 Mar is 01:59 EST; one minute later is 03:00 EDT.
    expect(studioDateAndMinute(new Date('2026-03-08T06:59:00Z'), NY)).toEqual({
      date: '2026-03-08',
      minute: 119,
    })
    expect(studioDateAndMinute(new Date('2026-03-08T07:00:00Z'), NY)).toEqual({
      date: '2026-03-08',
      minute: 180,
    })
  })
})

describe('todayInStudio', () => {
  it('is still yesterday in the studio just after midnight UTC', () => {
    expect(todayInStudio(new Date('2026-12-02T03:30:00Z'), NY)).toBe('2026-12-01')
  })

  it('turns over at studio midnight, not UTC midnight', () => {
    expect(todayInStudio(new Date('2026-12-02T04:59:59Z'), NY)).toBe('2026-12-01')
    expect(todayInStudio(new Date('2026-12-02T05:00:00Z'), NY)).toBe('2026-12-02')
  })

  it('turns over at studio midnight in summer time too', () => {
    expect(todayInStudio(new Date('2026-07-02T03:59:59Z'), NY)).toBe('2026-07-01')
    expect(todayInStudio(new Date('2026-07-02T04:00:00Z'), NY)).toBe('2026-07-02')
  })
})

describe('formatStudioDate', () => {
  it('reads as weekday, day, month', () => {
    expect(formatStudioDate('2025-12-04')).toBe('Thu 4 Dec')
    expect(formatStudioDate('2026-12-04')).toBe('Fri 4 Dec')
    expect(formatStudioDate('2026-03-08')).toBe('Sun 8 Mar')
  })

  it('does not depend on the host zone (the date is already studio-local)', () => {
    // A date string has no instant; formatting it must never shift it a day.
    expect(formatStudioDate('2026-01-01')).toBe('Thu 1 Jan')
    expect(formatStudioDate('2026-12-31')).toBe('Thu 31 Dec')
  })

  it('rejects a malformed date', () => {
    expect(() => formatStudioDate('Dec 4')).toThrow()
  })
})

describe('re-exports', () => {
  it('shares addDays and formatTime with booking.ts rather than duplicating them', () => {
    expect(addDays).toBe(booking.addDays)
    expect(formatTime).toBe(booking.formatTime)
  })
})

describe('isStudioDate', () => {
  it('accepts a real YYYY-MM-DD calendar date', () => {
    expect(isStudioDate('2026-12-01')).toBe(true)
    expect(isStudioDate('2028-02-29')).toBe(true)
  })

  it('rejects anything else, including dates that roll over', () => {
    for (const bad of ['2026-02-30', '2026-13-01', '2026-12-1', '20261201', '2026-12-01T00:00:00Z', '', 'today']) {
      expect(isStudioDate(bad)).toBe(false)
    }
  })
})

describe('studioMonthStart', () => {
  it('is 00:00 on the 1st in the studio, not in UTC', () => {
    // 03:30Z on 1 Dec is still 30 Nov in New York: the month is November.
    expect(studioMonthStart(new Date('2026-12-01T03:30:00Z'), NY).toISOString()).toBe('2026-11-01T04:00:00.000Z')
    expect(studioMonthStart(new Date('2026-12-01T05:00:00Z'), NY).toISOString()).toBe('2026-12-01T05:00:00.000Z')
  })

  it('follows the offset in force on the 1st (EDT in October, EST in December)', () => {
    expect(studioMonthStart(new Date('2026-10-20T12:00:00Z'), NY).toISOString()).toBe('2026-10-01T04:00:00.000Z')
  })
})
