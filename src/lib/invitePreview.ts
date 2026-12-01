import type { MemberStatus } from '@/lib/membership'
import { inviteState } from '@/lib/membership'
import { prisma } from '@/lib/db'
import { hashCode } from '@/lib/codes'
import { hit, INVITE_PREVIEW_LIMIT } from '@/lib/rateLimit'

/**
 * What an invite link may say about itself (ADR 0037, ux §4.1): whether it can
 * be used and, only then, the inviter's first name. Expired, used, revoked and
 * unknown codes are one answer, so the page cannot tell them apart.
 */
export type InvitePreview = { valid: false } | { valid: true; inviterFirstName: string }

type InviteRow = {
  expiresAt: Date
  usedAt: Date | null
  revokedAt: Date | null
  inviter: { name: string | null; status: MemberStatus }
}

const NOT_VALID: InvitePreview = Object.freeze({ valid: false })

export function previewOf(invite: InviteRow | null, now: Date): InvitePreview {
  if (!invite || inviteState(invite, now) !== 'valid') return { ...NOT_VALID }
  // Removing a member revokes their links, but a removed or deleted inviter
  // must never be named even if one slipped through.
  if (invite.inviter.status !== 'ACTIVE') return { ...NOT_VALID }
  const first = invite.inviter.name?.trim().split(/\s+/)[0]
  if (!first) return { ...NOT_VALID }
  return { valid: true, inviterFirstName: first }
}

// newCode() makes 22 base64url characters; anything else cannot be ours.
const CODE_SHAPE = /^[A-Za-z0-9_-]{1,64}$/

/**
 * The preview for the `/i/[code]` page. Limited per IP like the preview API
 * (architecture §8.1: `invite-preview:ip`, 30 an hour); over the limit every
 * code reads as not valid, which is the same page an unknown code gets.
 */
export async function invitePreview(code: string, ip: string, now: Date): Promise<InvitePreview> {
  if (!CODE_SHAPE.test(code)) return { ...NOT_VALID }
  const { allowed } = await hit(INVITE_PREVIEW_LIMIT.key(ip), INVITE_PREVIEW_LIMIT.limit, INVITE_PREVIEW_LIMIT.windowMs, now)
  if (!allowed) return { ...NOT_VALID }

  const invite = await prisma.invite.findUnique({
    where: { codeHash: hashCode(code) },
    select: { expiresAt: true, usedAt: true, revokedAt: true, inviter: { select: { name: true, status: true } } },
  })
  return previewOf(invite, now)
}
