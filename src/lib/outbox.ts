import { now } from '@/lib/clock'

// The dev outbox (architecture §14.5): every fake push, Apple token
// revocation and email lands here so a developer, a script or a UI test can see what would have
// been sent. Only fake providers write to it, and fakes never run in
// production (src/lib/providers/index.ts refuses them).

export const OUTBOX_LIMIT = 500

/**
 * `revoke`: a Sign in with Apple token revoked on account deletion (fake only).
 * `email`: a client's report emailed to the developer (ADR 0114).
 * There are no texts or phone codes (ADR 0110).
 */
export type OutboxKind = 'push' | 'revoke' | 'email'

export type OutboxEntry = {
  /** ISO instant from the clock, so entries line up with the dev clock. */
  at: string
  kind: OutboxKind
  /** The device token for push; `appleid.apple.com` for revoke; the address for email. */
  to: string
  body: string
  route?: string
  key?: string
}

// On globalThis so Next's hot reload, which re-evaluates this module, keeps
// what was already sent. Per process: restarting the dev server empties it.
const store = globalThis as unknown as { __nailSpaOutbox?: OutboxEntry[] }

function entries(): OutboxEntry[] {
  return (store.__nailSpaOutbox ??= [])
}

export function record(entry: Omit<OutboxEntry, 'at'>): OutboxEntry {
  const saved: OutboxEntry = { at: now().toISOString(), ...entry }
  const all = entries()
  all.push(saved)
  if (all.length > OUTBOX_LIMIT) all.splice(0, all.length - OUTBOX_LIMIT)
  return { ...saved }
}

/** Newest first; `to` filters by exact recipient. */
export function list(filter: { to?: string } = {}): OutboxEntry[] {
  return entries()
    .filter((e) => filter.to === undefined || e.to === filter.to)
    .reverse()
    .map((e) => ({ ...e }))
}

export function clear(): void {
  entries().length = 0
}
