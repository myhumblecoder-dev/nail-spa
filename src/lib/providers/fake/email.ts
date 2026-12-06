import { record } from '@/lib/outbox'
import type { EmailProvider } from '../types'

/**
 * Sends nothing: the email lands in the dev outbox, where a developer or a test
 * reads it (ADR 0114). With `FAKE_EMAIL_FAIL=1` every send is refused instead,
 * read on each send, so a failed report email and the tick's retry can be
 * watched locally (ADR 0117).
 */
export const fakeEmail: EmailProvider = {
  async send({ to, subject, text, idempotencyKey }) {
    if (process.env.FAKE_EMAIL_FAIL === '1') {
      console.info(`[fake email] refused (FAKE_EMAIL_FAIL=1): ${subject}`)
      return { ok: false, error: 'fake_failure' }
    }
    console.info(`[fake email] ${to}: ${subject}`)
    record({ kind: 'email', to, body: `${subject}\n\n${text}`, ...(idempotencyKey ? { key: idempotencyKey } : {}) })
    return { ok: true }
  },
}
