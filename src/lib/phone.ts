/**
 * A phone as an owner screen may list it: the last four digits only. A full
 * number in a response is one screenshot from being someone else's (PRD
 * §10). There is no phone step any more (ADR 0110); this stays only for the
 * owner's request cards until S7 takes phones out of the owner DTOs.
 */
export function maskPhone(phone: string | null): string | null {
  if (!phone) return null
  const last4 = phone.replace(/\D/g, '').slice(-4)
  return phone.startsWith('+1') && phone.length === 12 ? `•••-•••-${last4}` : `••• ${last4}`
}
