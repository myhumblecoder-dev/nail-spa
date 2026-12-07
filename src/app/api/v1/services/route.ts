import { requireMember } from '@/lib/authz'
import { activeServices } from '@/lib/calendar'
import { serviceDto } from '@/lib/dto'

/** The active menu, in Yoyo's order: `{services: ServiceDto[]}`. */
export async function GET(request: Request) {
  const user = await requireMember(request)
  if (user instanceof Response) return user

  const services = await activeServices()
  return Response.json({ services: services.map(serviceDto) }, { headers: { 'cache-control': 'private, no-store' } })
}
