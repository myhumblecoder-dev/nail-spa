import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/db', () => ({
  prisma: {
    user: { findUnique: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
    deviceToken: { deleteMany: vi.fn() },
  },
}))
vi.mock('@/lib/settings', () => ({ getSettings: vi.fn() }))
vi.mock('@/lib/notices', () => ({ claim: vi.fn(), markSent: vi.fn(), markFailed: vi.fn() }))
vi.mock('@/lib/providers', () => ({ getProviders: vi.fn() }))

import { prisma } from '@/lib/db'
import { getSettings } from '@/lib/settings'
import { claim, markFailed, markSent } from '@/lib/notices'
import { getProviders } from '@/lib/providers'
import { fakeSms } from '@/lib/providers/fake/sms'
import { fakePush } from '@/lib/providers/fake/push'
import { clear, list } from '@/lib/outbox'
import { isAppRoute } from '@/lib/links'
import { EVENTS, notify, notifyOwner, type NotifyEvent, type EventData } from './notify'

const db = vi.mocked(prisma, true)
const sendText = vi.fn(fakeSms.sendText)
const sendPush = vi.fn(fakePush.sendPush)

const settings = {
  studioName: 'Nail Spa',
  ownerName: 'Yoyo',
  address: '123 Example Lane, Springfield',
  addressNote: 'Side door.',
}

const kara = {
  id: 'persona_l1',
  role: 'CLIENT',
  phone: '+15555550101',
  smsOptedOutAt: null as Date | null,
  isDemo: false,
  deviceTokens: [] as { token: string; apnsEnv: string }[],
}
const owner = { ...kara, id: 'persona_owner', role: 'OWNER', phone: '+15555550100' }
const device = { token: 'tok-kara', apnsEnv: 'sandbox' }

let nextId = 0
const claimed = (key: string, channel: string) => ({ id: `n${++nextId}`, key, channel, status: 'claimed', attempts: 0 })

beforeEach(() => {
  vi.clearAllMocks()
  clear()
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.stubEnv('LINK_BASE', 'nailspa://')
  vi.stubEnv('SIM_PUSH', '')
  vi.mocked(getSettings).mockResolvedValue(settings as never)
  vi.mocked(getProviders).mockReturnValue({ sms: { sendText }, push: { sendPush } } as never)
  vi.mocked(claim).mockImplementation(async (key, channel) => claimed(key, channel) as never)
  sendText.mockImplementation(fakeSms.sendText)
  sendPush.mockImplementation(fakePush.sendPush)
  db.user.findUnique.mockResolvedValue({ ...kara } as never)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  clear()
})

describe('notify: idempotent sends', () => {
  it('the same notice is sent once when two calls race for its key', async () => {
    // The ledger decides: the first claim wins, the second gets null (P2002).
    vi.mocked(claim)
      .mockResolvedValueOnce(claimed('booking-confirm:b1', 'sms') as never)
      .mockResolvedValueOnce(null)

    const data = { bookingId: 'b1', date: '2026-12-04', startMinute: 630, serviceName: 'Gel manicure', priceCents: 4500 }
    const results = await Promise.all([
      notify('persona_l1', 'booking_confirmed', { key: 'booking-confirm:b1', data }),
      notify('persona_l1', 'booking_confirmed', { key: 'booking-confirm:b1', data }),
    ])

    expect(results.map((r) => r.status).sort()).toEqual(['sent', 'skipped'])
    expect(list({ to: '+15555550101' })).toHaveLength(1)
    expect(list()[0]).toMatchObject({ kind: 'sms', key: 'booking-confirm:b1' })
    expect(markSent).toHaveBeenCalledTimes(1)
  })

  it('claims the key with the channels it is about to use', async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, deviceTokens: [device] } as never)

    await notify('persona_l1', 'booking_cancelled_by_owner', {
      key: 'cancel:b1',
      data: { bookingId: 'b1', date: '2026-12-04' },
    })

    expect(claim).toHaveBeenCalledWith('cancel:b1', 'sms+push')
  })

  it('a key with no message to send claims nothing', async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, phone: null, deviceTokens: [] } as never)

    const result = await notify('persona_l1', 'request_approved', { key: 'approved:r1', data: {} })

    expect(result).toEqual({ status: 'skipped', reason: 'no_channel' })
    expect(claim).not.toHaveBeenCalled()
  })

  it('an unknown recipient is skipped, not claimed', async () => {
    db.user.findUnique.mockResolvedValue(null)

    await expect(notify('nobody', 'request_approved', { key: 'k', data: {} })).resolves.toEqual({
      status: 'skipped',
      reason: 'no_recipient',
    })
    expect(claim).not.toHaveBeenCalled()
  })
})

describe('notify: failures leave evidence', () => {
  it('marks the notice failed with the provider error when the text fails', async () => {
    sendText.mockResolvedValue({ ok: false, error: 'Twilio 30003 unreachable' })

    const result = await notify('persona_l1', 'request_approved', { key: 'approved:r1', data: {} })

    expect(result).toMatchObject({ status: 'failed', error: 'sms: Twilio 30003 unreachable' })
    expect(markFailed).toHaveBeenCalledWith(expect.stringMatching(/^n\d+$/), 'sms: Twilio 30003 unreachable', 'sms')
    expect(markSent).not.toHaveBeenCalled()
  })

  it('a provider that throws is a failed send, not a crash that strands the claim', async () => {
    sendText.mockRejectedValue(new Error('socket hang up'))

    const result = await notify('persona_l1', 'request_approved', { key: 'approved:r1', data: {} })

    expect(result.status).toBe('failed')
    expect(markFailed).toHaveBeenCalledWith(expect.any(String), 'sms: socket hang up', 'sms')
  })

  it('push ok, sms fails: the notice is failed and owes only the text', async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, deviceTokens: [device] } as never)
    sendText.mockResolvedValue({ ok: false, error: 'boom' })

    const result = await notify('persona_l1', 'reminder', {
      key: 'reminder:b1:2026-12-04',
      data: { bookingId: 'b1', startMinute: 630, serviceName: 'Gel manicure' },
    })

    expect(result).toMatchObject({ status: 'failed', delivered: ['push'], error: 'sms: boom' })
    expect(markFailed).toHaveBeenCalledWith(expect.any(String), 'sms: boom', 'sms')
    expect(markSent).not.toHaveBeenCalled()
  })

  it('push ok, sms fails → retry sends the text only, with the same reminder words', async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, deviceTokens: [device] } as never)
    const data = { bookingId: 'b1', startMinute: 630, serviceName: 'Gel manicure' }
    // The re-claimed row carries what is still owed.
    vi.mocked(claim).mockResolvedValueOnce({ ...claimed('reminder:b1:2026-12-04', 'sms'), channel: 'sms', attempts: 1 } as never)

    const result = await notify('persona_l1', 'reminder', { key: 'reminder:b1:2026-12-04', data })

    expect(result).toMatchObject({ status: 'sent', channels: ['sms'] })
    expect(sendPush).not.toHaveBeenCalled()
    expect(list({ to: '+15555550101' })[0].body).toBe(
      'Nail Spa: see you tomorrow at 10:30am for Gel manicure. Address: 123 Example Lane, Springfield. Side door. Need to change? nailspa://bookings/b1'
    )
    expect(markSent).toHaveBeenCalledTimes(1)
  })

  it('sms ok, push fails: the notice is failed and owes only the push', async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, deviceTokens: [device] } as never)
    sendPush.mockResolvedValue({ ok: false, unregistered: false, error: 'apns 500' })

    await notify('persona_l1', 'booking_cancelled_by_owner', { key: 'cancel:b1', data: { bookingId: 'b1', date: '2026-12-04' } })

    expect(markFailed).toHaveBeenCalledWith(expect.any(String), 'push: apns 500', 'push')
  })

  it('sms ok, push fails → retry sends the push only', async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, deviceTokens: [device] } as never)
    vi.mocked(claim).mockResolvedValueOnce({ ...claimed('cancel:b1', 'push'), channel: 'push', attempts: 1 } as never)

    const result = await notify('persona_l1', 'booking_cancelled_by_owner', {
      key: 'cancel:b1',
      data: { bookingId: 'b1', date: '2026-12-04' },
    })

    expect(result).toMatchObject({ status: 'sent', channels: ['push'] })
    expect(sendText).not.toHaveBeenCalled()
    expect(sendPush).toHaveBeenCalledTimes(1)
  })

  it('a retry whose owed channel is no longer possible fails again rather than sending another', async () => {
    // Owed the text, but the number has opted out since: never fall back to a second push.
    db.user.findUnique.mockResolvedValue({ ...kara, smsOptedOutAt: new Date(), deviceTokens: [device] } as never)
    vi.mocked(claim).mockResolvedValueOnce({ ...claimed('cancel:b1', 'sms'), channel: 'sms', attempts: 1 } as never)

    const result = await notify('persona_l1', 'booking_cancelled_by_owner', {
      key: 'cancel:b1',
      data: { bookingId: 'b1', date: '2026-12-04' },
    })

    expect(result.status).toBe('failed')
    expect(sendPush).not.toHaveBeenCalled()
    expect(sendText).not.toHaveBeenCalled()
    expect(markFailed).toHaveBeenCalledWith(expect.any(String), 'sms: no longer reachable', 'sms')
  })

  it('records STOP (opted out) on the user so later sends skip the text', async () => {
    sendText.mockResolvedValue({ ok: false, optedOut: true, error: '21610' })

    await notify('persona_l1', 'request_approved', { key: 'approved:r1', data: {} })

    expect(db.user.update).toHaveBeenCalledWith({
      where: { id: 'persona_l1' },
      data: { smsOptedOutAt: expect.any(Date) },
    })
  })

  it('Twilio 21610 settles the text: the Notice is sent with lastError "opted_out", not failed (ADR 0104)', async () => {
    sendText.mockResolvedValue({ ok: false, optedOut: true, error: 'opted_out' })

    const result = await notify('persona_l1', 'request_approved', { key: 'approved:r1', data: {} })

    expect(result).toEqual({ status: 'sent', channels: [] })
    expect(markSent).toHaveBeenCalledWith(expect.any(String), 'opted_out')
    expect(markFailed).not.toHaveBeenCalled()
  })

  it('a STOP on the text does not hold back a push that got through, and is not owed again', async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, deviceTokens: [device] } as never)
    sendText.mockResolvedValue({ ok: false, optedOut: true, error: 'opted_out' })

    const result = await notify('persona_l1', 'booking_cancelled_by_owner', {
      key: 'cancel:b1',
      data: { bookingId: 'b1', date: '2026-12-04' },
    })

    expect(result).toEqual({ status: 'sent', channels: ['push'] })
    expect(markSent).toHaveBeenCalledWith(expect.any(String), 'opted_out')
  })

  it('a STOP on the text with a failed push owes only the push', async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, deviceTokens: [device] } as never)
    sendText.mockResolvedValue({ ok: false, optedOut: true, error: 'opted_out' })
    sendPush.mockResolvedValue({ ok: false, unregistered: false, error: '500' })

    const result = await notify('persona_l1', 'booking_cancelled_by_owner', {
      key: 'cancel:b1',
      data: { bookingId: 'b1', date: '2026-12-04' },
    })

    expect(result.status).toBe('failed')
    expect(markFailed).toHaveBeenCalledWith(expect.any(String), 'sms: opted_out; push: 500', 'push')
  })

  it('after a STOP, the next text to that person is skipped', async () => {
    sendText.mockResolvedValueOnce({ ok: false, optedOut: true, error: 'opted_out' })
    await notify('persona_l1', 'request_approved', { key: 'approved:r1', data: {} })
    const stoppedAt = db.user.update.mock.calls[0][0].data.smsOptedOutAt as Date
    db.user.findUnique.mockResolvedValue({ ...kara, smsOptedOutAt: stoppedAt } as never)

    const later = await notify('persona_l1', 'booking_paused', { key: 'paused:b1', data: {} })

    expect(later).toEqual({ status: 'skipped', reason: 'no_channel' })
    expect(sendText).toHaveBeenCalledTimes(1)
  })

  it('drops a device token APNs says is gone', async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, deviceTokens: [device] } as never)
    sendPush.mockResolvedValue({ ok: false, unregistered: true, error: '410' })

    await notify('persona_l1', 'message_from_owner', { key: 'msg:m1', data: { text: 'hi' } })

    expect(db.deviceToken.deleteMany).toHaveBeenCalledWith({ where: { token: 'tok-kara' } })
  })
})

describe('notify: channels', () => {
  it('opted-out numbers get push only', async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, smsOptedOutAt: new Date(), deviceTokens: [device] } as never)

    const result = await notify('persona_l1', 'booking_cancelled_by_owner', {
      key: 'cancel:b1',
      data: { bookingId: 'b1', date: '2026-12-04' },
    })

    expect(result).toMatchObject({ status: 'sent', channels: ['push'] })
    expect(sendText).not.toHaveBeenCalled()
    expect(sendPush).toHaveBeenCalledTimes(1)
    expect(claim).toHaveBeenCalledWith('cancel:b1', 'push')
  })

  it('pushes to every device the user has', async () => {
    db.user.findUnique.mockResolvedValue({
      ...kara,
      deviceTokens: [device, { token: 'tok-ipad', apnsEnv: 'production' }],
    } as never)

    await notify('persona_l1', 'message_from_owner', { key: 'msg:m1', data: { text: 'See you soon' } })

    expect(sendPush.mock.calls.map(([d]) => d.token)).toEqual(['tok-kara', 'tok-ipad'])
    expect(sendText).not.toHaveBeenCalled()
  })

  it('the reminder is the only text carrying the address', async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, deviceTokens: [device] } as never)

    await notify('persona_l1', 'reminder', {
      key: 'reminder:b1:2026-12-04',
      data: { bookingId: 'b1', startMinute: 630, serviceName: 'Gel manicure' },
    })

    const [sms] = list({ to: '+15555550101' })
    expect(sms.body).toContain(settings.address)
    const [push] = list({ to: 'tok-kara' })
    expect(push.body).not.toContain(settings.address)
    expect(push.route).toBe('/bookings/b1')
  })

  it('texts a phone that is not a user yet (an invite)', async () => {
    db.user.findUnique.mockResolvedValue(null)

    const result = await notify(
      { phone: '+15555550104' },
      'invite',
      { key: 'invite:inv1', data: { inviterName: 'Kara Lee', expiresOn: '2026-12-09', code: 'ABC' } }
    )

    expect(result.status).toBe('sent')
    expect(list({ to: '+15555550104' })[0].body).toBe(
      'Nail Spa: Kara Lee invited you to book nails with Yoyo. Your personal link (expires Wed 9 Dec): nailspa://i/ABC'
    )
    expect(db.user.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { phone: '+15555550104' } }))
  })

  it('does not text a phone that has opted out, even before it is a member', async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, smsOptedOutAt: new Date() } as never)

    await expect(
      notify({ phone: '+15555550101' }, 'invite', {
        key: 'invite:inv1',
        data: { inviterName: 'Mia', expiresOn: '2026-12-09', code: 'ABC' },
      })
    ).resolves.toEqual({ status: 'skipped', reason: 'no_channel' })
  })
})

describe('notify: the App Review demo account is never texted', () => {
  const demo = { ...kara, id: 'persona_demo', phone: '+15555550106', isDemo: true }

  it('skips a text-only notice to the demo user', async () => {
    db.user.findUnique.mockResolvedValue({ ...demo } as never)

    await expect(notify('persona_demo', 'request_approved', { key: 'approved:d', data: {} })).resolves.toEqual({
      status: 'skipped',
      reason: 'demo',
    })
    expect(claim).not.toHaveBeenCalled()
    expect(sendText).not.toHaveBeenCalled()
  })

  it('still pushes to the demo user’s device, without the text', async () => {
    db.user.findUnique.mockResolvedValue({ ...demo, deviceTokens: [device] } as never)

    const result = await notify('persona_demo', 'booking_cancelled_by_owner', {
      key: 'cancel:d',
      data: { bookingId: 'bd', date: '2026-12-04' },
    })

    expect(result).toMatchObject({ status: 'sent', channels: ['push'] })
    expect(sendText).not.toHaveBeenCalled()
  })

  it('does not text the demo number when addressed by phone', async () => {
    db.user.findUnique.mockResolvedValue({ ...demo } as never)

    await expect(
      notify({ phone: '+15555550106' }, 'invite', {
        key: 'invite:d',
        data: { inviterName: 'Kara', expiresOn: '2026-12-09', code: 'X' },
      })
    ).resolves.toEqual({ status: 'skipped', reason: 'demo' })
    expect(sendText).not.toHaveBeenCalled()
  })
})

describe('notify: phone recipients are normalised', () => {
  it('looks up and texts the E.164 form', async () => {
    db.user.findUnique.mockResolvedValue(null)

    await notify({ phone: '(555) 555-0104' }, 'invite', {
      key: 'invite:n',
      data: { inviterName: 'Kara Lee', expiresOn: '2026-12-09', code: 'ABC' },
    })

    expect(db.user.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { phone: '+15555550104' } }))
    expect(list({ to: '+15555550104' })).toHaveLength(1)
  })

  it('a phone that does not normalise is skipped without a lookup or a claim', async () => {
    await expect(
      notify({ phone: 'not a phone' }, 'invite', {
        key: 'invite:bad',
        data: { inviterName: 'Kara', expiresOn: '2026-12-09', code: 'X' },
      })
    ).resolves.toEqual({ status: 'skipped', reason: 'no_recipient' })
    expect(db.user.findUnique).not.toHaveBeenCalled()
    expect(claim).not.toHaveBeenCalled()
  })
})

describe('notify: owner alerts', () => {
  beforeEach(() => {
    db.user.findFirst.mockResolvedValue({ ...owner, deviceTokens: [{ token: 'tok-owner', apnsEnv: 'sandbox' }] } as never)
    db.user.findUnique.mockResolvedValue({ ...owner, deviceTokens: [{ token: 'tok-owner', apnsEnv: 'sandbox' }] } as never)
  })

  it('notifyOwner finds the owner and pushes with the calendar route', async () => {
    db.user.findUnique.mockImplementation((async (args: { where: { id?: string } }) =>
      args.where.id === 'persona_l1'
        ? { ...kara }
        : { ...owner, deviceTokens: [{ token: 'tok-owner', apnsEnv: 'sandbox' }] }) as never)

    const result = await notifyOwner('owner_new_booking', {
      key: 'owner-booking:b1',
      data: { clientId: 'persona_l1', clientName: 'Kara Lee', date: '2026-12-04', startMinute: 600, serviceName: 'Gel manicure' },
    })

    expect(result.status).toBe('sent')
    expect(db.user.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { role: 'OWNER' } }))
    expect(list({ to: 'tok-owner' })[0]).toMatchObject({
      body: 'New booking: Kara · Fri 4 Dec, 10:00am · Gel manicure',
      route: '/owner/calendar/2026-12-04',
    })
    expect(sendText).not.toHaveBeenCalled()
  })

  it('skips owner alerts about the demo account', async () => {
    db.user.findUnique.mockImplementation((async (args: { where: { id?: string } }) =>
      args.where.id === 'persona_demo'
        ? { ...kara, id: 'persona_demo', isDemo: true }
        : { ...owner, deviceTokens: [{ token: 'tok-owner', apnsEnv: 'sandbox' }] }) as never)

    const result = await notify('persona_owner', 'owner_new_booking', {
      key: 'owner-booking:b9',
      data: { clientId: 'persona_demo', clientName: 'App Review', date: '2026-12-04', startMinute: 600, serviceName: 'Gel manicure' },
    })

    expect(result).toEqual({ status: 'skipped', reason: 'demo' })
    expect(claim).not.toHaveBeenCalled()
    expect(sendPush).not.toHaveBeenCalled()
  })

  it('texts the owner the request card only when she has no device', async () => {
    db.user.findUnique.mockResolvedValue({ ...owner, deviceTokens: [] } as never)

    const result = await notify('persona_owner', 'owner_request_card', {
      key: 'request-card:r1',
      data: { requestId: 'r1', requesterName: 'Jamie Ortiz', confirmed: 1, asked: 2 },
    })

    expect(result).toMatchObject({ status: 'sent', channels: ['sms'] })
    expect(list({ to: '+15555550100' })[0].body).toBe(
      'Nail Spa: new request from Jamie Ortiz — 1 of 2 confirmed. Decide in the app.'
    )
  })

  it('texts the owner the unpaid nudge only when she has no device (S11.3)', async () => {
    db.user.findUnique.mockImplementation((async (args: { where: { id?: string } }) =>
      args.where.id === 'persona_l1' ? { ...kara } : { ...owner, deviceTokens: [] }) as never)

    const result = await notify('persona_owner', 'owner_unpaid_nudge', {
      key: 'unpaid:2026-12-04',
      data: { clientId: 'persona_l1', clientName: 'Kara Lee', count: 1 },
    })

    expect(result).toMatchObject({ status: 'sent', channels: ['sms'] })
    expect(list({ to: '+15555550100' })[0].body).toBe('Nail Spa: did Kara pay today? If so, mark it paid in the app.')
  })

  it('texts the owner the briefing in its own words only when she has no device (ADR 0102)', async () => {
    db.user.findUnique.mockResolvedValue({ ...owner, deviceTokens: [] } as never)

    const result = await notify('persona_owner', 'owner_briefing', {
      key: 'briefing:2026-12-04',
      data: { date: '2026-12-04', visit: { clientName: 'Kara', startMinute: 600, serviceName: 'Gel manicure' }, notes: 1 },
    })

    expect(result).toMatchObject({ status: 'sent', channels: ['sms'] })
    expect(list({ to: '+15555550100' })[0].body).toBe(
      'Nail Spa: tomorrow, Kara at 10:00am — Gel manicure. Your briefing and 1 note are in the app.'
    )
  })

  it('pushes the owner the briefing, with no text, when she has a device', async () => {
    db.user.findUnique.mockResolvedValue({ ...owner, deviceTokens: [device] } as never)

    const result = await notify('persona_owner', 'owner_briefing', {
      key: 'briefing:2026-12-04',
      data: { date: '2026-12-04', visit: null, notes: 0 },
    })

    expect(result).toMatchObject({ status: 'sent', channels: ['push'] })
    expect(list({ to: '+15555550100' })).toEqual([])
    expect(list({ to: 'tok-kara' })[0]).toMatchObject({ route: '/owner/briefing/2026-12-04' })
  })

  it('pushes the owner the unpaid nudge, with no text, when she has a device', async () => {
    db.user.findUnique.mockImplementation((async (args: { where: { id?: string } }) =>
      args.where.id === 'persona_l1' ? { ...kara } : { ...owner, deviceTokens: [device] }) as never)

    const result = await notify('persona_owner', 'owner_unpaid_nudge', {
      key: 'unpaid:2026-12-04',
      data: { clientId: 'persona_l1', clientName: 'Kara Lee', count: 1 },
    })

    expect(result).toMatchObject({ status: 'sent', channels: ['push'] })
    expect(list({ to: '+15555550100' })).toEqual([])
    expect(list({ to: 'tok-kara' })[0]).toMatchObject({ route: '/owner/today' })
  })

  it('does not text the owner a new-booking alert when she has no device', async () => {
    db.user.findUnique.mockImplementation((async (args: { where: { id?: string } }) =>
      args.where.id === 'persona_l1' ? { ...kara } : { ...owner, deviceTokens: [] }) as never)

    await expect(
      notify('persona_owner', 'owner_new_booking', {
        key: 'owner-booking:b1',
        data: { clientId: 'persona_l1', clientName: 'Kara Lee', date: '2026-12-04', startMinute: 600, serviceName: 'Gel manicure' },
      })
    ).resolves.toEqual({ status: 'skipped', reason: 'no_channel' })
  })

  it('notifyOwner with no owner yet is skipped', async () => {
    db.user.findFirst.mockResolvedValue(null)

    await expect(
      notifyOwner('owner_unpaid_nudge', { key: 'unpaid:2026-12-04', data: { clientId: 'persona_l1', clientName: 'Kara', count: 1 } })
    ).resolves.toEqual({ status: 'skipped', reason: 'no_recipient' })
  })
})

describe('notify: the reminder push is worded after the text attempt (ADR 0100, prep for the opted-out case)', () => {
  const data = { bookingId: 'b1', startMinute: 630, serviceName: 'Gel manicure' }
  const key = 'reminder:b1:2026-12-04'
  // Both wordings are built before the claim; which one is pushed is what matters.
  const pushed = () => list({ to: 'tok-kara' })[0]?.body
  const WITH = 'T: text delivered'
  const WITHOUT = 'T: no text'

  beforeEach(() => {
    vi.spyOn(EVENTS.reminder, 'pushCopy').mockImplementation((_s, _d, ctx) => ({
      title: 'T',
      body: ctx.textDelivered ? 'text delivered' : 'no text',
    }))
  })

  it('text delivered on this send → textDelivered: true, and the text goes before the push', async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, deviceTokens: [device] } as never)

    await notify('persona_l1', 'reminder', { key, data })

    expect(pushed()).toBe(WITH)
    expect(sendText.mock.invocationCallOrder[0]).toBeLessThan(sendPush.mock.invocationCallOrder[0])
  })

  it('text failed on this send → textDelivered: false', async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, deviceTokens: [device] } as never)
    sendText.mockResolvedValue({ ok: false, error: 'boom' })

    await notify('persona_l1', 'reminder', { key, data })

    expect(pushed()).toBe(WITHOUT)
  })

  describe('the words (owner decision, ADR 0100)', () => {
    beforeEach(() => vi.mocked(EVENTS.reminder.pushCopy!).mockRestore())
    const pushedEntry = () => list({ to: 'tok-kara' })[0]
    const noAddress = (body: string) => {
      expect(body).not.toContain(settings.address)
      expect(body).not.toContain(settings.addressNote)
    }

    it('text delivered: "The address is in your texts."', async () => {
      db.user.findUnique.mockResolvedValue({ ...kara, deviceTokens: [device] } as never)

      await notify('persona_l1', 'reminder', { key, data })

      expect(pushedEntry()).toMatchObject({
        body: 'See you tomorrow: 10:30am · Gel manicure. The address is in your texts.',
        route: '/bookings/b1',
      })
      noAddress(pushedEntry().body)
    })

    it.each([
      ['opted out of texts', { smsOptedOutAt: new Date() }, undefined],
      ['no phone', { phone: null }, undefined],
      ['the text failed', {}, { ok: false, error: 'Twilio 30003' }],
      ['Twilio reports 21610 (STOP) on this send', {}, { ok: false, optedOut: true, error: '21610' }],
    ])('%s: "Message Yoyo for the address.", same route, no address', async (_label, user, smsResult) => {
      db.user.findUnique.mockResolvedValue({ ...kara, ...user, deviceTokens: [device] } as never)
      if (smsResult) sendText.mockResolvedValue(smsResult as never)

      await notify('persona_l1', 'reminder', { key, data })

      expect(pushedEntry()).toMatchObject({
        body: 'See you tomorrow: 10:30am · Gel manicure. Message Yoyo for the address.',
        route: '/bookings/b1',
      })
      noAddress(pushedEntry().body)
    })

    it("uses the owner's name from Settings", async () => {
      vi.mocked(getSettings).mockResolvedValue({ ...settings, ownerName: 'Mai' } as never)
      db.user.findUnique.mockResolvedValue({ ...kara, smsOptedOutAt: new Date(), deviceTokens: [device] } as never)

      await notify('persona_l1', 'reminder', { key, data })

      expect(pushedEntry().body).toBe('See you tomorrow: 10:30am · Gel manicure. Message Mai for the address.')
    })
  })

  it('opted out of texts → textDelivered: false', async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, smsOptedOutAt: new Date(), deviceTokens: [device] } as never)

    await notify('persona_l1', 'reminder', { key, data })

    expect(sendText).not.toHaveBeenCalled()
    expect(pushed()).toBe(WITHOUT)
  })

  it('a retry owing only the push, for a client who can be texted → the text went out earlier: textDelivered: true', async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, deviceTokens: [device] } as never)
    vi.mocked(claim).mockResolvedValueOnce({ ...claimed(key, 'push'), channel: 'push', attempts: 1 } as never)

    await notify('persona_l1', 'reminder', { key, data })

    expect(sendText).not.toHaveBeenCalled()
    expect(pushed()).toBe(WITH)
  })

  it('a retry owing only the push, for a client now opted out → no proof of a text: textDelivered: false', async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, smsOptedOutAt: new Date(), deviceTokens: [device] } as never)
    vi.mocked(claim).mockResolvedValueOnce({ ...claimed(key, 'push'), channel: 'push', attempts: 1 } as never)

    await notify('persona_l1', 'reminder', { key, data })

    expect(pushed()).toBe(WITHOUT)
  })
})

describe('notify: messages (ADR 0093)', () => {
  it("Kara's message pushes Yoyo with her name and the thread route", async () => {
    db.user.findFirst.mockResolvedValue({ id: 'persona_owner' } as never)
    db.user.findUnique.mockImplementation((async (args: { where: { id?: string } }) =>
      args.where.id === 'persona_l1' ? { ...kara } : { ...owner, deviceTokens: [device] }) as never)

    const result = await notifyOwner('owner_new_message', {
      key: 'message:msg_1',
      data: { clientId: 'persona_l1', clientName: 'Kara Lee', text: 'Can I do almond shape?' },
    })

    expect(result).toEqual({ status: 'sent', channels: ['push'] })
    expect(list({ to: 'tok-kara' })[0]).toMatchObject({
      kind: 'push',
      body: 'Kara Lee: Can I do almond shape?',
      route: '/owner/threads/persona_l1',
    })
    expect(sendText).not.toHaveBeenCalled()
  })

  it("Yoyo's reply pushes the client \"Yoyo\" with route /messages, and no text when there is a device", async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, deviceTokens: [device] } as never)

    const result = await notify('persona_l1', 'message_from_owner', { key: 'message:msg_2', data: { text: 'Of course!' } })

    expect(result).toEqual({ status: 'sent', channels: ['push'] })
    expect(list({ to: 'tok-kara' })[0]).toMatchObject({ body: 'Yoyo: Of course!', route: '/messages' })
    expect(sendText).not.toHaveBeenCalled()
    expect(claim).toHaveBeenCalledWith('message:msg_2', 'push')
  })

  it('a client with no device gets the reply text instead, without the message in it', async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, deviceTokens: [] } as never)

    const result = await notify('persona_l1', 'message_from_owner', {
      key: 'message:msg_2',
      data: { text: 'Of course! Bring a photo.' },
    })

    expect(result).toEqual({ status: 'sent', channels: ['sms'] })
    expect(list({ to: '+15555550101' })[0].body).toBe('Nail Spa: Yoyo replied to your message. nailspa://messages')
    expect(sendPush).not.toHaveBeenCalled()
  })

  it('an opted-out client with no device gets nothing, and the key is not claimed', async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, smsOptedOutAt: new Date(), deviceTokens: [] } as never)

    await expect(
      notify('persona_l1', 'message_from_owner', { key: 'message:msg_2', data: { text: 'Of course!' } })
    ).resolves.toEqual({ status: 'skipped', reason: 'no_channel' })
    expect(claim).not.toHaveBeenCalled()
  })
})

// One sample per event, so the route check below covers the whole table.
const samples: { [E in NotifyEvent]: EventData[E] } = {
  invite: { inviterName: 'Kara Lee', expiresOn: '2026-12-09', code: 'ABC' },
  booking_confirmed: { bookingId: 'b1', date: '2026-12-04', startMinute: 600, serviceName: 'Gel manicure', priceCents: 4500 },
  booking_changed: { date: '2026-12-05', startMinute: 660 },
  reminder: { bookingId: 'b1', startMinute: 600, serviceName: 'Gel manicure' },
  booking_cancelled_by_client: { date: '2026-12-04' },
  booking_cancelled_by_owner: { bookingId: 'b1', date: '2026-12-04' },
  member_confirmation_ask: { confirmationId: 'c1', requesterName: 'Priya Shah' },
  request_approved: {},
  request_declined: {},
  removed: {},
  booking_paused: {},
  message_from_owner: { text: 'See you soon' },
  owner_request_card: { requestId: 'r1', requesterName: 'Jamie Ortiz', confirmed: 1, asked: 2 },
  owner_new_booking: { clientId: 'persona_l1', clientName: 'Kara Lee', date: '2026-12-04', startMinute: 600, serviceName: 'Gel manicure' },
  owner_booking_moved: { clientId: 'persona_l1', clientName: 'Kara Lee', date: '2026-12-05', startMinute: 660 },
  owner_booking_cancelled: { clientId: 'persona_l1', clientName: 'Kara Lee', date: '2026-12-04' },
  owner_new_message: { clientId: 'persona_l1', clientName: 'Kara Lee', text: 'Running late' },
  owner_briefing: { date: '2026-12-04', visit: null, notes: 0 },
  owner_unpaid_nudge: { clientId: 'persona_l1', clientName: 'Kara Lee', count: 1 },
  sign_in_added: {},
  owner_sign_in_added: {},
}

describe('notify: every push carries a route', () => {
  const pushEvents = (Object.keys(EVENTS) as NotifyEvent[]).filter((e) => EVENTS[e].push)

  it('the table has push events for both audiences', () => {
    expect(pushEvents).toContain('booking_cancelled_by_owner')
    expect(pushEvents).toContain('owner_request_card')
  })

  it.each(pushEvents)('%s pushes a route from the route table', async (event) => {
    db.user.findUnique.mockImplementation((async (args: { where: { id?: string } }) =>
      args.where.id === 'persona_l1' ? { ...kara } : { ...kara, id: 'u', deviceTokens: [device] }) as never)

    const result = await notify('u', event, { key: `k:${event}`, data: samples[event] } as never)

    expect(result.status).toBe('sent')
    const pushed = list({ to: 'tok-kara' })
    expect(pushed).toHaveLength(1)
    expect(isAppRoute(pushed[0].route!)).toBe(true)
  })

  // The copy tests check each text builder; this checks what notify actually
  // texts, so an owner fallback that borrowed a push's "Tap to …" is caught too.
  it.each((Object.keys(EVENTS) as NotifyEvent[]).filter((e) => EVENTS[e].text))(
    '%s: its text never tells the reader to tap',
    (event) => {
      const text = (EVENTS[event].text as (s: typeof settings, d: unknown) => string)(settings, samples[event])
      expect(text).not.toMatch(/\btap\b/i)
    }
  )

  it('no event pushes for an SMS-only message', async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, deviceTokens: [device] } as never)

    await notify('persona_l1', 'booking_confirmed', { key: 'booking-confirm:b1', data: samples.booking_confirmed })

    expect(sendPush).not.toHaveBeenCalled()
  })
})
