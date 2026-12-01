/**
 * Yoyo's calendar writes against the local Docker Postgres (`pnpm test:db`).
 *
 * - Closing a day and a client booking it at the same moment: the per-day
 *   advisory lock (lockDay) makes one wait for the other, so a closed day
 *   never ends up with a BOOKED visit on it (ADR 0083).
 * - A no-show frees the day, counts against the client, and pauses at the
 *   limit; a repeat counts nothing (ADR 0006).
 *
 * Shares the database with other work: it makes its own clients (no phone, so
 * nothing is texted), uses only free days, and removes exactly what it made.
 * Needs `pnpm db:seed`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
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
const { createBooking, lockDay, ownerUpdateBooking } = await import('@/lib/bookingService')
const { closeDay } = await import('@/lib/ownerCalendar')

const RUN = `dbtest-owner-${process.pid}-${Date.now()}`
const ROUNDS = 6
const clientIds = Array.from({ length: ROUNDS + 2 }, (_, i) => `${RUN}-c${i}`)

let freeDays: string[] = []
let today = ''
let startMinute = 600
const closedByUs: string[] = []

beforeAll(async () => {
  assertLocalDatabase(process.env.DATABASE_URL)
  const settings = await getSettings()
  today = todayInStudio(now(), settings.timezone)
  startMinute = settings.dayStartMinute
  // Latest first, so the seeded near days stay clear.
  const window = Array.from({ length: settings.bookingWindowDays }, (_, i) => addDays(today, settings.bookingWindowDays - i))
  const [closed, held] = await Promise.all([
    prisma.closedDay.findMany({ where: { date: { in: window } }, select: { date: true } }),
    prisma.booking.findMany({ where: { dayHold: { in: window } }, select: { dayHold: true } }),
  ])
  const taken = new Set([...closed.map((c) => c.date), ...held.map((b) => b.dayHold)])
  freeDays = window.filter((d) => !taken.has(d)).slice(0, ROUNDS + 1)
  if (freeDays.length < ROUNDS + 1) throw new Error(`need ${ROUNDS + 1} free days, found ${freeDays.length}`)

  await prisma.user.createMany({
    data: clientIds.map((id, i) => ({
      id,
      name: `DB Owner Test ${i}`,
      role: 'CLIENT' as const,
      status: 'ACTIVE' as const,
      depth: 1,
      termsVersion: settings.termsVersion,
      termsAcceptedAt: new Date(),
    })),
  })
})

/**
 * Deletes bookings this file made, and first every Notice row that names them
 * (confirmations, owner pushes, change/cancel/paused texts), so a run leaves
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
  await removeBookings({ clientId: { in: clientIds } })
  await prisma.user.deleteMany({ where: { id: { in: clientIds } } })
  await prisma.closedDay.deleteMany({ where: { date: { in: closedByUs } } })
  await prisma.$disconnect()
})

describe('closeDay vs createBooking (Postgres)', () => {
  it('closing waits for a booking that has passed its checks but not yet committed, then refuses', async () => {
    // A client booking, frozen between "the day is open" and its insert. Without
    // the lock, closeDay reads no booking (not yet committed) and closes the day
    // under it.
    const day = freeDays[ROUNDS]
    closedByUs.push(day)
    let release: () => void = () => {}
    const checksPassed = new Promise<void>((resolve) => (release = resolve))
    const booking = prisma.$transaction(async (tx) => {
      await lockDay(tx, day)
      release()
      await new Promise((r) => setTimeout(r, 300))
      await tx.booking.create({
        data: {
          clientId: clientIds[0],
          serviceId: 'svc_gel',
          date: day,
          startMinute,
          serviceName: 'Gel manicure',
          durationMinutes: 60,
          priceCents: 4500,
          ...holdState('BOOKED', day, { demo: false }),
        },
      })
    })
    await checksPassed
    const closed = await closeDay(day, null)
    await booking

    expect(closed).toMatchObject({ ok: false, error: 'day_has_booking' })
    expect(await prisma.closedDay.count({ where: { date: day } })).toBe(0)
    await removeBookings({ date: day, clientId: clientIds[0] })
  })

  it(`${ROUNDS} rounds of closing a day while a client books it: never both`, async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const day = freeDays[i]
      closedByUs.push(day)
      const [closed, booked] = await Promise.all([
        closeDay(day, null),
        createBooking(clientIds[i], { serviceId: 'svc_gel', date: day, startMinute }),
      ])
      const isClosed = (await prisma.closedDay.count({ where: { date: day } })) === 1
      const isHeld = (await prisma.booking.count({ where: { dayHold: day, status: 'BOOKED' } })) === 1
      expect(isClosed && isHeld).toBe(false)
      if (closed.ok) expect(booked).toMatchObject({ ok: false, error: 'day_closed' })
      else expect(closed).toMatchObject({ error: 'day_has_booking' })
    }
  })
})

/**
 * A BOOKED visit yesterday: its start has passed whatever the time now, so it
 * can be marked, and the API would never book it. Set up directly because the
 * API books only future days; it holds no day (the seed or a tester may hold
 * yesterday).
 */
function pastVisit(clientId: string) {
  const yesterday = addDays(today, -1)
  return prisma.booking.create({
    data: {
      clientId,
      serviceId: 'svc_gel',
      date: yesterday,
      startMinute,
      serviceName: 'Gel manicure',
      durationMinutes: 60,
      priceCents: 4500,
      ...holdState('BOOKED', yesterday, { demo: true }),
    },
  })
}

describe('ownerUpdateBooking no_show (Postgres)', () => {
  it("frees the day, counts the miss, pauses at the limit, and a repeat changes nothing", async () => {
    const client = clientIds[ROUNDS]
    const { noShowLimit } = await getSettings()
    await prisma.user.update({ where: { id: client }, data: { noShowCount: noShowLimit - 1 } })
    const booking = await pastVisit(client)

    expect(await ownerUpdateBooking(booking.id, 'no_show')).toMatchObject({ ok: true, booking: { status: 'NO_SHOW' } })
    expect(await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).toMatchObject({ status: 'NO_SHOW', dayHold: null })
    expect(await prisma.user.findUniqueOrThrow({ where: { id: client } })).toMatchObject({
      noShowCount: noShowLimit,
      bookingPaused: true,
    })

    expect(await ownerUpdateBooking(booking.id, 'no_show')).toMatchObject({ ok: true })
    expect(await prisma.user.findUniqueOrThrow({ where: { id: client } })).toMatchObject({ noShowCount: noShowLimit })

    // Undo, tapped four times at once: the client lock lets one through; the
    // rest see COMPLETED and change nothing. One miss comes off, the pause lifts.
    const undos = await Promise.all(Array.from({ length: 4 }, () => ownerUpdateBooking(booking.id, 'complete')))
    for (const r of undos) expect(r).toMatchObject({ ok: true, booking: { status: 'COMPLETED' } })
    expect(await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).toMatchObject({
      status: 'COMPLETED',
      dayHold: null,
    })
    expect(await prisma.user.findUniqueOrThrow({ where: { id: client } })).toMatchObject({
      noShowCount: noShowLimit - 1,
      bookingPaused: false,
    })
  })

  it('an undo after a clear-pause in between leaves the count at 0 and the client unpaused', async () => {
    const client = clientIds[ROUNDS + 1]
    const booking = await pastVisit(client)
    expect(await ownerUpdateBooking(booking.id, 'no_show')).toMatchObject({ ok: true })
    // What S8's clear-pause does: both reset (ADR 0006).
    await prisma.user.update({ where: { id: client }, data: { noShowCount: 0, bookingPaused: false } })

    expect(await ownerUpdateBooking(booking.id, 'complete')).toMatchObject({ ok: true, booking: { status: 'COMPLETED' } })
    expect(await prisma.user.findUniqueOrThrow({ where: { id: client } })).toMatchObject({ noShowCount: 0, bookingPaused: false })
  })
})
