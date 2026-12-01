import { describe, it, expect } from 'vitest'
import { decidePhoneClaim, isEmptyUser, type ClaimCaller, type ClaimHolder } from './accountLink'

// Pure rules of the phone step (architecture §2.4–2.5, ADR 0031, 0035, 0039,
// 0086). The database side, including the races, is accountLink.db.test.ts.

const newcomer: ClaimCaller = { id: 'u_new', role: 'CLIENT', status: 'PENDING', empty: true }
const busyNewcomer: ClaimCaller = { ...newcomer, empty: false }
const activeClient: ClaimCaller = { id: 'u_kara', role: 'CLIENT', status: 'ACTIVE', empty: false }
const kara: ClaimHolder = { id: 'u_kara', status: 'ACTIVE' }
const priya: ClaimHolder = { id: 'u_priya', status: 'PENDING' }
const rae: ClaimHolder = { id: 'u_rae', status: 'REMOVED' }

const base = { blocked: false, isOwnerPhone: false, ownerExists: true }

describe('decidePhoneClaim', () => {
  it('verifies a free number', () => {
    expect(decidePhoneClaim({ ...base, caller: newcomer, holder: null })).toBe('verify')
  })

  it('re-verifies the caller’s own number (a phone change back, or a repeat)', () => {
    expect(decidePhoneClaim({ ...base, caller: activeClient, holder: kara })).toBe('verify')
  })

  it('lets an ACTIVE member change to a free number', () => {
    expect(decidePhoneClaim({ ...base, caller: activeClient, holder: null })).toBe('verify')
  })

  describe('owner bootstrap (ADR 0035)', () => {
    it('makes the verifier of OWNER_PHONE the owner while none exists', () => {
      expect(decidePhoneClaim({ ...base, caller: newcomer, holder: null, isOwnerPhone: true, ownerExists: false })).toBe(
        'bootstrap'
      )
    })

    it('is inert once an owner exists', () => {
      expect(decidePhoneClaim({ ...base, caller: newcomer, holder: null, isOwnerPhone: true, ownerExists: true })).toBe(
        'verify'
      )
    })

    it('never bootstraps a blocked number', () => {
      expect(
        decidePhoneClaim({ ...base, caller: newcomer, holder: null, isOwnerPhone: true, ownerExists: false, blocked: true })
      ).toBe('removed')
    })
  })

  describe('linking (ADR 0031)', () => {
    it('merges an empty PENDING user into the ACTIVE member who holds the number', () => {
      expect(decidePhoneClaim({ ...base, caller: newcomer, holder: kara })).toBe('link')
    })

    it('never merges away a user with history: the number is in use', () => {
      expect(decidePhoneClaim({ ...base, caller: busyNewcomer, holder: kara })).toBe('in_use')
    })

    it('never merges an ACTIVE member into another', () => {
      expect(decidePhoneClaim({ ...base, caller: { ...activeClient, id: 'u_mia' }, holder: kara })).toBe('in_use')
    })

    it('never merges an owner away', () => {
      expect(decidePhoneClaim({ ...base, caller: { ...newcomer, role: 'OWNER' }, holder: kara })).toBe('in_use')
    })

    it('links only to an ACTIVE member: a PENDING holder means in use', () => {
      expect(decidePhoneClaim({ ...base, caller: newcomer, holder: priya })).toBe('in_use')
    })
  })

  describe('blocked or removed numbers (ADR 0039, 0069)', () => {
    it('gives a PENDING caller the neutral removed outcome for a blocked number', () => {
      expect(decidePhoneClaim({ ...base, caller: newcomer, holder: null, blocked: true })).toBe('removed')
    })

    it('gives the same outcome when the number belongs to a removed member, block row or not', () => {
      expect(decidePhoneClaim({ ...base, caller: newcomer, holder: rae })).toBe('removed')
      expect(decidePhoneClaim({ ...base, caller: busyNewcomer, holder: rae, blocked: true })).toBe('removed')
    })

    it('never removes an ACTIVE member who types a blocked number: unavailable, nothing changes', () => {
      expect(decidePhoneClaim({ ...base, caller: activeClient, holder: null, blocked: true })).toBe('unavailable')
      expect(decidePhoneClaim({ ...base, caller: activeClient, holder: rae })).toBe('unavailable')
    })
  })
})

describe('isEmptyUser', () => {
  const nothing = { joinRequest: null, _count: { bookings: 0, messages: 0, invitesSent: 0, notes: 0, confirmationsAsked: 0 }, inviteUsed: null }

  it('is true with no request, bookings, messages, invites, notes or confirmations', () => {
    expect(isEmptyUser(nothing)).toBe(true)
  })

  it('is false with any history', () => {
    expect(isEmptyUser({ ...nothing, joinRequest: { id: 'r' } })).toBe(false)
    expect(isEmptyUser({ ...nothing, inviteUsed: { id: 'i' } })).toBe(false)
    for (const key of Object.keys(nothing._count) as (keyof typeof nothing._count)[]) {
      expect(isEmptyUser({ ...nothing, _count: { ...nothing._count, [key]: 1 } })).toBe(false)
    }
  })
})
