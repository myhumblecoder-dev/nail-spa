import { z } from 'zod'
import { requireOwner } from '@/lib/authz'
import { listClients } from '@/lib/clients'

const Query = z.object({
  q: z.string().max(100).default(''),
  sort: z.enum(['name', 'last_visit']).default('name'),
})

/**
 * Yoyo's client list → `{clients, removed}`, each an OwnerClientDto (level
 * label, last and next visit, no-show state; no phone, ADR 0110). `?q=`
 * matches the name only; `?sort=name|last_visit`.
 */
export async function GET(request: Request) {
  const user = await requireOwner(request)
  if (user instanceof Response) return user

  const params = new URL(request.url).searchParams
  const parsed = Query.safeParse({ q: params.get('q') ?? undefined, sort: params.get('sort') ?? undefined })
  if (!parsed.success) {
    return Response.json({ error: 'invalid_query', message: 'Sort by name or last visit.' }, { status: 400 })
  }
  return Response.json(await listClients(parsed.data), { headers: { 'cache-control': 'private, no-store' } })
}
