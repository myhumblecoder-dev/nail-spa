# 0080. Local sign-in uses a committed test key through a dev-only `AUTH_JWKS_OVERRIDE`

- Status: Accepted; Google test tokens removed, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)
- Date: 2026-12-01
- Deciders: Server engineer (S3.1, #9), pending orchestrator review
- Related: [0026](0026-own-thin-auth-layer-not-authjs.md), [0056](0056-provider-seams-with-fakes.md), [0057](0057-local-first-testing-with-fakes.md), [0058](0058-dev-tools-guarded-dev-only.md), [docs/local-testing.md](../local-testing.md)

## Context

Every flow must run locally without Apple or Google credentials (ADR 0057),
but the native sign-in routes accept only tokens signed by keys the providers
publish. Tests can inject a key set into `verifyIdToken`; a running dev server
(curl, the Simulator, later UI tests) cannot. Token verification is not a
send to an outside service, so it does not fit the `src/lib/providers/` seam:
`identity.ts` uses `jose` directly, as ADR 0026 says.

## Decision

- `src/lib/identity.testkit.ts` holds a fixed RSA test key (private half
  included, on purpose), `testJwks()` (its public JWKS) and
  `signTestIdToken({provider, sub, aud, ...})`, plus a small CLI
  (`jwks`, `apple <sub>`, `google <sub>`). It is never imported by app code.
- `jwksFor(provider)` in `src/lib/identity.ts` uses `AUTH_JWKS_OVERRIDE` (a
  JWKS JSON string) instead of the provider's key set **only when
  `devToolsEnabled()`**: never under `NODE_ENV=production`, so never on Vercel,
  previews included. Issuer, audience, expiry and RS256 are still checked.
- Tests pass the key set explicitly (`verifyIdToken(..., { jwks })`) or set
  the override with `DEV_AUTH=1`; nothing ever fetches Apple's or Google's keys
  in a test.

## Consequences

- Positive: `curl` and the app can sign in as any `sub`, including Rae's
  blocked one, with no network and no setup beyond one `.env.local` line.
- Negative: a public private key in the repo. It is worthless while the
  override is off, and the override is tied to the same guard as every other
  dev tool; weakening `devToolsEnabled()` would now also mean anyone can sign
  in as anyone.
- Follow-ups: the real-token check happens in S4.5 on a device.

## Alternatives considered

- **Generate a key per developer:** an extra setup step and a key file to
  keep out of git, for no safety gain over a key that only dev accepts.
- **A fake "identity provider" under `src/lib/providers/`:** verification is
  local cryptography, not a call; a fake verifier would leave the real one
  unexercised in local runs.
- **Skip verification under `DEV_AUTH`:** the dev path would no longer test
  the code that ships.
