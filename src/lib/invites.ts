// Invites (architecture §5.3; ADRs 0002, 0037, 0047, 0090, 0110): create,
// list, revoke, preview and redeem. An invite is a single-use link bound to
// nothing but its code. Routes under api/v1/invites stay thin; the rules live
// here and take `now` as an argument.

import { Prisma, type Invite } from '@prisma/client'
import { prisma } from '@/lib/db'
import { admissionStage, canInvite, inviteState, inviteeDepth, type MemberStatus } from '@/lib/membership'
import { hashCode, newCode } from '@/lib/codes'
import { getSettings } from '@/lib/settings'
import { notifyOwner } from '@/lib/notify'
import { noticeKey } from '@/lib/notices'
import { link, webPath } from '@/lib/links'
import { personName } from '@/lib/personName'

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

/** `invites:create:user:<id>`, 10 a day: each link is a door into the studio. */
export const INVITE_CREATE_LIMIT = { limit: 10, windowMs: DAY, key: (userId: string) => `invites:create:user:${userId}` }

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

export type InviteBody = { ok: true; name: string } | { ok: false; error: 'bad_name' }

/**
 * `{name}`, the inviter's label for their friend ("Who's this for?"), shown in
 * their list and to Yoyo; it never becomes the member's name (ADR 0110, Q6).
 * It follows the shared text-safe rule, so a link or a line break never gets
 * in. A `phone` key is ignored, whatever it holds: an invite is bound to
 * nothing but its code, and an app build that still sends one keeps working.
 */
export function parseInviteBody(body: unknown): InviteBody {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const name = personName(b.name)
  if (!name) return { ok: false, error: 'bad_name' }
  return { ok: true, name }
}

type Inviter = { id: string; status: MemberStatus; depth: number | null }

export type CreateResult = { ok: true; invite: Invite; link: string } | { ok: false; error: 'cannot_invite' }

// A name typed by a person, quoted in a push in the studio's voice: a stored
// name from before the strict rule (or a provider's) is checked again rather
// than trusted.
function safeFirstName(name: string | null): string | null {
  const safe = personName(name, { min: 1 })
  return safe ? safe.split(' ')[0] : null
}

/**
 * Creates an invite and returns its link once, for the inviter's share sheet;
 * only the code's hash is stored (ADR 0047). Nothing is sent: the inviter
 * shares the link however they like (ADR 0110). `toPhone` is a required
 * column kept for the additive-only schema, written "".
 */
export async function createInvite(inviter: Inviter, { name }: { name: string }, now: Date): Promise<CreateResult> {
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
      toPhone: '',
      expiresAt: new Date(now.getTime() + settings.inviteTtlDays * DAY),
      createdAt: now,
    },
  })
  return { ok: true, invite, link: link(webPath.invite(code)) }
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
  const inviterFirstName = safeFirstName(invite.inviter.name)
  return inviterFirstName ? { valid: true, inviterFirstName } : { valid: true }
}

// ---- Redeem -----------------------------------------------------------------

type Redeemer = {
  id: string
  status: MemberStatus
  name: string | null
  termsVersion: number | null
}

export type RedeemResult =
  | { kind: 'admitted' }
  | { kind: 'already_member' }
  | { kind: 'needs_terms' }
  | { kind: 'needs_name' }
  | { kind: 'not_valid' }

// Thrown inside the transaction to roll it back; never escapes redeemInvite.
class NotValid extends Error {}

/**
 * Admits a PENDING redeemer at the inviter's depth + 1 (ADR 0002, 0047, 0090).
 * The link is bound to nothing but its code: whoever redeems it first, before
 * it expires and while it isn't revoked, gets in, whether they are at the
 * door, waiting on a join request or were declined (ADR 0110). Anyone after
 * them gets the same `not_valid` as any unusable link.
 *
 * An ACTIVE member gets a no-op: the invite stays unused and their place in
 * the tree never changes. A removed or deleted account gets the neutral
 * refusal.
 *
 * One interactive transaction: the inviter is locked FOR SHARE while still
 * ACTIVE (a concurrent removal waits, or wins and the lock finds nothing),
 * the invite is claimed only if unused, unrevoked and unexpired, and the user
 * is admitted only if still PENDING. Either write touching no row rolls both
 * back. The name is never written here (ADR 0110, Q2 as revised).
 *
 * After the commit Yoyo is told who joined and via whom (Q5), once per invite.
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
    case 'needs_terms':
      return { kind: 'needs_terms' }
    case 'active':
      return { kind: 'already_member' }
  }
  // Nobody is admitted nameless (review of #147). terms/accept already needs
  // a name, so only a row that accepted terms before that rule gets here.
  if (!user.name) return { kind: 'needs_name' }

  let admitted: { inviteId: string; inviterName: string | null }
  try {
    admitted = await prisma.$transaction(async (tx) => {
      const invite = await tx.invite.findUnique({
        where: { codeHash: hashCode(code) },
        select: { id: true, inviterId: true },
      })
      if (!invite) throw new NotValid()

      const [inviter] = await tx.$queryRaw<{ id: string; depth: number | null; name: string | null }[]>`
        SELECT id, depth, name FROM "User" WHERE id = ${invite.inviterId} AND status = 'ACTIVE' FOR SHARE`
      if (!inviter || inviter.depth === null || !canInvite({ status: 'ACTIVE', depth: inviter.depth })) {
        throw new NotValid()
      }

      const claimed = await tx.invite.updateMany({
        where: { id: invite.id, usedAt: null, revokedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now, usedById: user.id },
      })
      if (claimed.count === 0) throw new NotValid()

      const admit = await tx.user.updateMany({
        where: { id: user.id, status: 'PENDING' },
        data: {
          status: 'ACTIVE',
          depth: inviteeDepth(inviter.depth),
          invitedById: inviter.id,
          joinedVia: 'INVITE',
          admittedAt: now,
        },
      })
      if (admit.count === 0) throw new NotValid()

      // The invite is a separate door (ADR 0090): once it admits someone, any
      // join request of theirs is over, whatever its status. Deleting it (its
      // confirmations cascade) kills the members' vouch links and keeps the
      // cron from ever carding Yoyo or declining a member.
      await tx.joinRequest.deleteMany({ where: { requesterId: user.id } })
      return { inviteId: invite.id, inviterName: inviter.name }
    })
  } catch (error) {
    if (error instanceof NotValid) return { kind: 'not_valid' }
    // usedById is unique: this user won another invite in a concurrent request.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return { kind: 'not_valid' }
    throw error
  }

  await tellOwnerNewMember(user, admitted)
  return { kind: 'admitted' }
}

/**
 * "New member: Lee, via Kara" (ADR 0110, Q5): a forwarded link admits whoever
 * uses it first, so Yoyo hears at once and can remove them. Keyed by the
 * invite, which admits at most once, so a retried redeem never sends it
 * twice. Both names were typed by people and go into a push in the studio's
 * voice, so each passes personName or is replaced by neutral words. Runs
 * after the commit and never throws: the admission stands either way, and
 * the Notice ledger records a failed send.
 */
async function tellOwnerNewMember(
  member: Pick<Redeemer, 'id' | 'name'>,
  { inviteId, inviterName }: { inviteId: string; inviterName: string | null }
): Promise<void> {
  try {
    await notifyOwner('owner_new_member', {
      key: noticeKey.ownerNewMember(inviteId),
      data: {
        memberId: member.id,
        memberName: safeFirstName(member.name) ?? 'Someone',
        inviterName: safeFirstName(inviterName) ?? 'a member',
      },
    })
  } catch (error) {
    console.error(`[invites] new-member push for ${inviteId} failed`, error)
  }
}
