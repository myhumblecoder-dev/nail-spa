import { z } from 'zod'
import { requireSignedIn } from '@/lib/authz'
import { APNS_ENVS, DEVICE_TOKEN_PATTERN, registerDeviceToken, unregisterDeviceToken } from '@/lib/devices'

const NO_STORE = { 'cache-control': 'private, no-store' }

const Token = z
  .string()
  .regex(DEVICE_TOKEN_PATTERN)
  .transform((t) => t.toLowerCase())

const RegisterBody = z.object({ token: Token, apnsEnv: z.enum(APNS_ENVS) })
const UnregisterBody = z.object({ token: Token })

function invalid() {
  return Response.json(
    { error: 'invalid_device', message: 'Notifications could not be set up on this iPhone.' },
    { status: 400, headers: NO_STORE }
  )
}

/**
 * `{token, apnsEnv: "sandbox" | "production"}`: this phone gets the caller's
 * pushes. The token always goes to the caller, moving it off whoever had it
 * ("phone wins", devices.ts); the environment picks the APNs host each send
 * uses (ADR 0112). Any stage but removed, so a requester gets their
 * approval or decline push.
 */
export async function POST(request: Request) {
  const user = await requireSignedIn(request)
  if (user instanceof Response) return user

  const parsed = RegisterBody.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return invalid()

  const device = await registerDeviceToken(user.id, parsed.data.token, parsed.data.apnsEnv)
  // Deleted while this request was in flight: nothing was written.
  if (!device) return Response.json({ error: 'signed_out' }, { status: 401, headers: NO_STORE })
  return Response.json({ ok: true }, { headers: NO_STORE })
}

/**
 * `{token}`: this phone stops getting the caller's pushes. Only the caller's
 * own row is deleted, and the answer is the same `{ok: true}` whether or not
 * there was one, so turning notifications off twice is not an error.
 */
export async function DELETE(request: Request) {
  const user = await requireSignedIn(request)
  if (user instanceof Response) return user

  const parsed = UnregisterBody.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return invalid()

  await unregisterDeviceToken(user.id, parsed.data.token)
  return Response.json({ ok: true }, { headers: NO_STORE })
}
