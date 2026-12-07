/**
 * Booking under real concurrency against the local Docker Postgres
 * (`pnpm test:db`). Two guarantees are the database's, not the code's, so they
 * are proven here rather than with a mocked prisma:
 *
 * - one client per day: the unique `dayHold` index lets exactly one of many
 *   simultaneous bookings of a day commit; the rest get 409 day_taken (ADR 0045);
 * - one client's double tap: the `SELECT … FOR UPDATE` on the client's User row
 *   serialises their requests, so maxUpcoming holds even for different days
 *   (ADR 0005).
 *
 * The database is shared with other work: this file creates its own clients
 * (ids prefixed per run, with no devices, so nothing is pushed to them), books only days that
 * are free, and removes exactly what it made. Needs `pnpm db:seed` (services,
 * settings).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { config } from 'dotenv'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
config({ path: join(root, '.env.local'), quiet: true })
config({ path: join(root, '.env'), quiet: true })

// Imported after dotenv so the client reads the local DATABASE_URL.
const { prisma } = await import('@/lib/db')
const { assertLocalDatabase } = await import('@/lib/localDbGuard')
const { now } = await import('@/lib/clock')
const { getSettings } = await import('@/lib/settings')
const { todayInStudio } = await import('@/lib/studioTime')
const { addDays } = await import('@/lib/booking')
const { createBooking, changeBooking } = await import('@/lib/bookingService')
const { ownerCalendar } = await import('@/lib/ownerCalendar')
const { noticeKey } = await import('@/lib/notices')

const RUN = `dbtest-${process.pid}-${Date.now()}`
const CLIENTS = 6
const clientIds = Array.from({ length: CLIENTS }, (_, i) => `${RUN}-c${i}`)
const DEMO = `${RUN}-demo`
const OWNER_DEVICE = `${RUN}-owner-device`

let freeDays: string[] = []
let maxUpcoming = 1
let startMinute = 600

/** Days in the window nobody holds and Yoyo hasn't closed, latest first so seeded days stay clear. */
async function findFreeDays(n: number): Promise<string[]> {
  const settings = await getSettings()
  const today = todayInStudio(now(), settings.timezone)
  const window = Array.from({ length: settings.bookingWindowDays }, (_, i) => addDays(today, settings.bookingWindowDays - i))
  const [closed, held] = await Promise.all([
    prisma.closedDay.findMany({ where: { date: { in: window } }, select: { date: true } }),
    prisma.booking.findMany({ where: { dayHold: { in: window } }, select: { dayHold: true } }),
  ])
  const taken = new Set([...closed.map((c) => c.date), ...held.map((b) => b.dayHold)])
  const free = window.filter((d) => !taken.has(d)).slice(0, n)
  if (free.length < n) throw new Error(`need ${n} free days in the window, found ${free.length}`)
  return free
}

beforeAll(async () => {
  assertLocalDatabase(process.env.DATABASE_URL)
  const gel = await prisma.service.findUnique({ where: { id: 'svc_gel' } })
  if (!gel?.active) throw new Error('svc_gel is missing: run `pnpm db:seed` first')

  const settings = await getSettings()
  maxUpcoming = settings.maxUpcoming
  startMinute = settings.dayStartMinute
  freeDays = await findFreeDays(Math.max(7, maxUpcoming + 3))

  await prisma.user.createMany({
    data: clientIds.map((id, i) => ({
      id,
      name: `DB Test ${i}`,
      role: 'CLIENT' as const,
      status: 'ACTIVE' as const,
      depth: 1,
      termsVersion: settings.termsVersion,
      termsAcceptedAt: new Date(),
    })),
  })
  await prisma.user.create({
    data: {
      id: DEMO,
      name: 'App Review',
      role: 'CLIENT',
      status: 'ACTIVE',
      depth: 1,
      isDemo: true,
      termsVersion: settings.termsVersion,
      termsAcceptedAt: new Date(),
    },
  })
})

/**
 * Deletes bookings this file made, and first every Notice row that names them
 * (confirmations, owner pushes, change/cancel/paused notices), so a run leaves
 * nothing behind in the shared ledger.
 */
async function removeBookings(where: { id?: string; clientId?: string | { in: string[] }; date?: string }) {
  const doomed = await prisma.booking.findMany({ where, select: { id: true } })
  if (doomed.length === 0) return
  await prisma.notice.deleteMany({
    where: { OR: doomed.flatMap((b) => [{ key: { endsWith: `:${b.id}` } }, { key: { contains: `:${b.id}:` } }]) },
  })
  await prisma.booking.deleteMany({ where: { id: { in: doomed.map((b) => b.id) } } })
}

afterAll(async () => {
  await removeBookings({ clientId: { in: [...clientIds, DEMO] } })
  await prisma.deviceToken.deleteMany({ where: { token: OWNER_DEVICE } })
  // Messages (the demo's record lines) and devices cascade with the user.
  await prisma.user.deleteMany({ where: { id: { in: [...clientIds, DEMO] } } })
  await prisma.$disconnect()
})

const book = (clientId: string, date: string) => createBooking(clientId, { serviceId: 'svc_gel', date, startMinute })

describe('createBooking (Postgres)', () => {
  it(`${CLIENTS} clients booking the same day at once: exactly one wins, the rest get 409 day_taken`, async () => {
    const day = freeDays[0]
    const results = await Promise.all(clientIds.map((id) => book(id, day)))

    const won = results.filter((r) => r.ok)
    const lost = results.filter((r) => !r.ok)
    expect(won).toHaveLength(1)
    expect(lost).toHaveLength(CLIENTS - 1)
    for (const r of lost) expect(r).toMatchObject({ ok: false, status: 409, error: 'day_taken' })
    expect(await prisma.booking.count({ where: { dayHold: day } })).toBe(1)
    expect(await prisma.booking.count({ where: { date: day, clientId: { in: clientIds } } })).toBe(1)

    // Leave the other tests clients with no upcoming visit.
    await removeBookings({ date: day, clientId: { in: clientIds } })
  })

  it(`one client double-tapping ${maxUpcoming + 2} different days at once: exactly maxUpcoming (${maxUpcoming}) win, the rest 409 max_upcoming`, async () => {
    const client = clientIds[0]
    const days = freeDays.slice(1, maxUpcoming + 3)
    const results = await Promise.all(days.map((day) => book(client, day)))

    expect(results.filter((r) => r.ok)).toHaveLength(maxUpcoming)
    for (const r of results.filter((r) => !r.ok)) expect(r).toMatchObject({ status: 409, error: 'max_upcoming' })
    expect(await prisma.booking.count({ where: { clientId: client, status: 'BOOKED' } })).toBe(maxUpcoming)

    await removeBookings({ clientId: client })
  })
})

describe('changeBooking (Postgres)', () => {
  it("moving onto a held day is 409 day_taken and the original day stays held; moving onto a free one doesn't count as a second visit", async () => {
    const [a, b] = clientIds
    const [dayA, dayB, dayFree] = freeDays
    const mine = await book(a, dayA)
    const theirs = await book(b, dayB)
    if (!mine.ok || !theirs.ok) throw new Error('setup bookings failed')

    expect(await changeBooking(a, mine.booking.id, { date: dayB })).toMatchObject({ status: 409, error: 'day_taken' })
    const after = await prisma.booking.findUniqueOrThrow({ where: { id: mine.booking.id } })
    expect(after).toMatchObject({ date: dayA, dayHold: dayA, status: 'BOOKED' })

    expect(await changeBooking(a, mine.booking.id, { date: dayFree })).toMatchObject({ ok: true, booking: { date: dayFree } })
    expect(await prisma.booking.findUniqueOrThrow({ where: { id: mine.booking.id } })).toMatchObject({
      dayHold: dayFree,
      changeCount: 1,
    })
    expect(await prisma.booking.count({ where: { dayHold: dayA } })).toBe(0)
  })

  it('two clients moving onto the same free day at once: exactly one wins, the loser keeps their own day', async () => {
    const [, , c, d] = clientIds
    const [dayC, dayD, target] = [freeDays[3], freeDays[4], freeDays[5]]
    const bc = await book(c, dayC)
    const bd = await book(d, dayD)
    if (!bc.ok || !bd.ok) throw new Error('setup bookings failed')

    const results = await Promise.all([
      changeBooking(c, bc.booking.id, { date: target }),
      changeBooking(d, bd.booking.id, { date: target }),
    ])
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(results.find((r) => !r.ok)).toMatchObject({ status: 409, error: 'day_taken' })
    expect(await prisma.booking.count({ where: { dayHold: target } })).toBe(1)
    const held = await prisma.booking.findMany({ where: { id: { in: [bc.booking.id, bd.booking.id] } }, select: { dayHold: true } })
    expect(held.map((h) => h.dayHold).sort()).toEqual([target, results[0].ok ? dayD : dayC].sort())
  })
})

// S13.1 (#53), ADR 0023: "Given the persona_demo user books tomorrow, then
// dayHold is null, Yoyo's calendar does not list it, and Yoyo gets no push."
// Run through the real booking, calendar and notify code. The day is a free
// one rather than tomorrow, which the seed may hold; nothing in the rule
// depends on which day it is.
describe('the App Review demo account (Postgres)', () => {
  it("takes no day: no dayHold, not on Yoyo's calendar, no push to Yoyo, and a real client can still book that day", async () => {
    const owner = await prisma.user.findFirst({ where: { role: 'OWNER' }, select: { id: true } })
    if (!owner) throw new Error('no owner: run `pnpm db:seed` first')
    // Give Yoyo a device, so "no push" means the alert was skipped, not that
    // there was nowhere to send it.
    await prisma.deviceToken.create({ data: { token: OWNER_DEVICE, userId: owner.id, apnsEnv: 'sandbox' } })
    const day = freeDays[6]

    const demo = await book(DEMO, day)
    if (!demo.ok) throw new Error(`demo booking refused: ${demo.error}`)
    expect(await prisma.booking.findUniqueOrThrow({ where: { id: demo.booking.id } })).toMatchObject({
      date: day,
      status: 'BOOKED',
      dayHold: null,
    })
    expect((await ownerCalendar(day, day)).days).toEqual([{ date: day, closed: false }])
    expect(await prisma.notice.findUnique({ where: { key: noticeKey.ownerNewBooking(demo.booking.id) } })).toBeNull()

    // The control: a real client's booking of the same day is allowed, holds
    // it, is on the calendar, and does push Yoyo.
    const real = await book(clientIds[5], day)
    if (!real.ok) throw new Error(`real booking refused: ${real.error}`)
    expect(await prisma.booking.count({ where: { dayHold: day } })).toBe(1)
    expect((await ownerCalendar(day, day)).days[0].booking).toMatchObject({ id: real.booking.id })
    expect(await prisma.notice.findUnique({ where: { key: noticeKey.ownerNewBooking(real.booking.id) } })).toMatchObject({
      channel: 'push',
    })
  })
})
