# 0037. No enumeration anywhere

- Status: Accepted; `phone/start` removed and the address route added, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md); a pending request may be withdrawn (the same answer for a filtered one) up to three requests per account, and an early decision is an accepted signal, amended by [0119](0119-early-request-decisions-withdraw-and-request-cap.md)
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §8.2](../architecture.md#82-no-enumeration-anywhere), [architecture §5.4](../architecture.md#54-join-requests), [0003](0003-secret-phrase-request-door.md), [0069](0069-identical-neutral-responses.md)

## Context

The member list, the phrase and who is blocked are private. Any response that
varies with whether something matched lets an outsider probe for it.

## Decision

- `POST /phone/start` answers identically for every number.
- `POST /invites/preview` says only valid/invalid (plus inviter first name).
- `POST /join-request` always answers `202 {stage: "request_pending"}`, whether
  the phrase or names matched or the identity is blocked; failures become
  `FILTERED` and decline on the same clock as a real decline.
- Owner-only and "not yours" 404s are indistinguishable.
- No autocomplete or suggestions on member-name fields.
- **No visible lockout on join requests.** Over the rate limit
  (`join-request:ip`, architecture §8.1) the response is still the same
  `202`/"request received"; the extra submissions are counted and filtered.
  A "Too many tries" message would itself be a signal.

## Consequences

- Positive: nothing to learn by guessing.
- Negative: honest mistakes (a typo in the phrase) get no feedback; the person
  just waits for the neutral decline. Since one request per identity is allowed
  ever, a lockout message would add nothing for an honest user anyway.

## Alternatives considered

- **Helpful errors ("phrase incorrect"):** turns the form into an oracle.
