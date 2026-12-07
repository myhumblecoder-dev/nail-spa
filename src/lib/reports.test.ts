import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Prisma } from '@prisma/client'
import { REPORT_LIMIT, ReportBody, canReport, reportEmail, reportMessage } from './reports'
import { prisma } from '@/lib/db'
import { notifyOwner } from '@/lib/notify'
import { now } from '@/lib/clock'
import { getSettings } from '@/lib/settings'
import { sendEmailOnce } from '@/lib/email'

// The support address is a constant (src/lib/contact.ts); a getter lets one
// test see it unset.
const contact = vi.hoisted(() => ({ email: 'myhumblecoder@gmail.com' as string | null }))

vi.mock('@/lib/db', () => ({
  prisma: {
    message: { findUnique: vi.fn() },
    contentReport: { create: vi.fn(), findUnique: vi.fn() },
    user: { findUnique: vi.fn() },
  },
}))
vi.mock('@/lib/notify', () => ({ notifyOwner: vi.fn() }))
vi.mock('@/lib/clock', () => ({ now: vi.fn() }))
vi.mock('@/lib/settings', () => ({ getSettings: vi.fn() }))
vi.mock('@/lib/email', () => ({ sendEmailOnce: vi.fn() }))
vi.mock('@/lib/contact', () => ({
  get SUPPORT_EMAIL() {
    return contact.email
  },
}))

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
    contact.email = 'myhumblecoder@gmail.com'
    db.contentReport.create.mockResolvedValue({ id: 'rep_1', createdAt: AT, reason: 'offensive' } as never)
    db.user.findUnique.mockResolvedValue({ isDemo: false } as never)
    vi.mocked(getSettings).mockResolvedValue({ timezone: 'America/New_York', address: '12 Example Lane' } as never)
    vi.mocked(notifyOwner).mockResolvedValue({ status: 'sent', channels: ['push'] })
    vi.mocked(sendEmailOnce).mockResolvedValue({ status: 'sent' })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  it("Kara reports Yoyo's message: one report row at the clock's now", async () => {
    db.message.findUnique.mockResolvedValue(yoyoToKara as never)

    expect(await reportMessage(kara, { messageId: 'msg_kara_2', reason: 'offensive' })).toEqual({ ok: true })

    expect(db.message.findUnique).toHaveBeenCalledWith({
      where: { id: 'msg_kara_2' },
      select: { id: true, clientId: true, fromOwner: true, system: true },
    })
    expect(db.contentReport.create).toHaveBeenCalledWith({
      data: { reporterId: 'persona_l1', messageId: 'msg_kara_2', reason: 'offensive', createdAt: AT },
      select: { id: true, createdAt: true, reason: true },
    })
  })

  // ADR 0115 (owner, 2026-12-05): a client can only report Yoyo's own words,
  // so the report goes to the developer by email and Yoyo is not pushed.
  it("a client's report pushes nobody: not Yoyo, new or repeated", async () => {
    db.message.findUnique.mockResolvedValue(yoyoToKara as never)
    await reportMessage(kara, { messageId: 'msg_kara_2', reason: 'offensive' })
    db.contentReport.create.mockRejectedValue(uniqueViolation())
    db.contentReport.findUnique.mockResolvedValue({ id: 'rep_1', createdAt: AT, reason: 'offensive' } as never)
    await reportMessage(kara, { messageId: 'msg_kara_2', reason: 'offensive' })

    expect(notifyOwner).not.toHaveBeenCalled()
    expect(sendEmailOnce).toHaveBeenCalledTimes(2)
  })

  it('stores no reason when none is given', async () => {
    db.message.findUnique.mockResolvedValue(yoyoToKara as never)
    await reportMessage(kara, { messageId: 'msg_kara_2' })
    expect(db.contentReport.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ reason: null }) })
    )
  })

  it('a repeat report is ok and writes nothing new', async () => {
    db.message.findUnique.mockResolvedValue(yoyoToKara as never)
    db.contentReport.create.mockRejectedValue(uniqueViolation())
    db.contentReport.findUnique.mockResolvedValue({ id: 'rep_1', createdAt: AT, reason: null } as never)

    expect(await reportMessage(kara, { messageId: 'msg_kara_2' })).toEqual({ ok: true })
    expect(db.contentReport.create).toHaveBeenCalledOnce()
  })

  it("Yoyo reports Kara's message: recorded, and nobody is notified", async () => {
    db.message.findUnique.mockResolvedValue(karaToYoyo as never)

    expect(await reportMessage(yoyo, { messageId: 'msg_kara_1', reason: 'harassment' })).toEqual({ ok: true })
    expect(db.contentReport.create).toHaveBeenCalledWith({
      data: { reporterId: 'persona_owner', messageId: 'msg_kara_1', reason: 'harassment', createdAt: AT },
      select: { id: true, createdAt: true, reason: true },
    })
    expect(notifyOwner).not.toHaveBeenCalled()
    expect(sendEmailOnce).not.toHaveBeenCalled()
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
    expect(sendEmailOnce).not.toHaveBeenCalled()
  })

  it('a message deleted between the lookup and the insert is the same not-found', async () => {
    db.message.findUnique.mockResolvedValue(yoyoToKara as never)
    db.contentReport.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Foreign key constraint failed', { code: 'P2003', clientVersion: 'test' })
    )
    expect(await reportMessage(kara, { messageId: 'msg_kara_2' })).toEqual({ ok: false })
    expect(notifyOwner).not.toHaveBeenCalled()
    expect(sendEmailOnce).not.toHaveBeenCalled()
  })

  it('logs each new report without the text or any name, so it is seen without querying the table', async () => {
    db.message.findUnique.mockResolvedValue(yoyoToKara as never)
    await reportMessage(kara, { messageId: 'msg_kara_2' })
    const line = vi.mocked(console.warn).mock.calls.flat().join(' ')
    expect(line).toContain('rep_1')
    expect(line).toContain('msg_kara_2')
    expect(line).not.toContain('Kara')
  })

  describe('the email after the response (ADR 0117)', () => {
    it('with a defer, the report is written and answered first; the email goes out when the deferred task runs', async () => {
      db.message.findUnique.mockResolvedValue(yoyoToKara as never)
      const tasks: (() => Promise<void>)[] = []

      expect(await reportMessage(kara, { messageId: 'msg_kara_2' }, { defer: (task) => tasks.push(task) })).toEqual({
        ok: true,
      })
      expect(db.contentReport.create).toHaveBeenCalledOnce()
      expect(sendEmailOnce).not.toHaveBeenCalled()

      expect(tasks).toHaveLength(1)
      await tasks[0]()
      expect(sendEmailOnce).toHaveBeenCalledWith('report-email:rep_1', expect.objectContaining({ to: 'myhumblecoder@gmail.com' }))
    })

    it('a repeat defers its retry the same way, under the stored report', async () => {
      db.message.findUnique.mockResolvedValue(yoyoToKara as never)
      db.contentReport.create.mockRejectedValue(uniqueViolation())
      db.contentReport.findUnique.mockResolvedValue({ id: 'rep_1', createdAt: AT, reason: null } as never)
      const tasks: (() => Promise<void>)[] = []

      await reportMessage(kara, { messageId: 'msg_kara_2' }, { defer: (task) => tasks.push(task) })
      expect(sendEmailOnce).not.toHaveBeenCalled()
      await tasks[0]()
      expect(sendEmailOnce).toHaveBeenCalledWith('report-email:rep_1', expect.anything())
    })

    it('a deferred email that throws is logged, never thrown out of the task', async () => {
      db.message.findUnique.mockResolvedValue(yoyoToKara as never)
      vi.mocked(sendEmailOnce).mockRejectedValue(new Error('db down'))
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const tasks: (() => Promise<void>)[] = []

      await reportMessage(kara, { messageId: 'msg_kara_2' }, { defer: (task) => tasks.push(task) })
      await expect(tasks[0]()).resolves.toBeUndefined()
      expect(console.error).toHaveBeenCalled()
    })

    it("Yoyo's report and a refused one defer nothing", async () => {
      const defer = vi.fn()
      db.message.findUnique.mockResolvedValue(karaToYoyo as never)
      await reportMessage(yoyo, { messageId: 'msg_kara_1' }, { defer })
      db.message.findUnique.mockResolvedValue(yoyoToMia as never)
      await reportMessage(kara, { messageId: 'msg_mia_1' }, { defer })
      expect(defer).not.toHaveBeenCalled()
    })
  })

  describe("emailing the developer about a client's report (ADR 0114, ADR 0115)", () => {
    it('a new client report is emailed once to the support address, keyed by the report', async () => {
      db.message.findUnique.mockResolvedValue(yoyoToKara as never)

      expect(await reportMessage(kara, { messageId: 'msg_kara_2', reason: 'offensive' })).toEqual({ ok: true })

      expect(sendEmailOnce).toHaveBeenCalledTimes(1)
      const [key, email] = vi.mocked(sendEmailOnce).mock.calls[0]
      expect(key).toBe('report-email:rep_1')
      expect(email).toEqual({
        to: 'myhumblecoder@gmail.com',
        ...reportEmail({
          reportId: 'rep_1',
          messageId: 'msg_kara_2',
          clientId: 'persona_l1',
          reporterRole: 'CLIENT',
          reporterName: 'Kara Lee',
          reason: 'offensive',
          createdAt: AT,
          timezone: 'America/New_York',
          demo: false,
        }),
      })
    })

    it("a repeat re-asks under the stored report's key, so a failed email is retried and a sent one is not repeated", async () => {
      db.message.findUnique.mockResolvedValue(yoyoToKara as never)
      db.contentReport.create.mockRejectedValue(uniqueViolation())
      db.contentReport.findUnique.mockResolvedValue({ id: 'rep_first', createdAt: AT, reason: 'spam' } as never)

      expect(await reportMessage(kara, { messageId: 'msg_kara_2' })).toEqual({ ok: true })

      expect(db.contentReport.findUnique).toHaveBeenCalledWith({
        where: { reporterId_messageId: { reporterId: 'persona_l1', messageId: 'msg_kara_2' } },
        select: { id: true, createdAt: true, reason: true },
      })
      expect(sendEmailOnce).toHaveBeenCalledWith(
        'report-email:rep_first',
        expect.objectContaining({ to: 'myhumblecoder@gmail.com' })
      )
      expect(vi.mocked(sendEmailOnce).mock.calls[0][1].text).toContain('Reason: spam')
    })

    it('never carries the message text or the address', async () => {
      db.message.findUnique.mockResolvedValue({ ...yoyoToKara, body: 'Side door, 12 Example Lane' } as never)
      await reportMessage(kara, { messageId: 'msg_kara_2' })
      const sent = JSON.stringify(vi.mocked(sendEmailOnce).mock.calls)
      expect(sent).not.toContain('Example Lane')
      expect(sent).not.toContain('Side door')
    })

    // ADR 0115 (issue #171): if App Review tries Report from the demo account,
    // the email is the proof that a report reaches someone. The email says
    // what it is, so the developer doesn't act on a reviewer's test.
    it("the demo account's report is still emailed, marked as the App Review demo account", async () => {
      db.message.findUnique.mockResolvedValue(yoyoToKara as never)
      db.user.findUnique.mockResolvedValue({ isDemo: true } as never)
      db.contentReport.create.mockResolvedValue({ id: 'rep_1', createdAt: AT, reason: 'spam' } as never)

      expect(await reportMessage(kara, { messageId: 'msg_kara_2', reason: 'spam' })).toEqual({ ok: true })

      expect(db.user.findUnique).toHaveBeenCalledWith({ where: { id: 'persona_l1' }, select: { isDemo: true } })
      expect(notifyOwner).not.toHaveBeenCalled()
      expect(sendEmailOnce).toHaveBeenCalledExactlyOnceWith('report-email:rep_1', {
        to: 'myhumblecoder@gmail.com',
        ...reportEmail({
          reportId: 'rep_1',
          messageId: 'msg_kara_2',
          clientId: 'persona_l1',
          reporterRole: 'CLIENT',
          reporterName: 'Kara Lee',
          reason: 'spam',
          createdAt: AT,
          timezone: 'America/New_York',
          demo: true,
        }),
      })
      const [, email] = vi.mocked(sendEmailOnce).mock.calls[0]
      expect(email.subject).toContain('(App Review demo account)')
      expect(email.text).toContain('(App Review demo account)')
    })

    it('with no support address set, nothing is emailed or claimed, a warning is logged, and the report still stands', async () => {
      contact.email = null
      db.message.findUnique.mockResolvedValue(yoyoToKara as never)

      expect(await reportMessage(kara, { messageId: 'msg_kara_2' })).toEqual({ ok: true })
      expect(sendEmailOnce).not.toHaveBeenCalled()
      expect(vi.mocked(console.warn).mock.calls.flat().join(' ')).toContain('not emailed')
    })

    it.each([
      ['fails', () => vi.mocked(sendEmailOnce).mockResolvedValue({ status: 'failed', error: 'validation_error' })],
      ['throws', () => vi.mocked(sendEmailOnce).mockRejectedValue(new Error('db down'))],
    ])('a send that %s never turns a stored report into an error', async (_label, arrange) => {
      arrange()
      vi.spyOn(console, 'error').mockImplementation(() => {})
      db.message.findUnique.mockResolvedValue(yoyoToKara as never)

      expect(await reportMessage(kara, { messageId: 'msg_kara_2' })).toEqual({ ok: true })
    })
  })
})

describe('reportEmail: a fixed template of ids and facts (ADR 0111, ADR 0114)', () => {
  const facts = {
    reportId: 'rep_1',
    messageId: 'msg_kara_2',
    clientId: 'persona_l1',
    reporterRole: 'CLIENT' as const,
    reporterName: 'Kara Lee',
    reason: 'offensive',
    // 10:00 in New York on a December day (UTC-5).
    createdAt: AT,
    timezone: 'America/New_York',
    demo: false,
  }

  it('names the report, the message, who reported, why, when in studio time, and where to look', () => {
    expect(reportEmail(facts)).toEqual({
      subject: 'Yo Candy Nails: a client reported a message (report rep_1)',
      text: [
        "A client reported one of Yoyo's messages. Look within 24 hours.",
        '',
        'Report: rep_1',
        'Message: msg_kara_2',
        'Reporter: client, Kara',
        'Reason: offensive',
        'Time: 2026-12-05 10:00am studio time (America/New_York), 2026-12-05T15:00:00.000Z',
        'Thread: /owner/threads/persona_l1',
        '',
        'The message itself is not in this email. Read it in the ContentReport and Message tables.',
      ].join('\n'),
    })
  })

  it('marks a report from the App Review demo account in the subject and the first line (ADR 0115)', () => {
    const { subject, text } = reportEmail({ ...facts, demo: true })
    expect(subject).toBe('Yo Candy Nails: a client reported a message (App Review demo account) (report rep_1)')
    expect(text.split('\n')[0]).toBe("A client reported one of Yoyo's messages (App Review demo account). Look within 24 hours.")
    // Otherwise the same template: the same ids and facts, and nothing more.
    expect(text.split('\n').slice(1)).toEqual(reportEmail(facts).text.split('\n').slice(1))
  })

  it('says "none given" for no reason', () => {
    expect(reportEmail({ ...facts, reason: null }).text).toContain('Reason: none given')
  })

  it.each([
    ['a link', 'Kara visit evil.example'],
    ['digits', 'Kara 555 0100'],
    ['a newline', 'Kara\nSubject: urgent'],
    ['nothing', null],
  ])('a reporter name with %s is withheld', (_label, reporterName) => {
    const { subject, text } = reportEmail({ ...facts, reporterName })
    expect(text).toContain('Reporter: client, name withheld')
    expect(subject).not.toMatch(/Kara|evil|555/)
    expect(text).not.toMatch(/evil|555|urgent/)
  })
})
