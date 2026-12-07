import { previewInvite, type Preview } from '@/lib/invites'
import { hit, INVITE_PREVIEW_LIMIT } from '@/lib/rateLimit'

// newCode() makes 22 base64url characters; anything else cannot be ours, so
// it is answered without counting or a lookup.
const CODE_SHAPE = /^[A-Za-z0-9_-]{1,64}$/

/**
 * The preview for the `/i/[code]` page: `invites.previewInvite` (ADR 0037),
 * counted in the same `invite-preview:ip` bucket as the API. Where the API
 * answers 429 or 500, a page has nothing better to show than "not usable",
 * so being over the limit, or the database failing, reads as `{valid:false}`
 * and the page renders its one neutral message instead of an error.
 */
export async function invitePreview(code: string, ip: string, now: Date): Promise<Preview> {
  if (!CODE_SHAPE.test(code)) return { valid: false }
  try {
    const { limit, windowMs, key } = INVITE_PREVIEW_LIMIT
    if (!(await hit(key(ip), limit, windowMs, now)).allowed) return { valid: false }
    return await previewInvite(code, now)
  } catch (error) {
    console.error('invite page: preview failed', error)
    return { valid: false }
  }
}
