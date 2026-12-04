import { requireMember } from '@/lib/authz'
import { prisma } from '@/lib/db'
import { now } from '@/lib/clock'
import { getSettings } from '@/lib/settings'
import { canShowAddress, hasAddress } from '@/lib/addressWindow'
import { addressDto } from '@/lib/dto'
import { studioDateAndMinute } from '@/lib/studioTime'

// The address and its note, on their own, never cached anywhere: the app holds
// them in memory only, so each "Show address" asks again (ADR 0110).
const NO_STORE = { 'cache-control': 'private, no-store' }

// One answer for every refusal, so the response never tells a caller whether
// the id exists, is someone else's, is outside the window, or the studio has
// no address on file (ADRs 0036, 0037).
function notFound() {
  return Response.json({ error: 'not_found' }, { status: 404, headers: NO_STORE })
}

/**
 * `GET /api/v1/bookings/[id]/address` → `200 {address, addressNote}` for the
 * caller's own visit while its address window is open (17:00 studio time the
 * day before until the visit day ends; BOOKED, or COMPLETED on the day), else
 * `404 {error: "not_found"}`. The demo account gets a fixed placeholder for
 * any upcoming booked visit, at any time (owner ruling, ADR 0110).
 * Nothing here logs: the address must not reach a log line.
 */
export async function GET(request: Request, ctx: RouteContext<'/api/v1/bookings/[id]/address'>) {
  const user = await requireMember(request)
  if (user instanceof Response) return user

  const { id } = await ctx.params
  const booking = await prisma.booking.findFirst({
    where: { id, clientId: user.id },
    select: { date: true, status: true },
  })
  if (!booking) return notFound()

  const settings = await getSettings()
  const { date, minute } = studioDateAndMinute(now(), settings.timezone)
  const who = { isDemo: user.isDemo, addressSet: hasAddress(settings) }
  if (!canShowAddress(booking, { today: date, minute }, who)) return notFound()

  // The demo account gets the placeholder from the builder, never Settings' address.
  return Response.json(addressDto(settings, who), { headers: NO_STORE })
}
