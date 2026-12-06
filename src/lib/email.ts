// A ledgered email (ADR 0114). Emails go to the developer, not to a user, so
// they don't go through notify(), which sends to a user's devices and thread;
// they use the same Notice ledger (ADR 0055, 0075) under their own key. The
// key names the event, so a repeat or a retry with it never sends twice: a
// `sent` or `claimed` row is skipped, a `failed` one with attempts left is
// taken back and sent again. The claim stores the email, so the cron tick
// resends a failed or stuck one by itself (resendEmail, ADR 0117).

import type { Notice } from '@prisma/client'
import { claim, markFailed, markSent, type NoticePayload } from '@/lib/notices'
import { getProviders, type EmailMessage } from '@/lib/providers'

export type EmailSendResult =
  | { status: 'sent' }
  | { status: 'skipped'; reason: 'duplicate' }
  | { status: 'failed'; error: string }

type Email = Omit<EmailMessage, 'idempotencyKey'>

export async function sendEmailOnce(key: string, message: Email): Promise<EmailSendResult> {
  const notice = await claim(key, 'email', { kind: 'email', ...message })
  if (!notice) return { status: 'skipped', reason: 'duplicate' }
  return deliver(notice, message)
}

/** The tick's resend of a row it has taken back (`retake`): the stored email, under the same key. */
export async function resendEmail(
  notice: Notice,
  payload: Extract<NoticePayload, { kind: 'email' }>
): Promise<EmailSendResult> {
  const { to, subject, text } = payload
  return deliver(notice, { to, subject, text })
}

// The key goes to the provider as its idempotency key too, so a resend of an
// email that did go out before its run died is dropped by the service.
async function deliver(notice: Notice, message: Email): Promise<EmailSendResult> {
  let error: string
  try {
    const result = await getProviders().email.send({ ...message, idempotencyKey: notice.key })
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
