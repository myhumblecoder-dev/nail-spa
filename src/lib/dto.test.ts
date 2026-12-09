import { describe, it, expect } from 'vitest'
import type { RequestStatus } from './membership'
import {
  meDto,
  ME_SELECT,
  type MeUser,
  studioDto,
  serviceDto,
  SERVICE_SELECT,
  bookingDto,
  BOOKING_SELECT,
  termsDto,
  levelLabel,
  ownerClientDto,
  OWNER_CLIENT_SELECT,
  ownerNoteDto,
  inviteDto,
  confirmationState,
  confirmationAskDto,
  confirmationDto,
  CONFIRMATION_SELECT,
  ownerRequestCardDto,
  ownerRequestDto,
  OWNER_REQUEST_SELECT,
  messageDto,
  addressDto,
} from './dto'
import { DEMO_ADDRESS } from './addressWindow'

// A real client with an address on file: the usual case.
const REAL = { addressSet: true, isDemo: false }

const verified = new Date('2026-11-01T12:00:00Z')
// Mon 30 Nov 2026, 10:15 in New York.
const sentAt = new Date('2026-11-30T15:15:00Z')
const settings = { termsVersion: 1, timezone: 'America/New_York' }

// A full row's worth of owner-only data, so a DTO that spreads its input leaks
// and fails the test below.
const ownerOnly = {
  invitedBy: { id: 'persona_owner' },
  invitedById: 'persona_owner',
  notes: [{ body: 'prefers almond shape' }],
  noShowCount: 2,
  secretPhrase: 'babycakes',
  address: '1 Home St',
  addressNote: 'side door',
  facts: { said: 'no' },
  email: 'kara@example.com',
  phone: '+15555550101',
}

const kara: MeUser = {
  id: 'persona_l1',
  name: 'Kara Lee',
  role: 'CLIENT',
  status: 'ACTIVE',
  termsVersion: 1,
  depth: 1,
  isDemo: false,
  bookingPaused: false,
  joinRequestCount: 0,
  joinRequest: null,
}

const FORBIDDEN = [
  'invitedBy',
  'invitedById',
  'notes',
  'depth',
  'noShowCount',
  'secretPhrase',
  'address',
  'addressNote',
  'facts',
  'phone',
  'phoneMasked',
  'phoneVerifiedAt',
  'email',
  'status',
]

describe('meDto', () => {
  it('is exactly the documented shape', () => {
    expect(meDto(kara, settings)).toEqual({
      id: 'persona_l1',
      name: 'Kara Lee',
      role: 'CLIENT',
      stage: 'active',
      canInvite: true,
      termsVersionRequired: 1,
      isDemo: false,
      bookingPaused: false,
      requestSentOn: null,
      canWithdrawRequest: false,
    })
  })

  it('never carries owner-only or raw fields, even when handed a full row', () => {
    const settingsRow = { ...settings, secretPhrase: 'babycakes', address: '1 Home St', addressNote: 'side door' }
    const dto = meDto({ ...kara, ...ownerOnly } as MeUser, settingsRow)
    const json = JSON.stringify(dto)

    for (const key of FORBIDDEN) expect(Object.keys(dto)).not.toContain(key)
    for (const value of ['babycakes', '1 Home St', 'side door', 'almond', 'kara@example.com', '+15555550101']) {
      expect(json).not.toContain(value)
    }
  })

  it('lets a level-1 member invite, not a level-2 one', () => {
    expect(meDto({ ...kara, depth: 2 }, settings).canInvite).toBe(false)
  })

  it('never lets anyone invite before they are active', () => {
    expect(meDto({ ...kara, status: 'REMOVED' }, settings).canInvite).toBe(false)
    expect(meDto(kara, { ...settings, termsVersion: 2 }).canInvite).toBe(false)
    expect(meDto({ ...kara, status: 'PENDING', depth: null }, settings).canInvite).toBe(false)
  })

  it('reports the terms version the server wants, and the stage that follows from it', () => {
    const dto = meDto(kara, { ...settings, termsVersion: 2 })
    expect(dto.termsVersionRequired).toBe(2)
    expect(dto.stage).toBe('needs_terms')
  })

  it('carries the join request into the stage', () => {
    const priya = { ...kara, status: 'PENDING' as const, depth: null, joinRequest: { status: 'CONFIRMING' as const, createdAt: sentAt } }
    expect(meDto(priya, settings).stage).toBe('request_pending')
  })

  describe('requestSentOn (#130)', () => {
    const pending = (status: RequestStatus, createdAt = sentAt) =>
      ({ ...kara, status: 'PENDING' as const, depth: null, joinRequest: { status, createdAt } })

    it("is the studio date the requester's own request was sent, for the Request sent screen", () => {
      expect(meDto(pending('CONFIRMING'), settings).requestSentOn).toBe('2026-11-30')
    })

    it("is the studio's date, not UTC's: 03:30Z on 1 Dec is still 30 Nov in New York", () => {
      const lateEvening = new Date('2026-12-01T03:30:00Z')
      expect(meDto(pending('CONFIRMING', lateEvening), settings).requestSentOn).toBe('2026-11-30')
      expect(meDto(pending('CONFIRMING', lateEvening), { ...settings, timezone: 'Europe/London' }).requestSentOn).toBe('2026-12-01')
    })

    it('is the same for every request that looks pending, so a filtered request looks like any other (ADR 0037)', () => {
      for (const status of ['CONFIRMING', 'WITH_OWNER', 'FILTERED', 'APPROVED'] as const) {
        const dto = meDto(pending(status), settings)
        expect(dto.stage).toBe('request_pending')
        expect(dto.requestSentOn).toBe('2026-11-30')
      }
    })

    it('is null once declined: the neutral screen is the same as removed and blocked, with no date (ux §4.2, §5)', () => {
      const dto = meDto(pending('DECLINED'), settings)
      expect(dto.stage).toBe('request_declined')
      expect(dto.requestSentOn).toBeNull()
    })

    it('is null at every stage without a pending request of their own', () => {
      expect(meDto(kara, settings).requestSentOn).toBeNull()
      expect(meDto({ ...kara, joinRequest: { status: 'APPROVED', createdAt: sentAt } }, settings).requestSentOn).toBeNull()
      expect(meDto({ ...pending('CONFIRMING'), status: 'REMOVED' }, settings).requestSentOn).toBeNull()
      expect(meDto(pending('CONFIRMING'), { ...settings, termsVersion: 2 }).requestSentOn).toBeNull()
      expect(meDto({ ...kara, status: 'PENDING', depth: null }, settings).requestSentOn).toBeNull()
    })

    it('is a date only, never the instant: the time of day is not shown', () => {
      const json = JSON.stringify(meDto(pending('CONFIRMING'), settings))
      expect(json).not.toContain(sentAt.toISOString())
      expect(json).not.toContain('createdAt')
    })
  })

  describe('canWithdrawRequest (ADR 0119)', () => {
    const pending = (status: RequestStatus, joinRequestCount = 1) =>
      ({ ...kara, status: 'PENDING' as const, depth: null, joinRequestCount, joinRequest: { status, createdAt: sentAt } })

    it('is the same for every request that looks pending, so a filtered one looks like any other (ADR 0037)', () => {
      for (const status of ['CONFIRMING', 'WITH_OWNER', 'FILTERED'] as const) {
        expect(meDto(pending(status), settings).canWithdrawRequest).toBe(true)
        expect(meDto(pending(status, 3), settings).canWithdrawRequest).toBe(false)
      }
    })

    it('is false once declined, and at every other stage', () => {
      expect(meDto(pending('DECLINED'), settings).canWithdrawRequest).toBe(false)
      expect(meDto(kara, settings).canWithdrawRequest).toBe(false)
      expect(meDto({ ...kara, status: 'PENDING', depth: null }, settings).canWithdrawRequest).toBe(false)
      expect(meDto(pending('CONFIRMING'), { ...settings, termsVersion: 2 }).canWithdrawRequest).toBe(false)
    })

    it('says yes or no only: the count itself is not sent', () => {
      expect(JSON.stringify(meDto(pending('CONFIRMING', 2), settings))).not.toContain('joinRequestCount')
    })
  })

  it('has a null name right after a sign-in without one, so the terms screen knows to ask (ADR 0110)', () => {
    const nina = { ...kara, name: null, termsVersion: null, status: 'PENDING' as const, depth: null }
    expect(meDto(nina, settings)).toMatchObject({ name: null, stage: 'needs_terms', canInvite: false })
  })

  it('carries no phone field at all, even for a legacy row that holds one (ADR 0110)', () => {
    const legacy = { ...kara, phone: '+15555550101', phoneVerifiedAt: verified } as MeUser
    const dto = meDto(legacy, settings)
    expect(Object.keys(dto).filter((k) => /phone/i.test(k))).toEqual([])
    expect(JSON.stringify(dto)).not.toContain('0101')
  })

  it("tells the client their own booking is paused, so the app can say so up front (S9.7)", () => {
    expect(meDto({ ...kara, bookingPaused: true }, settings).bookingPaused).toBe(true)
  })

  it('marks the App Review account', () => {
    expect(meDto({ ...kara, isDemo: true, depth: 2 }, settings).isDemo).toBe(true)
  })
})

describe('ME_SELECT', () => {
  it('selects only what meDto needs: nothing owner-only reaches the route', () => {
    const keys = Object.keys(ME_SELECT)
    for (const key of FORBIDDEN.filter((k) => !['status', 'depth'].includes(k))) {
      expect(keys).not.toContain(key)
    }
    // Only the caller's own request, and only its status and sent date: never
    // the names given, the facts, the summary or anyone's answers.
    expect(ME_SELECT.joinRequest).toEqual({ select: { status: true, createdAt: true } })
  })

  it('reads the caller\'s own request count, for canWithdrawRequest (ADR 0119)', () => {
    expect(ME_SELECT).toMatchObject({ joinRequestCount: true })
  })

  it('reads bookingPaused but not noShowCount: the yes/no is the client\'s own, the count is Yoyo\'s', () => {
    expect(ME_SELECT).toMatchObject({ bookingPaused: true })
    expect(Object.keys(ME_SELECT)).not.toContain('noShowCount')
  })
})

describe('studioDto', () => {
  const row = {
    id: 1,
    studioName: 'Nail Spa',
    ownerName: 'Yoyo',
    timezone: 'America/New_York',
    secretPhrase: 'babycakes',
    dayStartMinute: 540,
    dayEndMinute: 840,
    slotStepMinutes: 30,
    bookingWindowDays: 28,
    maxUpcoming: 1,
    noShowLimit: 2,
    inviteTtlDays: 7,
    requestTimeoutHours: 48,
    termsVersion: 1,
    studioTerms: 'terms',
    venmoHandle: 'yoyo-nails',
    address: '1 Home St',
    addressNote: 'side door',
    updatedAt: verified,
  }

  it('is exactly the public studio facts, from the whole settings row', () => {
    expect(studioDto(row)).toEqual({
      studioName: 'Nail Spa',
      ownerName: 'Yoyo',
      timezone: 'America/New_York',
      dayStartMinute: 540,
      dayEndMinute: 840,
      slotStepMinutes: 30,
      bookingWindowDays: 28,
      venmoHandle: 'yoyo-nails',
    })
  })

  it('never carries the address, its note or the phrase (ADR 0068)', () => {
    const json = JSON.stringify(studioDto(row))
    for (const value of ['babycakes', '1 Home St', 'side door']) expect(json).not.toContain(value)
  })
})

describe('serviceDto', () => {
  it('is id, name, price and duration only', () => {
    const row = { id: 'svc_gel', name: 'Gel manicure', priceCents: 4500, durationMinutes: 60, active: true, sortOrder: 0 }
    expect(serviceDto(row)).toEqual({ id: 'svc_gel', name: 'Gel manicure', priceCents: 4500, durationMinutes: 60 })
  })

  it('reads with a select of exactly those fields', () => {
    expect(SERVICE_SELECT).toEqual({ id: true, name: true, priceCents: true, durationMinutes: true })
  })
})

describe('termsDto', () => {
  const row = { termsVersion: 2, studioTerms: 'Cancel by the evening before.', secretPhrase: 'babycakes', address: '1 Home St' }

  it('is the current version, the studio terms and the two platform page paths', () => {
    expect(termsDto(row)).toEqual({
      version: 2,
      studioTerms: 'Cancel by the evening before.',
      platformTermsUrl: '/terms',
      privacyUrl: '/privacy',
    })
  })

  it('never carries the phrase or the address, even when handed the whole row', () => {
    const json = JSON.stringify(termsDto(row))
    for (const value of ['babycakes', '1 Home St']) expect(json).not.toContain(value)
  })
})

describe('bookingDto', () => {
  const row = {
    id: 'bk1',
    date: '2026-12-04',
    startMinute: 630,
    serviceName: 'Gel manicure',
    durationMinutes: 60,
    priceCents: 4500,
    status: 'BOOKED' as const,
    paidAt: null,
  }
  // 1 Dec, 09:00 studio time.
  const at = { today: '2026-12-01', minute: 540 }

  it('is exactly the documented shape', () => {
    expect(bookingDto(row, at, REAL)).toEqual({
      id: 'bk1',
      date: '2026-12-04',
      startMinute: 630,
      serviceName: 'Gel manicure',
      durationMinutes: 60,
      priceCents: 4500,
      status: 'BOOKED',
      paid: false,
      canPay: false,
      canChange: true,
      canShowAddress: false,
    })
  })

  it('reads with a select of exactly what it shows', () => {
    expect(Object.keys(BOOKING_SELECT).sort()).toEqual(
      ['id', 'date', 'startMinute', 'serviceName', 'durationMinutes', 'priceCents', 'status', 'paidAt'].sort(),
    )
  })

  it('never carries the address, the client, or raw fields, even when handed a full row', () => {
    const full = {
      ...row,
      clientId: 'persona_l1',
      serviceId: 'svc_gel',
      dayHold: '2026-12-04',
      changeCount: 2,
      cancelledBy: null,
      address: '1 Home St',
      addressNote: 'side door',
      client: { phone: '+15555550101', notes: 'almond' },
    }
    // Inside the window, with an address on file: still only the yes/no.
    const dto = bookingDto(full as typeof row, { today: '2026-12-04', minute: 540 }, REAL)
    expect(dto.canShowAddress).toBe(true)
    expect(Object.keys(dto).sort()).toEqual(
      ['id', 'date', 'startMinute', 'serviceName', 'durationMinutes', 'priceCents', 'status', 'paid', 'canPay', 'canChange', 'canShowAddress'].sort(),
    )
    expect(dto).not.toHaveProperty('address')
    expect(dto).not.toHaveProperty('addressNote')
    for (const value of ['1 Home St', 'side door', 'persona_l1', '+15555550101', 'almond']) {
      expect(JSON.stringify(dto)).not.toContain(value)
    }
  })

  it('cannot be changed on the day, in the past, or once it is no longer booked', () => {
    expect(bookingDto({ ...row, date: '2026-12-01' }, at, REAL).canChange).toBe(false)
    expect(bookingDto({ ...row, date: '2026-11-30' }, at, REAL).canChange).toBe(false)
    expect(bookingDto({ ...row, status: 'CANCELLED' as never }, at, REAL).canChange).toBe(false)
  })

  it('offers Venmo once the visit has ended or Yoyo marked it completed, until it is paid (ux §4.9)', () => {
    const today = { ...row, date: '2026-12-01', startMinute: 600 } // 10:00–11:00
    expect(bookingDto(today, { today: '2026-12-01', minute: 659 }, REAL).canPay).toBe(false)
    expect(bookingDto(today, { today: '2026-12-01', minute: 660 }, REAL).canPay).toBe(true)
    expect(bookingDto({ ...row, status: 'COMPLETED' as never }, at, REAL).canPay).toBe(true)
    expect(bookingDto({ ...row, date: '2026-11-20' }, at, REAL).canPay).toBe(true)

    const paid = bookingDto({ ...row, status: 'COMPLETED' as never, paidAt: new Date('2026-12-01T15:00:00Z') as never }, at, REAL)
    expect(paid).toMatchObject({ paid: true, canPay: false })
    expect(bookingDto({ ...row, date: '2026-11-20', status: 'CANCELLED' as never }, at, REAL).canPay).toBe(false)
    expect(bookingDto({ ...row, date: '2026-11-20', status: 'NO_SHOW' as never }, at, REAL).canPay).toBe(false)
  })

  it('offers Show address from 17:00 the evening before until the visit day ends (ADR 0110)', () => {
    // Visit on Fri 4 Dec.
    expect(bookingDto(row, { today: '2026-12-03', minute: 1019 }, REAL).canShowAddress).toBe(false)
    expect(bookingDto(row, { today: '2026-12-03', minute: 1020 }, REAL).canShowAddress).toBe(true)
    expect(bookingDto(row, { today: '2026-12-04', minute: 1439 }, REAL).canShowAddress).toBe(true)
    expect(bookingDto(row, { today: '2026-12-05', minute: 0 }, REAL).canShowAddress).toBe(false)
    expect(bookingDto({ ...row, status: 'COMPLETED' as never }, { today: '2026-12-04', minute: 700 }, REAL).canShowAddress).toBe(true)
    expect(bookingDto({ ...row, status: 'CANCELLED' as never }, { today: '2026-12-04', minute: 700 }, REAL).canShowAddress).toBe(false)
  })

  it('offers the demo account Show address on any upcoming booked visit, address or not (owner ruling)', () => {
    const demo = { addressSet: false, isDemo: true }
    // Two days before, 09:00: outside any real client's window.
    expect(bookingDto(row, { today: '2026-12-02', minute: 540 }, demo).canShowAddress).toBe(true)
    expect(bookingDto(row, { today: '2026-12-02', minute: 540 }, REAL).canShowAddress).toBe(false)
    expect(bookingDto({ ...row, status: 'CANCELLED' as never }, { today: '2026-12-02', minute: 540 }, demo).canShowAddress).toBe(false)
    expect(bookingDto(row, { today: '2026-12-05', minute: 540 }, demo).canShowAddress).toBe(false)
  })

  it('never offers Show address when no address is set', () => {
    expect(bookingDto(row, { today: '2026-12-04', minute: 600 }, { ...REAL, addressSet: false }).canShowAddress).toBe(false)
  })
})

describe('every client DTO (ADR 0110: the address goes out only through GET /bookings/[id]/address)', () => {
  it('has no address or addressNote key, even when its input carries them', () => {
    const extra = { address: '1 Home St', addressNote: 'side door' }
    const now = new Date('2026-12-04T15:00:00Z')
    const dtos: Record<string, object> = {
      me: meDto({ ...kara, ...extra } as MeUser, { ...settings, ...extra }),
      studio: studioDto({ ...settings, studioName: "Yoyo's", ownerName: 'Yoyo', dayStartMinute: 540, dayEndMinute: 1020, slotStepMinutes: 30, bookingWindowDays: 28, venmoHandle: null, ...extra } as never),
      terms: termsDto({ termsVersion: 1, studioTerms: 'x', ...extra } as never),
      service: serviceDto({ id: 's', name: 'Gel', priceCents: 1, durationMinutes: 60, ...extra } as never),
      booking: bookingDto(
        { id: 'b', date: '2026-12-04', startMinute: 600, serviceName: 'Gel', durationMinutes: 60, priceCents: 1, status: 'BOOKED', paidAt: null, ...extra } as never,
        { today: '2026-12-04', minute: 540 },
        REAL,
      ),
      invite: inviteDto({ id: 'i', inviteeName: 'Lee', expiresAt: now, usedAt: null, revokedAt: null, ...extra } as never, now),
      confirmation: confirmationDto(
        { id: 'c', answer: null, createdAt: now, request: { id: 'r', status: 'CONFIRMING', nameGiven: 'Priya', deadlineAt: now }, ...extra } as never,
        now,
      ),
      message: messageDto({ id: 'm', body: 'hi', fromOwner: false, createdAt: now, readAt: null, ...extra } as never),
    }
    for (const [name, dto] of Object.entries(dtos)) {
      expect(Object.keys(dto), name).not.toContain('address')
      expect(Object.keys(dto), name).not.toContain('addressNote')
      expect(JSON.stringify(dto), name).not.toContain('1 Home St')
    }
  })
})

describe('addressDto (ADR 0110)', () => {
  const settings = { address: '1 Home St', addressNote: 'side door', secretPhrase: 'babycakes', ownerName: 'Yoyo' }

  it('is exactly the address and its note, even when handed the whole Settings row', () => {
    const dto = addressDto(settings as never, { isDemo: false })
    expect(dto).toEqual({ address: '1 Home St', addressNote: 'side door' })
    expect(JSON.stringify(dto)).not.toContain('babycakes')
  })

  it('a missing note is null', () => {
    expect(addressDto({ address: '1 Home St', addressNote: null }, { isDemo: false })).toEqual({ address: '1 Home St', addressNote: null })
  })

  it('the demo account gets the placeholder, never the real address', () => {
    const dto = addressDto(settings as never, { isDemo: true })
    expect(dto).toEqual(DEMO_ADDRESS)
    expect(JSON.stringify(dto)).not.toContain('1 Home St')
    expect(JSON.stringify(dto)).not.toContain('side door')
  })
})

describe('inviteDto', () => {
  const NOW = new Date('2026-12-01T15:00:00Z')
  const row = {
    id: 'inv_1',
    codeHash: 'deadbeef',
    inviterId: 'persona_l1',
    inviteeName: 'Lee Wong',
    toPhone: '+15555550107',
    expiresAt: new Date('2026-12-08T15:00:00Z'),
    revokedAt: null,
    usedAt: null,
    usedById: null,
    createdAt: NOW,
  }

  it('names its four fields: never the code hash, the number or who used it', () => {
    expect(inviteDto(row, NOW)).toEqual({ id: 'inv_1', name: 'Lee Wong', state: 'sent', expiresAt: '2026-12-08T15:00:00.000Z' })
  })

  it('shows joined, expired and revoked', () => {
    const used = { ...row, usedAt: NOW, usedById: 'persona_newcomer' }
    expect(inviteDto(used, NOW).state).toBe('joined')
    expect(inviteDto(row, new Date('2026-12-09T00:00:00Z')).state).toBe('expired')
    expect(inviteDto({ ...row, revokedAt: NOW }, NOW).state).toBe('revoked')
  })
})

describe('levelLabel (owner only, ux §4.6, ADR 0070)', () => {
  it('a level-1 member is "Friend"', () => {
    expect(levelLabel({ depth: 1, joinedVia: 'INVITE', inviterName: 'Yoyo' })).toBe('Friend')
  })

  it('a level-2 invitee is "Friend of {inviter}"', () => {
    expect(levelLabel({ depth: 2, joinedVia: 'INVITE', inviterName: 'Kara Lee' })).toBe('Friend of Kara Lee')
  })

  it('an approved requester is "via request (confirmed by X)", never an ordinary invite', () => {
    expect(levelLabel({ depth: 2, joinedVia: 'REQUEST', inviterName: 'Kara Lee' })).toBe('via request (confirmed by Kara Lee)')
    expect(levelLabel({ depth: 2, joinedVia: 'REQUEST', inviterName: null })).toBe('via request')
  })

  it("an inviter who has deleted their account is a former client", () => {
    expect(levelLabel({ depth: 2, joinedVia: 'INVITE', inviterName: null })).toBe('Friend of Former client')
  })

  it('the owner is "Owner"', () => {
    expect(levelLabel({ depth: 0, joinedVia: 'OWNER_BOOTSTRAP', inviterName: null })).toBe('Owner')
  })
})

describe('ownerClientDto', () => {
  const today = '2026-12-01'
  const visit = (id: string, date: string, status: string, startMinute = 600) => ({
    id,
    date,
    startMinute,
    serviceName: 'Gel manicure',
    status,
  })
  const mia = {
    id: 'persona_l2',
    name: 'Mia Chen',
    phone: '+15555550102',
    status: 'ACTIVE',
    depth: 2,
    joinedVia: 'INVITE',
    admittedAt: new Date('2026-09-02T12:00:00Z'),
    removedAt: null,
    noShowCount: 2,
    bookingPaused: true,
    invitedBy: { id: 'persona_l1', name: 'Kara Lee' },
    bookings: [
      visit('bk_a', '2026-11-10', 'NO_SHOW'),
      visit('bk_b', '2026-11-24', 'COMPLETED'),
      visit('bk_c', '2026-12-09', 'BOOKED'),
      visit('bk_d', '2026-12-04', 'BOOKED'),
      visit('bk_e', '2026-12-05', 'CANCELLED'),
    ],
  }

  it('shows Yoyo the level, member since, last and next visit and the no-show state', () => {
    expect(ownerClientDto(mia as never, today)).toEqual({
      id: 'persona_l2',
      name: 'Mia Chen',
      status: 'ACTIVE',
      levelLabel: 'Friend of Kara Lee',
      depth: 2,
      joinedVia: 'INVITE',
      memberSince: '2026-09-02T12:00:00.000Z',
      removedAt: null,
      lastVisit: '2026-11-24',
      nextVisit: { id: 'bk_d', date: '2026-12-04', startMinute: 600, serviceName: 'Gel manicure' },
      noShowCount: 2,
      bookingPaused: true,
    })
  })

  it('carries no phone, even for a legacy row that holds one, and never selects it (ADR 0110)', () => {
    const dto = ownerClientDto(mia as never, today)
    expect(Object.keys(dto).filter((k) => /phone/i.test(k))).toEqual([])
    expect(JSON.stringify(dto)).not.toContain('5555550102')
    expect(Object.keys(OWNER_CLIENT_SELECT).filter((k) => /phone/i.test(k))).toEqual([])
  })

  it('has no isDemo: the demo account never reaches the owner client routes (owner ruling)', () => {
    const dto = ownerClientDto({ ...mia, isDemo: false } as never, today)
    expect(Object.keys(dto)).not.toContain('isDemo')
    expect(Object.keys(OWNER_CLIENT_SELECT)).not.toContain('isDemo')
  })

  it('no visits yet: lastVisit and nextVisit are null', () => {
    expect(ownerClientDto({ ...mia, bookings: [] } as never, today)).toMatchObject({ lastVisit: null, nextVisit: null })
  })

  // A deleted member is a nameless tombstone row (deletion.ts), so invitedBy
  // is still there with name null; no confirmer at all is invitedBy null.
  const deleted = { id: 'persona_gone', name: null }
  const priya = { ...mia, id: 'persona_req', name: 'Priya Shah', joinedVia: 'REQUEST' }

  it('a requester whose confirmer deleted their account was "confirmed by Former client", like an invitee (#180, #139)', () => {
    expect(ownerClientDto({ ...priya, invitedBy: deleted } as never, today).levelLabel).toBe(
      'via request (confirmed by Former client)'
    )
  })

  it('a requester approved with no confirmer is plain "via request"', () => {
    expect(ownerClientDto({ ...priya, invitedBy: null } as never, today).levelLabel).toBe('via request')
  })

  it('an invitee whose inviter deleted their account is "Friend of Former client"', () => {
    expect(ownerClientDto({ ...mia, invitedBy: deleted } as never, today).levelLabel).toBe('Friend of Former client')
  })
})

describe('ownerNoteDto', () => {
  it('the note and its times, nothing else', () => {
    const note = {
      id: 'note_mia',
      clientId: 'persona_l2',
      body: 'Prefers almond.',
      createdAt: new Date('2026-11-24T12:00:00Z'),
      updatedAt: new Date('2026-11-25T12:00:00Z'),
    }
    expect(ownerNoteDto(note)).toEqual({
      id: 'note_mia',
      body: 'Prefers almond.',
      createdAt: '2026-11-24T12:00:00.000Z',
      updatedAt: '2026-11-25T12:00:00.000Z',
    })
  })
})

describe('confirmations (S7.2, ux §4.3, ADR 0094)', () => {
  const AT = new Date('2026-12-01T15:00:00Z')
  const DEADLINE = new Date('2026-12-03T14:00:00Z')
  const row = (over: { answer?: 'YES' | 'NO' | null; status?: string; deadlineAt?: Date } = {}) => ({
    id: 'conf_priya_kara',
    answer: over.answer ?? null,
    createdAt: new Date('2026-12-01T14:00:00Z'),
    request: {
      id: 'req_priya',
      status: (over.status ?? 'CONFIRMING') as 'CONFIRMING',
      nameGiven: 'Priya Shah',
      deadlineAt: over.deadlineAt ?? DEADLINE,
    },
  })
  // Everything the member must never see, riding on the row as a whole one would.
  const leaky = (r: ReturnType<typeof row>) => ({
    ...r,
    memberId: 'persona_l1',
    namedAs: 'Kara Lee',
    note: 'Gym friend, lovely.',
    request: {
      ...r.request,
      phraseOk: true,
      requesterId: 'persona_requester',
      facts: { named: [] },
      summary: 'x',
      confirmations: [{ namedAs: 'Jen S.' }],
      requester: { phone: '+15555550103' },
    },
  })

  describe('confirmationState', () => {
    it('open while the request is confirming, unanswered and before its deadline', () => {
      expect(confirmationState(row(), AT)).toBe('open')
    })

    it('answered once the member has answered, whatever happened to the request since', () => {
      expect(confirmationState(row({ answer: 'YES' }), AT)).toBe('answered')
      expect(confirmationState(row({ answer: 'NO', status: 'WITH_OWNER' }), AT)).toBe('answered')
      expect(confirmationState(row({ answer: 'YES', status: 'APPROVED' }), AT)).toBe('answered')
    })

    it.each(['WITH_OWNER', 'APPROVED', 'DECLINED', 'FILTERED'])('closed when unanswered and the request is %s', (status) => {
      expect(confirmationState(row({ status }), AT)).toBe('closed')
    })

    it('closed when unanswered and the deadline has passed, even before the cron moves it', () => {
      expect(confirmationState(row({ deadlineAt: AT }), AT)).toBe('closed')
      expect(confirmationState(row({ deadlineAt: new Date(AT.getTime() + 1) }), AT)).toBe('open')
    })
  })

  describe('confirmationAskDto', () => {
    it('is exactly {id, requesterName, askedAt}: the name as typed, nothing else', () => {
      expect(confirmationAskDto(leaky(row()))).toStrictEqual({
        id: 'conf_priya_kara',
        requesterName: 'Priya Shah',
        askedAt: '2026-12-01T14:00:00.000Z',
      })
    })
  })

  describe('confirmationDto', () => {
    it('is exactly {id, requesterName, state}', () => {
      expect(confirmationDto(leaky(row()), AT)).toStrictEqual({
        id: 'conf_priya_kara',
        requesterName: 'Priya Shah',
        state: 'open',
      })
      expect(confirmationDto(leaky(row({ status: 'DECLINED' })), AT).state).toBe('closed')
    })
  })

  describe('CONFIRMATION_SELECT', () => {
    it("never reads the note, who else was named, the phrase result or the requester's account", () => {
      expect(CONFIRMATION_SELECT).toStrictEqual({
        id: true,
        answer: true,
        createdAt: true,
        request: { select: { id: true, status: true, nameGiven: true, deadlineAt: true } },
      })
    })
  })
})

describe('owner request cards (S7.4, ux §4.6, ADR 0095)', () => {
  const at = new Date('2026-11-28T15:00:00Z')
  const facts = {
    version: 1 as const,
    requesterName: 'Jamie Ortiz',
    people: [
      { namedAs: 'Kara Lee', member: { id: 'persona_l1', name: 'Kara Lee' }, outcome: 'yes' as const, note: 'Gym friend.' },
    ],
    confirmedCount: 1,
    namedCount: 2,
    confirmedBy: { id: 'persona_l1', name: 'Kara Lee' },
    warnings: ['unmatched_name' as const],
    similarNames: ['Jamie Ortez', 'Jaime Ortiz'],
  }
  const row = (over: Record<string, unknown> = {}) => ({
    id: 'req_jamie',
    status: 'WITH_OWNER' as const,
    nameGiven: 'Jamie Ortiz',
    createdAt: at,
    deadlineAt: new Date(at.getTime() + 48 * 3600_000),
    decidedAt: null,
    facts: { ...facts, summarySource: 'ai' },
    summary: 'One of two confirmed.',
    requester: { phone: '+15555550123' },
    // Rows the select reads but a card never shows raw.
    confirmations: [],
    ...over,
  })
  // Fields a raw row could carry that a card must never pass on.
  const leaky = <T extends object>(r: T) => ({ ...r, phraseOk: false, requesterId: 'seed_requester_jamie', ownerNotifiedAt: at })

  it('the list card: counts, no phone, no facts, no summary', () => {
    expect(ownerRequestCardDto(leaky(row()) as never, facts)).toStrictEqual({
      id: 'req_jamie',
      name: 'Jamie Ortiz',
      createdAt: '2026-11-28T15:00:00.000Z',
      deadlineAt: '2026-11-30T15:00:00.000Z',
      decidedAt: null,
      status: 'WITH_OWNER',
      confirmedCount: 1,
      namedCount: 2,
      // one warning + two similar names
      warningsCount: 3,
      canDecide: true,
    })
  })

  it('canDecide: Yoyo may decide while it is confirming or with her, never once decided (ADR 0119)', () => {
    const card = (status: string) => ownerRequestCardDto(row({ status }) as never, facts).canDecide
    expect(card('CONFIRMING')).toBe(true)
    expect(card('WITH_OWNER')).toBe(true)
    expect(card('APPROVED')).toBe(false)
    expect(card('DECLINED')).toBe(false)
  })

  it('the detail adds the facts without summarySource, and the summary from the template (ADR 0111)', () => {
    const dto = ownerRequestDto(leaky(row()) as never, facts)
    // The stored text was the model's; the card shows the template over the same facts instead.
    expect(dto).toMatchObject({
      summary:
        'Jamie Ortiz named 2 people; 1 confirmed. Kara Lee said yes: "Gym friend." ' +
        'Similar to someone removed or blocked: "Jamie Ortez", "Jaime Ortiz".',
      summaryIsAi: false,
    })
    expect(dto.facts).toStrictEqual(facts)
    expect(dto).not.toHaveProperty('phraseOk')
    expect(dto).not.toHaveProperty('requesterId')
  })

  it('a card stored before notes were cleaned is shown clean: the note in its facts loses hidden characters (#166 review)', () => {
    const stored = {
      ...facts,
      people: [
        { ...facts.people[0], note: '\u202EGym\u200B friend.\u2069' },
        { namedAs: 'Mia Chen', member: { id: 'persona_l2', name: 'Mia Chen' }, outcome: 'no' as const, note: '\u200B\u202E' },
      ],
    }
    const dto = ownerRequestDto(row({ facts: stored }) as never, stored)
    expect(dto.facts.people.map((p) => p.note)).toEqual(['Gym friend.', null])
    expect(dto.summary).toContain('Kara Lee said yes: "Gym friend."')
  })

  it('summaryIsAi is always false (kept for the app), and no card built yet means no summary', () => {
    expect(ownerRequestDto(row({ facts: { ...facts, summarySource: 'template' } }) as never, facts).summaryIsAi).toBe(false)
    expect(ownerRequestDto(row({ summary: null }) as never, facts)).toMatchObject({ summary: null, summaryIsAi: false })
    expect(ownerRequestDto(row({ facts: null, summary: null }) as never, facts)).toMatchObject({ summary: null, summaryIsAi: false })
  })

  it('neither the card nor the detail carries a phone, even when the row holds one (ADR 0110)', () => {
    for (const dto of [ownerRequestCardDto(leaky(row()) as never, facts), ownerRequestDto(leaky(row()) as never, facts)]) {
      expect(Object.keys(dto).filter((k) => /phone/i.test(k))).toEqual([])
      expect(JSON.stringify(dto)).not.toContain('5555550123')
    }
  })

  it("OWNER_REQUEST_SELECT never reads the phrase result or anything about the requester's account", () => {
    expect(OWNER_REQUEST_SELECT).not.toHaveProperty('phraseOk')
    expect(OWNER_REQUEST_SELECT).not.toHaveProperty('requester')
  })
})
