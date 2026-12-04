# 0104. Twilio over REST with `fetch`, its variables checked by the production build; a STOP settles the text instead of failing the notice

- Status: Superseded by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)
- Date: 2026-12-03
- Deciders: server-engineer (S11.6), orchestrator
- Related: [0049](0049-twilio-verify-and-messaging-a2p-10dlc.md), [0056](0056-provider-seams-with-fakes.md), [0075](0075-notify-channels-retries-and-partial-delivery.md) (amends its "sent" rule), [0086](0086-phone-step-outcomes-and-attempt-limits.md), [0037](0037-no-enumeration.md), [architecture §6.3](../architecture.md#63-twilio), [§14.5](../architecture.md#145-provider-seams-and-fakes), [§8.5](../architecture.md#85-schema-changes-and-deploys)

## Context

Until S11.6 the real Twilio providers were stubs that threw "not configured"
when used. Production needs real codes and texts, a misconfigured production
should be caught before it serves anyone, and STOP has to be honoured
([0049](0049-twilio-verify-and-messaging-a2p-10dlc.md): learned from send
error 21610, no inbound webhook). [0075](0075-notify-channels-retries-and-partial-delivery.md)
marks a notice `sent` only when every channel it owes got through, so a text
refused for STOP would leave the notice `failed`, and the scheduled jobs would
re-send it (up to three attempts) for nothing.

Refusing to start the server is the wrong place for a configuration check:
Vercel promotes a deployment once its build passes (`next build` does not run
`src/instrumentation.ts`), so a server that then refuses to start is an
outage of every route, including the ones the live iOS app calls that never
text.

## Decision

- **REST with `fetch`, not the `twilio` SDK.** `src/lib/providers/twilio.ts`
  posts form-encoded with basic auth (account SID and auth token), with a 10 s
  timeout; `twilioVerify.ts` and `twilioSms.ts` are its only callers. Texts go
  out with `MessagingServiceSid`, never a `From` number.
- **What throws and what is a refusal.** Wrong credentials (HTTP 401, or
  Twilio code 20003 with any status), 5xx and network errors or timeouts
  **throw**: they are about our setup or Twilio, not the number, and must not
  read as a wrong code. Every other 4xx, **including 403**, is a refusal the
  provider maps by code: Geo permissions and Fraud Guard (60605, 60410) can
  answer 403 and depend on the number.
- **Error mapping** (codes only; Twilio's message text often repeats the
  number, so it is never logged or stored):
  - Verify start: 21211, 21614, 60200, 60205 → `bad_number`; 60203 →
    `too_many_codes`; another refusal → `twilio_<code>`. All are returned,
    never thrown, and `phone/start` answers `200 {sent: true}` for every
    well-formed number ([0037](0037-no-enumeration.md)). The one exception:
    **20404 on start throws**, because creating a verification has no
    per-number resource to miss; only a wrong `TWILIO_VERIFY_SERVICE_SID`
    causes it, and it must not read as "code expired" for every client.
  - Verify check: `status: "approved"` → approved; 20404 → `expired`
    (`400 code_expired`); 60202 (max check attempts) and 20429 (Twilio's rate
    limit) → `tooManyAttempts` (`429 too_many_codes`); another refusal → not
    approved (`400 bad_code`).
  - Texts: 21610 → `optedOut`; 21211, 21614 → `bad_number`; another refusal
    → `twilio_<code>`.
- **The production build checks the variables.** `scripts/vercel-build.mjs`,
  inside its `VERCEL_ENV === 'production'` branch and **before**
  `prisma db push`, exits non-zero unless `TWILIO_ACCOUNT_SID`,
  `TWILIO_AUTH_TOKEN`, `TWILIO_VERIFY_SERVICE_SID` and
  `TWILIO_MESSAGING_SERVICE_SID` are all set, so such a build is never
  promoted and never reshapes the schema. Preview and local builds are not
  checked.
- **A running server only warns.** `src/instrumentation.ts` logs
  `providerConfigWarnings(env)` (the missing variables when Twilio is the
  selected provider) and starts anyway. Each send still refuses before any
  request (`twilioConfig()`), so an unconfigured preview or local
  `SMS_PROVIDER=twilio` fails loudly on its first code or text, and nothing
  else breaks. A `fake` selector in production still refuses at build and
  start ([0056](0056-provider-seams-with-fakes.md), unchanged).
- **A STOP settles the text.** When a text comes back `optedOut`, `notify`
  records `smsOptedOutAt` (as before) and counts the text as settled, not
  owed: the notice is `sent` with `lastError: "opted_out"` if every other
  channel got through, or `failed` owing only those other channels. Later
  notices skip the text because `smsOptedOutAt` is set. A text owed by a
  re-claimed row to a number that had *already* opted out still fails as
  "no longer reachable" ([0075](0075-notify-channels-retries-and-partial-delivery.md), unchanged).

## Consequences

- Positive: no SDK dependency or bundle weight; the tests mock `fetch` and
  never reach Twilio. A production deploy missing a Twilio variable fails its
  build and the previous deployment keeps serving. A misconfigured preview
  still serves every route that doesn't text. A STOP is not re-sent.
- Negative: we keep a short list of Twilio error codes ourselves, and the
  variable list lives twice (`TWILIO_ENV` in `twilio.ts` and the build
  script; a test pins the script to the providers' list). Wrong *values*
  (a typo in a SID or token) pass the build and show up only on the first
  send, as a thrown error in the logs. Twilio's Messages API has no
  idempotency key: if Twilio accepted a text but its answer was lost to the
  10 s timeout, the send is recorded as failed and a scheduled job's retry can
  deliver **one duplicate text**. Twilio's own Verify limits (5 checks per
  verification, per-number send rate, Fraud Guard) are console settings, not
  code.
- Follow-ups: the error mapping is proven only against mocked responses; the
  first real-credential run (owner-provided, the developer's own number) must
  confirm the codes. Revisit with an inbound STOP/START webhook only if
  learning STOP on the next send proves too late.

## Alternatives considered

- **The `twilio` SDK:** a large dependency for two POSTs, and harder to fake
  per test than `fetch`.
- **Refuse to start the server without the variables:** the deployment is
  already promoted by then, so every route returns 500, the live app's
  included, and every preview breaks the same way.
- **Check the variables when the providers module loads:** breaks `next
  build` in CI and on every Vercel build that lacks secrets, previews included.
- **Keep a STOP as a failed notice:** re-sent up to three times for nothing,
  and the ledger reads a person's choice as a fault.
- **Inbound STOP/START webhook:** rejected in [0049](0049-twilio-verify-and-messaging-a2p-10dlc.md);
  Advanced Opt-Out already blocks the send and 21610 tells us.
