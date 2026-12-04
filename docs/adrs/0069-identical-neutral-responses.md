# 0069. Declined, removed and blocked people see the same neutral response

- Status: Accepted; the neutral text replaced by the stage screen, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [ux-design §3.1](../ux-design.md#31-role-routing-both-platforms), [ux-design §8](../ux-design.md#8-decisions-made-here-engineersowner-should-know), [architecture §5.4–5.5](../architecture.md#54-join-requests), [0037](0037-no-enumeration.md)

## Context

Telling someone they were blocked, or why they were declined, invites argument
and lets them probe the rules. Yoyo knows these people socially.

## Decision

- Declined requesters, removed members and blocked identities all see the same
  screen ("Thanks for your interest in Yoyo's. She isn't able to take new
  clients right now." + Sign out) and receive the same style of short text.
- Filtered requests (wrong phrase, blocked) decline on the same clock as real
  declines.
- Client-facing copy avoids "error", "denied", "invalid", "rejected", "unauthorised".

## Consequences

- Positive: no information leaks; no confrontation through the app.
- Negative: a genuine mistake is invisible to the person; they must ask Yoyo directly.
- Copy: the UX wording is canonical everywhere, including architecture §5.5:
  screen "Thanks for your interest in Yoyo's. She isn't able to take new
  clients right now."; texts per [ux-design §6.1](../ux-design.md#61-sms-twilio--keep-under-160-chars-where-possible-always-start-with-the-studio-name-so-its-recognisable).

## Alternatives considered

- **Specific reasons:** leaks the block list and the rules.
