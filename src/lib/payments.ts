// Yoyo's payments log (S9.4): completed visits in a date range, whether each
// was paid, and the totals. Owner-only: it names clients.
//
// Amounts are the booking's snapshot price (ADR 0046), so a later menu edit
// never changes what a past visit earned. Payment is in person (ADR 0008):
// "paid" is only Yoyo's own mark (paidAt), set on the owner booking routes.

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { addDays, isStudioDate } from '@/lib/studioTime'

/** Up to 366 days per request, counting both ends (a leap year): enough for a tax year, bounded for the query. */
const MAX_DAYS = 366

export const PAYMENT_SELECT = {
  id: true,
  date: true,
  startMinute: true,
  serviceName: true,
  priceCents: true,
  paidAt: true,
  client: { select: { id: true, name: true } },
} satisfies Prisma.BookingSelect

type PaymentBooking = Prisma.BookingGetPayload<{ select: typeof PAYMENT_SELECT }>

export type PaymentDto = {
  id: string
  date: string
  startMinute: number
  clientId: string
  /** Null for a deleted account's tombstone. */
  clientName: string | null
  serviceName: string
  priceCents: number
  paid: boolean
  paidAt: string | null
}

export type PaymentTotals = {
  count: number
  totalCents: number
  paidCount: number
  paidCents: number
  unpaidCount: number
  unpaidCents: number
}

export type PaymentsLog = { from: string; to: string; payments: PaymentDto[]; totals: PaymentTotals }

/** Both dates real "YYYY-MM-DD" strings, `from` ≤ `to`, at most 366 days inclusive; else null. */
export function paymentRange(from: string | null, to: string | null): { from: string; to: string } | null {
  if (!from || !to || !isStudioDate(from) || !isStudioDate(to)) return null
  if (from > to || to > addDays(from, MAX_DAYS - 1)) return null
  return { from, to }
}

function paymentDto(b: PaymentBooking): PaymentDto {
  return {
    id: b.id,
    date: b.date,
    startMinute: b.startMinute,
    clientId: b.client.id,
    clientName: b.client.name,
    serviceName: b.serviceName,
    priceCents: b.priceCents,
    paid: b.paidAt !== null,
    paidAt: b.paidAt?.toISOString() ?? null,
  }
}

function totals(payments: PaymentDto[]): PaymentTotals {
  const paid = payments.filter((p) => p.paid)
  const unpaid = payments.filter((p) => !p.paid)
  const sum = (ps: PaymentDto[]) => ps.reduce((n, p) => n + p.priceCents, 0)
  return {
    count: payments.length,
    totalCents: sum(payments),
    paidCount: paid.length,
    paidCents: sum(paid),
    unpaidCount: unpaid.length,
    unpaidCents: sum(unpaid),
  }
}

/** Completed visits from `from` to `to` inclusive, in day and time order. The demo account's are left out (ADR 0023). */
export async function paymentsLog(range: { from: string; to: string }): Promise<PaymentsLog> {
  const rows = await prisma.booking.findMany({
    where: { status: 'COMPLETED', date: { gte: range.from, lte: range.to }, client: { isDemo: false } },
    orderBy: [{ date: 'asc' }, { startMinute: 'asc' }],
    select: PAYMENT_SELECT,
  })
  const payments = rows.map(paymentDto)
  return { ...range, payments, totals: totals(payments) }
}
