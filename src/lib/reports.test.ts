import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Prisma } from '@prisma/client'
import { REPORT_LIMIT, ReportBody, canReport, reportMessage } from './reports'
import { prisma } from '@/lib/db'
import { notifyOwner } from '@/lib/notify'
import { now } from '@/lib/clock'

vi.mock('@/lib/db', () => ({
  prisma: {
    message: { findUnique: vi.fn() },
    contentReport: { create: vi.fn() },
  },
}))
vi.mock('@/lib/notify', () => ({ notifyOwner: vi.fn() }))
vi.mock('@/lib/clock', () => ({ now: vi.fn() }))

const db = vi.mocked(prisma, true)
const AT = new Date('2026-12-05T15:00:00Z')

const kara = { id: 'persona_l1', role: 'CLIENT' as const, name: 'Kara Lee' }
const yoyo = { id: 'persona_owner', role: 'OWNER' as const, name: 'Yoyo' }

// Messages as the lookup returns them.
const yoyoToKara = { id: 'msg_kara_2', clientId: 'persona_l1', fromOwner: true, system: false }
const karaToYoyo = { id: 'msg_kara_1', clientId: 'persona_l1', fromOwner: false, system: false }
const yoyoToMia = { id: 'msg_mia_1', clientId: 'persona_l2', fromOwner: true, system: false }
const miaToYoyo = { id: 'msg_mia_2', clientId: 'persona_l2', fromOwner: false, system: false }
const recordLine = { id: 'msg_sys', clientId: 'persona_l1', fromOwner: true, system: true }

function uniqueViolation() {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' })
}

describe('canReport: only a message the caller can see, written by the other side, by a person', () => {
  it.each([
    ["Yoyo's message in Kara's own thread", kara, yoyoToKara, true],
    ["Kara's own message", kara, karaToYoyo, false],
    ["Yoyo's message in Mia's thread", kara, yoyoToMia, false],
    ["Mia's message in Mia's thread", kara, miaToYoyo, false],
    ['a system line in her own thread', kara, recordLine, false],
    ['a message that does not exist', kara, null, false],
  ])('Kara: %s → %s', (_label, reporter, message, expected) => {
    expect(canReport(reporter, message)).toBe(expected)
  })

  it.each([
    ["Kara's message", yoyo, karaToYoyo, true],
    ["Mia's message", yoyo, miaToYoyo, true],
    ['her own message', yoyo, yoyoToKara, false],
    ['a system line', yoyo, recordLine, false],
    ['a message that does not exist', yoyo, null, false],
  ])('Yoyo: %s → %s', (_label, reporter, message, expected) => {
    expect(canReport(reporter, message)).toBe(expected)
  })
})

describe('ReportBody', () => {
  it('takes a message id and an optional reason from the fixed list', () => {
    expect(ReportBody.parse({ messageId: ' msg_kara_2 ' })).toEqual({ messageId: 'msg_kara_2' })
    expect(ReportBody.parse({ messageId: 'msg_kara_2', reason: 'harassment' })).toEqual({
      messageId: 'msg_kara_2',
      reason: 'harassment',
    })
  })

  it.each([
    ['no message id', {}],
    ['an empty message id', { messageId: '  ' }],
    ['an over-long message id', { messageId: 'x'.repeat(65) }],
    ['free text as the reason', { messageId: 'msg_kara_2', reason: 'call me on 555 0100' }],
    ['not an object', 'msg_kara_2'],
  ])('refuses %s', (_label, body) => {
    expect(ReportBody.safeParse(body).success).toBe(false)
  })
})

describe('REPORT_LIMIT', () => {
  it('is per reporter, 20 a day', () => {
    expect(REPORT_LIMIT.limit).toBe(20)
    expect(REPORT_LIMIT.windowMs).toBe(24 * 60 * 60 * 1000)
    expect(REPORT_LIMIT.key('persona_l1')).toBe('reports:user:persona_l1')
  })
})

describe('reportMessage', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(now).mockReturnValue(AT)
    db.contentReport.create.mockResolvedValue({ id: 'rep_1' } as never)
    vi.mocked(notifyOwner).mockResolvedValue({ status: 'sent', channels: ['push'] })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  it("Kara reports Yoyo's message: one report row at the clock's now, and Yoyo gets a push about Kara, keyed by reporter and message", async () => {
    db.message.findUnique.mockResolvedValue(yoyoToKara as never)

    expect(await reportMessage(kara, { messageId: 'msg_kara_2', reason: 'offensive' })).toEqual({ ok: true })

    expect(db.message.findUnique).toHaveBeenCalledWith({
      where: { id: 'msg_kara_2' },
      select: { id: true, clientId: true, fromOwner: true, system: true },
    })
    expect(db.contentReport.create).toHaveBeenCalledWith({
      data: { reporterId: 'persona_l1', messageId: 'msg_kara_2', reason: 'offensive', createdAt: AT },
      select: { id: true },
    })
    expect(notifyOwner).toHaveBeenCalledWith('owner_message_reported', {
      key: 'message-report:msg_kara_2:persona_l1',
      data: { clientId: 'persona_l1', clientName: 'Kara' },
    })
  })

  it('stores no reason when none is given', async () => {
    db.message.findUnique.mockResolvedValue(yoyoToKara as never)
    await reportMessage(kara, { messageId: 'msg_kara_2' })
    expect(db.contentReport.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ reason: null }) })
    )
  })

  it('the push never carries the message text', async () => {
    db.message.findUnique.mockResolvedValue({ ...yoyoToKara, body: 'Side door, 12 Example Lane' } as never)
    await reportMessage(kara, { messageId: 'msg_kara_2' })
    expect(JSON.stringify(vi.mocked(notifyOwner).mock.calls)).not.toContain('Example Lane')
  })

  it.each([
    ['a name with a link in it', 'Kara visit evil.example'],
    ['a name with digits', 'Kara 555 0100'],
    ['no name', null],
  ])('a reporter with %s is "A client" in the push', async (_label, name) => {
    db.message.findUnique.mockResolvedValue(yoyoToKara as never)
    await reportMessage({ ...kara, name }, { messageId: 'msg_kara_2' })
    expect(notifyOwner).toHaveBeenCalledWith(
      'owner_message_reported',
      expect.objectContaining({ data: { clientId: 'persona_l1', clientName: 'A client' } })
    )
  })

  it('a repeat report is ok, writes nothing new, and re-asks notify under the same key (a sent push is skipped as a duplicate)', async () => {
    db.message.findUnique.mockResolvedValue(yoyoToKara as never)
    db.contentReport.create.mockRejectedValue(uniqueViolation())

    expect(await reportMessage(kara, { messageId: 'msg_kara_2' })).toEqual({ ok: true })
    expect(notifyOwner).toHaveBeenCalledWith(
      'owner_message_reported',
      expect.objectContaining({ key: 'message-report:msg_kara_2:persona_l1' })
    )
  })

  it("Yoyo reports Kara's message: recorded, and nobody is notified", async () => {
    db.message.findUnique.mockResolvedValue(karaToYoyo as never)

    expect(await reportMessage(yoyo, { messageId: 'msg_kara_1', reason: 'harassment' })).toEqual({ ok: true })
    expect(db.contentReport.create).toHaveBeenCalledWith({
      data: { reporterId: 'persona_owner', messageId: 'msg_kara_1', reason: 'harassment', createdAt: AT },
      select: { id: true },
    })
    expect(notifyOwner).not.toHaveBeenCalled()
  })

  it.each([
    ['a missing message', kara, null],
    ["another client's thread", kara, yoyoToMia],
    ['her own message', kara, karaToYoyo],
    ['a system line', kara, recordLine],
    ["Yoyo's own message", yoyo, yoyoToMia],
    ['a system line, as Yoyo', yoyo, recordLine],
  ])('%s is refused with the one not-found answer, and nothing is written or sent', async (_label, reporter, message) => {
    db.message.findUnique.mockResolvedValue(message as never)

    expect(await reportMessage(reporter, { messageId: 'msg_x' })).toEqual({ ok: false })
    expect(db.contentReport.create).not.toHaveBeenCalled()
    expect(notifyOwner).not.toHaveBeenCalled()
  })

  it('a message deleted between the lookup and the insert is the same not-found', async () => {
    db.message.findUnique.mockResolvedValue(yoyoToKara as never)
    db.contentReport.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Foreign key constraint failed', { code: 'P2003', clientVersion: 'test' })
    )
    expect(await reportMessage(kara, { messageId: 'msg_kara_2' })).toEqual({ ok: false })
    expect(notifyOwner).not.toHaveBeenCalled()
  })

  it('a failed push never turns a stored report into an error', async () => {
    db.message.findUnique.mockResolvedValue(yoyoToKara as never)
    vi.mocked(notifyOwner).mockRejectedValue(new Error('apns down'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await reportMessage(kara, { messageId: 'msg_kara_2' })).toEqual({ ok: true })
  })

  it('logs each new report without the text or any name, so it is seen without querying the table', async () => {
    db.message.findUnique.mockResolvedValue(yoyoToKara as never)
    await reportMessage(kara, { messageId: 'msg_kara_2' })
    const line = vi.mocked(console.warn).mock.calls.flat().join(' ')
    expect(line).toContain('rep_1')
    expect(line).toContain('msg_kara_2')
    expect(line).not.toContain('Kara')
  })
})
