import { isIP } from 'node:net'
import { prisma } from '@/lib/db'

// Fixed windows counted in Postgres (ADR 0038, architecture §8.1): no Redis
// for a handful of counters, and an in-memory count would be per serverless
// instance. Fixed windows allow a burst at the edge; at this scale that is fine.

const HOUR = 60 * 60 * 1000

/** `signin:ip:<ip>`, 30 an hour: every native sign-in attempt, good token or not. */
export const SIGNIN_LIMIT = { limit: 30, windowMs: HOUR, key: (ip: string) => `signin:ip:${ip}` }

/**
 * `join-request:ip:<ip>`, 20 a day. Never refused out loud (ADR 0037): an
 * attempt over the limit still gets the same 202 and is stored FILTERED.
 * 20, not 5, so a shared home or office IP does not filter honest requesters
 * for good (one request per account); guessing still costs a verified phone
 * per attempt (ADR 0087).
 */
export const JOIN_REQUEST_LIMIT = { limit: 20, windowMs: 24 * HOUR, key: (ip: string) => `join-request:ip:${ip}` }

/**
 * `invite-preview:ip:<ip>`, 30 an hour. A code is 128 random bits, so this
 * is not what keeps codes secret; it keeps the invite page from being a free
 * oracle or a cheap way to load the database.
 */
export const INVITE_PREVIEW_LIMIT = { limit: 30, windowMs: HOUR, key: (ip: string) => `invite-preview:ip:${ip}` }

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

const MAX_IP_LENGTH = 64

/**
 * The caller's IP: `x-forwarded-for`'s first hop, which Vercel sets. Anything
 * that is not a plain IPv4/IPv6 address (or is absurdly long) counts as
 * "unknown", as does a missing header (local curl): the value becomes part of
 * a key, so a sender must not be able to mint a fresh bucket per request.
 */
export function clientIp(request: Request): string {
  const first = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? ''
  return first.length <= MAX_IP_LENGTH && isIP(first) !== 0 ? first : 'unknown'
}
