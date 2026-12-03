import { requireOwner } from '@/lib/authz'
import { ceilingUsd, monthUsage } from '@/lib/ai'
import { now } from '@/lib/clock'

/**
 * This studio month's AI spend → `{monthToDateUsd, ceilingUsd, calls}`
 * (ADR 0052: from 00:00 on the 1st, studio time). Over the ceiling every AI
 * use falls back to its template, so this is for Yoyo's peace of mind only.
 */
export async function GET(request: Request) {
  const user = await requireOwner(request)
  if (user instanceof Response) return user

  const { usd, calls } = await monthUsage(now())
  return Response.json(
    // A hundredth of a cent: real spend is cents a month, and float noise is not news.
    { monthToDateUsd: Math.round(usd * 10_000) / 10_000, ceilingUsd: ceilingUsd(), calls },
    { headers: { 'cache-control': 'private, no-store' } },
  )
}
