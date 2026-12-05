# 0112. APNs: the host per token, one payload contract, a provider that never throws, and a production build that refuses without its key

- Status: Accepted
- Date: 2026-12-05
- Deciders: Orchestrator, server engineer (S11.1, #44)
- Related: [0050](0050-apns-direct.md), [0051](0051-push-payloads-carry-route.md), [0056](0056-provider-seams-with-fakes.md), [0075](0075-notify-channels-retries-and-partial-delivery.md), [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md), [architecture §4](../architecture.md#4-api-surface), [§8.5](../architecture.md#85-schema-changes-and-deploys), [§9](../architecture.md#9-notifications), [§14.5](../architecture.md#145-provider-seams-and-fakes)

## Context

ADR 0050 stores `apnsEnv` on each `DeviceToken` and ADR 0051 puts a `route`
in every push, but Roughly's `push.ts`, which we copied, still picks the host
from one global `APNS_ENVIRONMENT` and sends only `aps`. A sandbox token sent
to the production host (or the reverse) is refused, so with one global host
either Debug or TestFlight phones would get nothing. Every notice is a push
since ADR 0110, so the S6 change (#155) made the production build refuse
without the APNs variables; no ADR recorded that. Until this story the real
provider was a stub that threw.

## Decision

- **Host per token.** Each send goes to the host the token belongs to:
  `DeviceToken.apnsEnv` `sandbox` → `api.sandbox.push.apple.com`, anything
  else (the column's default is `production`) → `api.push.apple.com`. There
  is no `APNS_ENVIRONMENT`; it is not read. The app reports the environment
  with the token (`POST /api/v1/devices {token, apnsEnv}`, both required),
  and a re-registration rewrites it.
- **One payload contract**, built in one place (`providers/apnsPayload.ts`)
  for the real sender and the Simulator fake: `{"aps": {"alert": {title,
  body}, "sound": "default", "thread-id"?}, "route"}`, `route` top level
  beside `aps`. `collapseId` goes as the `apns-collapse-id` header, and is
  left off when over Apple's 64 bytes rather than failing the send. Nothing
  else goes in a payload; never the address.
- **The provider never throws.** `src/lib/providers/apns.ts` answers every
  send with `{ok, unregistered, error?}`. `error` is a short code safe to
  store: Apple's one-word reason, the HTTP status, `not_configured` (a
  variable missing, before any connection), `key_invalid`, `timeout` (10 s)
  or `network`. Device tokens and the key are never in an error or a log.
  `410` is `unregistered`, and `notify()` deletes that row.
- **Provider token**: ES256 with `dsaEncoding: 'ieee-p1363'`, cached for 50
  minutes per key, dropped early on `ExpiredProviderToken` or
  `InvalidProviderToken`. It is minted from the wall clock, not `clock.ts`:
  Apple checks `iat` against real time.
- **The production build refuses** (exits before the schema push, so the
  deployment is never promoted) when any of `APNS_KEY_ID`, `APNS_TEAM_ID`,
  `APNS_PRIVATE_KEY`, `APNS_BUNDLE_ID` is blank. The server itself never
  refuses to start over them. The script repeats `push.ts`'s
  `APNS_ENV_VARS` (scripts can't import `src/lib`), and `push.test.ts`
  fails if the copies differ.
- **Devices are the caller's own.** Registration binds a token to the caller
  and moves it off whoever had it ("phone wins"). `DELETE /api/v1/devices`
  and sign-out's optional `{deviceToken}` delete only the caller's row, so
  knowing a token never unregisters someone else's phone.

## Consequences

- Positive: one server pushes to Debug and TestFlight builds at once; a
  missing key or a dead network is a failed push in the Notice ledger, never
  a crashed booking or cron tick, and the client's in-app record still goes
  out (ADR 0075); a release without the key cannot ship.
- Negative: an app that reports the wrong `apnsEnv` gets nothing, quietly (APNs
  answers `400 BadDeviceToken`, recorded in the ledger). `BadDeviceToken` does
  not delete the row; only `410` does.
- Follow-ups: the iOS app registers its token with `apnsEnv` from its build
  configuration (Debug → `sandbox`, Release → `production`) and sends
  `{deviceToken}` with sign-out (I5). A real send needs the owner's key and a
  device; it is not covered by CI.

## Alternatives considered

- **One global `APNS_ENVIRONMENT`** (Roughly): Debug and TestFlight phones
  can't both get pushes from one server. Rejected.
- **Try production, then retry on sandbox after `BadDeviceToken`**: two
  requests for every Debug push and a guess where the app already knows.
  Rejected.
- **The provider throws on a missing variable** (the old stub): `notify()`
  catches it, but the error text is free-form and a throw is easy to leave
  uncaught elsewhere. Rejected for a stored code, as the Apple revoke does.
- **Refuse to start the server without the key**: takes down every route the
  live app calls, including the ones that never push. Rejected; the build
  check stops the release instead.
