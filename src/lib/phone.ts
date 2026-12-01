/**
 * The caller's own phone, as a client screen may show it: the last four
 * digits only. A full number in a response is one screenshot from being
 * someone else's (PRD §10). Normalisation lives in membership.ts.
 */
export function maskPhone(phone: string | null): string | null {
  if (!phone) return null
  const last4 = phone.replace(/\D/g, '').slice(-4)
  return phone.startsWith('+1') && phone.length === 12 ? `•••-•••-${last4}` : `••• ${last4}`
}
