import type { EmailProvider, SendEmailResult } from './types'

// The real email sender (ADR 0114): Resend's HTTP API. One JSON POST per
// email doesn't justify an SDK, and fetch is what the tests mock. Only a
// client's report of a message is ever emailed, to the developer.

type Env = Record<string, string | undefined>

const ENDPOINT = 'https://api.resend.com/emails'
const TIMEOUT_MS = 10_000

/**
 * `RESEND_API_KEY` (Sensitive) and `EMAIL_FROM`, an address on a domain
 * verified in Resend (or Resend's test sender), e.g. `Yo Candy
 * Nails <reports@example.com>`. The production build refuses without them
 * (scripts/vercel-build.mjs repeats this list; resend.test.ts fails if it drifts).
 */
export const RESEND_ENV_VARS = ['RESEND_API_KEY', 'EMAIL_FROM'] as const

export function missingResendEnv(env: Env): string[] {
  return RESEND_ENV_VARS.filter((name) => !env[name]?.trim())
}

/**
 * Resend's error names are fixed snake_case words (`validation_error`,
 * `missing_api_key`); anything else is reported by its status alone, so
 * nothing of the request can end up in `Notice.lastError`.
 */
async function failure(res: Response): Promise<SendEmailResult> {
  const body = (await res.json().catch(() => null)) as { name?: unknown } | null
  const name = body?.name
  return { ok: false, error: typeof name === 'string' && /^[a-z_]{1,40}$/.test(name) ? name : `http_${res.status}` }
}

export const resendEmail: EmailProvider = {
  async send({ to, subject, text, idempotencyKey }) {
    if (missingResendEnv(process.env).length > 0) return { ok: false, error: 'not_configured' }

    const headers: Record<string, string> = {
      authorization: `Bearer ${process.env.RESEND_API_KEY!.trim()}`,
      'content-type': 'application/json',
    }
    // Resend drops a second request with the same key for 24 hours: a second
    // guard behind the Notice ledger, for a send whose answer was lost.
    if (idempotencyKey) headers['idempotency-key'] = idempotencyKey

    try {
      const res = await fetch(ENDPOINT, {
        method: 'POST',
        headers,
        body: JSON.stringify({ from: process.env.EMAIL_FROM!.trim(), to: [to], subject, text }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      return res.ok ? { ok: true } : await failure(res)
    } catch {
      return { ok: false, error: 'network' }
    }
  },
}
