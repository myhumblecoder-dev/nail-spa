import { after } from 'next/server'
import { prisma } from '@/lib/db'
import { requireSignedIn } from '@/lib/authz'
import { clearSessionCookie } from '@/lib/apiAuth'
import { now } from '@/lib/clock'
import { getSettings } from '@/lib/settings'
import { deleteAccount, revokeAppleTokens } from '@/lib/deletion'
import { renameAccount } from '@/lib/account'
import { ME_SELECT, meDto } from '@/lib/dto'
import { personName } from '@/lib/personName'

const NO_STORE = { 'cache-control': 'private, no-store' }

function fail(status: number, error: string, message?: string) {
  return Response.json(message ? { error, message } : { error }, { status, headers: NO_STORE })
}

/**
 * Who I am and which screen to show: `meDto`. Any stage, so a newcomer, a
 * requester and a removed member all get their stage (ADR 0032); a removed
 * member gets `removed` here, not 403 (ADR 0074).
 */
export async function GET(request: Request) {
  const caller = await requireSignedIn(request, { allowRemoved: true })
  if (caller instanceof Response) return caller

  // Re-read through the DTO's select rather than reuse the session's full row.
  const [user, settings] = await Promise.all([
    prisma.user.findUnique({ where: { id: caller.id }, select: ME_SELECT }),
    getSettings(),
  ])
  if (!user) return Response.json({ error: 'signed_out' }, { status: 401 })

  return Response.json(meDto(user, settings), { headers: { 'cache-control': 'private, no-store' } })
}

/**
 * `{name}`: changes my name (1–60 characters, nothing a message could be
 * turned into a link or a different message with: src/lib/personName.ts).
 * Only the name is ever written. Answers `meDto`. Any stage but removed: the
 * terms screen calls it when `me.name` is null, before accepting (ADR 0110).
 */
export async function PATCH(request: Request) {
  const caller = await requireSignedIn(request)
  if (caller instanceof Response) return caller

  const body = await request.json().catch(() => null)
  const name = personName(body?.name, { min: 1 })
  if (!name) return fail(400, 'bad_name', 'Enter your name in letters, up to 60 characters.')

  const [user, settings] = await Promise.all([renameAccount(caller.id, name), getSettings()])
  // Deleted while this request was in flight: nothing was written.
  if (!user) return fail(401, 'signed_out')
  return Response.json(meDto(user, settings), { headers: NO_STORE })
}

// Apple's authorization codes are a few hundred characters; anything longer
// is not one, and is dropped rather than sent on.
const APPLE_CODE_MAX = 2048

/**
 * `{confirm: "DELETE", appleAuthorizationCode?}`: deletes my account (ADR
 * 0040; src/lib/deletion.ts). The app sends a fresh Sign in with Apple code so
 * the server can revoke Apple's tokens (ADR 0041); without one, or if Apple
 * refuses, the account is deleted all the same. A removed member may delete
 * too (ADR 0074). The owner can't (`400 owner_cannot_delete`).
 *
 * `200 {ok: true}` only once the tombstone is committed: the app clears its
 * token on that answer. Every session is gone, so the website's cookie is
 * cleared as well. The Apple revoke (two calls to Apple) runs in after(),
 * once the answer is sent, and revokes only if the code is this account's
 * Apple ID (#175); its outcome is in the Notice ledger (ADR 0105).
 */
export async function DELETE(request: Request) {
  const caller = await requireSignedIn(request, { allowRemoved: true })
  if (caller instanceof Response) return caller

  const body = await request.json().catch(() => null)
  if (body?.confirm !== 'DELETE') {
    return fail(400, 'confirm_required', 'Confirm that you want to delete your account.')
  }
  const code = body.appleAuthorizationCode
  const appleAuthorizationCode = typeof code === 'string' && code.length > 0 && code.length <= APPLE_CODE_MAX ? code : null

  const at = now()
  const result = await deleteAccount(caller.id, at)
  if (!result.ok) {
    // A double tap: the other request deleted the account while this one waited.
    if (result.error === 'not_found') return fail(401, 'signed_out')
    return fail(result.status, result.error, result.message)
  }
  const { appleSub } = result
  // The same test deleteAccount uses for appleRevokeDue, so the two never disagree.
  if (appleSub !== null) after(() => revokeAppleTokens(caller.id, at, appleAuthorizationCode, appleSub))

  // authenticate() decides by the Authorization header alone when present, so
  // without one this request came in on the website's cookie.
  const headers = request.headers.has('authorization') ? NO_STORE : { ...NO_STORE, 'set-cookie': clearSessionCookie() }
  return Response.json({ ok: true }, { headers })
}
