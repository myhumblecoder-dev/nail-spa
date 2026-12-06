import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Prisma } from '@prisma/client'

vi.mock('@/lib/db', () => ({
  prisma: {
    user: { findUnique: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
    deviceToken: { deleteMany: vi.fn() },
    message: { create: vi.fn() },
    $transaction: vi.fn(),
  },
}))
vi.mock('@/lib/settings', () => ({ getSettings: vi.fn() }))
vi.mock('@/lib/notices', () => ({ claim: vi.fn(), markSent: vi.fn(), markFailed: vi.fn() }))
vi.mock('@/lib/providers', () => ({ getProviders: vi.fn() }))
vi.mock('@/lib/liveUser', () => ({ lockLiveUser: vi.fn() }))
vi.mock('@/lib/clock', () => ({ now: () => new Date('2026-12-03T18:00:00Z') }))

import { prisma } from '@/lib/db'
import { getSettings } from '@/lib/settings'
import { claim, markFailed, markSent } from '@/lib/notices'
import { getProviders } from '@/lib/providers'
import { lockLiveUser } from '@/lib/liveUser'
import { fakePush } from '@/lib/providers/fake/push'
import { clear, list } from '@/lib/outbox'
import { isAppRoute } from '@/lib/links'
import { EVENTS, notify, notifyOwner, resendNotice, type NotifyEvent, type EventData } from './notify'

const db = vi.mocked(prisma, true)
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
  status: 'ACTIVE',
  phone: '+15555550101',
  isDemo: false,
  deviceTokens: [] as { token: string; apnsEnv: string }[],
}
const owner = { ...kara, id: 'persona_owner', role: 'OWNER', phone: '+15555550100' }
const device = { token: 'tok-kara', apnsEnv: 'sandbox' }

let nextId = 0
const claimed = (key: string, channel: string) => ({ id: `n${++nextId}`, key, channel, status: 'claimed', attempts: 0 })

/** The system lines notify wrote, as `message.create` data. */
const records = () => db.message.create.mock.calls.map(([args]) => args.data)

beforeEach(() => {
  vi.clearAllMocks()
  clear()
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.stubEnv('SIM_PUSH', '')
  vi.mocked(getSettings).mockResolvedValue(settings as never)
  // Push is the only sending provider (ADR 0110): there is no `sms` to call.
  vi.mocked(getProviders).mockReturnValue({ push: { sendPush } } as never)
  vi.mocked(claim).mockImplementation(async (key, channel) => claimed(key, channel) as never)
  vi.mocked(lockLiveUser).mockResolvedValue(true)
  db.$transaction.mockImplementation((async (fn: (tx: unknown) => unknown) => fn(prisma)) as never)
  db.message.create.mockResolvedValue({} as never)
  sendPush.mockImplementation(fakePush.sendPush)
  db.user.findUnique.mockResolvedValue({ ...kara } as never)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  clear()
})

const confirmed = { bookingId: 'b1', date: '2026-12-04', startMinute: 630, serviceName: 'Gel manicure', priceCents: 4500 }

describe('notify: no texts (ADR 0110)', () => {
  it('no event has a text or an SMS channel', () => {
    for (const spec of Object.values(EVENTS)) {
      expect(spec).not.toHaveProperty('sms')
      expect(spec).not.toHaveProperty('text')
    }
  })

  it('needs no provider but push, even for a client with a phone and no device', async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, phone: '+15555550101', deviceTokens: [] } as never)
    await expect(
      notify('persona_l1', 'booking_confirmed', { key: 'booking-confirm:b1', data: confirmed })
    ).resolves.toEqual({ status: 'sent', channels: ['record'] })
    // A message is in the thread already, so with no device nothing is owed;
    // it must still not reach for a text.
    await expect(
      notify('persona_l1', 'message_from_owner', { key: 'message:m1', data: { text: 'hi' } })
    ).resolves.not.toMatchObject({ status: 'failed' })
  })

  it('has no removed event: the removed person has no thread and no device left', () => {
    expect(Object.hasOwn(EVENTS, 'removed')).toBe(false)
  })

  it('has no invite event: the inviter shares the link', () => {
    expect(Object.hasOwn(EVENTS, 'invite')).toBe(false)
  })
})

describe('notify: the in-app record (ADR 0110, Q7)', () => {
  it('a client notice writes one system line in their thread, keyed by the notice key', async () => {
    const result = await notify('persona_l1', 'booking_confirmed', { key: 'booking-confirm:b1', data: confirmed })

    expect(result).toEqual({ status: 'sent', channels: ['record'] })
    expect(claim).toHaveBeenCalledWith('booking-confirm:b1', 'record', expect.objectContaining({ kind: 'notify' }))
    expect(records()).toEqual([
      {
        clientId: 'persona_l1',
        fromOwner: true,
        system: true,
        noticeKey: 'booking-confirm:b1',
        body: "You're booked for Fri 4 Dec at 10:30am — Gel manicure, $45.",
        createdAt: new Date('2026-12-03T18:00:00Z'),
      },
    ])
    expect(markSent).toHaveBeenCalledTimes(1)
  })

  it('a client with a device gets the push and the record, record first', async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, deviceTokens: [device] } as never)

    const result = await notify('persona_l1', 'booking_confirmed', { key: 'booking-confirm:b1', data: confirmed })

    expect(result).toEqual({ status: 'sent', channels: ['record', 'push'] })
    expect(claim).toHaveBeenCalledWith('booking-confirm:b1', 'record+push', expect.objectContaining({ kind: 'notify' }))
    expect(list({ to: 'tok-kara' })[0]).toMatchObject({
      kind: 'push',
      body: "You're booked: Fri 4 Dec, 10:30am · Gel manicure",
      route: '/bookings/b1',
    })
    expect(db.message.create.mock.invocationCallOrder[0]).toBeLessThan(sendPush.mock.invocationCallOrder[0])
  })

  it('the record is written under a live-user lock, so it cannot land after an account deletion', async () => {
    vi.mocked(lockLiveUser).mockResolvedValue(false)

    const result = await notify('persona_l1', 'booking_confirmed', { key: 'booking-confirm:b1', data: confirmed })

    expect(db.message.create).not.toHaveBeenCalled()
    expect(result).toMatchObject({ status: 'failed', error: 'record: no longer reachable' })
  })

  it('re-checks ACTIVE under the lock: a removal that commits after the first read gets no line', async () => {
    // The first read (resolve) sees her active; the read under the lock sees the removal.
    db.user.findUnique
      .mockResolvedValueOnce({ ...kara } as never)
      .mockResolvedValueOnce({ role: 'CLIENT', status: 'REMOVED' } as never)

    const result = await notify('persona_l1', 'booking_confirmed', { key: 'booking-confirm:b1', data: confirmed })

    expect(db.message.create).not.toHaveBeenCalled()
    expect(result).toMatchObject({ status: 'failed', error: 'record: no longer reachable' })
  })

  it('a line already written under this key (P2002) counts as delivered, never a second line', async () => {
    db.message.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'test' })
    )

    const result = await notify('persona_l1', 'booking_confirmed', { key: 'booking-confirm:b1', data: confirmed })

    expect(result).toEqual({ status: 'sent', channels: ['record'] })
  })

  it('a record write that throws is a failed channel, and the push still goes', async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, deviceTokens: [device] } as never)
    db.message.create.mockRejectedValue(new Error('connection reset'))

    const result = await notify('persona_l1', 'booking_confirmed', { key: 'booking-confirm:b1', data: confirmed })

    expect(result).toMatchObject({ status: 'failed', delivered: ['push'], error: 'record: connection reset' })
    expect(markFailed).toHaveBeenCalledWith(expect.objectContaining({ id: expect.any(String) }), 'record: connection reset', 'record')
  })

  it.each([
    ['PENDING (a requester)', { status: 'PENDING' }],
    ['REMOVED', { status: 'REMOVED' }],
    ['DELETED', { status: 'DELETED' }],
  ])('a %s person has no thread: no record line', async (_label, user) => {
    db.user.findUnique.mockResolvedValue({ ...kara, ...user, deviceTokens: [device] } as never)

    const result = await notify('persona_l1', 'booking_cancelled_by_owner', {
      key: 'booking-cancel:b1',
      data: { bookingId: 'b1', date: '2026-12-04' },
    })

    expect(result).toEqual({ status: 'sent', channels: ['push'] })
    expect(db.message.create).not.toHaveBeenCalled()
  })

  it('the owner never gets a record line, only pushes', async () => {
    db.user.findUnique.mockResolvedValue({ ...owner, deviceTokens: [] } as never)

    await expect(
      notify('persona_owner', 'owner_request_card', {
        key: 'request-card:r1',
        data: { requestId: 'r1', requesterName: 'Jamie Ortiz', confirmed: 1, asked: 2 },
      })
    ).resolves.toEqual({ status: 'skipped', reason: 'no_channel' })
    expect(db.message.create).not.toHaveBeenCalled()
  })

  it('the App Review demo account gets its record line like any client', async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, id: 'persona_demo', isDemo: true } as never)

    const result = await notify('persona_demo', 'booking_confirmed', { key: 'booking-confirm:bd', data: confirmed })

    expect(result).toEqual({ status: 'sent', channels: ['record'] })
  })

  it.each(['message_from_owner', 'member_confirmation_ask', 'request_declined'] as const)(
    '%s writes no record line: it has its own record (ADR 0110)',
    async (event) => {
      db.user.findUnique.mockResolvedValue({ ...kara, deviceTokens: [device] } as never)

      const result = await notify('persona_l1', event, { key: `k:${event}`, data: samples[event] } as never)

      expect(result).toEqual({ status: 'sent', channels: ['push'] })
      expect(db.message.create).not.toHaveBeenCalled()
    }
  )

  it('the reminder record and push say "The address is in the app." and never carry the address', async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, deviceTokens: [device] } as never)

    await notify('persona_l1', 'reminder', {
      key: 'reminder:b1:2026-12-04',
      data: { bookingId: 'b1', startMinute: 630, serviceName: 'Gel manicure' },
    })

    const [line] = records()
    expect(line.body).toBe('See you tomorrow at 10:30am for Gel manicure. The address is in the app.')
    const [push] = list({ to: 'tok-kara' })
    expect(push).toMatchObject({
      body: 'See you tomorrow: 10:30am · Gel manicure. The address is in the app.',
      route: '/bookings/b1',
    })
    for (const text of [line.body, push.body]) {
      expect(text).not.toContain(settings.address)
      expect(text).not.toContain(settings.addressNote)
    }
  })
})

describe('notify: idempotent sends', () => {
  it('the same notice is sent once when two calls race for its key', async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, deviceTokens: [device] } as never)
    // The ledger decides: the first claim wins, the second gets null (P2002).
    vi.mocked(claim)
      .mockResolvedValueOnce(claimed('booking-confirm:b1', 'record+push') as never)
      .mockResolvedValueOnce(null)

    const results = await Promise.all([
      notify('persona_l1', 'booking_confirmed', { key: 'booking-confirm:b1', data: confirmed }),
      notify('persona_l1', 'booking_confirmed', { key: 'booking-confirm:b1', data: confirmed }),
    ])

    expect(results.map((r) => r.status).sort()).toEqual(['sent', 'skipped'])
    expect(list({ to: 'tok-kara' })).toHaveLength(1)
    expect(records()).toHaveLength(1)
    expect(markSent).toHaveBeenCalledTimes(1)
  })

  it('a key with nothing to send claims nothing', async () => {
    // A requester with no device: the decline has no record line.
    db.user.findUnique.mockResolvedValue({ ...kara, status: 'PENDING', deviceTokens: [] } as never)

    const result = await notify('persona_l1', 'request_declined', { key: 'request-declined:r1', data: {} })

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

describe('notify: failures leave evidence (ADR 0075)', () => {
  const cancel = () =>
    notify('persona_l1', 'booking_cancelled_by_owner', {
      key: 'booking-cancel:b1',
      data: { bookingId: 'b1', date: '2026-12-04' },
    })

  beforeEach(() => {
    db.user.findUnique.mockResolvedValue({ ...kara, deviceTokens: [device] } as never)
  })

  it('record ok, push fails: the notice is failed and owes only the push', async () => {
    sendPush.mockResolvedValue({ ok: false, unregistered: false, error: 'BadDeviceToken' })

    const result = await cancel()

    expect(result).toEqual({
      status: 'failed',
      channels: ['record', 'push'],
      delivered: ['record'],
      error: 'push: BadDeviceToken',
    })
    expect(markFailed).toHaveBeenCalledWith(expect.objectContaining({ id: expect.any(String) }), 'push: BadDeviceToken', 'push')
  })

  it('a retry owing only the push sends the push, and writes no second line', async () => {
    vi.mocked(claim).mockResolvedValueOnce({ ...claimed('booking-cancel:b1', 'push'), channel: 'push', attempts: 1 } as never)

    const result = await cancel()

    expect(result).toEqual({ status: 'sent', channels: ['push'] })
    expect(db.message.create).not.toHaveBeenCalled()
    expect(sendPush).toHaveBeenCalledTimes(1)
  })

  it('a retry whose owed channel is no longer possible fails again rather than sending another', async () => {
    // Owed the push, but the device is gone since: never fall back to a second record line.
    db.user.findUnique.mockResolvedValue({ ...kara, deviceTokens: [] } as never)
    vi.mocked(claim).mockResolvedValueOnce({ ...claimed('booking-cancel:b1', 'push'), channel: 'push', attempts: 1 } as never)

    const result = await cancel()

    expect(result.status).toBe('failed')
    expect(db.message.create).not.toHaveBeenCalled()
    expect(markFailed).toHaveBeenCalledWith(expect.objectContaining({ id: expect.any(String) }), 'push: no longer reachable', 'push')
  })

  // A Notice row from before ADR 0110 may still owe `sms`. Re-claimed, the
  // text it owed becomes the record line, the client's equivalent now.
  it('a re-claimed old row owing "sms" writes the record line instead and is sent', async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, deviceTokens: [] } as never)
    vi.mocked(claim).mockResolvedValueOnce({ ...claimed('booking-cancel:b1', 'sms'), attempts: 1 } as never)

    const result = await cancel()

    expect(result).toEqual({ status: 'sent', channels: ['record'] })
    expect(records()).toHaveLength(1)
  })

  it('a re-claimed old row owing "sms+push" sends the record and the push', async () => {
    vi.mocked(claim).mockResolvedValueOnce({ ...claimed('booking-cancel:b1', 'sms+push'), attempts: 1 } as never)

    const result = await cancel()

    expect(result).toEqual({ status: 'sent', channels: ['record', 'push'] })
    expect(records()).toHaveLength(1)
    expect(sendPush).toHaveBeenCalledTimes(1)
  })

  it('an old owner-alert row owing only "sms" (a text fallback) fails rather than being marked sent with nothing delivered', async () => {
    db.user.findUnique.mockResolvedValue({ ...owner, deviceTokens: [device] } as never)
    vi.mocked(claim).mockResolvedValueOnce({ ...claimed('request-card:r1', 'sms'), attempts: 1 } as never)

    const result = await notify('persona_owner', 'owner_request_card', {
      key: 'request-card:r1',
      data: { requestId: 'r1', requesterName: 'Jamie Ortiz', confirmed: 1, asked: 2 },
    })

    expect(result).toMatchObject({ status: 'failed', delivered: [] })
    expect(markSent).not.toHaveBeenCalled()
    expect(sendPush).not.toHaveBeenCalled()
  })

  it('a re-claimed row owing a channel notify does not know is never marked sent', async () => {
    vi.mocked(claim).mockResolvedValueOnce({ ...claimed('booking-cancel:b1', 'fax'), attempts: 1 } as never)

    const result = await cancel()

    expect(result).toMatchObject({ status: 'failed', delivered: [] })
    expect(markSent).not.toHaveBeenCalled()
    expect(markFailed).toHaveBeenCalledWith(expect.objectContaining({ id: expect.any(String) }), 'fax: no longer reachable', 'fax')
  })

  it('a provider that throws is a failed send, not a crash that strands the claim', async () => {
    sendPush.mockRejectedValue(new Error('socket hang up'))

    const result = await cancel()

    expect(result.status).toBe('failed')
    expect(markFailed).toHaveBeenCalledWith(expect.objectContaining({ id: expect.any(String) }), 'push: socket hang up', 'push')
  })

  it('drops a device token APNs says is gone', async () => {
    sendPush.mockResolvedValue({ ok: false, unregistered: true, error: '410' })

    await notify('persona_l1', 'message_from_owner', { key: 'msg:m1', data: { text: 'hi' } })

    expect(db.deviceToken.deleteMany).toHaveBeenCalledWith({ where: { token: 'tok-kara' } })
  })

  it('pushes to every device the user has', async () => {
    db.user.findUnique.mockResolvedValue({
      ...kara,
      deviceTokens: [device, { token: 'tok-ipad', apnsEnv: 'production' }],
    } as never)

    await notify('persona_l1', 'message_from_owner', { key: 'msg:m1', data: { text: 'See you soon' } })

    expect(sendPush.mock.calls.map(([d]) => d.token)).toEqual(['tok-kara', 'tok-ipad'])
  })
})

describe('notify: owner_new_member (ADR 0110, Q5)', () => {
  const ownerWithDevice = { ...owner, deviceTokens: [{ token: 'tok-owner', apnsEnv: 'sandbox' }] }
  const data = { memberId: 'u_lee', memberName: 'Lee', inviterName: 'Kara' }

  it('pushes Yoyo "New member: Lee, via Kara", routed to Today', async () => {
    db.user.findFirst.mockResolvedValue({ id: owner.id } as never)
    db.user.findUnique.mockImplementation((async (args: { where: { id?: string } }) =>
      args.where.id === 'u_lee' ? { isDemo: false } : ownerWithDevice) as never)

    const result = await notifyOwner('owner_new_member', { key: 'owner-new-member:inv1', data })

    expect(result).toEqual({ status: 'sent', channels: ['push'] })
    expect(claim).toHaveBeenCalledWith('owner-new-member:inv1', 'push', expect.objectContaining({ kind: 'notify' }))
    const [push] = list({ to: 'tok-owner' })
    expect(push).toMatchObject({ kind: 'push', body: 'New member: Lee, via Kara', route: '/owner/today' })
  })

  it('is skipped when the new member is the App Review demo account', async () => {
    db.user.findFirst.mockResolvedValue({ id: owner.id } as never)
    db.user.findUnique.mockImplementation((async (args: { where: { id?: string } }) =>
      args.where.id === 'u_lee' ? { isDemo: true } : ownerWithDevice) as never)

    await expect(notifyOwner('owner_new_member', { key: 'owner-new-member:inv3', data })).resolves.toEqual({
      status: 'skipped',
      reason: 'demo',
    })
    expect(sendPush).not.toHaveBeenCalled()
  })
})

describe('notify: owner alerts are push only', () => {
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

    expect(result).toEqual({ status: 'sent', channels: ['push'] })
    expect(db.user.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { role: 'OWNER' } }))
    expect(list({ to: 'tok-owner' })[0]).toMatchObject({
      body: 'New booking: Kara · Fri 4 Dec, 10:00am · Gel manicure',
      route: '/owner/calendar/2026-12-04',
    })
    expect(db.message.create).not.toHaveBeenCalled()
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

  it("skips a report by the demo account too: App Review trying Report doesn't push Yoyo (ADR 0113)", async () => {
    db.user.findUnique.mockImplementation((async (args: { where: { id?: string } }) =>
      args.where.id === 'persona_demo'
        ? { ...kara, id: 'persona_demo', isDemo: true }
        : { ...owner, deviceTokens: [{ token: 'tok-owner', apnsEnv: 'sandbox' }] }) as never)

    const result = await notify('persona_owner', 'owner_message_reported', {
      key: 'message-report:m1:persona_demo',
      data: { clientId: 'persona_demo', clientName: 'App' },
    })

    expect(result).toEqual({ status: 'skipped', reason: 'demo' })
    expect(sendPush).not.toHaveBeenCalled()
  })

  it.each(['owner_request_card', 'owner_briefing', 'owner_unpaid_nudge', 'owner_new_booking'] as const)(
    '%s to Yoyo with no device is skipped: no text fallback any more',
    async (event) => {
      db.user.findUnique.mockImplementation((async (args: { where: { id?: string } }) =>
        args.where.id === 'persona_l1' ? { ...kara } : { ...owner, deviceTokens: [] }) as never)

      await expect(notify('persona_owner', event, { key: `k:${event}`, data: samples[event] } as never)).resolves.toEqual({
        status: 'skipped',
        reason: 'no_channel',
      })
      expect(claim).not.toHaveBeenCalled()
    }
  )

  it('notifyOwner with no owner yet is skipped', async () => {
    db.user.findFirst.mockResolvedValue(null)

    await expect(
      notifyOwner('owner_unpaid_nudge', { key: 'unpaid:2026-12-04', data: { clientId: 'persona_l1', clientName: 'Kara', count: 1 } })
    ).resolves.toEqual({ status: 'skipped', reason: 'no_recipient' })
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
  })

  it("Yoyo's reply pushes the client \"Yoyo\" with route /messages", async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, deviceTokens: [device] } as never)

    const result = await notify('persona_l1', 'message_from_owner', { key: 'message:msg_2', data: { text: 'Of course!' } })

    expect(result).toEqual({ status: 'sent', channels: ['push'] })
    expect(list({ to: 'tok-kara' })[0]).toMatchObject({ body: 'Yoyo: Of course!', route: '/messages' })
    expect(claim).toHaveBeenCalledWith('message:msg_2', 'push', expect.objectContaining({ kind: 'notify' }))
  })

  it('a client with no device gets nothing more: the reply is already in their thread', async () => {
    await expect(
      notify('persona_l1', 'message_from_owner', { key: 'message:msg_2', data: { text: 'Of course!' } })
    ).resolves.toEqual({ status: 'skipped', reason: 'no_channel' })
    expect(claim).not.toHaveBeenCalled()
  })
})

// One sample per event, so the route and record checks below cover the whole table.
const samples: { [E in NotifyEvent]: EventData[E] } = {
  booking_confirmed: confirmed,
  booking_changed: { bookingId: 'b1', date: '2026-12-05', startMinute: 660 },
  reminder: { bookingId: 'b1', startMinute: 600, serviceName: 'Gel manicure' },
  booking_cancelled_by_client: { bookingId: 'b1', date: '2026-12-04' },
  booking_cancelled_by_owner: { bookingId: 'b1', date: '2026-12-04' },
  member_confirmation_ask: { confirmationId: 'c1', requesterName: 'Priya Shah' },
  request_approved: {},
  request_declined: {},
  booking_paused: {},
  message_from_owner: { text: 'See you soon' },
  owner_request_card: { requestId: 'r1', requesterName: 'Jamie Ortiz', confirmed: 1, asked: 2 },
  owner_new_member: { memberId: 'persona_l1', memberName: 'Lee', inviterName: 'Kara' },
  owner_new_booking: { clientId: 'persona_l1', clientName: 'Kara Lee', date: '2026-12-04', startMinute: 600, serviceName: 'Gel manicure' },
  owner_booking_moved: { clientId: 'persona_l1', clientName: 'Kara Lee', date: '2026-12-05', startMinute: 660 },
  owner_booking_cancelled: { clientId: 'persona_l1', clientName: 'Kara Lee', date: '2026-12-04' },
  owner_new_message: { clientId: 'persona_l1', clientName: 'Kara Lee', text: 'Running late' },
  owner_message_reported: { clientId: 'persona_l1', clientName: 'Kara' },
  owner_briefing: { date: '2026-12-04', visit: null, notes: 0 },
  owner_unpaid_nudge: { clientId: 'persona_l1', clientName: 'Kara Lee', count: 1 },
}

describe('notify: the channel table (architecture §9)', () => {
  // Route per event, as architecture §9 lists it.
  const routes: { [E in NotifyEvent]: string } = {
    booking_confirmed: '/bookings/b1',
    booking_changed: '/bookings/b1',
    reminder: '/bookings/b1',
    booking_cancelled_by_client: '/bookings/b1',
    booking_cancelled_by_owner: '/bookings/b1',
    booking_paused: '/messages',
    member_confirmation_ask: '/confirmations/c1',
    request_approved: '/messages',
    request_declined: '/messages',
    message_from_owner: '/messages',
    owner_new_member: '/owner/today',
    owner_request_card: '/owner/requests/r1',
    owner_new_booking: '/owner/calendar/2026-12-04',
    owner_booking_moved: '/owner/calendar/2026-12-05',
    owner_booking_cancelled: '/owner/calendar/2026-12-04',
    owner_new_message: '/owner/threads/persona_l1',
    owner_message_reported: '/owner/threads/persona_l1',
    owner_briefing: '/owner/briefing/2026-12-04',
    owner_unpaid_nudge: '/owner/today',
  }
  const withRecord: NotifyEvent[] = [
    'booking_confirmed',
    'booking_changed',
    'reminder',
    'booking_cancelled_by_client',
    'booking_cancelled_by_owner',
    'booking_paused',
    'request_approved',
  ]
  const events = Object.keys(EVENTS) as NotifyEvent[]

  it('lists exactly the events in the table', () => {
    expect([...events].sort()).toEqual(Object.keys(routes).sort())
  })

  it.each(events)('%s pushes with its route from the route table', async (event) => {
    db.user.findUnique.mockImplementation((async (args: { where: { id?: string } }) =>
      args.where.id === 'persona_l1' ? { ...kara } : { ...kara, id: 'u', deviceTokens: [device] }) as never)

    const result = await notify('u', event, { key: `k:${event}`, data: samples[event] } as never)

    expect(result.status).toBe('sent')
    const pushed = list({ to: 'tok-kara' })
    expect(pushed).toHaveLength(1)
    expect(pushed[0].route).toBe(routes[event])
    expect(isAppRoute(pushed[0].route!)).toBe(true)
  })

  it.each(events)('%s: a record line exactly when the table says so', async (event) => {
    db.user.findUnique.mockImplementation((async (args: { where: { id?: string } }) =>
      args.where.id === 'persona_l1' ? { ...kara } : { ...kara, id: 'u', deviceTokens: [device] }) as never)

    await notify('u', event, { key: `k:${event}`, data: samples[event] } as never)

    expect(records().length).toBe(withRecord.includes(event) ? 1 : 0)
    for (const line of records()) {
      expect(line.body).not.toContain(settings.address)
      expect(line.body).not.toContain(settings.addressNote)
      expect(line.body).not.toMatch(/\btap\b/i)
    }
  })
})

describe('notify: what a row stores for a resend (ADR 0117)', () => {
  it('claims with the recipient, the event, the rendered push and the record line', async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, deviceTokens: [device] } as never)

    await notify('persona_l1', 'booking_confirmed', { key: 'booking-confirm:b1', data: confirmed })

    expect(claim).toHaveBeenCalledWith('booking-confirm:b1', 'record+push', {
      kind: 'notify',
      to: 'persona_l1',
      event: 'booking_confirmed',
      push: {
        title: "You're booked",
        body: 'Fri 4 Dec, 10:30am · Gel manicure',
        route: '/bookings/b1',
        collapseId: 'booking-confirm:b1',
      },
      line: "You're booked for Fri 4 Dec at 10:30am — Gel manicure, $45.",
    })
  })

  it('tickRetry: false stores no payload, so only the job that owns the key resends it', async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, status: 'PENDING', deviceTokens: [device] } as never)

    await notify('persona_l1', 'request_declined', { key: 'request-declined:r1', data: {}, tickRetry: false })

    expect(claim).toHaveBeenCalledWith('request-declined:r1', 'push', undefined)
  })

  it('every push carries its notice key as the collapse id, so a resend after a lost outcome shows once', async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, deviceTokens: [device] } as never)

    await notify('persona_l1', 'message_from_owner', { key: 'message:m1', data: { text: 'hi' } })

    expect(sendPush).toHaveBeenCalledWith(device, expect.objectContaining({ collapseId: 'message:m1' }))
  })

  it.each(Object.keys(EVENTS) as NotifyEvent[])('%s: the stored payload never holds the address', async (event) => {
    db.user.findUnique.mockImplementation((async (args: { where: { id?: string } }) =>
      args.where.id === 'persona_l1' ? { ...kara } : { ...kara, id: 'u', deviceTokens: [device] }) as never)

    await notify('u', event, { key: `k:${event}`, data: samples[event] } as never)

    const stored = JSON.stringify(vi.mocked(claim).mock.calls[0][2])
    expect(stored).toContain('"kind":"notify"')
    expect(stored).not.toContain(settings.address)
    expect(stored).not.toContain('123 Example Lane')
    expect(stored).not.toContain(settings.addressNote)
  })
})

describe('resendNotice: the tick resends from the stored payload (ADR 0117)', () => {
  const stored = {
    kind: 'notify' as const,
    to: 'persona_l1',
    event: 'booking_cancelled_by_owner',
    push: { title: 'Visit cancelled', body: 'Stored body', route: '/bookings/b1', collapseId: 'booking-cancel:b1' },
    line: 'Stored line',
  }
  const row = (channel: string) => ({ ...claimed('booking-cancel:b1', channel), attempts: 1, payload: stored })

  it('sends the stored push to the devices the person has now, writes the stored line, and marks it sent', async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, deviceTokens: [device] } as never)

    const result = await resendNotice(row('record+push') as never, stored)

    expect(result).toEqual({ status: 'sent', channels: ['record', 'push'] })
    expect(sendPush).toHaveBeenCalledWith(device, stored.push)
    expect(records()).toEqual([expect.objectContaining({ clientId: 'persona_l1', noticeKey: 'booking-cancel:b1', body: 'Stored line' })])
    expect(markSent).toHaveBeenCalledTimes(1)
    // Nothing is rebuilt: the words are the ones the first attempt built.
    expect(getSettings).not.toHaveBeenCalled()
    expect(claim).not.toHaveBeenCalled()
  })

  it('sends only what the row still owes: a row owing the push writes no second line', async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, deviceTokens: [device] } as never)

    const result = await resendNotice(row('push') as never, stored)

    expect(result).toEqual({ status: 'sent', channels: ['push'] })
    expect(db.message.create).not.toHaveBeenCalled()
  })

  it('a person gone since is a failed attempt, never a different channel', async () => {
    db.user.findUnique.mockResolvedValue(null)

    const result = await resendNotice(row('push') as never, stored)

    expect(result.status).toBe('failed')
    expect(sendPush).not.toHaveBeenCalled()
    expect(markFailed).toHaveBeenCalledWith(expect.objectContaining({ id: expect.any(String) }), 'push: no longer reachable', 'push')
  })

  it('a client no longer active gets no line, even if the row owes one', async () => {
    db.user.findUnique.mockResolvedValue({ ...kara, status: 'REMOVED', deviceTokens: [] } as never)

    const result = await resendNotice(row('record') as never, stored)

    expect(result.status).toBe('failed')
    expect(db.message.create).not.toHaveBeenCalled()
  })
})
