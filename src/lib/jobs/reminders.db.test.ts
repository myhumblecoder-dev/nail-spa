/**
 * The evening jobs on real rows (`pnpm test:db`), through the tick, with the
 * fake push: Kara's reminder is a push and a line in her thread, and neither
 * (nor the Notice row) carries the address (ADR 0110), a second tick is
 * `skipped`, a visit moved
 * after its reminder is reminded again for the new date, a cancelled or
 * demo visit is never reminded, two ticks at once send once, and the 18:00
 * unpaid nudge pushes Yoyo once a day.
 *
 * The tick works on the whole database, so it runs on dates in 2025, long
 * before anything seeded, picked per run so that nobody holds them. Rows carry
 * a per-run id and only those (and the Notice keys naming them) are removed.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { config } from 'dotenv'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
config({ path: join(root, '.env.local'), quiet: true })
config({ path: join(root, '.env'), quiet: true })

const { prisma } = await import('@/lib/db')
const { assertLocalDatabase } = await import('@/lib/localDbGuard')
const { runDueJobs } = await import('@/lib/jobs')
const { getSettings } = await import('@/lib/settings')
const { studioInstant } = await import('@/lib/studioTime')
const { addDays, dayHoldFor } = await import('@/lib/booking')
const outbox = await import('@/lib/outbox')
const { now, setNow, resetNow } = await import('@/lib/clock')
const { createBooking, changeBooking } = await import('@/lib/bookingService')

const RUN = `dbtest-remind-${process.pid}-${Date.now()}`
const KARA = `${RUN}-kara`
const TOKEN = `${RUN}-device`

let tz = 'America/New_York'
let address = ''
let addressNote = ''
let day = '' // the evening of the first reminder; the visit is the day after
let bookingId = ''
const touchedDates: string[] = []

const at = (date: string, hour: number, minute = 5) => studioInstant(date, hour * 60 + minute, tz)
/** Every date an evening tick here may have briefed: the run's span and the day after it. */
const briefingDates = () => (day ? Array.from({ length: 13 }, (_, i) => addDays(day, i)) : [])
const pushes = () => outbox.list({ to: TOKEN })
/** A client's in-app record lines, keyed by their notice (ADR 0110). */
const lines = (clientId: string) =>
  prisma.message.findMany({ where: { clientId, system: true }, select: { noticeKey: true, body: true } })
const reminderLines = async (clientId: string) => (await lines(clientId)).filter((l) => l.noticeKey?.startsWith('reminder:'))
/**
 * Moves the dev clock for createBooking/changeBooking, which read now().
 * setNow is ignored unless devToolsEnabled(), and then now() is the real
 * time, years after these 2025 dates, so the booking is refused. That is how
 * these tests failed on a machine whose environment lacked DEV_AUTH=1 while
 * CI (which sets it) passed: beforeAll turns dev tools on, and this fails
 * loudly if the clock still did not move.
 */
function clockAt(instant: Date) {
  setNow(instant)
  expect(now(), 'the dev clock is off: setNow was ignored').toEqual(instant)
}
const noAddress = (text: string) => {
  expect(text).not.toContain(address)
  if (addressNote) expect(text).not.toContain(addressNote)
}

/** A date in 2025 where this date and the next ten have no bookings at all. */
async function freeDay(): Promise<string> {
  for (let start = addDays('2025-01-01', process.pid % 300); start < '2026-01-01'; start = addDays(start, 11)) {
    const span = Array.from({ length: 11 }, (_, i) => addDays(start, i))
    if ((await prisma.booking.count({ where: { date: { in: span } } })) === 0) return start
  }
  throw new Error('no free 11-day span in 2025')
}

async function client(id: string, extra: { isDemo?: boolean } = {}) {
  return prisma.user.create({
    data: { id, role: 'CLIENT', status: 'ACTIVE', name: 'Kara Test', depth: 1, ...extra },
  })
}

async function book(clientId: string, date: string, opts: { demo?: boolean; status?: 'BOOKED' | 'CANCELLED' } = {}) {
  const status = opts.status ?? 'BOOKED'
  touchedDates.push(date)
  return prisma.booking.create({
    data: {
      id: `${RUN}-b-${clientId.slice(-6)}-${date}`,
      clientId,
      serviceId: 'svc_gel',
      date,
      startMinute: 600,
      status,
      serviceName: 'Gel manicure',
      durationMinutes: 60,
      priceCents: 4500,
      dayHold: dayHoldFor(status, date, { demo: opts.demo ?? false }),
    },
  })
}

beforeAll(async () => {
  assertLocalDatabase(process.env.DATABASE_URL)
  // The dev clock (setNow) needs dev tools on, whatever the shell or .env.local says.
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('DEV_AUTH', '1')
  const settings = await getSettings()
  tz = settings.timezone
  address = settings.address ?? ''
  addressNote = settings.addressNote ?? ''
  if (!address) throw new Error('Settings has no address: run `pnpm db:seed` first')
  if (!(await prisma.service.findUnique({ where: { id: 'svc_gel' } }))) throw new Error('run `pnpm db:seed` first')
  if (!(await prisma.user.findFirst({ where: { role: 'OWNER' } }))) throw new Error('no owner: run `pnpm db:seed` first')

  day = await freeDay()
  const kara = await client(KARA)
  await prisma.deviceToken.create({ data: { token: TOKEN, userId: kara.id, platform: 'ios', apnsEnv: 'sandbox' } })
  bookingId = (await book(kara.id, addDays(day, 1))).id

  // Never reminded: the App Review account's visit, and a visit cancelled before the tick.
  await client(`${RUN}-demo`, { isDemo: true })
  await book(`${RUN}-demo`, addDays(day, 1), { demo: true })
  await client(`${RUN}-other`)
  await book(`${RUN}-other`, addDays(day, 1), { status: 'CANCELLED' })
})

afterAll(async () => {
  resetNow()
  vi.unstubAllEnvs()
  // The booking service's rows have their own ids: find them by client.
  const mine = { OR: [{ id: { startsWith: RUN } }, { clientId: { startsWith: RUN } }] }
  const ids = (await prisma.booking.findMany({ where: mine, select: { id: true } })).map((b) => b.id)
  await prisma.notice.deleteMany({
    where: {
      OR: [
        ...ids.flatMap((id) => [{ key: { endsWith: `:${id}` } }, { key: { contains: `:${id}:` } }]),
        { key: { in: touchedDates.map((d) => `unpaid:${d}`) } },
        { key: { in: briefingDates().map((d) => `briefing:${d}`) } },
      ],
    },
  })
  // Ticks from 19:00 also build Yoyo's briefing for the day after (S11.4).
  await prisma.briefing.deleteMany({ where: { date: { in: briefingDates() } } })
  await prisma.booking.deleteMany({ where: mine })
  await prisma.deviceToken.deleteMany({ where: { token: TOKEN } })
  await prisma.user.deleteMany({ where: { id: { startsWith: RUN } } })
  await prisma.$disconnect()
})

describe('day-before reminders (Postgres)', () => {
  it('16:59 the evening before: not due yet', async () => {
    const result = await runDueJobs(at(day, 16, 59))
    expect(result.jobs.reminders).toBeUndefined()
    expect(pushes()).toEqual([])
    expect(await lines(KARA)).toEqual([])
  })

  it('17:05: Kara gets a push and a line in her thread, both saying the address is in the app, neither carrying it', async () => {
    const result = await runDueJobs(at(day, 17))
    expect(result.studioDate).toBe(day)
    expect(result.jobs.reminders).toEqual({ sent: 1, skipped: 0, failed: 0 })

    const key = `reminder:${bookingId}:${addDays(day, 1)}`
    expect(await lines(KARA)).toEqual([
      { noticeKey: key, body: 'See you tomorrow at 10:00am for Gel manicure. The address is in the app.' },
    ])

    const [push] = pushes()
    expect(push.route).toBe(`/bookings/${bookingId}`)
    expect(push.body).toBe('See you tomorrow: 10:00am · Gel manicure. The address is in the app.')
    noAddress(push.body)
    expect(new Set(outbox.list().map((e) => e.kind))).toEqual(new Set(['push']))

    // The ledger holds no words: nothing to leak there.
    const notice = await prisma.notice.findUniqueOrThrow({ where: { key } })
    expect(notice).toMatchObject({ status: 'sent', channel: 'record+push', lastError: null })
    expect(JSON.stringify(notice)).not.toContain(address)
  })

  it('never reminds the demo account or a cancelled visit', async () => {
    expect(await lines(`${RUN}-demo`)).toEqual([])
    expect(await lines(`${RUN}-other`)).toEqual([])
  })

  it('a second tick that evening reports it skipped and sends Kara nothing', async () => {
    // Only Kara's: from 19:00 the same tick also sends Yoyo her briefing (S11.4).
    const before = pushes().length
    const result = await runDueJobs(at(day, 21, 0))
    expect(result.jobs.reminders).toEqual({ sent: 0, skipped: 1, failed: 0 })
    expect(pushes().length).toBe(before)
    expect(await lines(KARA)).toHaveLength(1)
  })

  it('moved after its reminder: reminded again for the new date, still without the address', async () => {
    const moved = addDays(day, 5)
    touchedDates.push(moved)
    await prisma.booking.update({ where: { id: bookingId }, data: { date: moved, dayHold: dayHoldFor('BOOKED', moved, { demo: false }) } })

    const first = await runDueJobs(at(addDays(day, 4), 17))
    expect(first.jobs.reminders).toEqual({ sent: 1, skipped: 0, failed: 0 })
    const reminded = await reminderLines(KARA)
    expect(reminded.map((l) => l.noticeKey).sort()).toEqual(
      [`reminder:${bookingId}:${addDays(day, 1)}`, `reminder:${bookingId}:${moved}`].sort(),
    )
    for (const l of reminded) noAddress(l.body)

    const second = await runDueJobs(at(addDays(day, 4), 18, 30))
    expect(second.jobs.reminders).toEqual({ sent: 0, skipped: 1, failed: 0 })
    expect(await reminderLines(KARA)).toHaveLength(2)
  })

  it('booked after 17:00 for tomorrow: the next tick sends it, once, even with two ticks at once', async () => {
    const evening = addDays(day, 7)
    const late = await book(`${RUN}-kara`, addDays(evening, 1))
    const results = await Promise.all([runDueJobs(at(evening, 20)), runDueJobs(at(evening, 20, 6))])

    const sent = results.reduce((n, r) => n + r.jobs.reminders.sent, 0)
    const skipped = results.reduce((n, r) => n + r.jobs.reminders.skipped, 0)
    expect({ sent, skipped }).toEqual({ sent: 1, skipped: 1 })
    expect(pushes().filter((e) => e.route === `/bookings/${late.id}`)).toHaveLength(1)
    expect((await reminderLines(KARA)).filter((l) => l.noticeKey === `reminder:${late.id}:${addDays(evening, 1)}`)).toHaveLength(1)
  })
})

describe('a visit booked or moved onto tomorrow after 17:00 is reminded inline (ADR 0100)', () => {
  // The bug the review found: booked at 23:30 for tomorrow, after the
  // evening's last tick; from 17:00 tomorrow the tick asks about the day after.
  it('booked at 23:30 for tomorrow: reminded at once; the next ticks report it skipped', async () => {
    const evening = addDays(day, 2)
    const visit = addDays(evening, 1)
    touchedDates.push(visit)
    const late = await client(`${RUN}-late`)
    clockAt(at(evening, 23, 30))

    const result = await createBooking(late.id, { serviceId: 'svc_gel', date: visit, startMinute: 600 })
    expect(result).toMatchObject({ ok: true })
    const id = (result as { booking: { id: string } }).booking.id
    const key = `reminder:${id}:${visit}`

    // No device: the record lines are what reach her.
    const written = await lines(late.id)
    expect(written.map((l) => l.noticeKey).sort()).toEqual([`booking-confirm:${id}`, key].sort())
    for (const l of written) noAddress(l.body)

    // The 23:30 send would otherwise have been the 00:00 tick's: a later
    // evening tick for that date finds it done.
    const tick = await runDueJobs(at(evening, 23, 45))
    expect(tick.jobs.reminders).toEqual({ sent: 0, skipped: 1, failed: 0 })
    expect(await reminderLines(late.id)).toHaveLength(1)
  })

  it('moved from a later date onto tomorrow at 18:00: reminded for the new date; a tick then skips it', async () => {
    const evening = addDays(day, 3)
    const visit = addDays(evening, 1)
    touchedDates.push(visit, addDays(day, 9))
    const mover = await client(`${RUN}-mover`)
    clockAt(at(evening, 12, 0))
    const booked = await createBooking(mover.id, { serviceId: 'svc_gel', date: addDays(day, 9), startMinute: 600 })
    const id = (booked as { booking: { id: string } }).booking.id
    expect(await reminderLines(mover.id)).toEqual([])

    clockAt(at(evening, 18, 0))
    expect(await changeBooking(mover.id, id, { date: visit })).toMatchObject({ ok: true })

    const [reminder] = await reminderLines(mover.id)
    expect(reminder.noticeKey).toBe(`reminder:${id}:${visit}`)
    noAddress(reminder.body)
    const tick = await runDueJobs(at(evening, 18, 30))
    expect(tick.jobs.reminders).toEqual({ sent: 0, skipped: 1, failed: 0 })
    expect(await reminderLines(mover.id)).toHaveLength(1)
    resetNow()
  })
})

describe('the unpaid nudge (Postgres)', () => {
  it('18:05 on the day of a completed, unpaid visit: one push to Yoyo, then skipped', async () => {
    const visitDay = addDays(day, 5) // the moved visit above
    await prisma.booking.update({ where: { id: bookingId }, data: { status: 'COMPLETED' } })

    const early = await runDueJobs(at(visitDay, 17, 59))
    expect(early.jobs.unpaidNudge).toBeUndefined()

    const first = await runDueJobs(at(visitDay, 18))
    expect(first.jobs.unpaidNudge).toEqual({ sent: 1, skipped: 0, failed: 0 })
    const nudge = outbox.list().find((e) => e.kind === 'push' && e.body === 'Payment: Did Kara pay today? Tap to mark it.')
    expect(nudge?.route).toBe('/owner/today')
    expect((await prisma.notice.findUniqueOrThrow({ where: { key: `unpaid:${visitDay}` } })).status).toBe('sent')

    const second = await runDueJobs(at(visitDay, 22))
    expect(second.jobs.unpaidNudge).toEqual({ sent: 0, skipped: 1, failed: 0 })
  })

  it('paid before 18:00: no nudge and no key claimed', async () => {
    const visitDay = addDays(day, 10)
    const paid = await book(`${RUN}-kara`, visitDay)
    await prisma.booking.update({ where: { id: paid.id }, data: { status: 'COMPLETED', paidAt: at(visitDay, 12) } })

    const result = await runDueJobs(at(visitDay, 18))
    expect(result.jobs.unpaidNudge).toEqual({ sent: 0, skipped: 0, failed: 0 })
    expect(await prisma.notice.findUnique({ where: { key: `unpaid:${visitDay}` } })).toBeNull()
  })
})
