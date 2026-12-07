# 0056. External services only through provider seams with fakes

- Status: Accepted; no Twilio seams, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md); no AI seam (APNs and Apple revoke only), amended by [0111](0111-deterministic-only-no-ai.md)
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §14.5](../architecture.md#145-provider-seams-and-fakes), [0057](0057-local-first-testing-with-fakes.md)

## Context

Twilio, APNs and Anthropic calls cost money, need credentials, and cannot run
in CI or a laptop loop. Code that imports them directly cannot be tested end to end.

## Decision

- Each external service sits behind one small interface in `src/lib/providers/`
  (verify, texts, push, AI) with a real and a fake implementation. Business code
  never imports Twilio, APNs or the Anthropic SDK elsewhere.
- Selection by `SMS_PROVIDER` / `PUSH_PROVIDER` / `LLM_PROVIDER`: **fake by
  default outside production, real in production.** A `fake` value in
  production **throws at startup**.
- Fakes: Verify accepts only `000000`; texts and pushes go to the dev outbox;
  AI returns deterministic text from the same facts (still writes `AiUsage`).
- A new provider call ships with its fake in the same PR.

## Consequences

- Positive: every flow runs locally and in tests without credentials.
- Negative: fakes can diverge from real behaviour; provider-specific fixes must
  be proven against the real provider and say so.

## Alternatives considered

- **Provider test credentials everywhere:** still cost, still need network.
- **Mocking SDKs per test:** no end-to-end loop.
