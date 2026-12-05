import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '@/lib/db'
import {
  briefingDateAllowed,
  briefingFacts,
  buildBriefing,
  composeBriefing,
  briefingSummary,
  factLines,
  type BriefingFacts,
} from './briefing'

vi.mock('@/lib/db', () => ({
  prisma: {
    settings: { upsert: vi.fn() },
    booking: { findMany: vi.fn() },
    closedDay: { findUnique: vi.fn() },
    joinRequest: { count: vi.fn() },
    clientNote: { findMany: vi.fn() },
    briefing: { findUnique: vi.fn(), upsert: vi.fn() },
  },
}))

const db = vi.mocked(prisma, true)

// 19:05 EST on Thu 3 Dec 2026: the evening before Fri 4 Dec.
const NOW = new Date('2026-12-04T00:05:00Z')
const TODAY = '2026-12-03'
const TOMORROW = '2026-12-04'

// Private details that must never reach the facts or the template. The
// address and arrival notes are on Settings; the phone and email are typed
// into Yoyo's own note, the worst case for a leak.
const ADDRESS = '12 Hidden Lane, Springfield'
const ADDRESS_NOTE = 'Gate code 4471'
const NOTE = 'Allergic to acetone. Prefers almond shape; her number is 555-201-3344, kara.lee@example.com'
const NOTE_2 = 'Bring the  long file.\nAsk about the wedding.'
const settings = {
  timezone: 'America/New_York',
  bookingWindowDays: 28,
  studioName: "Yoyo's",
  ownerName: 'Yoyo',
  address: ADDRESS,
  addressNote: ADDRESS_NOTE,
  secretPhrase: 'babycakes',
}

const kara = {
  clientId: 'persona_l1',
  startMinute: 600,
  serviceName: 'Gel manicure',
  durationMinutes: 60,
  client: { name: 'Kara Lee' },
}

/** The visits query for tomorrow, then the unpaid-candidates query. */
function bookings(tomorrow: unknown[], unpaid: unknown[] = []) {
  db.booking.findMany.mockImplementation((async (args: { where: { date?: unknown } }) =>
    typeof args.where.date === 'string' ? tomorrow : unpaid) as never)
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.unstubAllEnvs()
  db.settings.upsert.mockResolvedValue(settings as never)
  db.closedDay.findUnique.mockResolvedValue(null)
  db.joinRequest.count.mockResolvedValue(0)
  db.clientNote.findMany.mockResolvedValue([
    { clientId: 'persona_l1', body: NOTE },
    { clientId: 'persona_l1', body: NOTE_2 },
  ] as never)
  db.briefing.findUnique.mockResolvedValue(null)
  db.briefing.upsert.mockImplementation((async (args: { create: Record<string, unknown> }) => args.create) as never)
  bookings([kara])
})

afterEach(() => vi.unstubAllEnvs())

const facts = (over: Partial<BriefingFacts> = {}): BriefingFacts => ({
  date: TOMORROW,
  closed: false,
  visits: [{ clientId: 'persona_l1', firstName: 'Kara', startMinute: 600, serviceName: 'Gel manicure', durationMinutes: 60 }],
  pendingRequests: 0,
  unpaid: 0,
  ...over,
})

describe('briefingFacts: computed in code, nothing private (ADRs 0010, 0053)', () => {
  it("tomorrow's visit by first name, start, service and length; closed flag; pending requests; unpaid count", async () => {
    db.joinRequest.count.mockResolvedValue(2)
    bookings(
      [kara],
      [
        // Ended today and unpaid: owed. Later today and not started: not yet.
        { date: TODAY, startMinute: 600, durationMinutes: 60, status: 'BOOKED', paidAt: null },
        { date: TODAY, startMinute: 23 * 60, durationMinutes: 60, status: 'BOOKED', paidAt: null },
        { date: '2026-12-01', startMinute: 600, durationMinutes: 60, status: 'COMPLETED', paidAt: null },
      ],
    )

    expect(await briefingFacts(TOMORROW, NOW)).toEqual(facts({ pendingRequests: 2, unpaid: 2 }))
    expect(db.joinRequest.count).toHaveBeenCalledWith({ where: { status: 'WITH_OWNER' } })
  })

  it("reads only the day's real visits holding it, and never a phone, email or note column", async () => {
    await briefingFacts(TOMORROW, NOW)

    const [visits, unpaid] = db.booking.findMany.mock.calls.map(([args]) => args)
    expect(visits).toEqual({
      where: { date: TOMORROW, status: { in: ['BOOKED', 'COMPLETED'] }, client: { isDemo: false } },
      select: {
        clientId: true,
        startMinute: true,
        serviceName: true,
        durationMinutes: true,
        client: { select: { name: true } },
      },
      orderBy: [{ startMinute: 'asc' }, { id: 'asc' }],
    })
    expect(unpaid).toMatchObject({
      where: { paidAt: null, status: { in: ['BOOKED', 'COMPLETED'] }, date: { lte: TODAY }, client: { isDemo: false } },
    })
    expect(JSON.stringify(db.booking.findMany.mock.calls)).not.toMatch(/phone|email|note/i)
  })

  it('a closed day with nobody booked', async () => {
    db.closedDay.findUnique.mockResolvedValue({ date: TOMORROW, note: 'Away at my sister’s' })
    bookings([])
    expect(await briefingFacts(TOMORROW, NOW)).toEqual(facts({ closed: true, visits: [] }))
  })

  it('a name that is not a clean person name is never quoted: "A client"', async () => {
    bookings([{ ...kara, client: { name: 'Call 555 0100 now' } }])
    expect((await briefingFacts(TOMORROW, NOW)).visits[0].firstName).toBe('A client')
    bookings([{ ...kara, client: { name: null } }])
    expect((await briefingFacts(TOMORROW, NOW)).visits[0].firstName).toBe('A client')
  })

  it('takes the studio day from the studio zone, across DST (summer, EDT)', async () => {
    // 19:05 EDT on Thu 2 Jul is 23:05Z the same day; "today" is still 2 Jul.
    await briefingFacts('2026-07-03', new Date('2026-07-02T23:05:00Z'))
    const unpaid = db.booking.findMany.mock.calls[1][0] as { where: { date: unknown } }
    expect(unpaid.where.date).toEqual({ lte: '2026-07-02' })
  })
})

describe('briefingSummary: the whole briefing before her notes, in plain words (ADR 0111)', () => {
  const MIA = { clientId: 'persona_l2', firstName: 'Mia', startMinute: 780, serviceName: 'Pedicure', durationMinutes: 45 }

  it('no visits', () => {
    expect(briefingSummary(facts({ visits: [] }))).toBe('Fri 4 Dec: no one is booked.')
  })

  it('one visit', () => {
    expect(briefingSummary(facts())).toBe('Fri 4 Dec: 1 visit. Kara at 10:00am — Gel manicure, 60 minutes.')
  })

  it('two visits, in start order, with the counts', () => {
    expect(briefingSummary(facts({ visits: [facts().visits[0], MIA], pendingRequests: 1, unpaid: 2 }))).toBe(
      'Fri 4 Dec: 2 visits. Kara at 10:00am — Gel manicure, 60 minutes. Mia at 1:00pm — Pedicure, 45 minutes. ' +
        '1 join request is waiting for you. 2 visits are still unpaid.',
    )
  })

  it('a closed day, and plurals the other way', () => {
    expect(briefingSummary(facts({ visits: [], closed: true, pendingRequests: 2, unpaid: 1 }))).toBe(
      'Fri 4 Dec: no one is booked. The studio is closed that day. 2 join requests are waiting for you. 1 visit is still unpaid.',
    )
  })

  it('is factLines joined', () => {
    const f = facts({ pendingRequests: 1 })
    expect(briefingSummary(f)).toBe(factLines(f).join(' '))
  })

  it('deterministic: the same facts give the same words on every run (ADR 0111)', () => {
    for (const f of [facts({ visits: [] }), facts(), facts({ visits: [facts().visits[0], MIA], closed: true, pendingRequests: 2, unpaid: 1 })]) {
      const first = briefingSummary(f)
      const runs = Array.from({ length: 50 }, () => briefingSummary(structuredClone(f)))
      expect(new Set(runs)).toEqual(new Set([first]))
    }
  })

  it('deterministic end to end: buildBriefing over the same rows gives the same text every time', async () => {
    const texts = new Set<string>()
    for (let i = 0; i < 10; i++) texts.add((await buildBriefing(TOMORROW, NOW)).body)
    expect(texts.size).toBe(1)
  })
})

describe('composeBriefing: notes appended verbatim, in code', () => {
  it('the narration, then each client’s notes under her name, exactly as written', () => {
    expect(composeBriefing('Kara at 10.', [{ clientName: 'Kara', notes: [NOTE, NOTE_2] }])).toBe(
      `Kara at 10.\n\nYour notes on Kara:\n${NOTE}\n\n${NOTE_2}`,
    )
  })

  it('no notes: just the narration', () => {
    expect(composeBriefing('No one tomorrow.', [])).toBe('No one tomorrow.')
    expect(composeBriefing('Kara at 10.', [{ clientName: 'Kara', notes: [] }])).toBe('Kara at 10.')
  })
})

const TEMPLATE = 'Fri 4 Dec: 1 visit. Kara at 10:00am — Gel manicure, 60 minutes.'
const WITH_NOTES = `${TEMPLATE}\n\nYour notes on Kara:\n${NOTE}\n\n${NOTE_2}`

describe('buildBriefing: one Briefing row per date', () => {
  it('stores the template followed by "Your notes on Kara:" and the notes verbatim', async () => {
    const built = await buildBriefing(TOMORROW, NOW)

    expect(built).toEqual({
      date: TOMORROW,
      body: WITH_NOTES,
      generatedAt: NOW,
      source: 'template',
      narration: TEMPLATE,
      notes: [{ clientName: 'Kara', notes: [NOTE, NOTE_2] }],
      visit: { clientName: 'Kara', startMinute: 600, serviceName: 'Gel manicure' },
      noteCount: 2,
    })
    const stored = {
      date: TOMORROW,
      body: WITH_NOTES,
      facts: factLines(facts()),
      narration: TEMPLATE,
      source: 'template',
      generatedAt: NOW,
    }
    expect(db.briefing.upsert).toHaveBeenCalledWith({ where: { date: TOMORROW }, create: stored, update: stored })
    expect(db.clientNote.findMany).toHaveBeenCalledWith({
      where: { clientId: { in: ['persona_l1'] } },
      select: { clientId: true, body: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    })
  })

  it('the template holds no note text, phone, email, address or phrase; the body holds the note', async () => {
    const built = await buildBriefing(TOMORROW, NOW)

    for (const secret of [NOTE, 'Allergic', 'almond', '555-201-3344', 'kara.lee@example.com', 'wedding', ADDRESS, ADDRESS_NOTE, 'babycakes']) {
      expect(built.narration).not.toContain(secret)
    }
    expect(built.body).toContain(NOTE)
    expect(built.body).not.toContain(ADDRESS)
  })

  it('nothing tomorrow: no visit, no notes read, still a row', async () => {
    bookings([])
    const built = await buildBriefing(TOMORROW, NOW)

    expect(built).toMatchObject({ visit: null, noteCount: 0, notes: [], narration: 'Fri 4 Dec: no one is booked.' })
    expect(db.clientNote.findMany).not.toHaveBeenCalled()
    expect(db.briefing.upsert).toHaveBeenCalled()
  })

  it('the stored row already says the same: no write, and its generatedAt', async () => {
    const at = new Date('2026-12-04T00:00:00Z')
    db.briefing.findUnique.mockResolvedValue({
      date: TOMORROW,
      body: WITH_NOTES,
      facts: factLines(facts()),
      narration: TEMPLATE,
      source: 'template',
      generatedAt: at,
      createdAt: at,
    } as never)

    expect(await buildBriefing(TOMORROW, NOW)).toMatchObject({ body: WITH_NOTES, generatedAt: at, source: 'template' })
    expect(db.briefing.upsert).not.toHaveBeenCalled()
  })

  it('a note added since: the same template with the notes as they are now, written', async () => {
    const at = new Date('2026-12-04T00:00:00Z')
    db.briefing.findUnique.mockResolvedValue({
      date: TOMORROW,
      body: TEMPLATE,
      facts: factLines(facts()),
      narration: TEMPLATE,
      source: 'template',
      generatedAt: at,
      createdAt: at,
    } as never)

    const built = await buildBriefing(TOMORROW, NOW)

    expect(built).toMatchObject({ source: 'template', generatedAt: NOW, body: WITH_NOTES })
    expect(db.briefing.upsert).toHaveBeenCalled()
  })

  it('a row the model wrote (before ADR 0111), same facts: replaced by the template, never shown', async () => {
    db.briefing.findUnique.mockResolvedValue({
      date: TOMORROW,
      body: 'Tomorrow Kara comes in at 10am.',
      facts: factLines(facts()),
      narration: 'Tomorrow Kara comes in at 10am.',
      source: 'ai',
      generatedAt: NOW,
      createdAt: NOW,
    } as never)

    const built = await buildBriefing(TOMORROW, NOW)

    expect(built).toMatchObject({ narration: TEMPLATE, source: 'template', body: WITH_NOTES })
    expect(db.briefing.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: expect.objectContaining({ source: 'template', narration: TEMPLATE }) }),
    )
  })

  it('the facts changed since (Kara cancelled): the briefing never says she is coming', async () => {
    db.briefing.findUnique.mockResolvedValue({
      date: TOMORROW,
      body: WITH_NOTES,
      facts: factLines(facts()),
      narration: TEMPLATE,
      source: 'template',
      generatedAt: NOW,
      createdAt: NOW,
    } as never)
    bookings([])

    expect((await buildBriefing(TOMORROW, NOW)).body).toBe('Fri 4 Dec: no one is booked.')
  })

  it('a row from before these columns (no stored facts) is rebuilt', async () => {
    db.briefing.findUnique.mockResolvedValue({
      date: TOMORROW,
      body: 'Old',
      facts: null,
      narration: null,
      source: null,
      generatedAt: NOW,
      createdAt: NOW,
    } as never)
    expect((await buildBriefing(TOMORROW, NOW)).narration).toBe(TEMPLATE)
    expect(db.briefing.upsert).toHaveBeenCalled()
  })
})

describe("buildBriefing for a past date: frozen, never rebuilt with today's counts (ADR 0102)", () => {
  // 19:05 EST on Thu 3 Dec; 1 Dec is in the past.
  const PAST = '2026-12-01'
  const at = new Date('2026-12-01T00:05:00Z')
  const lines = ['The day: Tue 1 Dec.', 'Kara is booked at 10:00am for Gel manicure (60 minutes).', '1 visit is still unpaid.']
  const stored = {
    date: PAST,
    body: lines.join(' '),
    facts: lines,
    narration: lines.join(' '),
    source: 'template',
    generatedAt: at,
    createdAt: at,
  }

  it('a stored row: its words as written then, with her notes as they are now; no write', async () => {
    db.briefing.findUnique.mockResolvedValue(stored as never)
    db.joinRequest.count.mockResolvedValue(5)

    const built = await buildBriefing(PAST, NOW)

    expect(db.briefing.upsert).not.toHaveBeenCalled()
    expect(built).toMatchObject({
      date: PAST,
      narration: stored.narration,
      source: 'template',
      generatedAt: at,
      notes: [{ clientName: 'Kara', notes: [NOTE, NOTE_2] }],
    })
    expect(built.body).toBe(`${stored.narration}\n\nYour notes on Kara:\n${NOTE}\n\n${NOTE_2}`)
  })

  it('a stored row the model wrote: its stored fact lines instead of the model text, as of then; no write', async () => {
    db.briefing.findUnique.mockResolvedValue({ ...stored, narration: 'Kara at 10, still owes you.', source: 'ai' } as never)

    const built = await buildBriefing(PAST, NOW)

    expect(db.briefing.upsert).not.toHaveBeenCalled()
    expect(built).toMatchObject({ narration: lines.join(' '), source: 'template', generatedAt: at })
    expect(built.body).not.toContain('still owes you')
  })

  it('no stored row: the template over the day itself (no "as of now" counts); no row written', async () => {
    db.joinRequest.count.mockResolvedValue(5)
    bookings([kara], [{ date: TODAY, startMinute: 600, durationMinutes: 60, status: 'COMPLETED', paidAt: null }])

    const built = await buildBriefing(PAST, NOW)

    expect(db.briefing.upsert).not.toHaveBeenCalled()
    expect(built).toMatchObject({ source: 'template', generatedAt: NOW })
    expect(built.narration).toBe('Tue 1 Dec: 1 visit. Kara at 10:00am — Gel manicure, 60 minutes.')
  })

  it('today itself is still live: built over the current facts', async () => {
    await buildBriefing(TODAY, NOW)
    expect(db.briefing.upsert).toHaveBeenCalled()
  })
})

describe('briefingDateAllowed: bounded by the booking window, so arbitrary future dates make no rows', () => {
  it('any past date, today, and up to the window ahead; not beyond', () => {
    expect(briefingDateAllowed('2025-01-01', TODAY, 28)).toBe(true)
    expect(briefingDateAllowed(TODAY, TODAY, 28)).toBe(true)
    expect(briefingDateAllowed('2026-12-31', TODAY, 28)).toBe(true)
    expect(briefingDateAllowed('2027-01-01', TODAY, 28)).toBe(false)
    expect(briefingDateAllowed('2099-01-01', TODAY, 28)).toBe(false)
  })
})
