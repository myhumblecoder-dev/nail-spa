# 0001. Keep it simple: one chair, and an explicit list of v1 non-goals

- Status: Accepted; the Android and email non-goals amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md) (no Android client at all, and invites are links the inviter shares); an email provider for the developer's report email, amended by [0114](0114-client-reports-emailed-to-the-developer.md)
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [PRD §3](../PRD.md#3-goals-and-non-goals), [architecture intro](../architecture.md), [AGENTS.md Conventions](../../AGENTS.md#conventions)

## Context

The first customer is one person running one chair for perhaps fifty clients.
Every extra feature or moving part is something an agent must maintain and the
owner must understand. Booking apps tend to grow payments, staff, marketing and
reviews because the market expects them; this studio needs none of them.

## Decision

The guiding rule for every choice is: **pick the option with fewer moving parts
unless the PRD needs the other one.** v1 explicitly does not include:

- taking payments in the app ([0008](0008-payment-in-person-venmo-link.md));
- multiple staff, chairs, or more than one client per day;
- an Android native app (Android clients use the website);
- public listing, discovery, reviews or marketing;
- clients chatting with the AI (client messages go to Yoyo);
- email (no provider in v1; [0009](0009-invites-bound-to-mobile-number-no-email.md));
- settings Yoyo has not asked for.

## Consequences

- Positive: small surface to build, test and secure; faster to v1.
- Negative: some requests (a second chair, card payments) will mean real work
  later, not a toggle.
- Follow-ups: adding any non-goal needs the owner's ask and a new ADR.

## Alternatives considered

- **Build a general salon booking product:** a different business; it would
  bury the trust rules that make this one worth building.
- **Add knobs "just in case":** each one is a test case and a support question.
