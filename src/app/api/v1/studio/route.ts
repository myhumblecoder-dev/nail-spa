import { requireMember } from '@/lib/authz'
import { getSettings } from '@/lib/settings'
import { studioDto } from '@/lib/dto'

/** The studio facts a member needs to book: `studioDto`. Never the address or the phrase (ADR 0110). */
export async function GET(request: Request) {
  const user = await requireMember(request)
  if (user instanceof Response) return user

  return Response.json(studioDto(await getSettings()), { headers: { 'cache-control': 'private, no-store' } })
}
