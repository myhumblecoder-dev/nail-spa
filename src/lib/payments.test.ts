import { describe, it, expect, vi, beforeEach } from 'vitest'
import { paymentRange, paymentsLog, PAYMENT_SELECT } from './payments'
import { prisma } from '@/lib/db'

vi.mock('@/lib/db', () => ({ prisma: { booking: { findMany: vi.fn() } } }))

const mockPrisma = vi.mocked(prisma, true)

describe('paymentRange', () => {
  it('takes two studio dates, from on or before to', () => {
    expect(paymentRange('2026-11-01', '2026-11-30')).toEqual({ from: '2026-11-01', to: '2026-11-30' })
    expect(paymentRange('2026-11-01', '2026-11-01')).toEqual({ from: '2026-11-01', to: '2026-11-01' })
  })

  it('allows at most 366 days counting both ends (a leap year), no more', () => {
    expect(paymentRange('2028-01-01', '2028-12-31')).not.toBeNull() // 366 days
    expect(paymentRange('2026-01-01', '2027-01-01')).not.toBeNull() // 366 days
    expect(paymentRange('2026-01-01', '2027-01-02')).toBeNull() // 367 days
    expect(paymentRange('2026-01-01', '2027-01-03')).toBeNull()
  })

  it.each([
    [null, '2026-11-30'],
    ['2026-11-01', null],
    ['2026-11-31', '2026-12-01'],
    ['11/01/2026', '2026-11-30'],
    ['2026-11-30', '2026-11-01'],
  ])('refuses from=%s to=%s', (from, to) => {
    expect(paymentRange(from, to)).toBeNull()
  })
})

describe('paymentsLog', () => {
  beforeEach(() => vi.resetAllMocks())

  it('lists completed, non-demo visits in the range with paid state and totals, from the snapshot price', async () => {
    mockPrisma.booking.findMany.mockResolvedValue([
      {
        id: 'bk_1',
        date: '2026-11-03',
        startMinute: 600,
        serviceName: 'Gel manicure',
        priceCents: 4500,
        paidAt: new Date('2026-11-03T16:00:00Z'),
        client: { id: 'persona_l1', name: 'Kara Lee' },
      },
      {
        id: 'bk_2',
        date: '2026-11-10',
        startMinute: 540,
        serviceName: 'Gel full set',
        priceCents: 7500,
        paidAt: null,
        client: { id: 'persona_l2', name: null },
      },
    ] as never)

    await expect(paymentsLog({ from: '2026-11-01', to: '2026-11-30' })).resolves.toEqual({
      from: '2026-11-01',
      to: '2026-11-30',
      payments: [
        {
          id: 'bk_1',
          date: '2026-11-03',
          startMinute: 600,
          clientId: 'persona_l1',
          clientName: 'Kara Lee',
          serviceName: 'Gel manicure',
          priceCents: 4500,
          paid: true,
          paidAt: '2026-11-03T16:00:00.000Z',
        },
        {
          id: 'bk_2',
          date: '2026-11-10',
          startMinute: 540,
          clientId: 'persona_l2',
          clientName: null,
          serviceName: 'Gel full set',
          priceCents: 7500,
          paid: false,
          paidAt: null,
        },
      ],
      totals: { count: 2, totalCents: 12000, paidCount: 1, paidCents: 4500, unpaidCount: 1, unpaidCents: 7500 },
    })
    expect(mockPrisma.booking.findMany).toHaveBeenCalledWith({
      where: { status: 'COMPLETED', date: { gte: '2026-11-01', lte: '2026-11-30' }, client: { isDemo: false } },
      orderBy: [{ date: 'asc' }, { startMinute: 'asc' }],
      select: PAYMENT_SELECT,
    })
  })

  it('totals an empty range as zeros', async () => {
    mockPrisma.booking.findMany.mockResolvedValue([])
    await expect(paymentsLog({ from: '2026-11-01', to: '2026-11-01' })).resolves.toMatchObject({
      payments: [],
      totals: { count: 0, totalCents: 0, paidCount: 0, paidCents: 0, unpaidCount: 0, unpaidCents: 0 },
    })
  })
})
