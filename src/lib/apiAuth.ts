import { createHash, randomBytes } from 'node:crypto'
import { prisma } from '@/lib/db'
import { now } from '@/lib/clock'

// Native and web clients share one Session table rather than carrying a
// second credential format. One revocation path, one expiry rule, and a
// signed-out phone is a deleted row — same as a signed-out browser.
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000

// 64 hex chars (256 bits). Session tokens are bearer credentials with no
// second factor, so they get 256 bits of entropy.
const TOKEN_BYTES = 32

// Only the hash is stored, so a leaked database read cannot be replayed as a
// sign-in. sha256 without a salt is enough: the token is 256 random bits, not
// a password, so there is nothing to brute-force.
export function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

function bearerToken(request: Request) {
  const header = request.headers.get('authorization')
  if (!header?.startsWith('Bearer ')) return null
  return header.slice('Bearer '.length).trim() || null
}

export async function createBearerSession(userId: string) {
  const sessionToken = randomBytes(TOKEN_BYTES).toString('hex')
  const expires = new Date(now().getTime() + SESSION_TTL_MS)

  await prisma.session.create({ data: { tokenHash: hashToken(sessionToken), userId, expires } })

  return { sessionToken, expires }
}

/**
 * Resolves the user behind an `Authorization: Bearer <token>` header.
 *
 * Returns null rather than throwing so route handlers decide their own 401
 * shape — the bearer equivalent of the `auth()` call that opens every server
 * action.
 */
export async function authenticateBearer(request: Request) {
  const sessionToken = bearerToken(request)
  if (!sessionToken) return null

  const session = await prisma.session.findUnique({
    where: { tokenHash: hashToken(sessionToken) },
    include: { user: true },
  })

  // Expiry is enforced here, not by a cleanup job: a stale row must not
  // authenticate anyone even if it is still in the table. "Now" is the clock's,
  // so moving the dev clock past a session's expiry signs it out (ADR 0044).
  if (!session || session.expires <= now()) return null

  return session.user
}

export async function revokeBearerSession(request: Request) {
  const sessionToken = bearerToken(request)
  if (!sessionToken) return 0

  const { count } = await prisma.session.deleteMany({
    where: { tokenHash: hashToken(sessionToken) },
  })
  return count
}
