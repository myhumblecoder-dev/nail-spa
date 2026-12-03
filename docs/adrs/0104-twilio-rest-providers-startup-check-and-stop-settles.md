# 0104. Twilio over REST with `fetch`, checked at server start; a STOP settles the text instead of failing the notice

- Status: Accepted
- Date: 2026-12-03
- Deciders: server-engineer (S11.6), orchestrator
- Related: [0049](0049-twilio-verify-and-messaging-a2p-10dlc.md), [0056](0056-provider-seams-with-fakes.md), [0075](0075-notify-channels-retries-and-partial-delivery.md) (amends its "sent" rule), [0086](0086-phone-step-outcomes-and-attempt-limits.md), [0037](0037-no-enumeration.md), [architecture §6.3](../architecture.md#63-twilio), [§14.5](../architecture.md#145-provider-seams-and-fakes)

## Context

Until S11.6 the real Twilio providers were stubs that threw "not configured"
when used. Production needs real codes and texts, a misconfigured production
should say so at once rather than on the first sign-in, and STOP has to be
honoured ([0049](0049-twilio-verify-and-messaging-a2p-10dlc.md): learned from
send error 21610, no inbound webhook). [0075](0075-notify-channels-retries-and-partial-delivery.md)
marks a notice `sent` only when every channel it owes got through, so a text
refused for STOP would leave the notice `failed`, retried for nothing and
reported as a failure by the health check.

## Decision

- **REST with `fetch`, not the `twilio` SDK.** `src/lib/providers/twilio.ts`
  posts form-encoded with basic auth (account SID and auth token), a 10 s
  timeout; `twilioVerify.ts` and `twilioSms.ts` are the only callers. Texts go
  out with `MessagingServiceSid`, never a `From` number.
- **Error mapping** (codes only; Twilio's message text often repeats the
  number, so it is never logged or stored):
  - Verify start: 21211, 21614, 60200, 60205 → `bad_number`; 60203 →
    `too_many_codes`; any other 4xx → `twilio_<code>`. All are returned, never
    thrown, and `phone/start` still answers `200 {sent: true}` for every
    well-formed number ([0037](0037-no-enumeration.md)).
  - Verify check: `status: "approved"` → approved; 20404 → `expired`
    (`400 code_expired`); 60202 → `tooManyAttempts` (`429 too_many_codes`);
    another 4xx → not approved (`400 bad_code`).
  - Texts: 21610 → `optedOut`; 21211, 21614 → `bad_number`; another 4xx →
    `twilio_<code>`.
  - 401/403 (credentials), 5xx and network errors **throw**: they are about our
    setup or Twilio, not the number, and must not read as a wrong code.
- **Checked at server start, not at build.** `assertProviderConfig(env)`, called
  from `src/instrumentation.ts`, refuses to start when Twilio is the selected
  provider (production's default, or `SMS_PROVIDER=twilio` locally) and any of
  `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_VERIFY_SERVICE_SID`,
  `TWILIO_MESSAGING_SERVICE_SID` is missing. It is not run when the providers
  module loads, because `next build` imports the routes and a build needs no
  secrets. The providers also check on each call, before any request.
- **A STOP settles the text.** When a text comes back `optedOut`, `notify`
  records `smsOptedOutAt` (as before) and counts the text as settled, not
  owed: the notice is `sent` with `lastError: "opted_out"` if every other
  channel got through, or `failed` owing only those other channels. Later
  notices skip the text because `smsOptedOutAt` is set. A text owed by a
  re-claimed row to a number that had *already* opted out still fails as
  "no longer reachable" ([0075](0075-notify-channels-retries-and-partial-delivery.md), unchanged).

## Consequences

- Positive: no SDK dependency or bundle weight; the tests mock `fetch` and
  never reach Twilio. A production without its Twilio variables fails at
  deploy, not at a client's first code. A STOP is not retried or reported as
  a failure.
- Negative: we keep a short list of Twilio error codes ourselves. A Vercel
  Preview deployment runs with `NODE_ENV=production`, so it now needs the
  Twilio variables too (test credentials are enough to start; Verify has no
  test credentials, so codes on a preview need a real service). Twilio's own
  Verify limits (5 checks per verification, per-number send rate, Fraud Guard)
  are console settings, not code.
- Follow-ups: the error mapping is proven only against mocked responses; the
  first real-credential run (owner-provided, the developer's own number) must
  confirm the codes. Revisit with an inbound STOP/START webhook only if
  learning STOP on the next send proves too late.

## Alternatives considered

- **The `twilio` SDK:** a large dependency for two POSTs, and harder to fake
  per test than `fetch`.
- **Assert the variables when the providers module loads:** breaks `next build`
  in CI and on every Vercel build that lacks secrets.
- **Keep a STOP as a failed notice:** retried up to three times for nothing,
  and the health check counts a person's choice as a fault.
- **Inbound STOP/START webhook:** rejected in [0049](0049-twilio-verify-and-messaging-a2p-10dlc.md);
  Advanced Opt-Out already blocks the send and 21610 tells us.
