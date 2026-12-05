import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '@/lib/db'
import { notify } from '@/lib/notify'
import { owedKeys } from '@/lib/notices'
import { getSettings } from '@/lib/settings'
import { reminderDate, sendReminders } from './reminders'

vi.mock('@/lib/db', () => ({ prisma: { booking: { findMany: vi.fn() } } }))
vi.mock('@/lib/notify', () => ({ notify: vi.fn() }))
vi.mock('@/lib/settings', () => ({ getSettings: vi.fn() }))
// Only the ledger read is replaced: keys and tallies are the real ones.
vi.mock('@/lib/notices', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/notices')>()),
  owedKeys: vi.fn(),
}))

const mockPrisma = vi.mocked(prisma, true)
const mockNotify = vi.mocked(notify)
const mockOwed = vi.mocked(owedKeys)

const ADDRESS = '123 Example Lane, Springfield'
const settings = {
  timezone: 'America/New_York',
  studioName: "Yoyo's",
  ownerName: 'Yoyo',
  address: ADDRESS,
  addressNote: 'Side door, ring the bell.',
}

// 17:05 EST on Wed 2 Dec 2026: the evening before Kara's Thursday visit.
const NOW = new Date('2026-12-02T22:05:00Z')
const TOMORROW = '2026-12-03'

const kara = { id: 'bk_kara', clientId: 'persona_l1', date: TOMORROW, startMinute: 600, serviceName: 'Gel manicure' }

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(getSettings).mockResolvedValue(settings as never)
  mockPrisma.booking.findMany.mockResolvedValue([kara] as never)
  // Every key owed unless a test says otherwise.
  mockOwed.mockImplementation(async (keys: string[]) => new Set(keys))
  mockNotify.mockResolvedValue({ status: 'sent', channels: ['record', 'push'] })
})

describe('reminderDate: tomorrow, in studio time (ADR 0043)', () => {
  it.each([
    ['17:05 EST', '2026-12-02T22:05:00Z', '2026-12-03'],
    // 23:30 in New York is already the next day in UTC; still the studio's 1 Dec.
    ['23:30 EST, past UTC midnight', '2026-12-02T04:30:00Z', '2026-12-02'],
    // Spring forward is Sun 8 Mar 2026: the evening before, and the evening of.
    ['17:05 EST the evening before spring-forward', '2026-03-07T22:05:00Z', '2026-03-08'],
    ['17:05 EDT on spring-forward day', '2026-03-08T21:05:00Z', '2026-03-09'],
    // Fall back is Sun 1 Nov 2026.
    ['17:05 EDT the evening before fall-back', '2026-10-31T21:05:00Z', '2026-11-01'],
    ['17:05 EST on fall-back day', '2026-11-01T22:05:00Z', '2026-11-02'],
  ])('%s → %s', (_label, utc, expected) => {
    expect(reminderDate(new Date(utc), 'America/New_York')).toBe(expected)
  })
})

describe('sendReminders (the `reminders` job, ADRs 0068 and 0071)', () => {
  it("texts and pushes Kara tomorrow's reminder under reminder:<bookingId>:<date>", async () => {
    const result = await sendReminders(NOW)

    expect(mockNotify).toHaveBeenCalledTimes(1)
    expect(mockNotify).toHaveBeenCalledWith('persona_l1', 'reminder', {
      key: `reminder:bk_kara:${TOMORROW}`,
      data: { bookingId: 'bk_kara', startMinute: 600, serviceName: 'Gel manicure' },
    })
    expect(result).toEqual({ sent: 1, skipped: 0, failed: 0 })
  })

  it("asks only for tomorrow's BOOKED visits of active, real clients", async () => {
    await sendReminders(NOW)

    const where = mockPrisma.booking.findMany.mock.calls[0][0]!.where
    // A cancelled or completed visit, a removed or deleted client and the App
    // Review account are never reminded.
    expect(where).toEqual({ date: TOMORROW, status: 'BOOKED', client: { isDemo: false, status: 'ACTIVE' } })
  })

  it('uses the studio date, not UTC: at 23:30 New York (04:30Z) tomorrow is still the next studio day', async () => {
    await sendReminders(new Date('2026-12-03T04:30:00Z'))
    expect(mockPrisma.booking.findMany.mock.calls[0][0]!.where).toMatchObject({ date: '2026-12-03' })
  })

  it('never hands the address to notify: only reminderText reads it, from settings', async () => {
    await sendReminders(NOW)
    expect(JSON.stringify(mockNotify.mock.calls)).not.toContain(ADDRESS)
    expect(JSON.stringify(mockNotify.mock.calls)).not.toContain('Side door')
  })

  it('a reminder already sent for that date is skipped without a notify call (second tick)', async () => {
    mockOwed.mockResolvedValue(new Set())

    const result = await sendReminders(NOW)

    expect(mockOwed).toHaveBeenCalledWith([`reminder:bk_kara:${TOMORROW}`])
    expect(mockNotify).not.toHaveBeenCalled()
    expect(result).toEqual({ sent: 0, skipped: 1, failed: 0 })
  })

  it('a visit moved after its reminder is reminded again under the new date’s key', async () => {
    // Reminded for 3 Dec, then moved to 7 Dec; this is the evening of 6 Dec.
    const moved = { ...kara, date: '2026-12-07' }
    mockPrisma.booking.findMany.mockResolvedValue([moved] as never)
    // The ledger has reminder:bk_kara:2026-12-03 sent; the new key is owed.
    mockOwed.mockImplementation(async (keys: string[]) => new Set(keys.filter((k) => k !== `reminder:bk_kara:${TOMORROW}`)))

    const result = await sendReminders(new Date('2026-12-06T22:05:00Z'))

    expect(mockNotify).toHaveBeenCalledWith('persona_l1', 'reminder', expect.objectContaining({ key: 'reminder:bk_kara:2026-12-07' }))
    expect(result.sent).toBe(1)
  })

  it('counts what notify did: skipped (no channel, a claim another tick won) and failed', async () => {
    mockPrisma.booking.findMany.mockResolvedValue([kara, { ...kara, id: 'bk_2' }, { ...kara, id: 'bk_3' }] as never)
    mockNotify
      .mockResolvedValueOnce({ status: 'skipped', reason: 'duplicate' })
      .mockResolvedValueOnce({ status: 'failed', channels: ['record', 'push'], delivered: ['record'], error: 'push: down' })
      .mockResolvedValueOnce({ status: 'sent', channels: ['push'] })

    expect(await sendReminders(NOW)).toEqual({ sent: 1, skipped: 1, failed: 1 })
  })

  it('one reminder throwing is counted failed and never stops the next', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockPrisma.booking.findMany.mockResolvedValue([kara, { ...kara, id: 'bk_2', clientId: 'persona_l1b' }] as never)
    mockNotify.mockRejectedValueOnce(new Error('db down')).mockResolvedValueOnce({ status: 'sent', channels: ['push'] })

    expect(await sendReminders(NOW)).toEqual({ sent: 1, skipped: 0, failed: 1 })
    expect(mockNotify).toHaveBeenCalledTimes(2)
    // The log names the booking, never the words or the address.
    expect(JSON.stringify(error.mock.calls)).not.toContain(ADDRESS)
    error.mockRestore()
  })

  it('nothing booked tomorrow: nothing sent or counted', async () => {
    mockPrisma.booking.findMany.mockResolvedValue([] as never)
    expect(await sendReminders(NOW)).toEqual({ sent: 0, skipped: 0, failed: 0 })
    expect(mockNotify).not.toHaveBeenCalled()
  })
})
