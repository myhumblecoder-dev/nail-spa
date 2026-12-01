import { z } from 'zod'
import { requireOwner } from '@/lib/authz'
import { closeDay, reopenDay } from '@/lib/ownerCalendar'
import { isStudioDate } from '@/lib/studioTime'

const Close = z.object({ note: z.string().trim().max(200).optional() })

const invalidDate = () =>
  Response.json({ error: 'invalid_date', message: 'Dates must be real dates written YYYY-MM-DD.' }, { status: 400 })

/**
 * Close a day, `{note?}` (or no body) → `200 {date, closed: true, closedNote?}`.
 * A range is several PUTs. `409 day_has_booking` while a client's visit holds
 * the day: cancel it first, which tells them.
 */
export async function PUT(request: Request, ctx: RouteContext<'/api/v1/owner/closed-days/[date]'>) {
  const user = await requireOwner(request)
  if (user instanceof Response) return user

  const { date } = await ctx.params
  if (!isStudioDate(date)) return invalidDate()

  const text = await request.text().catch(() => '')
  let body: unknown = {}
  try {
    body = text.trim() === '' ? {} : JSON.parse(text)
  } catch {
    body = null
  }
  const parsed = Close.safeParse(body)
  if (!parsed.success) {
    return Response.json({ error: 'invalid_body', message: 'A note can be up to 200 characters.' }, { status: 400 })
  }

  const result = await closeDay(date, parsed.data.note || null)
  if (!result.ok) return Response.json({ error: result.error, message: result.message }, { status: result.status })
  return Response.json(result.day)
}

/** Reopen a day → `200 {date, closed: false}`, whether or not it was closed. */
export async function DELETE(request: Request, ctx: RouteContext<'/api/v1/owner/closed-days/[date]'>) {
  const user = await requireOwner(request)
  if (user instanceof Response) return user

  const { date } = await ctx.params
  if (!isStudioDate(date)) return invalidDate()
  return Response.json(await reopenDay(date))
}
