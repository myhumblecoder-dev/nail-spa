import { requireSignedIn } from '@/lib/authz'
import { getSettings } from '@/lib/settings'
import { termsDto } from '@/lib/dto'

/**
 * The terms to accept: `termsDto`. Any signed-in stage, so the terms step can
 * show them and a member can re-read them. Not cached: a stale copy would
 * offer a version that `/terms/accept` then refuses (ADR 0034).
 */
export async function GET(request: Request) {
  const user = await requireSignedIn(request)
  if (user instanceof Response) return user

  return Response.json(termsDto(await getSettings()), { headers: { 'cache-control': 'private, no-store' } })
}
