import { beforeEach, describe, expect, it, vi } from 'vitest'
import { notifyOwner } from '@/lib/notify'
import { owedKeys } from '@/lib/notices'
import { getSettings } from '@/lib/settings'
import { buildBriefing } from '@/lib/briefing'
import { BRIEFING_HOUR, briefingDate, sendEveningBriefing } from './eveningBriefing'

vi.mock('@/lib/notify', () => ({ notifyOwner: vi.fn() }))
vi.mock('@/lib/settings', () => ({ getSettings: vi.fn() }))
vi.mock('@/lib/briefing', () => ({ buildBriefing: vi.fn() }))
vi.mock('@/lib/notices', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/notices')>()),
  owedKeys: vi.fn(),
}))

const mockNotifyOwner = vi.mocked(notifyOwner)
const mockOwed = vi.mocked(owedKeys)
const mockBuild = vi.mocked(buildBriefing)

// 19:05 EST on Thu 3 Dec 2026: tomorrow is Fri 4 Dec.
const NOW = new Date('2026-12-04T00:05:00Z')
const TOMORROW = '2026-12-04'
const ADDRESS = '12 Hidden Lane, Springfield'
const NOTE = 'Allergic to acetone.'

const built = (over: Record<string, unknown> = {}) => ({
  date: TOMORROW,
  body: `Kara at 10.\n\nYour notes on Kara:\n${NOTE}`,
  generatedAt: NOW,
  source: 'ai' as const,
  narration: 'Kara at 10.',
  notes: [{ clientName: 'Kara', notes: [NOTE] }],
  visit: { clientName: 'Kara', startMinute: 600, serviceName: 'Gel manicure' },
  noteCount: 1,
  ...over,
})

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(getSettings).mockResolvedValue({ timezone: 'America/New_York', address: ADDRESS } as never)
  mockOwed.mockImplementation(async (keys: string[]) => new Set(keys))
  mockBuild.mockResolvedValue(built())
  mockNotifyOwner.mockResolvedValue({ status: 'sent', channels: ['push'] })
})

describe('briefingDate: tomorrow in studio time', () => {
  it.each([
    // 19:05 and 23:59 studio time, winter and summer: the UTC date has moved on, the studio date has not.
    ['2026-12-04T00:05:00Z', '2026-12-04'],
    ['2026-12-04T04:59:00Z', '2026-12-04'],
    ['2026-07-02T23:05:00Z', '2026-07-03'],
    ['2026-07-03T03:59:00Z', '2026-07-03'],
    // The evening before the spring-forward and fall-back nights.
    ['2026-03-08T00:05:00Z', '2026-03-08'],
    ['2026-10-31T23:05:00Z', '2026-11-01'],
  ])('at %s it is %s', (utc, date) => {
    expect(briefingDate(new Date(utc), 'America/New_York')).toBe(date)
  })

  it('the hour is 19:00 (ADR 0054)', () => {
    expect(BRIEFING_HOUR).toBe(19)
  })
})

describe('sendEveningBriefing (the `eveningBriefing` job)', () => {
  it('builds tomorrow\'s briefing and pushes Yoyo once under briefing:<tomorrow>, with the ux §6.2 facts', async () => {
    expect(await sendEveningBriefing(NOW)).toEqual({ sent: 1, skipped: 0, failed: 0 })

    expect(mockBuild).toHaveBeenCalledWith(TOMORROW, NOW)
    expect(mockOwed).toHaveBeenCalledWith([`briefing:${TOMORROW}`])
    expect(mockNotifyOwner).toHaveBeenCalledTimes(1)
    expect(mockNotifyOwner).toHaveBeenCalledWith('owner_briefing', {
      key: `briefing:${TOMORROW}`,
      data: { date: TOMORROW, visit: { clientName: 'Kara', startMinute: 600, serviceName: 'Gel manicure' }, notes: 1 },
    })
  })

  it('never hands the notes, the narration or the address to the push', async () => {
    await sendEveningBriefing(NOW)
    const sent = JSON.stringify(mockNotifyOwner.mock.calls)
    expect(sent).not.toContain(NOTE)
    expect(sent).not.toContain('Kara at 10.')
    expect(sent).not.toContain(ADDRESS)
  })

  it('nobody booked tomorrow: still one push, with no visit', async () => {
    mockBuild.mockResolvedValue(built({ visit: null, noteCount: 0, notes: [], narration: 'No one is booked.', body: 'No one is booked.' }))
    await sendEveningBriefing(NOW)
    expect(mockNotifyOwner).toHaveBeenCalledWith('owner_briefing', {
      key: `briefing:${TOMORROW}`,
      data: { date: TOMORROW, visit: null, notes: 0 },
    })
  })

  it('already sent tonight: skipped, with no build (no model call) and no notify', async () => {
    mockOwed.mockResolvedValue(new Set())
    expect(await sendEveningBriefing(NOW)).toEqual({ sent: 0, skipped: 1, failed: 0 })
    expect(mockBuild).not.toHaveBeenCalled()
    expect(mockNotifyOwner).not.toHaveBeenCalled()
  })

  it('a concurrent tick that loses the claim counts skipped', async () => {
    mockNotifyOwner.mockResolvedValue({ status: 'skipped', reason: 'duplicate' })
    expect(await sendEveningBriefing(NOW)).toEqual({ sent: 0, skipped: 1, failed: 0 })
  })

  it('a failed send counts failed (the next tick retries it while owed)', async () => {
    mockNotifyOwner.mockResolvedValue({ status: 'failed', channels: ['push'], delivered: [], error: 'apns down' })
    expect(await sendEveningBriefing(NOW)).toEqual({ sent: 0, skipped: 0, failed: 1 })
  })

  it('a build or notify that throws counts failed and logs only the date', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockBuild.mockRejectedValue(new Error('db down'))
    expect(await sendEveningBriefing(NOW)).toEqual({ sent: 0, skipped: 0, failed: 1 })
    expect(mockNotifyOwner).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledWith('cron: briefing failed', TOMORROW, expect.any(Error))
    log.mockRestore()
  })
})
