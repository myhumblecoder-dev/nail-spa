import { requireOwner } from '@/lib/authz'
import { createService, listMenu } from '@/lib/menu'

// Owner-only menu data: no cache may keep any answer, success or refusal.
const NO_STORE = { 'cache-control': 'private, no-store' }

/** The whole menu, inactive items too: `{services: OwnerServiceDto[]}`. */
export async function GET(request: Request) {
  const user = await requireOwner(request)
  if (user instanceof Response) return user

  return Response.json({ services: await listMenu() }, { headers: NO_STORE })
}

/**
 * `{name, priceCents, durationMinutes, active?, sortOrder?}` → `201 {service}`,
 * or `400 {error: "invalid_service", message}`.
 */
export async function POST(request: Request) {
  const user = await requireOwner(request)
  if (user instanceof Response) return user

  const result = await createService(await request.json().catch(() => null))
  if (!result.ok) {
    return Response.json({ error: result.error, message: result.message }, { status: result.status, headers: NO_STORE })
  }
  return Response.json({ service: result.service }, { status: 201, headers: NO_STORE })
}
