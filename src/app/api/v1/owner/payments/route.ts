import { requireOwner } from '@/lib/authz'
import { paymentRange, paymentsLog } from '@/lib/payments'

const NO_STORE = { 'cache-control': 'private, no-store' }

/**
 * `?from=YYYY-MM-DD&to=YYYY-MM-DD` (inclusive, at most 366 days) →
 * `{from, to, payments: PaymentDto[], totals}`: completed visits with
 * `paidAt`. `400 invalid_range` otherwise.
 */
export async function GET(request: Request) {
  const user = await requireOwner(request)
  if (user instanceof Response) return user

  const query = new URL(request.url).searchParams
  const range = paymentRange(query.get('from'), query.get('to'))
  if (!range) {
    return Response.json(
      { error: 'invalid_range', message: 'Pick a start and end date, up to a year apart.' },
      { status: 400, headers: NO_STORE },
    )
  }
  return Response.json(await paymentsLog(range), { headers: NO_STORE })
}
