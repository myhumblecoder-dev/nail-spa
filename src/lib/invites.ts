// Invites (architecture §5.3; ADRs 0002, 0009, 0037, 0047, 0090): create,
// list, revoke, preview and redeem. Routes under api/v1/invites stay thin;
// the rules live here and take `now` as an argument.

import { Prisma, type Invite } from '@prisma/client'
import { prisma } from '@/lib/db'
import { admissionStage, canInvite, inviteState, inviteeDepth, type MemberStatus } from '@/lib/membership'
import { hashCode, newCode } from '@/lib/codes'
import { getSettings } from '@/lib/settings'
import { notify } from '@/lib/notify'
import { link, webPath } from '@/lib/links'
import { studioDateAndMinute } from '@/lib/studioTime'
import { candidatesFor, findBlocked } from '@/lib/blocklist'
import { personName } from '@/lib/personName'
import { usPhone } from '@/lib/phone'

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

/** `invites:create:user:<id>`, 10 a day: each one may text a stranger's number. */
export const INVITE_CREATE_LIMIT = { limit: 10, windowMs: DAY, key: (userId: string) => `invites:create:user:${userId}` }
/** `invite-preview:ip:<ip>`, 30 an hour. Codes are unguessable; this only caps load. */
export const INVITE_PREVIEW_LIMIT = { limit: 30, windowMs: HOUR, key: (ip: string) => `invite-preview:ip:${ip}` }

// ---- What the inviter sees --------------------------------------------------

export type InviteListState = 'sent' | 'joined' | 'expired' | 'revoked'

const LIST_STATE = { valid: 'sent', used: 'joined', expired: 'expired', revoked: 'revoked' } as const

export function inviteListState(
  invite: Pick<Invite, 'expiresAt' | 'usedAt' | 'revokedAt'>,
  now: Date
): InviteListState {
  return LIST_STATE[inviteState(invite, now)]
}

// ---- Create -----------------------------------------------------------------

export type InviteBody = { ok: true; name: string; phone: string } | { ok: false; error: 'phone_required' | 'bad_phone' | 'bad_name' }

/**
 * `{name, phone}`. The phone is required and US only (ADR 0009: no email
 * invites). The name follows the shared text-safe rule: it is stored, listed
 * and may be quoted in texts, so a link or a line break must never get in.
 */
export function parseInviteBody(body: unknown): InviteBody {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  if (b.phone === undefined || b.phone === null || (typeof b.phone === 'string' && b.phone.trim() === '')) {
    return { ok: false, error: 'phone_required' }
  }
  const phone = usPhone(b.phone)
  if (!phone) return { ok: false, error: 'bad_phone' }
  const name = personName(b.name)
  if (!name) return { ok: false, error: 'bad_name' }
  return { ok: true, name, phone }
}

type Inviter = { id: string; status: MemberStatus; depth: number | null; name: string | null }

/** Everything the invite text needs, built before the response and sent after it. */
export type InviteText = { inviteId: string; phone: string; inviterName: string; expiresOn: string; code: string }

export type CreateResult =
  | { ok: true; invite: Invite; link: string; text: InviteText }
  | { ok: false; error: 'cannot_invite' }

// Quoted in a text in the studio's voice, so a stored name from before the
// strict rule (or a provider's) is checked again rather than trusted.
function firstNameForText(name: string | null): string | null {
  const safe = personName(name, { min: 1 })
  return safe ? safe.split(' ')[0] : null
}

/**
 * Creates an invite. The code is returned once, as `link`, for the inviter's
 * share sheet; only its hash is stored (ADR 0047). Nothing here looks at who
 * owns the number or sends anything, so the response takes the same work for
 * every number (ADR 0037, 0090): the route hands `text` to sendInviteText
 * after the response.
 */
export async function createInvite(
  inviter: Inviter,
  { name, phone }: { name: string; phone: string },
  now: Date
): Promise<CreateResult> {
  if (inviter.depth === null || !canInvite({ status: inviter.status, depth: inviter.depth })) {
    return { ok: false, error: 'cannot_invite' }
  }

  const settings = await getSettings()
  const code = newCode()
  const invite = await prisma.invite.create({
    data: {
      codeHash: hashCode(code),
      inviterId: inviter.id,
      inviteeName: name,
      toPhone: phone,
      expiresAt: new Date(now.getTime() + settings.inviteTtlDays * DAY),
      createdAt: now,
    },
  })

  const text: InviteText = {
    inviteId: invite.id,
    phone,
    inviterName: firstNameForText(inviter.name) ?? 'A friend',
    expiresOn: studioDateAndMinute(invite.expiresAt, settings.timezone).date,
    code,
  }
  return { ok: true, invite, link: link(webPath.invite(code)), text }
}

/**
 * Whether the invite text may go to `phone`. Only to a number that is new
 * here or whose owner is still waiting to get in (PENDING). A member's number
 * gets nothing (ADR 0037), and neither does a removed member's or a blocked
 * number (ADR 0090): Yoyo removed them, so a friend's invite must not reach
 * them.
 */
async function mayText(phone: string): Promise<boolean> {
  const user = await prisma.user.findUnique({ where: { phone }, select: { status: true } })
  if (user && user.status !== 'PENDING') return false
  const blocked = await findBlocked(candidatesFor({ phone }))
  return blocked.length === 0
}

/**
 * Texts the invite link, unless the number must not get it. Runs after the
 * response (`after()` in the route), so neither the lookup nor a send's
 * latency can tell the inviter whose number it is. Never throws: there is no
 * one left to answer, and the Notice ledger records a failed send.
 */
export async function sendInviteText(text: InviteText): Promise<void> {
  try {
    if (!(await mayText(text.phone))) return
    await notify({ phone: text.phone }, 'invite', {
      key: `invite:${text.inviteId}`,
      data: { inviterName: text.inviterName, expiresOn: text.expiresOn, code: text.code },
    })
  } catch (error) {
    console.error(`[invites] invite text for ${text.inviteId} failed`, error)
  }
}

// ---- List and revoke --------------------------------------------------------

export function listInvites(inviterId: string): Promise<Invite[]> {
  return prisma.invite.findMany({ where: { inviterId }, orderBy: { createdAt: 'desc' }, take: 100 })
}

/**
 * Revokes the caller's own unused invite and returns it. Repeating it keeps
 * the first revoke time. Null for anyone else's, a used one or a missing one:
 * the route answers all three with the same 404.
 */
export async function revokeInvite(inviterId: string, id: string, now: Date): Promise<Invite | null> {
  await prisma.invite.updateMany({
    where: { id, inviterId, usedAt: null, revokedAt: null },
    data: { revokedAt: now },
  })
  return prisma.invite.findFirst({ where: { id, inviterId, usedAt: null } })
}

// ---- Preview ----------------------------------------------------------------

export type Preview = { valid: false } | { valid: true; inviterFirstName?: string }

/**
 * Only whether the link can be used, and then the inviter's first name
 * (ADR 0037). Unknown, expired, used and revoked codes, and invites from
 * someone no longer a member, are all the one `{valid:false}`.
 */
export async function previewInvite(code: string, now: Date): Promise<Preview> {
  const invite = await prisma.invite.findUnique({
    where: { codeHash: hashCode(code) },
    select: { expiresAt: true, usedAt: true, revokedAt: true, inviter: { select: { status: true, name: true } } },
  })
  if (!invite || inviteState(invite, now) !== 'valid' || invite.inviter.status !== 'ACTIVE') return { valid: false }
  const inviterFirstName = firstNameForText(invite.inviter.name)
  return inviterFirstName ? { valid: true, inviterFirstName } : { valid: true }
}

// ---- Redeem -----------------------------------------------------------------

type Redeemer = {
  id: string
  status: MemberStatus
  phone: string | null
  phoneVerifiedAt: Date | null
  termsVersion: number | null
}

export type RedeemResult =
  | { kind: 'admitted' }
  | { kind: 'already_member' }
  | { kind: 'needs_phone' }
  | { kind: 'needs_terms' }
  | { kind: 'not_valid' }

// Thrown inside the transaction to roll it back; never escapes redeemInvite.
class NotValid extends Error {}

/**
 * Admits a PENDING redeemer through an invite sent to their verified number,
 * at the inviter's depth + 1 (ADR 0002, 0009, 0047, 0090).
 *
 * An ACTIVE member gets a no-op: the invite stays unused and their place in
 * the tree never changes, so an invite to an existing client's number cannot
 * move them. A removed or deleted account gets the neutral refusal.
 *
 * One interactive transaction: the inviter is locked FOR SHARE while still
 * ACTIVE (a concurrent removal waits, or wins and the lock finds nothing),
 * the invite is claimed only if unused, unrevoked and unexpired, and the user
 * is admitted only if still PENDING on that number. Either write touching no
 * row rolls both back.
 */
export async function redeemInvite(
  user: Redeemer,
  code: string,
  now: Date,
  currentTermsVersion: number
): Promise<RedeemResult> {
  switch (admissionStage(user, null, currentTermsVersion)) {
    case 'removed':
      return { kind: 'not_valid' }
    case 'needs_phone':
      return { kind: 'needs_phone' }
    case 'needs_terms':
      return { kind: 'needs_terms' }
    case 'active':
      return { kind: 'already_member' }
  }

  try {
    await prisma.$transaction(async (tx) => {
      const invite = await tx.invite.findUnique({
        where: { codeHash: hashCode(code) },
        select: { id: true, toPhone: true, inviterId: true },
      })
      if (!invite || invite.toPhone !== user.phone) throw new NotValid()

      const [inviter] = await tx.$queryRaw<{ id: string; depth: number | null }[]>`
        SELECT id, depth FROM "User" WHERE id = ${invite.inviterId} AND status = 'ACTIVE' FOR SHARE`
      if (!inviter || inviter.depth === null || !canInvite({ status: 'ACTIVE', depth: inviter.depth })) {
        throw new NotValid()
      }

      const claimed = await tx.invite.updateMany({
        where: { id: invite.id, usedAt: null, revokedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now, usedById: user.id },
      })
      if (claimed.count === 0) throw new NotValid()

      const admitted = await tx.user.updateMany({
        where: { id: user.id, status: 'PENDING', phone: invite.toPhone, phoneVerifiedAt: { not: null } },
        data: {
          status: 'ACTIVE',
          depth: inviteeDepth(inviter.depth),
          invitedById: inviter.id,
          joinedVia: 'INVITE',
          admittedAt: now,
        },
      })
      if (admitted.count === 0) throw new NotValid()

      // The invite is a separate door (ADR 0090): once it admits someone, any
      // join request of theirs is over, whatever its status. Deleting it (its
      // confirmations cascade) kills the members' vouch links and keeps the
      // cron from ever carding Yoyo or texting a decline to a member.
      await tx.joinRequest.deleteMany({ where: { requesterId: user.id } })
    })
    return { kind: 'admitted' }
  } catch (error) {
    if (error instanceof NotValid) return { kind: 'not_valid' }
    // usedById is unique: this user won another invite in a concurrent request.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return { kind: 'not_valid' }
    throw error
  }
}
