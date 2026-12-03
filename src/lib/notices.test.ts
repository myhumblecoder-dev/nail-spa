import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Prisma } from '@prisma/client'
import { claim, emptyTally, markFailed, markSent, noticeKey, owedKeys, retryable, tally, MAX_ATTEMPTS } from './notices'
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

const row = { id: 'n1', key: 'booking-confirm:b1', channel: 'sms', status: 'claimed', attempts: 0 }

beforeEach(() => vi.resetAllMocks())

describe('claim', () => {
  it('inserts a claimed row and returns it', async () => {
    db.notice.create.mockResolvedValue(row as never)

    await expect(claim('booking-confirm:b1', 'sms')).resolves.toEqual(row)
    expect(db.notice.create).toHaveBeenCalledWith({
      data: { key: 'booking-confirm:b1', channel: 'sms', status: 'claimed' },
    })
  })

  it('returns null when another run already owns the key (P2002)', async () => {
    db.notice.create.mockRejectedValue(p2002())
    db.notice.updateMany.mockResolvedValue({ count: 0 })

    await expect(claim('booking-confirm:b1', 'sms')).resolves.toBeNull()
  })

  it('takes back a failed row that still has attempts left, atomically', async () => {
    db.notice.create.mockRejectedValue(p2002())
    db.notice.updateMany.mockResolvedValue({ count: 1 })
    db.notice.findUnique.mockResolvedValue({ ...row, attempts: 1 } as never)

    await expect(claim('booking-confirm:b1', 'sms+push')).resolves.toEqual({ ...row, attempts: 1 })
    // Conditional on status and attempts in one statement: two retries racing
    // for the same failed row cannot both win it. The stored channel is kept:
    // it is what is still owed, and the caller sends only that.
    expect(db.notice.updateMany).toHaveBeenCalledWith({
      where: { key: 'booking-confirm:b1', status: 'failed', attempts: { lt: MAX_ATTEMPTS } },
      data: { status: 'claimed' },
    })
  })

  it('rethrows anything that is not a unique violation', async () => {
    db.notice.create.mockRejectedValue(new Error('connection refused'))

    await expect(claim('k', 'sms')).rejects.toThrow('connection refused')
  })
})

describe('markSent / markFailed', () => {
  it('markSent records the attempt and when it went out', async () => {
    await markSent('n1')

    expect(db.notice.update).toHaveBeenCalledWith({
      where: { id: 'n1' },
      data: { status: 'sent', attempts: { increment: 1 }, sentAt: expect.any(Date), lastError: null },
    })
  })

  it('markSent can keep a note on a send that is settled without delivery (STOP, ADR 0104)', async () => {
    await markSent('n1', 'opted_out')

    expect(db.notice.update).toHaveBeenCalledWith({
      where: { id: 'n1' },
      data: { status: 'sent', attempts: { increment: 1 }, sentAt: expect.any(Date), lastError: 'opted_out' },
    })
  })

  it('markFailed records the attempt and the error, trimmed to fit a log line', async () => {
    await markFailed('n1', 'x'.repeat(2000))

    expect(db.notice.update).toHaveBeenCalledWith({
      where: { id: 'n1' },
      data: { status: 'failed', attempts: { increment: 1 }, lastError: 'x'.repeat(500) },
    })
  })

  it('markFailed narrows the channel to what is still owed after a partial delivery', async () => {
    await markFailed('n1', 'sms: boom', 'sms')

    expect(db.notice.update).toHaveBeenCalledWith({
      where: { id: 'n1' },
      data: { status: 'failed', attempts: { increment: 1 }, lastError: 'sms: boom', channel: 'sms' },
    })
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
