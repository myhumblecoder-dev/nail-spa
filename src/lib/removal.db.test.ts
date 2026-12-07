/**
 * Removal and clear-pause against the local Docker Postgres (`pnpm test:db`):
 * the real transaction, the real unique dayHold index and the real block list.
 *
 * Shared database: this file makes its own users (ids per run),
 * books only a free day in the window and far-past days nobody holds, and
 * deletes what it made. Needs `pnpm db:seed` (services, settings).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHmac } from 'node:crypto'
import { config } from 'dotenv'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
config({ path: join(root, '.env.local'), quiet: true })
config({ path: join(root, '.env'), quiet: true })

const { prisma } = await import('@/lib/db')
const { assertLocalDatabase } = await import('@/lib/localDbGuard')
const { now } = await import('@/lib/clock')
const { getSettings } = await import('@/lib/settings')
const { todayInStudio } = await import('@/lib/studioTime')
const { addDays, holdState } = await import('@/lib/booking')
const { createBooking, ownerUpdateBooking } = await import('@/lib/bookingService')
const { candidatesFor, findBlocked } = await import('@/lib/blocklist')
const { removeClient } = await import('./removal')
const { clearClientPause } = await import('./clients')

const RUN = `dbtest-rm-${process.pid}-${Date.now()}`
const inviter = `${RUN}-inviter`
const removed = `${RUN}-removed`
const misser = `${RUN}-misser`
const users = [inviter, removed, misser]
// A legacy phone on the row (ADR 0110: nothing collects one any more), in the
// 555 fiction range and per run. It must never become a block row.
const phone = `+1555${String(Date.now()).slice(-7)}`
const sub = `${RUN}-apple-sub`
// The row a phone block would have been (the old 'phone' kind's HMAC), made by
// hand because blocklist.ts no longer knows the kind.
const phoneBlock = () => ({
  kind: 'phone',
  valueHmac: createHmac('sha256', process.env.IDENTITY_HMAC_KEY ?? '').update(phone, 'utf8').digest('hex'),
})

let freeDay = ''

async function cleanup() {
  const bookings = await prisma.booking.findMany({ where: { clientId: { in: users } }, select: { id: true } })
  await prisma.notice.deleteMany({
    where: {
      OR: [
        ...bookings.flatMap((b) => [{ key: { endsWith: `:${b.id}` } }, { key: { contains: `:${b.id}:` } }]),
        ...users.map((u) => ({ key: `removed:${u}` })),
      ],
    },
  })
  await prisma.booking.deleteMany({ where: { clientId: { in: users } } })
  const entries = [...candidatesFor({ emails: [`${RUN}@example.com`], apple: sub }), phoneBlock()]
  await prisma.blockedIdentity.deleteMany({ where: { OR: entries.map(({ kind, valueHmac }) => ({ kind, valueHmac })) } })
  await prisma.user.deleteMany({ where: { id: { in: [removed, misser] } } })
  await prisma.user.deleteMany({ where: { id: inviter } })
}

beforeAll(async () => {
  assertLocalDatabase(process.env.DATABASE_URL)
  const settings = await getSettings()
  const today = todayInStudio(now(), settings.timezone)
  const window = Array.from({ length: settings.bookingWindowDays }, (_, i) => addDays(today, settings.bookingWindowDays - i))
  const [closed, held] = await Promise.all([
    prisma.closedDay.findMany({ where: { date: { in: window } }, select: { date: true } }),
    prisma.booking.findMany({ where: { dayHold: { in: window } }, select: { dayHold: true } }),
  ])
  const taken = new Set([...closed.map((c) => c.date), ...held.map((b) => b.dayHold)])
  freeDay = window.find((d) => !taken.has(d)) ?? ''
  if (!freeDay) throw new Error('no free day in the window')

  const admitted = { status: 'ACTIVE' as const, termsVersion: settings.termsVersion, termsAcceptedAt: new Date(), admittedAt: new Date() }
  await prisma.user.create({ data: { id: inviter, name: 'DB Inviter', depth: 1, joinedVia: 'INVITE', ...admitted } })
  await prisma.user.create({
    data: {
      id: removed,
      name: 'DB Removed',
      phone,
      phoneVerifiedAt: new Date(),
      email: `${RUN}@example.com`,
      depth: 2,
      joinedVia: 'INVITE',
      invitedById: inviter,
      ...admitted,
      accounts: { create: { provider: 'apple', providerAccountId: sub, email: `${RUN}@example.com` } },
      sessions: { create: { tokenHash: `${RUN}-session`, expires: new Date(Date.now() + 86_400_000) } },
      deviceTokens: { create: { token: `${RUN}-device` } },
    },
  })
  await prisma.user.create({ data: { id: misser, name: 'DB Misser', depth: 1, joinedVia: 'INVITE', ...admitted } })
})

afterAll(async () => {
  await cleanup()
  await prisma.$disconnect()
})

describe('removeClient (Postgres)', () => {
  it('cancels the upcoming visit and frees its day, signs them out everywhere, blocks the email and Apple sub, leaves the inviter alone', async () => {
    const booked = await createBooking(removed, { serviceId: 'svc_gel', date: freeDay, startMinute: (await getSettings()).dayStartMinute })
    if (!booked.ok) throw new Error(`setup booking failed: ${booked.error}`)
    const inviterBefore = await prisma.user.findUniqueOrThrow({ where: { id: inviter } })

    const result = await removeClient(removed)
    expect(result).toMatchObject({ ok: true, client: { status: 'REMOVED' }, cancelled: [{ id: booked.booking.id, date: freeDay }] })

    const visit = await prisma.booking.findUniqueOrThrow({ where: { id: booked.booking.id } })
    expect(visit).toMatchObject({ status: 'CANCELLED', cancelledBy: 'SYSTEM', dayHold: null })
    const user = await prisma.user.findUniqueOrThrow({ where: { id: removed } })
    expect(user.status).toBe('REMOVED')
    expect(user.removedAt).not.toBeNull()
    expect(await prisma.session.count({ where: { userId: removed } })).toBe(0)
    expect(await prisma.deviceToken.count({ where: { userId: removed } })).toBe(0)

    const candidates = candidatesFor({ emails: [`${RUN}@example.com`], apple: sub })
    expect((await findBlocked(candidates)).map((b) => b.kind).sort()).toEqual(['apple', 'email'])
    // Blocking covers the Apple sub and the email only (ADR 0110): the phone
    // the row still holds is never written.
    expect(await prisma.blockedIdentity.count({ where: phoneBlock() })).toBe(0)

    expect(await prisma.user.findUniqueOrThrow({ where: { id: inviter } })).toEqual(inviterBefore)
    // Nothing is sent (ADR 0110): no notice, and no line in a thread they can no longer open.
    expect(await prisma.notice.findUnique({ where: { key: `removed:${removed}` } })).toBeNull()
    // The booking's own confirmation line (written while active) is the only one.
    const lines = await prisma.message.findMany({ where: { clientId: removed, system: true }, select: { noticeKey: true } })
    expect(lines.map((l) => l.noticeKey).filter((k) => k !== `booking-confirm:${booked.booking.id}`)).toEqual([])
  })

  it('a second remove changes and sends nothing', async () => {
    const before = await prisma.user.findUniqueOrThrow({ where: { id: removed } })
    const result = await removeClient(removed)
    expect(result).toMatchObject({ ok: true, cancelled: [] })
    expect(await prisma.user.findUniqueOrThrow({ where: { id: removed } })).toEqual(before)
  })
})

describe('clear-pause and undoing a no-show (Postgres, ADR 0088)', () => {
  it('miss A, B (paused) → clear → miss C (count 1) → undo A: the count stays 1; undo C: 0', async () => {
    // Far-past days nobody else holds; created BOOKED, then marked by Yoyo's action.
    const day = (n: number) => addDays(todayInStudio(now(), 'America/New_York'), -400 - n)
    const visit = (date: string) =>
      prisma.booking.create({
        data: {
          clientId: misser,
          serviceId: 'svc_gel',
          date,
          startMinute: 600,
          serviceName: 'Gel manicure',
          durationMinutes: 60,
          priceCents: 4500,
          ...holdState('BOOKED', date, { demo: false }),
        },
      })
    const [a, b, c] = [await visit(day(3)), await visit(day(2)), await visit(day(1))]
    const counts = async () =>
      prisma.user.findUniqueOrThrow({ where: { id: misser }, select: { noShowCount: true, bookingPaused: true } })

    expect(await ownerUpdateBooking(a.id, 'no_show')).toMatchObject({ ok: true })
    expect(await ownerUpdateBooking(b.id, 'no_show')).toMatchObject({ ok: true })
    expect(await counts()).toEqual({ noShowCount: 2, bookingPaused: true })

    expect(await clearClientPause(misser)).toMatchObject({ noShowCount: 0, bookingPaused: false })
    expect(await counts()).toEqual({ noShowCount: 0, bookingPaused: false })

    // The clock's resolution: make sure C is marked strictly after the clear.
    await new Promise((r) => setTimeout(r, 5))
    expect(await ownerUpdateBooking(c.id, 'no_show')).toMatchObject({ ok: true })
    expect(await counts()).toEqual({ noShowCount: 1, bookingPaused: false })

    expect(await ownerUpdateBooking(a.id, 'complete')).toMatchObject({ ok: true, booking: { status: 'COMPLETED' } })
    expect(await counts()).toEqual({ noShowCount: 1, bookingPaused: false })

    expect(await ownerUpdateBooking(c.id, 'complete')).toMatchObject({ ok: true })
    expect(await counts()).toEqual({ noShowCount: 0, bookingPaused: false })
  })
})
