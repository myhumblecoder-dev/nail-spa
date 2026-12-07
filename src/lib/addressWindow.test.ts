import { describe, it, expect } from 'vitest'
import { addressWindowOpen, addressWindowOpenAt, canShowAddress, hasAddress, DEMO_ADDRESS, REMINDER_HOUR } from './addressWindow'

// Every case is a wall-clock time in New York, written as the instant it is,
// so the conversion through studioTime is part of what is tested.
const TZ = 'America/New_York'
const visit = (date: string, status: 'BOOKED' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW' = 'BOOKED') => ({ date, status })
const open = (booking: ReturnType<typeof visit>, instant: string) => addressWindowOpen(booking, new Date(instant), TZ)

describe('addressWindowOpen (ADR 0110): 17:00 the day before until 23:59 on the visit day', () => {
  const thu = visit('2026-12-10')

  it('is closed at 16:59 the day before and open at 17:00', () => {
    expect(open(thu, '2026-12-09T16:59:00-05:00')).toBe(false)
    expect(open(thu, '2026-12-09T17:00:00-05:00')).toBe(true)
  })

  it('is open all through the visit day, 00:00 to 23:59', () => {
    expect(open(thu, '2026-12-10T00:00:00-05:00')).toBe(true)
    expect(open(thu, '2026-12-10T23:59:00-05:00')).toBe(true)
  })

  it('is closed from 00:00 the day after', () => {
    expect(open(thu, '2026-12-11T00:00:00-05:00')).toBe(false)
  })

  it('is closed two days before, even late in the evening', () => {
    expect(open(thu, '2026-12-08T23:00:00-05:00')).toBe(false)
  })

  it('is closed for a cancelled visit or a no-show, even on the day', () => {
    for (const status of ['CANCELLED', 'NO_SHOW'] as const) {
      expect(open(visit('2026-12-10', status), '2026-12-09T17:00:00-05:00')).toBe(false)
      expect(open(visit('2026-12-10', status), '2026-12-10T09:00:00-05:00')).toBe(false)
    }
  })

  it('is open for a completed visit on the visit day only, not the evening before', () => {
    const done = visit('2026-12-10', 'COMPLETED')
    expect(open(done, '2026-12-09T18:00:00-05:00')).toBe(false)
    expect(open(done, '2026-12-10T12:00:00-05:00')).toBe(true)
    expect(open(done, '2026-12-11T00:00:00-05:00')).toBe(false)
  })

  it('keeps 17:00 wall clock on the spring-forward day (2026-03-08)', () => {
    // 17:00 EDT on 8 March is 21:00 UTC; a fixed offset would open it at 22:00 UTC.
    const mon = visit('2026-03-09')
    expect(open(mon, '2026-03-08T20:59:00Z')).toBe(false)
    expect(open(mon, '2026-03-08T21:00:00Z')).toBe(true)
    // A visit on the change day itself: open until its own 23:59 EDT.
    const sun = visit('2026-03-08')
    expect(open(sun, '2026-03-09T03:59:00Z')).toBe(true)
    expect(open(sun, '2026-03-09T04:00:00Z')).toBe(false)
  })

  it('keeps 17:00 wall clock on the fall-back day (2026-11-01)', () => {
    // 17:00 EST on 1 November is 22:00 UTC.
    const mon = visit('2026-11-02')
    expect(open(mon, '2026-11-01T21:59:00Z')).toBe(false)
    expect(open(mon, '2026-11-01T22:00:00Z')).toBe(true)
    const sun = visit('2026-11-01')
    expect(open(sun, '2026-11-02T04:59:00Z')).toBe(true)
    expect(open(sun, '2026-11-02T05:00:00Z')).toBe(false)
  })

  it('opens at the reminder hour, so the push and the button arrive together', () => {
    expect(addressWindowOpenAt(thu, { today: '2026-12-09', minute: REMINDER_HOUR * 60 - 1 })).toBe(false)
    expect(addressWindowOpenAt(thu, { today: '2026-12-09', minute: REMINDER_HOUR * 60 })).toBe(true)
  })
})

describe('canShowAddress: who sees the control (ADR 0110, owner ruling on the demo account)', () => {
  const real = { isDemo: false, addressSet: true }
  const demo = { isDemo: true, addressSet: true }
  // Visit on Thu 10 Dec.
  const twoDaysBefore = { today: '2026-12-08', minute: 9 * 60 }

  it('a real client: the window, and only with an address on file', () => {
    expect(canShowAddress(visit('2026-12-10'), twoDaysBefore, real)).toBe(false)
    expect(canShowAddress(visit('2026-12-10'), { today: '2026-12-09', minute: 1019 }, real)).toBe(false)
    expect(canShowAddress(visit('2026-12-10'), { today: '2026-12-09', minute: 1020 }, real)).toBe(true)
    expect(canShowAddress(visit('2026-12-10'), { today: '2026-12-10', minute: 600 }, { ...real, addressSet: false })).toBe(false)
    expect(canShowAddress(visit('2026-12-10', 'COMPLETED'), { today: '2026-12-10', minute: 600 }, real)).toBe(true)
  })

  it('the demo account: any upcoming BOOKED visit, at any time of day', () => {
    expect(canShowAddress(visit('2026-12-10'), twoDaysBefore, demo)).toBe(true)
    expect(canShowAddress(visit('2026-12-30'), { today: '2026-12-08', minute: 0 }, demo)).toBe(true)
    expect(canShowAddress(visit('2026-12-10'), { today: '2026-12-10', minute: 1439 }, demo)).toBe(true)
  })

  it('the demo account does not need a studio address (it gets the placeholder)', () => {
    expect(canShowAddress(visit('2026-12-10'), twoDaysBefore, { isDemo: true, addressSet: false })).toBe(true)
  })

  it('the demo account: never a past, cancelled, no-show or completed visit', () => {
    expect(canShowAddress(visit('2026-12-07'), twoDaysBefore, demo)).toBe(false)
    expect(canShowAddress(visit('2026-12-10', 'CANCELLED'), twoDaysBefore, demo)).toBe(false)
    expect(canShowAddress(visit('2026-12-10', 'NO_SHOW'), twoDaysBefore, demo)).toBe(false)
    expect(canShowAddress(visit('2026-12-08', 'COMPLETED'), twoDaysBefore, demo)).toBe(false)
  })
})

describe('hasAddress', () => {
  it('needs a non-blank address; a note alone is not one', () => {
    expect(hasAddress({ address: '1 Home St' })).toBe(true)
    expect(hasAddress({ address: null })).toBe(false)
    expect(hasAddress({ address: '   ' })).toBe(false)
  })
})

describe('DEMO_ADDRESS', () => {
  it('is a fixed placeholder that says so', () => {
    expect(DEMO_ADDRESS.address).toBeTruthy()
    expect(DEMO_ADDRESS.addressNote).toMatch(/demo/i)
  })
})
