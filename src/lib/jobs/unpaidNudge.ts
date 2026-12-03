// The end-of-day unpaid nudge (ux-design §4.9 and §6.2, ADRs 0008 and 0100):
// from 18:00 studio time, one push a day to Yoyo when a visit today is still
// unpaid. A text only when she has no device to push to (notify's fallback).
// Registered in src/lib/jobs.ts with fromHour(18).

import { prisma } from '@/lib/db'
import { getSettings } from '@/lib/settings'
import { studioDateAndMinute } from '@/lib/studioTime'
import { owesPayment } from '@/lib/dto'
import { personName } from '@/lib/personName'
import { notifyOwner } from '@/lib/notify'
import { emptyTally, noticeKey, owedKeys, tally, type NoticeTally } from '@/lib/notices'

type Candidate = {
  date: string
  startMinute: number
  durationMinutes: number
  status: 'BOOKED' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW'
  paidAt: Date | null
}

/**
 * Today's visits Yoyo has not marked paid: COMPLETED, or still BOOKED once
 * their time has ended (the same rule as Today's "Needs you" and the client's
 * Pay button, `owesPayment`). Earlier days are left to Today's list, so the
 * nudge is about today only and comes once.
 */
export function unpaidToday<T extends Candidate>(rows: T[], at: { today: string; minute: number }): T[] {
  return rows.filter((b) => b.date === at.today && owesPayment(b, at))
}

/** A name a client typed, safe to quote in Yoyo's push or text; otherwise a neutral stand-in. */
const quotable = (name: string | null) => personName(name) ?? 'A client'

/**
 * The `unpaidNudge` job, keyed `unpaid:<date>`: one nudge per studio day,
 * naming the day's first unpaid visit and counting them all. Nothing unpaid
 * claims nothing, so a visit marked completed later that evening is still
 * nudged by a later tick.
 */
export async function sendUnpaidNudge(now: Date): Promise<NoticeTally> {
  const t = emptyTally()
  const { timezone } = await getSettings()
  const { date: today, minute } = studioDateAndMinute(now, timezone)

  // The App Review account's visits never reach Yoyo (notify would skip an
  // alert about it anyway; leaving it out keeps it out of the count too).
  const rows = await prisma.booking.findMany({
    where: { date: today, paidAt: null, status: { in: ['BOOKED', 'COMPLETED'] }, client: { isDemo: false } },
    select: {
      id: true,
      clientId: true,
      date: true,
      startMinute: true,
      durationMinutes: true,
      status: true,
      paidAt: true,
      client: { select: { name: true } },
    },
  })
  const unpaid = unpaidToday(rows, { today, minute }).sort((a, b) => a.startMinute - b.startMinute)
  if (unpaid.length === 0) return t

  const key = noticeKey.unpaid(today)
  if (!(await owedKeys([key])).has(key)) {
    t.skipped += 1
    return t
  }
  const first = unpaid[0]
  try {
    tally(
      t,
      await notifyOwner('owner_unpaid_nudge', {
        key,
        data: { clientId: first.clientId, clientName: quotable(first.client.name), count: unpaid.length },
      }),
    )
  } catch (error) {
    t.failed += 1
    console.error('cron: unpaid nudge failed', today, error)
  }
  return t
}
