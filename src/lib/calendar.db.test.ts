/**
 * loadCalendar against the local Docker Postgres (`pnpm test:db`): the
 * `excludeBookingId` scoping is a Prisma `NOT` the database applies, so the
 * mocked route tests can only check the query, not what it returns. Rows here
 * use their own ids and a date far from any seed, and are removed afterwards.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { config } from 'dotenv'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
config({ path: join(root, '.env.local'), quiet: true })
config({ path: join(root, '.env'), quiet: true })

// 10:00 on 1 June 2031 in New York: far from anything the seed books.
vi.mock('@/lib/clock', () => ({ now: () => new Date('2031-06-01T14:00:00Z') }))

const { prisma } = await import('@/lib/db')
const { loadCalendar } = await import('@/lib/calendar')

const HOLDER = 's91test_holder'
const OTHER = 's91test_other'
const SERVICE = 's91test_service'
const BOOKING = 's91test_booking'
const DAY = '2031-06-03'

async function cleanUp() {
  await prisma.booking.deleteMany({ where: { id: BOOKING } })
  await prisma.user.deleteMany({ where: { id: { in: [HOLDER, OTHER] } } })
  await prisma.service.deleteMany({ where: { id: SERVICE } })
}

beforeAll(async () => {
  await cleanUp()
  await prisma.settings.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} })
  await prisma.user.createMany({
    data: [
      { id: HOLDER, status: 'ACTIVE', name: 'Holder' },
      { id: OTHER, status: 'ACTIVE', name: 'Other' },
    ],
  })
  // Inactive, so a developer's calendar on the shared database never lists it.
  await prisma.service.create({ data: { id: SERVICE, name: 'Test', priceCents: 0, durationMinutes: 60, active: false } })
  await prisma.booking.create({
    data: {
      id: BOOKING,
      clientId: HOLDER,
      serviceId: SERVICE,
      date: DAY,
      startMinute: 600,
      dayHold: DAY,
      serviceName: 'Test',
      durationMinutes: 60,
      priceCents: 0,
    },
  })
})

afterAll(async () => {
  await cleanUp()
  await prisma.$disconnect()
})

describe('loadCalendar excludeBookingId (database)', () => {
  it('holds the day for everyone by default', async () => {
    const { heldDays } = await loadCalendar({ callerId: OTHER })
    expect(heldDays.has(DAY)).toBe(true)
  })

  it("does not free the day when another client passes the holder's booking id", async () => {
    const { heldDays } = await loadCalendar({ callerId: OTHER, excludeBookingId: BOOKING })
    expect(heldDays.has(DAY)).toBe(true)
  })

  it("frees the day when the booking's own client passes it (moving their visit)", async () => {
    const { heldDays } = await loadCalendar({ callerId: HOLDER, excludeBookingId: BOOKING })
    expect(heldDays.has(DAY)).toBe(false)
  })

  it('changes nothing for an id that does not exist', async () => {
    const { heldDays } = await loadCalendar({ callerId: HOLDER, excludeBookingId: 'no_such_booking' })
    expect(heldDays.has(DAY)).toBe(true)
  })
})
