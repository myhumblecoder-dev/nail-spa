import { describe, it, expect } from 'vitest'
import { datesFor, dayState, menuIssue, startsFor } from './availability'
import { addDays } from './booking'

const settings = { dayStartMinute: 540, dayEndMinute: 840, slotStepMinutes: 30, bookingWindowDays: 28 }
const today = '2026-12-01'
const none = new Set<string>()

const gel = { id: 'svc_gel', durationMinutes: 60 }
const polish = { id: 'svc_polish', durationMinutes: 45 }
const fullset = { id: 'svc_fullset', durationMinutes: 90 }
const menu = [gel, polish, fullset]

describe('startsFor', () => {
  it('offers a 90-minute service from 9:00 to 12:30 and never at 13:00 (it must end by 14:00)', () => {
    const starts = startsFor([fullset], settings)
    expect(starts.map((s) => s.minute)).toEqual([540, 570, 600, 630, 660, 690, 720, 750])
    expect(starts.find((s) => s.minute === 780)).toBeUndefined()
  })

  it('lists, at each start, the ids of the services that end by close, in menu order', () => {
    const starts = startsFor([gel, polish, fullset], settings)
    expect(starts.find((s) => s.minute === 750)).toEqual({ minute: 750, serviceIds: ['svc_gel', 'svc_polish', 'svc_fullset'] })
    expect(starts.find((s) => s.minute === 780)).toEqual({ minute: 780, serviceIds: ['svc_gel', 'svc_polish'] })
  })

  it('offers a time only if some service fits, ordered by minute', () => {
    const starts = startsFor([fullset, polish], settings)
    expect(starts.at(-1)).toEqual({ minute: 780, serviceIds: ['svc_polish'] })
    expect(starts.map((s) => s.minute)).toEqual([...starts.map((s) => s.minute)].sort((a, b) => a - b))
    expect(starts.find((s) => s.minute === 810)).toBeUndefined()
  })

  it('offers nothing when no service fits the day or there are no services', () => {
    expect(startsFor([{ id: 'long', durationMinutes: 400 }], settings)).toEqual([])
    expect(startsFor([], settings)).toEqual([])
  })
})

describe('datesFor', () => {
  it('lists every date from tomorrow to the window end, never today', () => {
    const dates = datesFor({ today, services: menu, closedDays: none, heldDays: none, settings })
    expect(dates).toHaveLength(28)
    expect(dates[0]).toEqual({ date: '2026-12-02', state: 'bookable' })
    expect(dates.at(-1)).toEqual({ date: addDays(today, 28), state: 'bookable' })
    expect(dates.map((d) => d.date)).not.toContain(today)
  })

  it('marks closed and taken days, and closed wins over taken', () => {
    const tomorrow = addDays(today, 1)
    const sunday = '2026-12-06'
    const dates = datesFor({
      today,
      services: menu,
      closedDays: new Set([sunday, '2026-12-10']),
      heldDays: new Set([tomorrow, '2026-12-10']),
      settings,
    })
    const state = (d: string) => dates.find((x) => x.date === d)?.state
    expect(state(tomorrow)).toBe('taken')
    expect(state(sunday)).toBe('closed')
    expect(state('2026-12-10')).toBe('closed')
    expect(state(addDays(today, 3))).toBe('bookable')
  })

  it('clamps from and to to tomorrow → window end', () => {
    const dates = datesFor({ today, from: addDays(today, -5), to: addDays(today, 60), services: menu, closedDays: none, heldDays: none, settings })
    expect(dates[0].date).toBe(addDays(today, 1))
    expect(dates.at(-1)!.date).toBe(addDays(today, 28))
  })

  it('narrows to from..to inside the window', () => {
    const dates = datesFor({ today, from: '2026-12-05', to: '2026-12-07', services: menu, closedDays: none, heldDays: none, settings })
    expect(dates.map((d) => d.date)).toEqual(['2026-12-05', '2026-12-06', '2026-12-07'])
  })

  it('is empty when from is after to, or the range misses the window', () => {
    expect(datesFor({ today, from: '2026-12-07', to: '2026-12-05', services: menu, closedDays: none, heldDays: none, settings })).toEqual([])
    expect(datesFor({ today, from: '2027-03-01', services: menu, closedDays: none, heldDays: none, settings })).toEqual([])
  })

  it('carries only date and state: never who holds a day', () => {
    const dates = datesFor({ today, services: menu, closedDays: none, heldDays: new Set([addDays(today, 1)]), settings })
    for (const d of dates) expect(Object.keys(d).sort()).toEqual(['date', 'state'])
  })

  it('walks a DST change one calendar day at a time (fall back, New York 2026-11-01)', () => {
    const dates = datesFor({ today: '2026-10-30', services: menu, closedDays: none, heldDays: none, settings: { ...settings, bookingWindowDays: 4 } })
    expect(dates.map((d) => d.date)).toEqual(['2026-10-31', '2026-11-01', '2026-11-02', '2026-11-03'])
  })

  it('walks the spring-forward day too, and month and year ends', () => {
    const spring = datesFor({ today: '2027-03-13', services: menu, closedDays: none, heldDays: none, settings: { ...settings, bookingWindowDays: 2 } })
    expect(spring.map((d) => d.date)).toEqual(['2027-03-14', '2027-03-15'])
    const year = datesFor({ today: '2026-12-30', services: menu, closedDays: none, heldDays: none, settings: { ...settings, bookingWindowDays: 3 } })
    expect(year.map((d) => d.date)).toEqual(['2026-12-31', '2027-01-01', '2027-01-02'])
  })
})

describe('dayState', () => {
  const ctx = { today, services: menu, closedDays: new Set(['2026-12-06']), heldDays: new Set(['2026-12-02']), settings }

  it('is null for today, the past and beyond the window: none of them can be booked', () => {
    expect(dayState(today, ctx)).toBeNull()
    expect(dayState('2026-11-20', ctx)).toBeNull()
    expect(dayState(addDays(today, 29), ctx)).toBeNull()
  })

  it('is the window state otherwise, up to and including the last window day', () => {
    expect(dayState('2026-12-02', ctx)).toBe('taken')
    expect(dayState('2026-12-06', ctx)).toBe('closed')
    expect(dayState('2026-12-04', ctx)).toBe('bookable')
    expect(dayState(addDays(today, 28), ctx)).toBe('bookable')
  })

  it('is the same on a DST day as on any other: dates and minutes are wall clock', () => {
    expect(dayState('2026-11-01', { ...ctx, today: '2026-10-31' })).toBe('bookable')
  })
})

describe('no dead-end days (ADR 0067)', () => {
  const tooLong = [{ id: 'long', durationMinutes: 330 }, { id: 'longer', durationMinutes: 400 }]

  it('reports every open day closed when the menu is empty', () => {
    const dates = datesFor({ today, services: [], closedDays: none, heldDays: none, settings })
    expect(dates).toHaveLength(28)
    expect(new Set(dates.map((d) => d.state))).toEqual(new Set(['closed']))
  })

  it('reports every open day closed when every service is too long to end by close', () => {
    const dates = datesFor({ today, services: tooLong, closedDays: none, heldDays: new Set(['2026-12-03']), settings })
    expect(dates.every((d) => d.state === 'closed')).toBe(true)
  })

  it('makes dayState not bookable either, so the [date] route 404s', () => {
    expect(dayState('2026-12-04', { today, services: [], closedDays: none, heldDays: none, settings })).toBe('closed')
    expect(dayState('2026-12-04', { today, services: tooLong, closedDays: none, heldDays: none, settings })).toBe('closed')
  })

  it('stays bookable when just one service fits at just one start', () => {
    const lastOnly = [{ id: 'exact', durationMinutes: 300 }] // 9:00–14:00 exactly
    expect(dayState('2026-12-04', { today, services: lastOnly, closedDays: none, heldDays: none, settings })).toBe('bookable')
  })
})

describe('menuIssue: why nothing is bookable, when the menu is the reason (#197)', () => {
  it('is null when at least one active service fits the day', () => {
    expect(menuIssue(menu, settings)).toBeNull()
    expect(menuIssue([{ id: 'exact', durationMinutes: 300 }], settings)).toBeNull()
  })

  it('is no_services when nothing is on the menu', () => {
    expect(menuIssue([], settings)).toBe('no_services')
  })

  it('is none_fit_hours when every service is too long to end by close', () => {
    expect(menuIssue([{ id: 'long', durationMinutes: 330 }], settings)).toBe('none_fit_hours')
  })

  it('agrees with datesFor: every day closed exactly when there is an issue', () => {
    for (const services of [[], [{ id: 'long', durationMinutes: 330 }], menu]) {
      const allClosed = datesFor({ today, services, closedDays: none, heldDays: none, settings }).every((d) => d.state === 'closed')
      expect(allClosed).toBe(menuIssue(services, settings) !== null)
    }
  })
})
