# 0003. Second door: secret phrase, two member confirmations, owner approval

- Status: Accepted; requesters need no verified phone, amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md); Yoyo may decide while confirming, and a pending request may be withdrawn and resent (three per account), amended by [0119](0119-early-request-decisions-withdraw-and-request-cap.md)
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [PRD §4.3](../PRD.md#43-door-2--request-with-the-secret-phrase), [architecture §5.4](../architecture.md#54-join-requests), [0004](0004-ai-informs-never-decides.md), [0037](0037-no-enumeration.md), [0048](0048-name-matching-code-first.md)

## Context

Some people who should be clients have no invite: a friend gave them the
phrase in person. Yoyo should not have to text anyone to check them. Prior art
(Blinkenshell's two vouches, Soho House proposals with committee approval)
pairs vouching with a final human decision.

## Decision

- A signed-in, phone-verified, terms-accepted non-member can submit **the secret
  phrase** (default `babycakes`, owner-editable), their name, and **two existing
  members** who know them.
- The server matches the names to members and asks each matched member to
  confirm (Yes/No + optional note). When both answer, or after 48 hours, Yoyo
  gets one **request card**. **Only Yoyo approves or declines**; approved
  requesters join at depth 2 and cannot invite.
- Wrong phrase or blocked identity: the request is stored as `FILTERED`, never
  reaches members or Yoyo, and becomes `DECLINED` at the same deadline: the
  same neutral outcome as a real decline.
- One request per identity, ever (`JoinRequest.requesterId @unique`).
- The phrase is stored plainly in `Settings` (Yoyo reads and edits it), compared
  normalised with `timingSafeEqual`, and never appears in a client response.

## Consequences

- Positive: strangers can be admitted without Yoyo doing reference checks;
  guessing costs a verified phone number per attempt.
- Negative: a requester waits up to 48 hours plus Yoyo's decision.
- `FILTERED` requests never reach Yoyo in v1: no card, no "refused" count.
  Declining does not block the requester; only removal blocks.
- Follow-ups: a low-priority "Refused" list is a possible later addition if
  Yoyo asks ([ux-design §9](../ux-design.md#9-open-ux-questions-for-yoyo)).

## Alternatives considered

- **Phrase alone admits:** phrases leak; no human ever looks.
- **One confirmation:** too easy for a single friend to be talked into it.
- **Auto-approve on two Yeses:** violates [0004](0004-ai-informs-never-decides.md)'s
  spirit; Yoyo wants the last word.
- **Hash the phrase:** Yoyo needs to read it back to tell people.
