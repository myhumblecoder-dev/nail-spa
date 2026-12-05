import { record } from '@/lib/outbox'
import type { EmailProvider } from '../types'

/** Sends nothing: the email lands in the dev outbox, where a developer or a test reads it (ADR 0114). */
export const fakeEmail: EmailProvider = {
  async send({ to, subject, text, idempotencyKey }) {
    console.info(`[fake email] ${to}: ${subject}`)
    record({ kind: 'email', to, body: `${subject}\n\n${text}`, ...(idempotencyKey ? { key: idempotencyKey } : {}) })
    return { ok: true }
  },
}
