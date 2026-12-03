/**
 * The evening briefing on real rows (`pnpm test:db`), through the tick, with
 * the fake model and the fake push: from 19:00 a Briefing row for tomorrow
 * holds the narration and Yoyo's note verbatim, she gets one push, a second
 * tick or two ticks at once send once, the model's input carries no note,
 * phone or address, the demo account's visit is left out, and with the
 * ceiling spent the narration is the template with the notes still appended.
 *
 * The tick works on the whole database, so it runs on dates in 2025, long
 * before anything seeded, picked per run so that nobody holds them. Rows carry
 * a per-run id and only those (and the keys and dates naming them) are removed.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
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
const { getProviders } = await import('@/lib/providers')
const outbox = await import('@/lib/outbox')
const { buildBriefing } = await import('@/lib/briefing')

const RUN = `dbtest-brief-${process.pid}-${Date.now()}`
const PID4 = String(process.pid).slice(-4).padStart(4, '0')
const PHONE = `+1996${PID4}001`
const DEMO_PHONE = `+1996${PID4}002`
// Yoyo's own words, with the worst things she could type into a note.
const NOTE = `Allergic to acetone (${RUN}). Her sister's number is 555-201-3344; kara.test@example.com`
const NOTE_2 = `Loves  almond shape.\nAsk about the wedding (${RUN}).`

let tz = 'America/New_York'
let address = ''
let day = '' // the first evening; Kara's visit is the day after
const dates: string[] = []
const instants: Date[] = []

const at = (date: string, hour: number, minute = 5) => {
  const instant = studioInstant(date, hour * 60 + minute, tz)
  instants.push(instant)
  return instant
}
/** The owner's briefing sends for `date`: a push (found by its route; fake pushes carry no key) or her text. */
const briefed = (date: string) =>
  outbox.list().filter((e) => e.route === `/owner/briefing/${date}` || e.key === `briefing:${date}`)

/** A date in 2025 where this date and the next ten have no bookings, briefings or briefing keys at all. */
async function freeDay(): Promise<string> {
  for (let start = addDays('2025-01-01', (process.pid * 7) % 300); start < '2026-01-01'; start = addDays(start, 11)) {
    const span = Array.from({ length: 11 }, (_, i) => addDays(start, i))
    const [booked, briefings, keys] = await Promise.all([
      prisma.booking.count({ where: { date: { in: span } } }),
      prisma.briefing.count({ where: { date: { in: span } } }),
      prisma.notice.count({ where: { key: { in: span.map((d) => `briefing:${d}`) } } }),
    ])
    if (booked + briefings + keys === 0) return start
  }
  throw new Error('no free 11-day span in 2025')
}

async function client(id: string, phone: string, extra: { isDemo?: boolean } = {}) {
  return prisma.user.create({
    data: { id, role: 'CLIENT', status: 'ACTIVE', name: 'Kara Test', depth: 1, phone, ...extra },
  })
}

async function book(clientId: string, date: string, opts: { demo?: boolean } = {}) {
  return prisma.booking.create({
    data: {
      id: `${RUN}-b-${clientId.slice(-4)}-${date}`,
      clientId,
      serviceId: 'svc_gel',
      date,
      startMinute: 600,
      status: 'BOOKED',
      serviceName: 'Gel manicure',
      durationMinutes: 60,
      priceCents: 4500,
      dayHold: dayHoldFor('BOOKED', date, { demo: opts.demo ?? false }),
    },
  })
}

beforeAll(async () => {
  assertLocalDatabase(process.env.DATABASE_URL)
  if (!(await prisma.user.findFirst({ where: { role: 'OWNER' } }))) throw new Error('no owner: run `pnpm db:seed` first')
  const settings = await getSettings()
  tz = settings.timezone
  address = settings.address ?? ''
  expect(address).not.toBe('')

  day = await freeDay()
  dates.push(...Array.from({ length: 11 }, (_, i) => addDays(day, i)))
  await client(`${RUN}-kara`, PHONE)
  await book(`${RUN}-kara`, addDays(day, 1))
  await prisma.clientNote.createMany({
    data: [
      { clientId: `${RUN}-kara`, body: NOTE, createdAt: new Date('2025-01-01T00:00:00Z') },
      { clientId: `${RUN}-kara`, body: NOTE_2, createdAt: new Date('2025-01-02T00:00:00Z') },
    ],
  })
  // The App Review account, booked on the evening-after's tomorrow.
  await client(`${RUN}-demo`, DEMO_PHONE, { isDemo: true })
  await book(`${RUN}-demo`, addDays(day, 2), { demo: true })
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

afterAll(async () => {
  const ids = (await prisma.booking.findMany({ where: { clientId: { startsWith: RUN } }, select: { id: true } })).map((b) => b.id)
  await prisma.notice.deleteMany({
    where: {
      OR: [
        { key: { in: dates.flatMap((d) => [`briefing:${d}`, `unpaid:${d}`]) } },
        ...ids.map((id) => ({ key: { contains: `:${id}:` } })),
      ],
    },
  })
  await prisma.briefing.deleteMany({ where: { date: { in: dates } } })
  await prisma.aiUsage.deleteMany({ where: { createdAt: { in: instants } } })
  await prisma.clientNote.deleteMany({ where: { clientId: { startsWith: RUN } } })
  await prisma.booking.deleteMany({ where: { clientId: { startsWith: RUN } } })
  await prisma.user.deleteMany({ where: { id: { startsWith: RUN } } })
  await prisma.$disconnect()
})

describe('the evening briefing (Postgres)', () => {
  it('18:59 the evening before: not due yet, no row', async () => {
    const result = await runDueJobs(at(day, 18, 59))
    expect(result.jobs.eveningBriefing).toBeUndefined()
    expect(await prisma.briefing.findUnique({ where: { date: addDays(day, 1) } })).toBeNull()
  })

  it('19:05: a Briefing row with the narration then "Your notes on Kara:" and her notes verbatim, and one push', async () => {
    const complete = vi.spyOn(getProviders().llm, 'complete')
    const now = at(day, 19)
    const tomorrow = addDays(day, 1)

    const result = await runDueJobs(now)
    expect(result.jobs.eveningBriefing).toEqual({ sent: 1, skipped: 0, failed: 0 })

    const row = await prisma.briefing.findUniqueOrThrow({ where: { date: tomorrow } })
    expect(row.source).toBe('ai')
    expect(row.body).toBe(`${row.narration}\n\nYour notes on Kara:\n${NOTE}\n\n${NOTE_2}`)
    expect(row.narration).toContain('Kara is booked at 10:00am for Gel manicure (60 minutes).')
    expect(row.body).not.toContain(address)

    // The model saw the fact lines, and none of the note, phone, email or address.
    expect(complete).toHaveBeenCalledTimes(1)
    const input = JSON.stringify(complete.mock.calls)
    for (const secret of [NOTE, RUN, 'acetone', 'almond', '555-201-3344', 'kara.test@example.com', PHONE, address]) {
      expect(input).not.toContain(secret)
    }
    const usage = await prisma.aiUsage.findMany({ where: { createdAt: now } })
    expect(usage).toEqual([expect.objectContaining({ purpose: 'briefing', model: process.env.LLM_MODEL || 'claude-haiku-5-5' })])

    const sent = briefed(tomorrow)
    expect(sent).toHaveLength(1)
    expect(sent[0].body).toBe('Tomorrow: Kara at 10:00am — Gel manicure. 2 notes.')
    expect(sent[0].route).toBe(`/owner/briefing/${tomorrow}`)
    const notice = await prisma.notice.findUniqueOrThrow({ where: { key: `briefing:${tomorrow}` } })
    expect(notice).toMatchObject({ status: 'sent', attempts: 1 })
  })

  it('reopened days later, once it is past: the stored narration, unchanged; no model call, no write', async () => {
    const complete = vi.spyOn(getProviders().llm, 'complete')
    const date = addDays(day, 1)
    const before = await prisma.briefing.findUniqueOrThrow({ where: { date } })
    // Kara's visit is now over and unpaid: today's counts differ from that evening's.
    const built = await buildBriefing(date, at(addDays(day, 3), 12))

    expect(complete).not.toHaveBeenCalled()
    expect(built).toMatchObject({ narration: before.narration, source: before.source, generatedAt: before.generatedAt })
    expect(built.notes).toEqual([{ clientName: 'Kara', notes: [NOTE, NOTE_2] }])
    expect(await prisma.briefing.findUniqueOrThrow({ where: { date } })).toEqual(before)
  })

  it('a past date never briefed: the template over the day, and no row is written', async () => {
    const date = addDays(day, 9)
    const built = await buildBriefing(date, at(addDays(day, 10), 12))
    expect(built.source).toBe('template')
    expect(await prisma.briefing.findUnique({ where: { date } })).toBeNull()
  })

  it('a second tick that evening: skipped, no push and no model call', async () => {
    const complete = vi.spyOn(getProviders().llm, 'complete')
    const before = briefed(addDays(day, 1)).length

    const result = await runDueJobs(at(day, 22))
    expect(result.jobs.eveningBriefing).toEqual({ sent: 0, skipped: 1, failed: 0 })
    expect(briefed(addDays(day, 1))).toHaveLength(before)
    expect(complete).not.toHaveBeenCalled()
  })

  it("the demo account's visit is left out: \"No one booked tomorrow.\"", async () => {
    const tomorrow = addDays(day, 2)
    await runDueJobs(at(addDays(day, 1), 19))
    const [push] = briefed(tomorrow)
    expect(push.body).toBe('Tomorrow: No one booked tomorrow.')
    const row = await prisma.briefing.findUniqueOrThrow({ where: { date: tomorrow } })
    expect(row.body).toContain('No one is booked.')
    expect(row.body).not.toContain('Your notes on')
  })

  it('two ticks at once send once', async () => {
    const evening = addDays(day, 4)
    await book(`${RUN}-kara`, addDays(evening, 1))
    const results = await Promise.all([runDueJobs(at(evening, 19, 0)), runDueJobs(at(evening, 19, 6))])

    const sent = results.reduce((n, r) => n + r.jobs.eveningBriefing.sent, 0)
    const skipped = results.reduce((n, r) => n + r.jobs.eveningBriefing.skipped, 0)
    expect({ sent, skipped }).toEqual({ sent: 1, skipped: 1 })
    expect(briefed(addDays(evening, 1))).toHaveLength(1)
    expect(await prisma.briefing.count({ where: { date: addDays(evening, 1) } })).toBe(1)
  })

  it('ceiling spent: the narration is the template, and the notes are still appended', async () => {
    vi.stubEnv('AI_MONTHLY_CEILING_USD', '0')
    const complete = vi.spyOn(getProviders().llm, 'complete')
    const evening = addDays(day, 7)
    await book(`${RUN}-kara`, addDays(evening, 1))

    const result = await runDueJobs(at(evening, 20))
    expect(result.jobs.eveningBriefing).toEqual({ sent: 1, skipped: 0, failed: 0 })
    expect(complete).not.toHaveBeenCalled()
    const row = await prisma.briefing.findUniqueOrThrow({ where: { date: addDays(evening, 1) } })
    expect(row.source).toBe('template')
    expect(row.body).toContain('Kara is booked at 10:00am for Gel manicure (60 minutes).')
    expect(row.body).toContain(`Your notes on Kara:\n${NOTE}\n\n${NOTE_2}`)
  })
})
