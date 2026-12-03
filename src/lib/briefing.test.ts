import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '@/lib/db'
import { getProviders } from '@/lib/providers'
import {
  briefingDateAllowed,
  briefingFacts,
  buildBriefing,
  composeBriefing,
  factLines,
  narrate,
  type BriefingFacts,
} from './briefing'

vi.mock('@/lib/db', () => ({
  prisma: {
    settings: { upsert: vi.fn() },
    aiUsage: { findMany: vi.fn(), create: vi.fn() },
    booking: { findMany: vi.fn() },
    closedDay: { findUnique: vi.fn() },
    joinRequest: { count: vi.fn() },
    clientNote: { findMany: vi.fn() },
    briefing: { findUnique: vi.fn(), upsert: vi.fn() },
  },
}))
vi.mock('@/lib/providers', () => ({ getProviders: vi.fn() }))

const db = vi.mocked(prisma, true)
const complete = vi.fn()

// 19:05 EST on Thu 3 Dec 2026: the evening before Fri 4 Dec.
const NOW = new Date('2026-12-04T00:05:00Z')
const TODAY = '2026-12-03'
const TOMORROW = '2026-12-04'

// Everything the model must never see. The address and arrival notes are on
// Settings (which ai.ts reads for the month's spend); the phone and email are
// typed into Yoyo's own note, the worst case for a leak.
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

const modelSays = (summary: string) =>
  complete.mockResolvedValue({ text: JSON.stringify({ summary }), model: 'x', inputTokens: 200, outputTokens: 30 })

/** Everything handed to the LLM provider, as one string. */
const modelInput = () => JSON.stringify(complete.mock.calls)

beforeEach(() => {
  vi.resetAllMocks()
  vi.unstubAllEnvs()
  vi.stubEnv('AI_MONTHLY_CEILING_USD', '')
  vi.stubEnv('LLM_MODEL', '')
  db.settings.upsert.mockResolvedValue(settings as never)
  db.aiUsage.findMany.mockResolvedValue([] as never)
  db.aiUsage.create.mockResolvedValue({} as never)
  db.closedDay.findUnique.mockResolvedValue(null)
  db.joinRequest.count.mockResolvedValue(0)
  db.clientNote.findMany.mockResolvedValue([
    { clientId: 'persona_l1', body: NOTE },
    { clientId: 'persona_l1', body: NOTE_2 },
  ] as never)
  db.briefing.findUnique.mockResolvedValue(null)
  db.briefing.upsert.mockImplementation((async (args: { create: Record<string, unknown> }) => args.create) as never)
  bookings([kara])
  vi.mocked(getProviders).mockReturnValue({ llm: { complete } } as never)
  modelSays('Tomorrow Kara comes in at 10am for a gel manicure.')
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

describe('factLines: the only thing the model sees', () => {
  it('one line per fact, the date written out', () => {
    expect(factLines(facts({ pendingRequests: 1, unpaid: 2 }))).toEqual([
      'The day: Fri 4 Dec.',
      'Kara is booked at 10:00am for Gel manicure (60 minutes).',
      '1 join request is waiting for your decision.',
      '2 visits are still unpaid.',
    ])
  })

  it('nobody booked, closed, and plurals', () => {
    expect(factLines(facts({ visits: [], closed: true, pendingRequests: 2, unpaid: 1 }))).toEqual([
      'The day: Fri 4 Dec.',
      'The studio is closed that day.',
      'No one is booked.',
      '2 join requests are waiting for your decision.',
      '1 visit is still unpaid.',
    ])
  })
})

describe('narrate: the model narrates the facts, or the template does', () => {
  it("sends the fact lines and nothing else: no note text, phone, email, address or phrase (ADR 0010)", async () => {
    const result = await narrate(facts(), NOW)

    expect(result).toEqual({ text: 'Tomorrow Kara comes in at 10am for a gel manicure.', source: 'ai' })
    expect(complete).toHaveBeenCalledTimes(1)
    const [purpose, input] = complete.mock.calls[0]
    expect(purpose).toBe('briefing')
    expect(JSON.parse(input.prompt)).toEqual({ facts: factLines(facts()) })
  })

  it('over the ceiling: the template, which renders the same facts', async () => {
    vi.stubEnv('AI_MONTHLY_CEILING_USD', '0')
    expect(await narrate(facts(), NOW)).toEqual({ text: factLines(facts()).join(' '), source: 'template' })
    expect(complete).not.toHaveBeenCalled()
  })

  it('on a provider error: the template', async () => {
    complete.mockRejectedValue(new Error('overloaded'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await narrate(facts(), NOW)).source).toBe('template')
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

describe('buildBriefing: one Briefing row per date', () => {
  it('stores the narration followed by "Your notes on Kara:" and the notes verbatim', async () => {
    const built = await buildBriefing(TOMORROW, NOW)

    const body = `Tomorrow Kara comes in at 10am for a gel manicure.\n\nYour notes on Kara:\n${NOTE}\n\n${NOTE_2}`
    expect(built).toEqual({
      date: TOMORROW,
      body,
      generatedAt: NOW,
      source: 'ai',
      narration: 'Tomorrow Kara comes in at 10am for a gel manicure.',
      notes: [{ clientName: 'Kara', notes: [NOTE, NOTE_2] }],
      visit: { clientName: 'Kara', startMinute: 600, serviceName: 'Gel manicure' },
      noteCount: 2,
    })
    const stored = {
      date: TOMORROW,
      body,
      facts: factLines(facts()),
      narration: 'Tomorrow Kara comes in at 10am for a gel manicure.',
      source: 'ai',
      generatedAt: NOW,
    }
    expect(db.briefing.upsert).toHaveBeenCalledWith({ where: { date: TOMORROW }, create: stored, update: stored })
    expect(db.clientNote.findMany).toHaveBeenCalledWith({
      where: { clientId: { in: ['persona_l1'] } },
      select: { clientId: true, body: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    })
  })

  it('the model input holds no note text, phone, email, address or phrase; the body holds the note', async () => {
    const built = await buildBriefing(TOMORROW, NOW)

    expect(complete).toHaveBeenCalledTimes(1)
    const input = modelInput()
    for (const secret of [NOTE, 'Allergic', 'almond', '555-201-3344', 'kara.lee@example.com', 'wedding', ADDRESS, ADDRESS_NOTE, 'babycakes']) {
      expect(input).not.toContain(secret)
    }
    expect(input).not.toMatch(/@|\d{3}-\d{3}-\d{4}/)
    expect(built.body).toContain(NOTE)
    expect(built.body).not.toContain(ADDRESS)
  })

  it('ceiling spent: the narration comes from the template and the notes are still appended', async () => {
    vi.stubEnv('AI_MONTHLY_CEILING_USD', '0')
    const built = await buildBriefing(TOMORROW, NOW)

    expect(complete).not.toHaveBeenCalled()
    expect(built.source).toBe('template')
    expect(built.body).toBe(`${factLines(facts()).join(' ')}\n\nYour notes on Kara:\n${NOTE}\n\n${NOTE_2}`)
  })

  it('nothing tomorrow: no visit, no notes read, still a row', async () => {
    bookings([])
    const built = await buildBriefing(TOMORROW, NOW)

    expect(built).toMatchObject({ visit: null, noteCount: 0, notes: [] })
    expect(db.clientNote.findMany).not.toHaveBeenCalled()
    expect(db.briefing.upsert).toHaveBeenCalled()
  })

  it('same facts as the stored row: no model call, and no write if the notes are unchanged too', async () => {
    const at = new Date('2026-12-04T00:00:00Z')
    const body = `Earlier words.\n\nYour notes on Kara:\n${NOTE}\n\n${NOTE_2}`
    db.briefing.findUnique.mockResolvedValue({
      date: TOMORROW,
      body,
      facts: factLines(facts()),
      narration: 'Earlier words.',
      source: 'ai',
      generatedAt: at,
      createdAt: at,
    } as never)

    expect(await buildBriefing(TOMORROW, NOW)).toMatchObject({ body, generatedAt: at, source: 'ai' })
    expect(complete).not.toHaveBeenCalled()
    expect(db.briefing.upsert).not.toHaveBeenCalled()
  })

  it('same facts, a note added since: the stored narration with the notes as they are now', async () => {
    const at = new Date('2026-12-04T00:00:00Z')
    db.briefing.findUnique.mockResolvedValue({
      date: TOMORROW,
      body: 'Earlier words.',
      facts: factLines(facts()),
      narration: 'Earlier words.',
      source: 'template',
      generatedAt: at,
      createdAt: at,
    } as never)

    const built = await buildBriefing(TOMORROW, NOW)

    expect(complete).not.toHaveBeenCalled()
    expect(built).toMatchObject({ source: 'template', generatedAt: NOW })
    expect(built.body).toBe(`Earlier words.\n\nYour notes on Kara:\n${NOTE}\n\n${NOTE_2}`)
  })

  it('the facts changed since (Kara cancelled): narrated again, so the briefing never says she is coming', async () => {
    db.briefing.findUnique.mockResolvedValue({
      date: TOMORROW,
      body: 'Kara at 10.',
      facts: factLines(facts()),
      narration: 'Kara at 10.',
      source: 'ai',
      generatedAt: NOW,
      createdAt: NOW,
    } as never)
    bookings([])
    modelSays('A free day tomorrow.')

    const built = await buildBriefing(TOMORROW, NOW)

    expect(complete).toHaveBeenCalledTimes(1)
    expect(built.body).toBe('A free day tomorrow.')
  })

  it('a row from before these columns (no stored facts) is narrated again', async () => {
    db.briefing.findUnique.mockResolvedValue({
      date: TOMORROW,
      body: 'Old',
      facts: null,
      narration: null,
      source: null,
      generatedAt: NOW,
      createdAt: NOW,
    } as never)
    await buildBriefing(TOMORROW, NOW)
    expect(complete).toHaveBeenCalledTimes(1)
  })
})

describe('buildBriefing for a past date: frozen, never re-narrated with today\'s counts (ADR 0102)', () => {
  // 19:05 EST on Thu 3 Dec; 1 Dec is in the past.
  const PAST = '2026-12-01'
  const at = new Date('2026-12-01T00:05:00Z')
  const stored = {
    date: PAST,
    body: 'Kara at 10. 1 visit is still unpaid.',
    facts: ['The day: Tue 1 Dec.', 'Kara is booked at 10:00am for Gel manicure (60 minutes).', '1 visit is still unpaid.'],
    narration: 'Kara at 10. 1 visit is still unpaid.',
    source: 'ai',
    generatedAt: at,
    createdAt: at,
  }

  it('a stored row: its narration as written then, with her notes as they are now; no model call, no write', async () => {
    db.briefing.findUnique.mockResolvedValue(stored as never)
    db.joinRequest.count.mockResolvedValue(5)

    const built = await buildBriefing(PAST, NOW)

    expect(complete).not.toHaveBeenCalled()
    expect(db.briefing.upsert).not.toHaveBeenCalled()
    expect(built).toMatchObject({
      date: PAST,
      narration: stored.narration,
      source: 'ai',
      generatedAt: at,
      notes: [{ clientName: 'Kara', notes: [NOTE, NOTE_2] }],
    })
    expect(built.body).toBe(`${stored.narration}\n\nYour notes on Kara:\n${NOTE}\n\n${NOTE_2}`)
  })

  it('no stored row: the template over the day itself (no "as of now" counts); no model call, no row written', async () => {
    db.joinRequest.count.mockResolvedValue(5)
    bookings([kara], [{ date: TODAY, startMinute: 600, durationMinutes: 60, status: 'COMPLETED', paidAt: null }])

    const built = await buildBriefing(PAST, NOW)

    expect(complete).not.toHaveBeenCalled()
    expect(db.briefing.upsert).not.toHaveBeenCalled()
    expect(built).toMatchObject({ source: 'template', generatedAt: NOW })
    expect(built.narration).toBe('The day: Tue 1 Dec. Kara is booked at 10:00am for Gel manicure (60 minutes).')
    expect(built.narration).not.toMatch(/unpaid|request/)
  })

  it('today itself is still live: narrated over the current facts', async () => {
    await buildBriefing(TODAY, NOW)
    expect(complete).toHaveBeenCalledTimes(1)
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
