import { describe, it, expect } from 'vitest'
import { meDto, ME_SELECT, type MeUser } from './dto'

const verified = new Date('2026-11-01T12:00:00Z')
const settings = { termsVersion: 1 }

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
  phone: '+15555550101',
  phoneVerifiedAt: verified,
  termsVersion: 1,
  depth: 1,
  isDemo: false,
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
      phoneMasked: '•••-•••-0101',
      isDemo: false,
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
    expect(meDto(kara, { termsVersion: 2 }).canInvite).toBe(false)
    expect(meDto({ ...kara, status: 'PENDING', depth: null }, settings).canInvite).toBe(false)
  })

  it('reports the terms version the server wants, and the stage that follows from it', () => {
    const dto = meDto(kara, { termsVersion: 2 })
    expect(dto.termsVersionRequired).toBe(2)
    expect(dto.stage).toBe('needs_terms')
  })

  it('carries the join request into the stage', () => {
    const priya = { ...kara, status: 'PENDING' as const, depth: null, joinRequest: { status: 'CONFIRMING' as const } }
    expect(meDto(priya, settings).stage).toBe('request_pending')
  })

  it('has a null name and phone before the phone step', () => {
    const nina = { ...kara, name: null, phone: null, phoneVerifiedAt: null, termsVersion: null, status: 'PENDING' as const, depth: null }
    expect(meDto(nina, settings)).toMatchObject({ name: null, phoneMasked: null, stage: 'needs_phone', canInvite: false })
  })

  it('marks the App Review account', () => {
    expect(meDto({ ...kara, isDemo: true, depth: 2 }, settings).isDemo).toBe(true)
  })
})

describe('ME_SELECT', () => {
  it('selects only what meDto needs: nothing owner-only reaches the route', () => {
    const keys = Object.keys(ME_SELECT)
    for (const key of FORBIDDEN.filter((k) => !['phone', 'status', 'depth'].includes(k))) {
      expect(keys).not.toContain(key)
    }
    expect(ME_SELECT.joinRequest).toEqual({ select: { status: true } })
  })
})
