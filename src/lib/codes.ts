import { createHash, randomBytes } from 'node:crypto'

// Invite codes (and anything else sent as a one-off link). 128 random bits is
// beyond guessing, so a code needs no rate limit of its own to stay secret;
// base64url keeps it short and safe in a URL path.
export function newCode(): string {
  return randomBytes(16).toString('base64url')
}

// Only this hash is stored (Invite.codeHash). The code exists in the link
// alone, so a database read cannot be turned back into a working invite. A
// plain sha256 is enough here, unlike phones (blocklist.ts): 128 random bits
// cannot be brute-forced.
export function hashCode(code: string): string {
  return createHash('sha256').update(code, 'utf8').digest('hex')
}
