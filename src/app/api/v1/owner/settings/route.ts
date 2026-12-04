import { requireOwner } from '@/lib/authz'
import { getSettings, ownerSettingsDto, updateSettings } from '@/lib/settings'

// Owner-only: the only response with the phrase, and with the address at any time (ADR 0003, 0110).
const NO_STORE = { 'cache-control': 'private, no-store' }

/** `{settings: OwnerSettingsDto}`. */
export async function GET(request: Request) {
  const user = await requireOwner(request)
  if (user instanceof Response) return user

  return Response.json({ settings: ownerSettingsDto(await getSettings()) }, { headers: NO_STORE })
}

/**
 * Send only the fields being changed, and only editable ones: read-only
 * fields from the GET (`termsVersion`, `updatedAt`) and unknown keys are
 * refused, and `timezone` is accepted only unchanged. Blank `studioTerms` are
 * refused. → `200 {settings}`, or
 * `400 {error: "invalid_settings", message}` with nothing written. New
 * studioTerms bump termsVersion in the same write (ADR 0034), which sends
 * every member, Yoyo too, back to `needs_terms`. Existing bookings are never
 * moved or cancelled by a change of hours, step or window (ADR 0085).
 */
export async function PATCH(request: Request) {
  const user = await requireOwner(request)
  if (user instanceof Response) return user

  const result = await updateSettings(await request.json().catch(() => null))
  if (!result.ok) {
    return Response.json({ error: 'invalid_settings', message: result.message }, { status: 400, headers: NO_STORE })
  }
  return Response.json({ settings: ownerSettingsDto(result.settings) }, { headers: NO_STORE })
}
