/**
 * Reports against the local Docker Postgres (`pnpm test:db`, ADR 0113): one
 * row per reporter and message, enforced by the unique pair; the scoping of
 * who may report what; and that a report goes with its message when an
 * account deletion wipes the thread.
 *
 * Shares the database with other work: it makes its own clients and
 * messages and removes exactly what it made. The client's report emails the
 * developer through the fake provider (ADR 0114) and pushes nobody (ADR
 * 0115). Needs `pnpm db:seed`.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { config } from 'dotenv'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
config({ path: join(root, '.env.local'), quiet: true })
config({ path: join(root, '.env'), quiet: true })

// The address the email goes to, whatever contact.ts holds on this branch.
vi.mock('@/lib/contact', () => ({ SUPPORT_EMAIL: 'support@example.com' }))

const { prisma } = await import('@/lib/db')
const outbox = await import('@/lib/outbox')
const { assertLocalDatabase } = await import('@/lib/localDbGuard')
const { reportMessage } = await import('@/lib/reports')

const RUN = `dbtest-rep-${process.pid}-${Date.now()}`
const ann = `${RUN}-ann`
const bea = `${RUN}-bea`
const demo = `${RUN}-demo`
const ids = [ann, bea, demo]
const m = (name: string) => `${RUN}-${name}`

let owner: { id: string; role: 'OWNER'; name: string | null }
const annAsReporter = { id: ann, role: 'CLIENT' as const, name: 'DB Rep Ann' }

beforeAll(async () => {
  assertLocalDatabase(process.env.DATABASE_URL)
  const o = await prisma.user.findFirst({ where: { role: 'OWNER' }, select: { id: true, name: true } })
  if (!o) throw new Error('needs `pnpm db:seed`: no owner')
  owner = { id: o.id, role: 'OWNER', name: o.name }
  await prisma.user.createMany({
    data: [
      { id: ann, name: 'DB Rep Ann', role: 'CLIENT', status: 'ACTIVE' },
      { id: bea, name: 'DB Rep Bea', role: 'CLIENT', status: 'ACTIVE' },
      { id: demo, name: 'Avery Reviewer', role: 'CLIENT', status: 'ACTIVE', isDemo: true, depth: 2 },
    ],
  })
  await prisma.message.createMany({
    data: [
      { id: m('yoyo-to-ann'), clientId: ann, fromOwner: true, body: 'from Yoyo' },
      { id: m('ann-to-yoyo'), clientId: ann, fromOwner: false, body: 'from Ann' },
      { id: m('yoyo-to-bea'), clientId: bea, fromOwner: true, body: 'from Yoyo to Bea' },
      { id: m('yoyo-to-demo'), clientId: demo, fromOwner: true, body: 'from Yoyo to the reviewer' },
      { id: m('system'), clientId: ann, fromOwner: true, system: true, noticeKey: m('notice'), body: 'record line' },
    ],
  })
})

afterAll(async () => {
  await prisma.notice.deleteMany({ where: { key: { startsWith: 'message-report:', contains: RUN } } })
  await prisma.notice.deleteMany({ where: { key: { in: reportIds.map((id) => `report-email:${id}`) } } })
  // Cascades: messages, then their reports.
  await prisma.user.deleteMany({ where: { id: { in: ids } } })
  await prisma.$disconnect()
})

const reportsOn = (messageId: string) => prisma.contentReport.findMany({ where: { messageId } })
const reportIds: string[] = []

describe('content reports (Postgres)', () => {
  it("a client's report is one row and one email to the developer, and no push, however many times she sends it", async () => {
    outbox.clear()
    expect(await reportMessage(annAsReporter, { messageId: m('yoyo-to-ann'), reason: 'offensive' })).toEqual({ ok: true })
    expect(await reportMessage(annAsReporter, { messageId: m('yoyo-to-ann') })).toEqual({ ok: true })

    const rows = await reportsOn(m('yoyo-to-ann'))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ reporterId: ann, reason: 'offensive' })
    reportIds.push(rows[0].id)
    // No push to Yoyo (ADR 0115): no notice for the pair, nothing pushed.
    expect(await prisma.notice.findUnique({ where: { key: `message-report:${m('yoyo-to-ann')}:${ann}` } })).toBeNull()
    expect(outbox.list().filter((e) => e.kind === 'push')).toEqual([])

    // One email for the report row (ADR 0114), through the fake into the outbox.
    const email = await prisma.notice.findUnique({ where: { key: `report-email:${rows[0].id}` } })
    expect(email).toMatchObject({ channel: 'email', status: 'sent', attempts: 1 })
    const sent = outbox.list().filter((e) => e.kind === 'email')
    expect(sent).toEqual([expect.objectContaining({ to: 'support@example.com', key: `report-email:${rows[0].id}` })])
    expect(sent[0].body).toContain(`Message: ${m('yoyo-to-ann')}`)
    expect(sent[0].body).not.toContain('from Yoyo')
  })

  it("the demo account's report emails the developer, marked as App Review's, and pushes nobody (ADR 0115)", async () => {
    outbox.clear()
    const reviewer = { id: demo, role: 'CLIENT' as const, name: 'Avery Reviewer' }
    expect(await reportMessage(reviewer, { messageId: m('yoyo-to-demo'), reason: 'spam' })).toEqual({ ok: true })

    const [row] = await reportsOn(m('yoyo-to-demo'))
    reportIds.push(row.id)
    const sent = outbox.list().filter((e) => e.kind === 'email')
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ to: 'support@example.com', key: `report-email:${row.id}` })
    expect(sent[0].body).toContain('(App Review demo account)')
    expect(outbox.list().filter((e) => e.kind === 'push')).toEqual([])
  })

  it('the database itself refuses a second row for the same reporter and message', async () => {
    await expect(
      prisma.contentReport.create({ data: { reporterId: ann, messageId: m('yoyo-to-ann') } })
    ).rejects.toMatchObject({ code: 'P2002' })
  })

  it("refuses another client's thread, her own message and a system line, writing nothing", async () => {
    for (const id of [m('yoyo-to-bea'), m('ann-to-yoyo'), m('system'), m('no-such-message')]) {
      expect(await reportMessage(annAsReporter, { messageId: id })).toEqual({ ok: false })
    }
    expect(await prisma.contentReport.count({ where: { reporterId: ann, messageId: { not: m('yoyo-to-ann') } } })).toBe(0)
  })

  it("Yoyo reports a client's message: recorded and emailed to nobody; her own message is refused", async () => {
    outbox.clear()
    expect(await reportMessage(owner, { messageId: m('ann-to-yoyo'), reason: 'harassment' })).toEqual({ ok: true })
    expect(outbox.list().filter((e) => e.kind === 'email')).toEqual([])
    expect(await reportMessage(owner, { messageId: m('yoyo-to-bea') })).toEqual({ ok: false })
    expect(await reportsOn(m('ann-to-yoyo'))).toEqual([
      expect.objectContaining({ reporterId: owner.id, reason: 'harassment' }),
    ])
  })

  it("goes with the message when the thread is wiped (an account deletion's messages.deleteMany)", async () => {
    await prisma.message.deleteMany({ where: { clientId: ann } })
    expect(await prisma.contentReport.count({ where: { messageId: { in: [m('yoyo-to-ann'), m('ann-to-yoyo')] } } })).toBe(0)
  })
})
