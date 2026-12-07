import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Prisma } from '@prisma/client'
import {
  claim,
  dueForRetry,
  emptyTally,
  markFailed,
  markGivenUp,
  markSent,
  noticeKey,
  owedKeys,
  readPayload,
  tickResends,
  retake,
  retryable,
  tally,
  MAX_ATTEMPTS,
  RETRY_BACKOFF_MS,
  STUCK_AFTER_MS,
  type NoticePayload,
} from './notices'
import { prisma } from '@/lib/db'

vi.mock('@/lib/db', () => ({
  prisma: {
    notice: { create: vi.fn(), updateMany: vi.fn(), findUnique: vi.fn(), update: vi.fn(), findMany: vi.fn() },
  },
}))

const db = vi.mocked(prisma, true)

const p2002 = () =>
  new Prisma.PrismaClientKnownRequestError('Unique constraint failed on the fields: (`key`)', {
    code: 'P2002',
    clientVersion: 'test',
  })

const row = { id: 'n1', key: 'booking-confirm:b1', channel: 'record', status: 'claimed', attempts: 0 }

const payload: NoticePayload = {
  kind: 'notify',
  to: 'persona_l1',
  event: 'booking_confirmed',
  push: { title: 'Booked', body: "You're booked", route: '/bookings/b1', collapseId: 'booking-confirm:b1' },
  line: "You're booked.",
}

let errorLog: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  vi.resetAllMocks()
  errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('claim', () => {
  it('inserts a claimed row and returns it', async () => {
    db.notice.create.mockResolvedValue(row as never)

    await expect(claim('booking-confirm:b1', 'record')).resolves.toEqual(row)
    expect(db.notice.create).toHaveBeenCalledWith({
      data: { key: 'booking-confirm:b1', channel: 'record', status: 'claimed' },
    })
  })

  it('returns null when another run already owns the key (P2002)', async () => {
    db.notice.create.mockRejectedValue(p2002())
    db.notice.updateMany.mockResolvedValue({ count: 0 })

    await expect(claim('booking-confirm:b1', 'record')).resolves.toBeNull()
  })

  it('takes back a failed row that still has attempts left, atomically', async () => {
    db.notice.create.mockRejectedValue(p2002())
    db.notice.updateMany.mockResolvedValue({ count: 1 })
    db.notice.findUnique.mockResolvedValue({ ...row, attempts: 1 } as never)

    await expect(claim('booking-confirm:b1', 'record+push')).resolves.toEqual({ ...row, attempts: 1 })
    // Conditional on status and attempts in one statement: two retries racing
    // for the same failed row cannot both win it. The stored channel is kept:
    // it is what is still owed, and the caller sends only that.
    expect(db.notice.updateMany).toHaveBeenCalledWith({
      where: { key: 'booking-confirm:b1', status: 'failed', attempts: { lt: MAX_ATTEMPTS } },
      data: { status: 'claimed' },
    })
  })

  it('stores what to resend with the claim, so the tick can retry the row (ADR 0117)', async () => {
    db.notice.create.mockResolvedValue(row as never)

    await claim('booking-confirm:b1', 'record+push', payload)

    expect(db.notice.create).toHaveBeenCalledWith({
      data: { key: 'booking-confirm:b1', channel: 'record+push', status: 'claimed', payload },
    })
  })

  it('a retake stores the freshly built payload, still keeping the owed channel', async () => {
    db.notice.create.mockRejectedValue(p2002())
    db.notice.updateMany.mockResolvedValue({ count: 1 })
    db.notice.findUnique.mockResolvedValue({ ...row, attempts: 1 } as never)

    await claim('booking-confirm:b1', 'record+push', payload)

    expect(db.notice.updateMany).toHaveBeenCalledWith({
      where: { key: 'booking-confirm:b1', status: 'failed', attempts: { lt: MAX_ATTEMPTS } },
      data: { status: 'claimed', payload },
    })
  })

  it('rethrows anything that is not a unique violation', async () => {
    db.notice.create.mockRejectedValue(new Error('connection refused'))

    await expect(claim('k', 'push')).rejects.toThrow('connection refused')
  })
})

describe('markSent / markFailed', () => {
  it('markSent records the attempt and when it went out, and drops the stored payload', async () => {
    await markSent('n1')

    expect(db.notice.update).toHaveBeenCalledWith({
      where: { id: 'n1' },
      data: { status: 'sent', attempts: { increment: 1 }, sentAt: expect.any(Date), lastError: null, payload: Prisma.DbNull },
    })
  })

  // The row is the caller's (claimed), so its attempts are known: whether
  // this attempt is the last is decided before the write, in one update.
  const held = (attempts: number, extra: object = {}) => ({ ...row, channel: 'push', attempts, ...extra })

  it('markFailed records the attempt and the error, trimmed to fit a log line', async () => {
    await markFailed(held(0), 'x'.repeat(2000))

    expect(db.notice.update).toHaveBeenCalledWith({
      where: { id: 'n1' },
      data: { status: 'failed', attempts: { increment: 1 }, lastError: 'x'.repeat(500) },
    })
  })

  it('markFailed narrows the channel to what is still owed after a partial delivery', async () => {
    await markFailed(held(0), 'push: boom', 'push')

    expect(db.notice.update).toHaveBeenCalledWith({
      where: { id: 'n1' },
      data: { status: 'failed', attempts: { increment: 1 }, lastError: 'push: boom', channel: 'push' },
    })
  })

  it('markFailed with attempts left keeps the payload and logs no give-up', async () => {
    await markFailed(held(MAX_ATTEMPTS - 2), 'push: boom')

    expect(db.notice.update).toHaveBeenCalledTimes(1)
    expect(errorLog).not.toHaveBeenCalled()
  })

  it('the last failed attempt drops the payload in the same single update, and gives up loudly once', async () => {
    await markFailed(held(MAX_ATTEMPTS - 1), 'push: BadDeviceToken secret-ish detail')

    expect(db.notice.update).toHaveBeenCalledTimes(1)
    expect(db.notice.update).toHaveBeenCalledWith({
      where: { id: 'n1' },
      data: {
        status: 'failed',
        attempts: { increment: 1 },
        lastError: 'push: BadDeviceToken secret-ish detail',
        payload: Prisma.DbNull,
      },
    })
    expect(errorLog).toHaveBeenCalledTimes(1)
    const line = String(errorLog.mock.calls[0][0])
    expect(line).toBe('[notices] gave up on notice n1 (booking-confirm:b1, push) after 3 attempts')
    expect(line).not.toContain('BadDeviceToken')
  })

  it('a report email given up says so in words that are easy to search for', async () => {
    await markFailed({ id: 'n9', key: 'report-email:rep_1', channel: 'email', attempts: MAX_ATTEMPTS - 1 }, 'email: timeout')

    expect(String(errorLog.mock.calls[0][0])).toBe(
      '[notices] REPORT EMAIL GIVEN UP: notice n9 (report-email:rep_1) after 3 attempts; read the report in the database'
    )
  })
})

describe('markGivenUp', () => {
  it('loud: spends the row at once, drops its payload and logs the give-up once', async () => {
    await markGivenUp({ ...row, attempts: 1 } as never, 'payload unreadable', { loud: true })

    expect(db.notice.update).toHaveBeenCalledWith({
      where: { id: 'n1' },
      data: { status: 'failed', attempts: MAX_ATTEMPTS, lastError: 'payload unreadable', payload: Prisma.DbNull },
    })
    expect(errorLog).toHaveBeenCalledTimes(1)
    expect(String(errorLog.mock.calls[0][0])).toContain('gave up on notice n1 (booking-confirm:b1, record)')
  })

  it('quiet: a notice no longer true is spent with ids and the reason only, never the loud line', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    await markGivenUp({ ...row, attempts: 1 } as never, 'stale: booking cancelled', { loud: false })

    expect(db.notice.update).toHaveBeenCalledWith({
      where: { id: 'n1' },
      data: { status: 'failed', attempts: MAX_ATTEMPTS, lastError: 'stale: booking cancelled', payload: Prisma.DbNull },
    })
    expect(errorLog).not.toHaveBeenCalled()
    expect(String(info.mock.calls[0][0])).toBe(
      '[notices] not resending notice n1 (booking-confirm:b1): stale: booking cancelled'
    )
  })
})

describe('tickResends: the allowlist of keys the tick may resend (ADR 0117)', () => {
  it.each([
    'booking-confirm:b1',
    'booking-change:b1:2',
    'booking-cancel:b1',
    'booking-paused:b1',
    'owner-new-booking:b1',
    'owner-booking-moved:b1:2',
    'owner-booking-cancelled:b1',
    'owner-new-member:i1',
    'request-approved:r1',
    'request-declined:r1',
    'message:m1',
    'report-email:rep_1',
  ])('%s: an inline send, resent by the tick', (key) => {
    expect(tickResends(key)).toBe(true)
  })

  // Their jobs re-check and resend them; the tick never touches them.
  it.each([
    'reminder:b1:2026-12-04',
    'briefing:2026-12-04',
    'unpaid:2026-12-04',
    'request-card:r1',
    'vouch-ask:c1',
    'apple-revoke:u1',
    'message-report:m1:u1',
    'retry-1',
    'dbtest-1:booking-confirm:b1',
  ])('%s: never resent by the tick', (key) => {
    expect(tickResends(key)).toBe(false)
  })

  it('claim stores no payload for a key the tick never resends, so the row is never due', async () => {
    db.notice.create.mockResolvedValue(row as never)

    await claim('reminder:b1:2026-12-04', 'record+push', payload)

    expect(db.notice.create).toHaveBeenCalledWith({
      data: { key: 'reminder:b1:2026-12-04', channel: 'record+push', status: 'claimed' },
    })
  })
})

describe('readPayload', () => {
  it('reads back what a notify() or email claim stored', () => {
    const email = { kind: 'email', to: 'dev@example.com', subject: 'S', text: 'T' }
    expect(readPayload(payload)).toEqual(payload)
    expect(readPayload(email)).toEqual(email)
    expect(readPayload({ ...payload, line: null })).toEqual({ ...payload, line: null })
  })

  it.each([
    ['nothing stored', null],
    ['an unknown kind', { kind: 'sms', to: '+1555', text: 'hi' }],
    ['a push with no route', { ...payload, push: { title: 'a', body: 'b' } }],
    ['an email with no subject', { kind: 'email', to: 'dev@example.com', text: 'T' }],
  ])('%s is null: nothing to resend', (_label, json) => {
    expect(readPayload(json as never)).toBeNull()
  })
})

describe('dueForRetry: what the tick resends (ADR 0117)', () => {
  const at = new Date('2026-12-05T18:00:00Z')

  it('failed rows with attempts left and a stored payload, past the backoff; and rows stuck in claimed past the timeout', async () => {
    db.notice.findMany.mockResolvedValue([row] as never)

    await expect(dueForRetry(at)).resolves.toEqual([row])
    expect(RETRY_BACKOFF_MS).toBe(5 * 60_000)
    expect(STUCK_AFTER_MS).toBe(10 * 60_000)
    expect(db.notice.findMany).toHaveBeenCalledWith({
      where: {
        OR: [
          {
            status: 'failed',
            attempts: { lt: MAX_ATTEMPTS },
            payload: { not: Prisma.DbNull },
            updatedAt: { lte: new Date(at.getTime() - RETRY_BACKOFF_MS) },
          },
          { status: 'claimed', updatedAt: { lte: new Date(at.getTime() - STUCK_AFTER_MS) } },
        ],
      },
      orderBy: { createdAt: 'asc' },
      take: 20,
    })
  })
})

describe('retake: one sweep wins a row, atomically (ADR 0117)', () => {
  const updatedAt = new Date('2026-12-05T17:00:00Z')

  it('a failed row is taken back by the same conditional update claim() uses', async () => {
    const failed = { ...row, status: 'failed', attempts: 1, payload, updatedAt }
    db.notice.updateMany.mockResolvedValue({ count: 1 })
    db.notice.findUnique.mockResolvedValue({ ...failed, status: 'claimed' } as never)

    await expect(retake(failed as never)).resolves.toMatchObject({ id: 'n1', status: 'claimed' })
    expect(db.notice.updateMany).toHaveBeenCalledWith({
      where: { id: 'n1', status: 'failed', attempts: { lt: MAX_ATTEMPTS } },
      data: { status: 'claimed' },
    })
  })

  it('a row another run took first is null: nothing to send', async () => {
    db.notice.updateMany.mockResolvedValue({ count: 0 })
    await expect(retake({ ...row, status: 'failed', attempts: 1, payload, updatedAt } as never)).resolves.toBeNull()
    expect(db.notice.findUnique).not.toHaveBeenCalled()
  })

  it('a stuck claimed row is taken only if untouched since it was read, and its lost attempt is counted', async () => {
    const stuck = { ...row, status: 'claimed', attempts: 0, payload, updatedAt }
    db.notice.updateMany.mockResolvedValue({ count: 1 })
    db.notice.findUnique.mockResolvedValue({ ...stuck, attempts: 1 } as never)

    await expect(retake(stuck as never)).resolves.toMatchObject({ status: 'claimed', attempts: 1 })
    expect(db.notice.updateMany).toHaveBeenCalledWith({
      where: { id: 'n1', status: 'claimed', updatedAt },
      data: { status: 'claimed', attempts: { increment: 1 }, lastError: 'stuck: claimed past the timeout' },
    })
  })

  it('a stuck row with no payload (from before ADR 0117) is marked failed, for the job that owns its key', async () => {
    const stuck = { ...row, status: 'claimed', attempts: 0, payload: null, updatedAt }
    db.notice.updateMany.mockResolvedValue({ count: 1 })

    await expect(retake(stuck as never)).resolves.toBeNull()
    expect(db.notice.updateMany).toHaveBeenCalledWith({
      where: { id: 'n1', status: 'claimed', updatedAt },
      data: { status: 'failed', attempts: { increment: 1 }, lastError: 'stuck: claimed past the timeout' },
    })
    expect(errorLog).not.toHaveBeenCalled()
  })

  it('a stuck row whose lost attempt was its last is given up, loudly, and sends nothing', async () => {
    const stuck = { ...row, status: 'claimed', attempts: MAX_ATTEMPTS - 1, payload, updatedAt }
    db.notice.updateMany.mockResolvedValue({ count: 1 })

    await expect(retake(stuck as never)).resolves.toBeNull()
    expect(db.notice.updateMany).toHaveBeenCalledWith({
      where: { id: 'n1', status: 'claimed', updatedAt },
      data: {
        status: 'failed',
        attempts: { increment: 1 },
        lastError: 'stuck: claimed past the timeout',
        payload: Prisma.DbNull,
      },
    })
    expect(String(errorLog.mock.calls[0][0])).toContain('gave up on notice n1')
  })

  it('a stuck row another sweep took first is left alone and logs nothing', async () => {
    db.notice.updateMany.mockResolvedValue({ count: 0 })
    const stuck = { ...row, status: 'claimed', attempts: MAX_ATTEMPTS - 1, payload, updatedAt }
    await expect(retake(stuck as never)).resolves.toBeNull()
    expect(errorLog).not.toHaveBeenCalled()
  })
})

describe('retryable', () => {
  it('lists failed rows with fewer than 3 attempts (for monitoring)', async () => {
    db.notice.findMany.mockResolvedValue([row] as never)

    await expect(retryable()).resolves.toEqual([row])
    expect(MAX_ATTEMPTS).toBe(3)
    expect(db.notice.findMany).toHaveBeenCalledWith({
      where: { status: 'failed', attempts: { lt: 3 } },
      orderBy: { createdAt: 'asc' },
    })
  })
})

describe('noticeKey', () => {
  // Every key is also the push's apns-collapse-id, which APNs caps at 64 bytes
  // (apns.ts drops a longer one rather than fail the send).
  it('every key fits in 64 bytes with cuid-length ids', () => {
    const id = 'c'.repeat(25)
    const date = '2026-12-04'
    const build = (name: string, fn: (...a: never[]) => string): string => {
      const f = fn as (...a: unknown[]) => string
      if (name === 'reminder') return f(id, date)
      if (name === 'briefing' || name === 'unpaid') return f(date)
      return f.length > 1 ? f(id, 9999) : f(id)
    }
    const entries = Object.entries(noticeKey)
    expect(entries.length).toBeGreaterThan(15)
    for (const [name, fn] of entries) {
      expect(Buffer.byteLength(build(name, fn), 'utf8'), name).toBeLessThanOrEqual(64)
    }
  })

  it('has no message-report key: nothing sends it since ADR 0115', () => {
    expect(Object.hasOwn(noticeKey, 'messageReport')).toBe(false)
  })

  it('names the event, not the attempt', () => {
    expect(noticeKey.bookingConfirm('b1')).toBe('booking-confirm:b1')
    expect(noticeKey.briefing('2026-12-04')).toBe('briefing:2026-12-04')
    expect(noticeKey.unpaid('2026-12-04')).toBe('unpaid:2026-12-04')
    expect(noticeKey.requestCard('r1')).toBe('request-card:r1')
    expect(noticeKey.requestDeclined('r1')).toBe('request-declined:r1')
    expect(noticeKey.vouchAsk('jc_1')).toBe('vouch-ask:jc_1')
  })

  it('a message is sent once, whichever side wrote it (ADR 0093)', () => {
    expect(noticeKey.message('msg_1')).toBe('message:msg_1')
    expect(noticeKey.reportEmail('rep_1')).toBe('report-email:rep_1')
  })

  it('the reminder key includes the visit date (ADR 0071)', () => {
    expect(noticeKey.reminder('b1', '2026-12-04')).toBe('reminder:b1:2026-12-04')
    expect(noticeKey.reminder('b1', '2026-12-05')).not.toBe(noticeKey.reminder('b1', '2026-12-04'))
  })

  it('client booking events: one confirm and one cancel per booking, one change text per change', () => {
    expect(noticeKey.bookingChange('b1', 1)).toBe('booking-change:b1:1')
    expect(noticeKey.bookingChange('b1', 2)).not.toBe(noticeKey.bookingChange('b1', 1))
    expect(noticeKey.bookingCancel('b1')).toBe('booking-cancel:b1')
  })

  it('has no removed key: removal sends nothing (ADR 0110)', () => {
    expect(Object.hasOwn(noticeKey, 'removed')).toBe(false)
  })

  it("owner alerts have their own keys, so they never collide with the client's", () => {
    expect(noticeKey.ownerNewBooking('b1')).toBe('owner-new-booking:b1')
    expect(noticeKey.ownerBookingMoved('b1', 1)).toBe('owner-booking-moved:b1:1')
    expect(noticeKey.ownerBookingCancelled('b1')).toBe('owner-booking-cancelled:b1')
  })
})

describe('owedKeys (S11.2: which keys a job still owes a send)', () => {
  it('owes a key with no row and one that failed with attempts left; not a sent, claimed or spent one', async () => {
    db.notice.findMany.mockResolvedValue([
      { key: 'k-sent', status: 'sent', attempts: 1 },
      { key: 'k-claimed', status: 'claimed', attempts: 0 },
      { key: 'k-failed', status: 'failed', attempts: 2 },
      { key: 'k-spent', status: 'failed', attempts: 3 },
    ] as never)

    const owed = await owedKeys(['k-new', 'k-sent', 'k-claimed', 'k-failed', 'k-spent'])

    expect([...owed].sort()).toEqual(['k-failed', 'k-new'])
    expect(db.notice.findMany).toHaveBeenCalledWith({
      where: { key: { in: ['k-new', 'k-sent', 'k-claimed', 'k-failed', 'k-spent'] } },
      select: { key: true, status: true, attempts: true },
    })
  })

  it('asks nothing for no keys', async () => {
    expect((await owedKeys([])).size).toBe(0)
    expect(db.notice.findMany).not.toHaveBeenCalled()
  })
})

describe('tally', () => {
  it('counts each notify outcome once', () => {
    const t = emptyTally()
    tally(t, { status: 'sent' })
    tally(t, { status: 'sent' })
    tally(t, { status: 'skipped' })
    tally(t, { status: 'failed' })
    expect(t).toEqual({ sent: 2, skipped: 1, failed: 1 })
  })
})
