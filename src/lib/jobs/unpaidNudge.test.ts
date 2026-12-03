import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '@/lib/db'
import { notifyOwner } from '@/lib/notify'
import { owedKeys } from '@/lib/notices'
import { getSettings } from '@/lib/settings'
import { sendUnpaidNudge, unpaidToday } from './unpaidNudge'

vi.mock('@/lib/db', () => ({ prisma: { booking: { findMany: vi.fn() } } }))
vi.mock('@/lib/notify', () => ({ notifyOwner: vi.fn() }))
vi.mock('@/lib/settings', () => ({ getSettings: vi.fn() }))
vi.mock('@/lib/notices', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/notices')>()),
  owedKeys: vi.fn(),
}))

const mockPrisma = vi.mocked(prisma, true)
const mockNotifyOwner = vi.mocked(notifyOwner)
const mockOwed = vi.mocked(owedKeys)

// 18:05 EST on Thu 3 Dec 2026.
const NOW = new Date('2026-12-03T23:05:00Z')
const TODAY = '2026-12-03'
const AT = { today: TODAY, minute: 18 * 60 + 5 }

type Row = {
  id: string
  clientId: string
  date: string
  startMinute: number
  durationMinutes: number
  status: 'BOOKED' | 'COMPLETED'
  paidAt: Date | null
  client: { name: string | null }
}

const visit = (over: Partial<Row> = {}): Row => ({
  id: 'bk_kara',
  clientId: 'persona_l1',
  date: TODAY,
  startMinute: 600,
  durationMinutes: 60,
  status: 'COMPLETED',
  paidAt: null,
  client: { name: 'Kara Lee' },
  ...over,
})

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(getSettings).mockResolvedValue({ timezone: 'America/New_York' } as never)
  mockPrisma.booking.findMany.mockResolvedValue([visit()] as never)
  mockOwed.mockImplementation(async (keys: string[]) => new Set(keys))
  mockNotifyOwner.mockResolvedValue({ status: 'sent', channels: ['push'] })
})

describe('unpaidToday: what the 18:00 nudge asks about', () => {
  it('a COMPLETED visit today with no payment', () => {
    expect(unpaidToday([visit()], AT)).toEqual([visit()])
  })

  it('a visit still BOOKED once it has ended (Yoyo never marked it)', () => {
    expect(unpaidToday([visit({ status: 'BOOKED' })], AT)).toHaveLength(1)
  })

  it('not a BOOKED visit that has not ended yet', () => {
    expect(unpaidToday([visit({ status: 'BOOKED', startMinute: 18 * 60, durationMinutes: 60 })], AT)).toEqual([])
  })

  it('not a paid visit, and not one from another day (Today lists those)', () => {
    expect(unpaidToday([visit({ paidAt: new Date() }), visit({ date: '2026-12-02' })], AT)).toEqual([])
  })
})

describe('sendUnpaidNudge (the `unpaidNudge` job)', () => {
  it('pushes Yoyo once for the day under unpaid:<date>, naming the client and the count', async () => {
    const result = await sendUnpaidNudge(NOW)

    expect(mockNotifyOwner).toHaveBeenCalledTimes(1)
    expect(mockNotifyOwner).toHaveBeenCalledWith('owner_unpaid_nudge', {
      key: `unpaid:${TODAY}`,
      data: { clientId: 'persona_l1', clientName: 'Kara Lee', count: 1 },
    })
    expect(result).toEqual({ sent: 1, skipped: 0, failed: 0 })
  })

  it("asks only for today's unpaid BOOKED or COMPLETED visits of real clients", async () => {
    await sendUnpaidNudge(NOW)
    expect(mockPrisma.booking.findMany.mock.calls[0][0]!.where).toEqual({
      date: TODAY,
      paidAt: null,
      status: { in: ['BOOKED', 'COMPLETED'] },
      client: { isDemo: false },
    })
  })

  it('studio date across fall-back: 18:05 EST on Sun 1 Nov 2026 is that day', async () => {
    mockPrisma.booking.findMany.mockResolvedValue([visit({ date: '2026-11-01' })] as never)
    await sendUnpaidNudge(new Date('2026-11-01T23:05:00Z'))
    expect(mockPrisma.booking.findMany.mock.calls[0][0]!.where).toMatchObject({ date: '2026-11-01' })
    expect(mockOwed).toHaveBeenCalledWith(['unpaid:2026-11-01'])
  })

  it('studio date across spring-forward: 18:05 EDT on Sun 8 Mar 2026 is that day', async () => {
    await sendUnpaidNudge(new Date('2026-03-08T22:05:00Z'))
    expect(mockPrisma.booking.findMany.mock.calls[0][0]!.where).toMatchObject({ date: '2026-03-08' })
  })

  it('nothing unpaid: no push, nothing counted, and the key stays free for a later tick', async () => {
    mockPrisma.booking.findMany.mockResolvedValue([visit({ paidAt: new Date() })] as never)

    expect(await sendUnpaidNudge(NOW)).toEqual({ sent: 0, skipped: 0, failed: 0 })
    expect(mockNotifyOwner).not.toHaveBeenCalled()
    expect(mockOwed).not.toHaveBeenCalled()
  })

  it('already nudged today: skipped without a notify call (second tick)', async () => {
    mockOwed.mockResolvedValue(new Set())

    expect(await sendUnpaidNudge(NOW)).toEqual({ sent: 0, skipped: 1, failed: 0 })
    expect(mockNotifyOwner).not.toHaveBeenCalled()
  })

  it('names the first visit of the day and counts them all', async () => {
    mockPrisma.booking.findMany.mockResolvedValue([
      visit({ id: 'b2', clientId: 'c2', startMinute: 720, client: { name: 'Mia Chen' } }),
      visit({ id: 'b1', clientId: 'c1', startMinute: 540, client: { name: 'Kara Lee' } }),
    ] as never)

    await sendUnpaidNudge(NOW)

    expect(mockNotifyOwner).toHaveBeenCalledWith('owner_unpaid_nudge', expect.objectContaining({
      data: { clientId: 'c1', clientName: 'Kara Lee', count: 2 },
    }))
  })

  it.each([
    ['a link', 'Kara evil.example'],
    ['a number', 'Call 5551234'],
    ['a newline', 'Kara\nPay here'],
    ['no name at all', null],
  ])('a client name with %s is not quoted to Yoyo', async (_label, name) => {
    mockPrisma.booking.findMany.mockResolvedValue([visit({ client: { name } })] as never)

    await sendUnpaidNudge(NOW)

    expect(mockNotifyOwner).toHaveBeenCalledWith('owner_unpaid_nudge', expect.objectContaining({
      data: expect.objectContaining({ clientName: 'A client' }),
    }))
  })

  it('a notify that throws is counted failed', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockNotifyOwner.mockRejectedValue(new Error('db down'))

    expect(await sendUnpaidNudge(NOW)).toEqual({ sent: 0, skipped: 0, failed: 1 })
    error.mockRestore()
  })
})
