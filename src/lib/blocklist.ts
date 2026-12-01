import { createHmac } from 'node:crypto'
import { prisma } from '@/lib/db'
import { normalizeEmail, normalizePhone, type BlockEntry, type BlockKind } from './membership'

// The block list stores HMAC-SHA256(IDENTITY_HMAC_KEY, normalised value), never
// the value (ADR 0039): we can recognise a removed person who comes back
// without keeping their phone or email after they delete their account. An
// unkeyed hash of a phone number would be brute-forced in minutes.
//
// This file owns normalising and hashing; membership.isBlocked compares the
// resulting {kind, valueHmac} pairs and never sees plaintext.

function identityKey(): string {
  const key = process.env.IDENTITY_HMAC_KEY
  // Hashing under an empty key would store values anyone could recompute.
  if (!key) throw new Error('IDENTITY_HMAC_KEY is not set')
  return key
}

function normalise(kind: BlockKind, value: string): string | null {
  switch (kind) {
    case 'phone':
      return normalizePhone(value)
    case 'email':
      return normalizeEmail(value) || null
    // A provider `sub` is opaque: its exact bytes are the identity.
    case 'apple':
    case 'google':
      return value || null
  }
}

export function identityHmac(kind: BlockKind, value: string): string {
  const normalised = normalise(kind, value)
  if (normalised === null) throw new Error(`Cannot block an empty or invalid ${kind}`)
  return createHmac('sha256', identityKey()).update(normalised, 'utf8').digest('hex')
}

export type Identities = {
  phone?: string | null
  emails?: (string | null | undefined)[]
  apple?: string | null
  google?: string | null
}

// Every identity the person presents, so a fresh Google account cannot slip
// past a blocked phone. Missing or unusable values are skipped: a value that
// does not normalise can never have been stored.
export function candidatesFor(identities: Identities): BlockEntry[] {
  const raw: [BlockKind, string | null | undefined][] = [
    ['phone', identities.phone],
    ...(identities.emails ?? []).map((e): [BlockKind, string | null | undefined] => ['email', e]),
    ['apple', identities.apple],
    ['google', identities.google],
  ]
  const seen = new Set<string>()
  const out: BlockEntry[] = []
  for (const [kind, value] of raw) {
    if (!value || normalise(kind, value) === null) continue
    const valueHmac = identityHmac(kind, value)
    const key = `${kind}:${valueHmac}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ kind, valueHmac })
  }
  return out
}

// The stored rows among the candidates; feed the result to membership.isBlocked.
export async function findBlocked(candidates: BlockEntry[]): Promise<BlockEntry[]> {
  if (candidates.length === 0) return []
  const rows = await prisma.blockedIdentity.findMany({
    where: { OR: candidates.map(({ kind, valueHmac }) => ({ kind, valueHmac })) },
    select: { kind: true, valueHmac: true },
  })
  return rows as BlockEntry[]
}
