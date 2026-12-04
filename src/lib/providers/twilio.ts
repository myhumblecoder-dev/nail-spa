// Twilio over its REST API with `fetch` and basic auth (ADR 0104): two
// form-encoded POSTs don't justify the SDK, and plain fetch is what the tests
// mock. Only twilioVerify.ts and twilioSms.ts call this.

type Env = Record<string, string | undefined>

/**
 * Everything the real Twilio providers need. A production build refuses to
 * finish without them (scripts/vercel-build.mjs keeps the same list); a running
 * server only warns at start and fails each send (ADR 0104).
 */
export const TWILIO_ENV = [
  'TWILIO_ACCOUNT_SID',
  'TWILIO_AUTH_TOKEN',
  'TWILIO_VERIFY_SERVICE_SID',
  'TWILIO_MESSAGING_SERVICE_SID',
] as const

type TwilioConfig = { [K in (typeof TWILIO_ENV)[number]]: string }

export function missingTwilioEnv(env: Env): string[] {
  return TWILIO_ENV.filter((name) => !env[name]?.trim())
}

/** Read on each call, so a missing variable throws before any request is made. */
export function twilioConfig(env: Env = process.env): TwilioConfig {
  const missing = missingTwilioEnv(env)
  if (missing.length > 0) throw new Error(`SMS_PROVIDER=twilio needs ${missing.join(', ')}`)
  return Object.fromEntries(TWILIO_ENV.map((name) => [name, env[name]!.trim()])) as TwilioConfig
}

// A code or a text is sent inside a request someone is waiting on.
const TIMEOUT_MS = 10_000

/** Twilio said no to this request: a 4xx with an error code we can map. */
export type TwilioRefusal = { ok: false; status: number; code: number | null }
export type TwilioAnswer = { ok: true; body: Record<string, unknown> } | TwilioRefusal

/** Twilio's "authenticate" error: the account SID or auth token is wrong. */
const BAD_CREDENTIALS = 20003

/**
 * POSTs `params` form-encoded. A 4xx comes back as a refusal for the caller
 * to map; wrong credentials (401, or 20003), 5xx and network errors throw,
 * because they are about our setup or Twilio, not the number, and must not
 * read as "wrong code" or "bad number". Other 403s are refusals: Geo
 * permissions and Fraud Guard (60605, 60410) can answer 403 and depend on the
 * number, so phone/start must still answer them like a send (ADR 0037).
 *
 * Twilio's error `message` often repeats the phone number, so it is never
 * passed on: callers report only the numeric code.
 */
export async function twilioPost(url: string, params: Record<string, string>, config: TwilioConfig): Promise<TwilioAnswer> {
  const auth = Buffer.from(`${config.TWILIO_ACCOUNT_SID}:${config.TWILIO_AUTH_TOKEN}`).toString('base64')
  const res = await fetch(url, {
    method: 'POST',
    headers: { authorization: `Basic ${auth}`, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null
  if (res.ok) return { ok: true, body: body ?? {} }

  const code = typeof body?.code === 'number' ? body.code : null
  if (res.status === 401 || code === BAD_CREDENTIALS || res.status >= 500) {
    throw new Error(`Twilio ${res.status}${code ? ` (${code})` : ''}`)
  }
  return { ok: false, status: res.status, code }
}

/** The error string a refusal is logged and stored as: the code only. */
export const refusalError = (refusal: TwilioRefusal) => `twilio_${refusal.code ?? refusal.status}`
