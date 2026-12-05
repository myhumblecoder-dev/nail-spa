// A ledgered email (ADR 0114). Emails go to the developer, not to a user, so
// they don't go through notify(), which sends to a user's devices and thread;
// they use the same Notice ledger (ADR 0055, 0075) under their own key. The
// key names the event, so a repeat or a retry with it never sends twice: a
// `sent` or `claimed` row is skipped, a `failed` one with attempts left is
// taken back and sent again.

import { claim, markFailed, markSent } from '@/lib/notices'
import { getProviders, type EmailMessage } from '@/lib/providers'

export type EmailSendResult =
  | { status: 'sent' }
  | { status: 'skipped'; reason: 'duplicate' }
  | { status: 'failed'; error: string }

export async function sendEmailOnce(key: string, message: Omit<EmailMessage, 'idempotencyKey'>): Promise<EmailSendResult> {
  const notice = await claim(key, 'email')
  if (!notice) return { status: 'skipped', reason: 'duplicate' }

  let error: string
  try {
    const result = await getProviders().email.send({ ...message, idempotencyKey: key })
    if (result.ok) {
      await markSent(notice.id)
      return { status: 'sent' }
    }
    error = result.error ?? 'failed'
  } catch (thrown) {
    error = thrown instanceof Error ? thrown.message : String(thrown)
  }
  await markFailed(notice.id, `email: ${error}`)
  return { status: 'failed', error }
}
