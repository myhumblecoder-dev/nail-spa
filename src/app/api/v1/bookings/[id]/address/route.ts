import { requireMember } from '@/lib/authz'
import { prisma } from '@/lib/db'
import { now } from '@/lib/clock'
import { getSettings } from '@/lib/settings'
import { addressWindowOpen, DEMO_ADDRESS, hasAddress } from '@/lib/addressWindow'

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
 * `404 {error: "not_found"}`. The demo account gets a fixed placeholder.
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
  if (!hasAddress(settings) || !addressWindowOpen(booking, now(), settings.timezone)) return notFound()

  // Checked after the window, so the demo account sees exactly what a client
  // would, at the same times, with words that are not Yoyo's home.
  if (user.isDemo) return Response.json({ ...DEMO_ADDRESS }, { headers: NO_STORE })
  return Response.json({ address: settings.address, addressNote: settings.addressNote }, { headers: NO_STORE })
}
