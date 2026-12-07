import { describe, expect, it } from 'vitest'
import * as copy from './copy'

// A full Settings-shaped studio, address included, so a builder that leaked
// any studio field it was handed would show up in the address checks below.
const studio = {
  studioName: "Yoyo's",
  ownerName: 'Yoyo',
  address: '123 Example Lane, Springfield',
  addressNote: 'Side door, ring twice.',
  secretPhrase: 'babycakes',
}
const ADDRESS = studio.address

// Every in-app record line in ux-design §6.1 (ADR 0110), built with sample
// variables. There are no texts.
const records: Record<string, string> = {
  bookingConfirmed: copy.bookingConfirmedRecord({
    date: '2026-12-04',
    startMinute: 630,
    serviceName: 'Gel manicure',
    priceCents: 4500,
  }),
  bookingChanged: copy.bookingChangedRecord({ date: '2026-12-05', startMinute: 660 }),
  reminder: copy.reminderRecord({ startMinute: 630, serviceName: 'Gel manicure' }),
  cancelledByClient: copy.cancelledByClientRecord({ date: '2026-12-04' }),
  cancelledByOwner: copy.cancelledByOwnerRecord(studio, { date: '2026-12-04' }),
  requestApproved: copy.requestApprovedRecord(),
  bookingPaused: copy.bookingPausedRecord(studio),
}

const push: Record<string, copy.PushCopy> = {
  requestCard: copy.requestCardPush({ requesterName: 'Jamie Ortiz', confirmed: 1, asked: 2 }),
  newBooking: copy.newBookingPush({ clientName: 'Jamie Ortiz', date: '2026-12-04', startMinute: 630, serviceName: 'Gel manicure' }),
  bookingMoved: copy.bookingMovedPush({ clientName: 'Jamie Ortiz', date: '2026-12-05', startMinute: 660 }),
  ownerCancellation: copy.ownerCancellationPush({ clientName: 'Jamie Ortiz', date: '2026-12-04' }),
  ownerMessage: copy.ownerMessagePush({ clientName: 'Jamie Ortiz', text: 'Running 5 min late' }),
  messageReported: copy.messageReportedPush({ clientName: 'Jamie' }),
  briefing: copy.briefingPush({ visit: { clientName: 'Jamie Ortiz', startMinute: 630, serviceName: 'Gel manicure' }, notes: 1 }),
  unpaidNudge: copy.unpaidNudgePush({ clientName: 'Jamie Ortiz', count: 1 }),
  reminder: copy.reminderPush(studio, { startMinute: 630, serviceName: 'Gel manicure' }),
  messageFromOwner: copy.messageFromOwnerPush(studio, { text: 'See you soon' }),
  memberAsk: copy.memberAskPush({ requesterName: 'Kara Lee' }),
  cancelledByOwner: copy.cancelledByOwnerPush(studio, { date: '2026-12-04' }),
  newMember: copy.newMemberPush({ memberName: 'Lee', inviterName: 'Kara' }),
  bookingConfirmed: copy.bookingConfirmedPush({ date: '2026-12-04', startMinute: 630, serviceName: 'Gel manicure' }),
  bookingChanged: copy.bookingChangedPush({ date: '2026-12-05', startMinute: 660 }),
  cancelledByClient: copy.cancelledByClientPush({ date: '2026-12-04' }),
  bookingPaused: copy.bookingPausedPush(studio),
  requestApproved: copy.requestApprovedPush(),
  requestDeclined: copy.requestDeclinedPush(studio),
}

describe('in-app record lines (ux-design §6.1, ADR 0110)', () => {
  it('reads exactly as agreed', () => {
    expect(records.bookingConfirmed).toBe("You're booked for Fri 4 Dec at 10:30am — Gel manicure, $45.")
    expect(records.bookingChanged).toBe('Your visit is now Sat 5 Dec at 11:00am.')
    expect(records.reminder).toBe('See you tomorrow at 10:30am for Gel manicure. The address is in the app.')
    expect(records.cancelledByClient).toBe('Your visit on Fri 4 Dec is cancelled.')
    expect(records.cancelledByOwner).toBe('Yoyo has had to cancel your visit on Fri 4 Dec.')
    expect(records.requestApproved).toBe('Welcome! You can book your first visit now.')
    expect(records.bookingPaused).toBe('We missed you today. Booking is paused for now — message Yoyo to sort it out.')
  })

  it('never contains the address, the arrival note, the secret phrase or a link', () => {
    for (const line of Object.values(records)) {
      expect(line).not.toContain(ADDRESS)
      expect(line).not.toContain(studio.addressNote)
      expect(line).not.toContain(studio.secretPhrase)
      expect(line).not.toMatch(/https?:|nailspa:\/\//)
    }
  })

  it('never tells the reader to tap: a line in the thread is not a button', () => {
    for (const line of Object.values(records)) expect(line).not.toMatch(/\btap\b/i)
  })

  it('uses the owner name from Settings, not a hard-coded one', () => {
    const other = { studioName: 'Nail Spa', ownerName: 'Mai' }
    expect(copy.cancelledByOwnerRecord(other, { date: '2026-12-04' })).toBe('Mai has had to cancel your visit on Fri 4 Dec.')
    expect(copy.bookingPausedRecord(other)).toContain('message Mai')
  })

  it('shows cents only when the price has them', () => {
    expect(
      copy.bookingConfirmedRecord({ date: '2026-12-04', startMinute: 630, serviceName: 'Gel manicure', priceCents: 4550 })
    ).toContain('$45.50.')
  })

  it('there are no text builders left (ADR 0110)', () => {
    expect(Object.keys(copy).filter((name) => /Text$/.test(name))).toEqual([])
  })
})

describe('push copy (ux-design §6.2)', () => {
  it('the reminder push points at the app and never carries the address, even with one set (ADR 0110)', () => {
    const p = copy.reminderPush(studio, { startMinute: 630, serviceName: 'Gel manicure' })
    expect(p.body).toContain('The address is in the app.')
    expect(p.title + p.body).not.toContain(ADDRESS)
    expect(p.title + p.body).not.toContain(studio.addressNote)
  })

  it('never contains the address (lock-screen privacy)', () => {
    for (const p of Object.values(push)) {
      expect(p.title + p.body).not.toContain(ADDRESS)
      expect(p.title + p.body).not.toContain(studio.addressNote)
    }
  })

  it('reads exactly as agreed', () => {
    expect(push.requestCard).toEqual({ title: 'New request', body: 'Jamie Ortiz — 1 of 2 confirmed. Tap to decide.' })
    expect(push.newMember).toEqual({ title: 'New member', body: 'Lee, via Kara' })
    expect(push.newBooking).toEqual({ title: 'New booking', body: 'Jamie · Fri 4 Dec, 10:30am · Gel manicure' })
    expect(push.bookingMoved).toEqual({ title: 'Booking moved', body: 'Jamie moved to Sat 5 Dec, 11:00am' })
    expect(push.ownerCancellation).toEqual({ title: 'Cancelled', body: "Jamie cancelled Fri 4 Dec. That day's open again." })
    expect(push.ownerMessage).toEqual({ title: 'Jamie Ortiz', body: 'Running 5 min late' })
    expect(push.messageReported).toEqual({ title: 'Message reported', body: 'Jamie reported one of your messages. Tap to see it.' })
    expect(push.briefing).toEqual({ title: 'Tomorrow', body: 'Jamie at 10:30am — Gel manicure. 1 note.' })
    expect(push.unpaidNudge).toEqual({ title: 'Payment', body: 'Did Jamie pay today? Tap to mark it.' })
    expect(push.reminder).toEqual({ title: 'See you tomorrow', body: '10:30am · Gel manicure. The address is in the app.' })
    expect(push.messageFromOwner).toEqual({ title: 'Yoyo', body: 'See you soon' })
    expect(push.memberAsk).toEqual({ title: 'Quick question', body: 'Does Kara Lee know you? Tap to answer.' })
    expect(push.cancelledByOwner).toEqual({
      title: 'Visit cancelled',
      body: 'Yoyo has had to cancel your visit on Fri 4 Dec. Tap to pick another day.',
    })
    expect(push.bookingConfirmed).toEqual({ title: "You're booked", body: 'Fri 4 Dec, 10:30am · Gel manicure' })
    expect(push.bookingChanged).toEqual({ title: 'Visit moved', body: 'Now Sat 5 Dec, 11:00am. See you then!' })
    expect(push.cancelledByClient).toEqual({
      title: 'Visit cancelled',
      body: 'Your visit on Fri 4 Dec is cancelled. Book again anytime.',
    })
    expect(push.bookingPaused).toEqual({ title: 'Booking paused', body: 'We missed you today. Message Yoyo to sort it out.' })
    expect(push.requestApproved).toEqual({ title: 'Welcome!', body: 'You can book your first visit now.' })
    expect(push.requestDeclined).toEqual({
      title: "Yoyo's",
      body: "Thanks for your interest. Yoyo isn't able to take new clients right now.",
    })
  })

  it('briefing: nobody booked, and plural notes', () => {
    expect(copy.briefingPush({ visit: null, notes: 0 })).toEqual({ title: 'Tomorrow', body: 'No one booked tomorrow.' })
    expect(
      copy.briefingPush({ visit: { clientName: 'Jamie', startMinute: 600, serviceName: 'Spa pedicure' }, notes: 2 }).body
    ).toBe('Jamie at 10:00am — Spa pedicure. 2 notes.')
    expect(
      copy.briefingPush({ visit: { clientName: 'Jamie', startMinute: 600, serviceName: 'Spa pedicure' }, notes: 0 }).body
    ).toBe('Jamie at 10:00am — Spa pedicure.')
  })

  it('unpaid nudge: more than one visit names the first and counts the rest', () => {
    expect(copy.unpaidNudgePush({ clientName: 'Jamie Ortiz', count: 2 })).toEqual({
      title: 'Payment',
      body: 'Did Jamie and 1 other pay today? Tap to mark them.',
    })
    expect(copy.unpaidNudgePush({ clientName: 'Jamie Ortiz', count: 3 }).body).toBe(
      'Did Jamie and 2 others pay today? Tap to mark them.'
    )
  })

  it('message previews are the first 100 characters', () => {
    const long = 'x'.repeat(150)
    expect(copy.ownerMessagePush({ clientName: 'Jamie Ortiz', text: long }).body).toBe(`${'x'.repeat(99)}…`)
    expect(copy.messageFromOwnerPush(studio, { text: long }).body).toHaveLength(100)
    expect(copy.messageFromOwnerPush(studio, { text: 'x'.repeat(100) }).body).toBe('x'.repeat(100))
  })
})
