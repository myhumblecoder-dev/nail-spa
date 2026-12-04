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

const link = 'nailspa://bookings/bk_1'

// Every SMS in ux-design §6.1 that the studio sends (the code text is Twilio
// Verify's own template, ADR 0049), built with sample variables.
const sms: Record<string, string> = {
  invite: copy.inviteText(studio, { inviterName: 'Kara Lee', expiresOn: '2026-12-04', link: 'nailspa://i/ABC' }),
  bookingConfirmation: copy.bookingConfirmationText(studio, {
    date: '2026-12-04',
    startMinute: 630,
    serviceName: 'Gel manicure',
    priceCents: 4500,
    link,
  }),
  bookingChanged: copy.bookingChangedText(studio, { date: '2026-12-05', startMinute: 660 }),
  reminder: copy.reminderText(studio, { startMinute: 630, serviceName: 'Gel manicure', link }),
  cancelledByClient: copy.cancelledByClientText(studio, { date: '2026-12-04', link: 'nailspa://book' }),
  cancelledByOwner: copy.cancelledByOwnerText(studio, { date: '2026-12-04', link: 'nailspa://book' }),
  memberConfirmationAsk: copy.memberConfirmationAskText(studio, { requesterName: 'Kara Lee', link: 'nailspa://m/c1' }),
  requestApproved: copy.requestApprovedText(studio, { link: 'nailspa://book' }),
  requestDeclined: copy.requestDeclinedText(studio),
  removed: copy.removedText(studio),
  bookingPaused: copy.bookingPausedText(studio),
  signInAdded: copy.signInAddedText(studio),
  messageReply: copy.messageReplyText(studio, { link: 'nailspa://messages' }),
  unpaidNudge: copy.unpaidNudgeText(studio, { clientName: 'Jamie Ortiz', count: 1 }),
  briefing: copy.briefingText(studio, {
    visit: { clientName: 'Jamie Ortiz', startMinute: 630, serviceName: 'Gel manicure' },
    notes: 1,
  }),
  briefingNobody: copy.briefingText(studio, { visit: null, notes: 0 }),
  requestCard: copy.requestCardText(studio, { requesterName: 'Jamie Ortiz', confirmed: 1, asked: 2 }),
}

const push: Record<string, copy.PushCopy> = {
  requestCard: copy.requestCardPush({ requesterName: 'Jamie Ortiz', confirmed: 1, asked: 2 }),
  newBooking: copy.newBookingPush({ clientName: 'Jamie Ortiz', date: '2026-12-04', startMinute: 630, serviceName: 'Gel manicure' }),
  bookingMoved: copy.bookingMovedPush({ clientName: 'Jamie Ortiz', date: '2026-12-05', startMinute: 660 }),
  ownerCancellation: copy.ownerCancellationPush({ clientName: 'Jamie Ortiz', date: '2026-12-04' }),
  ownerMessage: copy.ownerMessagePush({ clientName: 'Jamie Ortiz', text: 'Running 5 min late' }),
  briefing: copy.briefingPush({ visit: { clientName: 'Jamie Ortiz', startMinute: 630, serviceName: 'Gel manicure' }, notes: 1 }),
  unpaidNudge: copy.unpaidNudgePush({ clientName: 'Jamie Ortiz', count: 1 }),
  reminder: copy.reminderPush(studio, { startMinute: 630, serviceName: 'Gel manicure' }),
  messageFromOwner: copy.messageFromOwnerPush(studio, { text: 'See you soon' }),
  memberAsk: copy.memberAskPush({ requesterName: 'Kara Lee' }),
  cancelledByOwner: copy.cancelledByOwnerPush(studio, { date: '2026-12-04' }),
  ownerSignInAdded: copy.ownerSignInAddedPush(studio),
}

describe('SMS copy (ux-design §6.1)', () => {
  it.each(Object.entries(sms))('%s starts with the studio name', (_name, text) => {
    expect(text.startsWith(`${studio.studioName}: `)).toBe(true)
  })

  it.each(Object.entries(sms).filter(([name]) => name !== 'reminder'))(
    '%s never contains the address',
    (_name, text) => {
      expect(text).not.toContain(ADDRESS)
      expect(text).not.toContain(studio.addressNote)
    }
  )

  it('never leaks the secret phrase', () => {
    for (const text of Object.values(sms)) expect(text).not.toContain(studio.secretPhrase)
  })

  it('reads exactly as agreed', () => {
    expect(sms.invite).toBe(
      "Yoyo's: Kara Lee invited you to book nails with Yoyo. Your personal link (expires Fri 4 Dec): nailspa://i/ABC"
    )
    expect(sms.bookingConfirmation).toBe(
      "Yoyo's: you're booked for Fri 4 Dec at 10:30am — Gel manicure, $45. We'll text the address the day before. Change or cancel: nailspa://bookings/bk_1"
    )
    expect(sms.bookingChanged).toBe("Yoyo's: your visit is now Sat 5 Dec at 11:00am. See you then!")
    expect(sms.reminder).toBe(
      "Yoyo's: see you tomorrow at 10:30am for Gel manicure. Address: 123 Example Lane, Springfield. Side door, ring twice. Need to change? nailspa://bookings/bk_1"
    )
    expect(sms.cancelledByClient).toBe("Yoyo's: your visit on Fri 4 Dec is cancelled. Book again anytime: nailspa://book")
    expect(sms.cancelledByOwner).toBe(
      "Yoyo's: sorry, Yoyo has had to cancel your visit on Fri 4 Dec. Pick another day here: nailspa://book"
    )
    expect(sms.memberConfirmationAsk).toBe(
      "Yoyo's: Kara Lee has asked to join and says you know each other. Is that right? nailspa://m/c1"
    )
    expect(sms.requestApproved).toBe("Yoyo's: welcome! You can book your first visit here: nailspa://book")
    expect(sms.requestDeclined).toBe("Yoyo's: thanks for your interest. Yoyo isn't able to take new clients right now.")
    expect(sms.removed).toBe(
      "Yoyo's: your account has been closed and upcoming visits cancelled. Thanks for coming in."
    )
    expect(sms.signInAdded).toBe(
      "Yoyo's: a new sign-in was added to your Yoyo's account. If this wasn't you, message Yoyo."
    )
    expect(push.ownerSignInAdded).toEqual({
      title: 'New sign-in',
      body: "A new sign-in was added to your Yoyo's account.",
    })
    expect(sms.messageReply).toBe("Yoyo's: Yoyo replied to your message. nailspa://messages")
    expect(sms.bookingPaused).toBe(
      "Yoyo's: we missed you today. Booking is paused for now — message Yoyo in the app to sort it out."
    )
  })

  it("the owner's unpaid-nudge text is worded for a text, not a push: nothing to tap (ADR 0100)", () => {
    expect(sms.unpaidNudge).toBe("Yoyo's: did Jamie pay today? If so, mark it paid in the app.")
    expect(copy.unpaidNudgeText(studio, { clientName: 'Jamie Ortiz', count: 2 })).toBe(
      "Yoyo's: did Jamie and 1 other pay today? If so, mark them paid in the app."
    )
    expect(copy.unpaidNudgeText(studio, { clientName: 'Jamie Ortiz', count: 3 })).toBe(
      "Yoyo's: did Jamie and 2 others pay today? If so, mark them paid in the app."
    )
  })

  it("the owner's briefing text is worded for a text: where to read it, never the notes themselves (ADR 0102)", () => {
    expect(sms.briefing).toBe("Yoyo's: tomorrow, Jamie at 10:30am — Gel manicure. Your briefing and 1 note are in the app.")
    expect(sms.briefingNobody).toBe("Yoyo's: no one booked tomorrow.")
    const visit = { clientName: 'Jamie', startMinute: 600, serviceName: 'Spa pedicure' }
    expect(copy.briefingText(studio, { visit, notes: 0 })).toBe(
      "Yoyo's: tomorrow, Jamie at 10:00am — Spa pedicure. Your briefing is in the app."
    )
    expect(copy.briefingText(studio, { visit, notes: 3 })).toBe(
      "Yoyo's: tomorrow, Jamie at 10:00am — Spa pedicure. Your briefing and 3 notes are in the app."
    )
  })

  it("the owner's request-card text is worded for a text: where to decide, nothing to tap (ADR 0108)", () => {
    expect(sms.requestCard).toBe("Yoyo's: new request from Jamie Ortiz — 1 of 2 confirmed. Decide in the app.")
    expect(copy.requestCardText(studio, { requesterName: 'Kara Lee', confirmed: 0, asked: 1 })).toBe(
      "Yoyo's: new request from Kara Lee — 0 of 1 confirmed. Decide in the app."
    )
  })

  it('no text tells the reader to tap: a text has nothing to tap but a link', () => {
    for (const text of Object.values(sms)) expect(text).not.toMatch(/\btap\b/i)
  })

  it('uses the studio and owner names from Settings, not hard-coded ones', () => {
    const other = { studioName: 'Nail Spa', ownerName: 'Mai' }
    expect(copy.requestDeclinedText(other)).toBe(
      "Nail Spa: thanks for your interest. Mai isn't able to take new clients right now."
    )
  })

  it('shows cents only when the price has them', () => {
    const text = copy.bookingConfirmationText(studio, {
      date: '2026-12-04',
      startMinute: 630,
      serviceName: 'Gel manicure',
      priceCents: 4550,
      link,
    })
    expect(text).toContain('$45.50.')
  })

  it('reminder without an address on file or arrival notes still reads cleanly', () => {
    expect(
      copy.reminderText(
        { studioName: "Yoyo's", ownerName: 'Yoyo', address: null, addressNote: null },
        { startMinute: 630, serviceName: 'Gel manicure', link }
      )
    ).toBe("Yoyo's: see you tomorrow at 10:30am for Gel manicure. Need to change? nailspa://bookings/bk_1")
    expect(
      copy.reminderText({ ...studio, addressNote: '' }, { startMinute: 630, serviceName: 'Gel manicure', link })
    ).toBe(
      "Yoyo's: see you tomorrow at 10:30am for Gel manicure. Address: 123 Example Lane, Springfield. Need to change? nailspa://bookings/bk_1"
    )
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
    expect(push.newBooking).toEqual({ title: 'New booking', body: 'Jamie · Fri 4 Dec, 10:30am · Gel manicure' })
    expect(push.bookingMoved).toEqual({ title: 'Booking moved', body: 'Jamie moved to Sat 5 Dec, 11:00am' })
    expect(push.ownerCancellation).toEqual({ title: 'Cancelled', body: "Jamie cancelled Fri 4 Dec. That day's open again." })
    expect(push.ownerMessage).toEqual({ title: 'Jamie Ortiz', body: 'Running 5 min late' })
    expect(push.briefing).toEqual({ title: 'Tomorrow', body: 'Jamie at 10:30am — Gel manicure. 1 note.' })
    expect(push.unpaidNudge).toEqual({ title: 'Payment', body: 'Did Jamie pay today? Tap to mark it.' })
    expect(push.reminder).toEqual({ title: 'See you tomorrow', body: '10:30am · Gel manicure. The address is in the app.' })
    expect(push.messageFromOwner).toEqual({ title: 'Yoyo', body: 'See you soon' })
    expect(push.memberAsk).toEqual({ title: 'Quick question', body: 'Does Kara Lee know you? Tap to answer.' })
    expect(push.cancelledByOwner).toEqual({
      title: 'Visit cancelled',
      body: 'Yoyo has had to cancel your visit on Fri 4 Dec. Tap to pick another day.',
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
