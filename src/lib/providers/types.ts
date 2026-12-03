// The seams every external service sits behind (ADR 0056). Business code
// depends on these interfaces and gets an implementation from getProviders();
// it never imports Twilio, APNs or the Anthropic SDK itself.

export type StartVerificationResult = { ok: boolean; error?: string }
/**
 * `expired`: there is no live verification for the number (Twilio answers
 * 20404: expired, already approved, or cancelled), so the person needs a new
 * code rather than another guess. `tooManyAttempts`: Twilio's per-code guess
 * limit was hit (60202); the route answers `429 too_many_codes`.
 */
export type CheckVerificationResult = {
  approved: boolean
  expired?: boolean
  tooManyAttempts?: boolean
  error?: string
}

/** Phone codes (Twilio Verify). We never generate or store a code ourselves. */
export interface VerifyProvider {
  startVerification(phone: string): Promise<StartVerificationResult>
  checkVerification(phone: string, code: string): Promise<CheckVerificationResult>
}

/**
 * `optedOut` is how STOP is learned (Twilio error 21610, ADR 0049): the caller
 * records `smsOptedOutAt` and stops texting that number.
 */
export type SendTextResult = { ok: boolean; optedOut?: boolean; error?: string }

/** Texts (Twilio Messaging Service). `key` is the send's `Notice` idempotency key (ADR 0055). */
export interface SmsProvider {
  sendText(phone: string, body: string, key: string): Promise<SendTextResult>
}

/** The fields of a `DeviceToken` row a push needs. */
export type PushDevice = { token: string; apnsEnv: string }

/** Every push carries a `route` so a tap opens the right screen (ADR 0051). */
export type PushMessage = {
  title: string
  body: string
  route: string
  threadId?: string
  collapseId?: string
}

/** `unregistered`: APNs said 410, so the caller drops that device token. */
export type SendPushResult = { ok: boolean; unregistered: boolean; error?: string }

export interface PushProvider {
  sendPush(device: PushDevice, message: PushMessage): Promise<SendPushResult>
}

/**
 * The model only narrates facts computed in code (ADR 0053). `model` is
 * `LLM_MODEL`, chosen by ai.ts so the same value is sent and priced (ADR
 * 0052). `schema` is the JSON schema of a structured answer, when one is wanted.
 */
export type LlmInput = { model: string; system: string; prompt: string; schema?: Record<string, unknown> }

/** Tokens and model come back so the caller can write `AiUsage` (ADR 0052). */
export type LlmResult = { text: string; model: string; inputTokens: number; outputTokens: number }

export interface LlmProvider {
  complete(purpose: string, input: LlmInput): Promise<LlmResult>
}

/**
 * `error` is a short code safe to store (Apple's error name or an HTTP
 * status), never the authorization code or a token.
 */
export type AppleRevokeResult = { ok: boolean; error?: string }

/**
 * Sign in with Apple token revocation on account deletion (ADR 0041): the
 * app's fresh `authorizationCode` is exchanged and its token revoked. Never
 * throws: a failure is the caller's to record, and never blocks deletion.
 */
export interface AppleRevokeProvider {
  revoke(authorizationCode: string, now: Date): Promise<AppleRevokeResult>
}

export type Providers = {
  verify: VerifyProvider
  sms: SmsProvider
  push: PushProvider
  llm: LlmProvider
  appleRevoke: AppleRevokeProvider
}
