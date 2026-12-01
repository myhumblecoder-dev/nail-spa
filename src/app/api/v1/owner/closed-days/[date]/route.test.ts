import { describe, it, expect, vi, beforeEach } from 'vitest'
import { PUT, DELETE } from './route'
import { prisma } from '@/lib/db'
import { authenticate } from '@/lib/apiAuth'

vi.mock('@/lib/db', () => ({
  prisma: {
    $transaction: vi.fn(),
    $executeRaw: vi.fn(),
    settings: { upsert: vi.fn() },
    booking: { findFirst: vi.fn() },
    closedDay: { upsert: vi.fn(), deleteMany: vi.fn() },
  },
}))
vi.mock('@/lib/apiAuth', () => ({ authenticate: vi.fn() }))

const db = vi.mocked(prisma, true)
const mockAuthenticate = vi.mocked(authenticate)

const admitted = { status: 'ACTIVE', phoneVerifiedAt: new Date('2026-11-01T00:00:00Z'), termsVersion: 1 }
const yoyo = { id: 'persona_owner', role: 'OWNER', ...admitted }
const kara = { id: 'persona_l1', role: 'CLIENT', ...admitted }

const TOMORROW = '2026-12-02'

const call = (method: 'PUT' | 'DELETE', date: string, body?: unknown) => {
  const req = new Request(`http://localhost:3000/api/v1/owner/closed-days/${date}`, {
    method,
    headers: { authorization: 'Bearer t', 'content-type': 'application/json' },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  })
  const ctx = { params: Promise.resolve({ date }) }
  return method === 'PUT' ? PUT(req, ctx) : DELETE(req, ctx)
}

beforeEach(() => {
  vi.resetAllMocks()
  db.settings.upsert.mockResolvedValue({ termsVersion: 1 } as never)
  mockAuthenticate.mockResolvedValue({ user: yoyo, via: 'bearer' } as never)
  db.$transaction.mockImplementation((async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma)) as never)
  db.$executeRaw.mockResolvedValue(1 as never)
  db.booking.findFirst.mockResolvedValue(null)
  db.closedDay.upsert.mockImplementation((async ({ create }: { create: unknown }) => create) as never)
  db.closedDay.deleteMany.mockResolvedValue({ count: 1 } as never)
})

describe('PUT /api/v1/owner/closed-days/[date]', () => {
  it('is 403 for a client and closes nothing', async () => {
    mockAuthenticate.mockResolvedValue({ user: kara, via: 'bearer' } as never)
    expect((await call('PUT', TOMORROW)).status).toBe(403)
    expect(db.closedDay.upsert).not.toHaveBeenCalled()
  })

  it('closes a free day with its note: 200 {date, closed, closedNote}', async () => {
    const res = await call('PUT', TOMORROW, { note: 'Away' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ date: TOMORROW, closed: true, closedNote: 'Away' })
    expect(db.closedDay.upsert).toHaveBeenCalledWith({
      where: { date: TOMORROW },
      create: { date: TOMORROW, note: 'Away' },
      update: { note: 'Away' },
    })
  })

  it('takes no body at all; closing again just replaces the note', async () => {
    const res = await call('PUT', TOMORROW)
    expect(await res.json()).toEqual({ date: TOMORROW, closed: true })
    expect(db.closedDay.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: { date: TOMORROW, note: null } }))
  })

  it("409 day_has_booking while a client's BOOKED visit holds the day, and closes nothing", async () => {
    db.booking.findFirst.mockResolvedValue({ id: 'bk_kara_tomorrow' } as never)
    const res = await call('PUT', TOMORROW)
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({
      error: 'day_has_booking',
      message: 'Someone is booked that day. Cancel their visit first, then close the day.',
    })
    expect(db.booking.findFirst).toHaveBeenCalledWith({ where: { dayHold: TOMORROW, status: 'BOOKED' }, select: { id: true } })
    expect(db.closedDay.upsert).not.toHaveBeenCalled()
  })

  it('checks under the per-day lock a booking of that day takes', async () => {
    await call('PUT', TOMORROW)
    const [strings, ...values] = db.$executeRaw.mock.calls[0] as unknown as [TemplateStringsArray, ...unknown[]]
    expect(strings.join('?')).toMatch(/pg_advisory_xact_lock/)
    expect(values).toContain(`day:${TOMORROW}`)
    expect(db.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(db.booking.findFirst.mock.invocationCallOrder[0])
  })

  it('400 invalid_date for a date that is not YYYY-MM-DD, 400 invalid_body for a bad note', async () => {
    expect(await (await call('PUT', '2026-13-01')).json()).toMatchObject({ error: 'invalid_date' })
    expect(await (await call('PUT', TOMORROW, { note: 'x'.repeat(201) })).json()).toMatchObject({ error: 'invalid_body' })
    expect(await (await call('PUT', TOMORROW, 'not json')).json()).toMatchObject({ error: 'invalid_body' })
    expect(db.closedDay.upsert).not.toHaveBeenCalled()
  })
})

describe('DELETE /api/v1/owner/closed-days/[date]', () => {
  it('is 403 for a client', async () => {
    mockAuthenticate.mockResolvedValue({ user: kara, via: 'bearer' } as never)
    expect((await call('DELETE', TOMORROW)).status).toBe(403)
    expect(db.closedDay.deleteMany).not.toHaveBeenCalled()
  })

  it('reopens the day: 200 {date, closed: false}, also when it was not closed', async () => {
    db.closedDay.deleteMany.mockResolvedValue({ count: 0 } as never)
    const res = await call('DELETE', TOMORROW)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ date: TOMORROW, closed: false })
    expect(db.closedDay.deleteMany).toHaveBeenCalledWith({ where: { date: TOMORROW } })
  })

  it('400 invalid_date', async () => {
    expect((await call('DELETE', 'tomorrow')).status).toBe(400)
  })
})
