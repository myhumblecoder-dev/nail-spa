import { prisma } from '@/lib/db'

// Fixed windows counted in Postgres (ADR 0038, architecture §8.1): no Redis
// for a handful of counters, and an in-memory count would be per serverless
// instance. Fixed windows allow a burst at the edge; at this scale that is fine.

const HOUR = 60 * 60 * 1000

/** `signin:ip:<ip>`, 30 an hour: every native sign-in attempt, good token or not. */
export const SIGNIN_LIMIT = { limit: 30, windowMs: HOUR, key: (ip: string) => `signin:ip:${ip}` }

export function windowStart(now: Date, windowMs: number): Date {
  return new Date(Math.floor(now.getTime() / windowMs) * windowMs)
}

/**
 * Counts one hit on `key` in the window holding `now`, then says whether it
 * is within `limit`. The hit is counted even when refused, so hammering past
 * the limit keeps the window full. One upsert, which Prisma runs as a single
 * INSERT … ON CONFLICT, so concurrent hits never lose a count.
 */
export async function hit(key: string, limit: number, windowMs: number, now: Date) {
  const start = windowStart(now, windowMs)
  const { count } = await prisma.rateLimit.upsert({
    where: { key_windowStart: { key, windowStart: start } },
    create: { key, windowStart: start, count: 1 },
    update: { count: { increment: 1 } },
    select: { count: true },
  })
  return { allowed: count <= limit, count, resetAt: new Date(start.getTime() + windowMs) }
}

/**
 * The caller's IP: `x-forwarded-for`'s first hop, which Vercel sets. Without
 * it (local curl) every request shares the "unknown" bucket.
 */
export function clientIp(request: Request): string {
  const first = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  return first || 'unknown'
}
