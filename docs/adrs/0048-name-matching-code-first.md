# 0048. Match named members in deterministic code only; a tie is no match

- Status: Accepted
- Date: 2026-11-30
- Deciders: Owner (BotGuild AI LLC), orchestrator
- Related: [architecture §5.4](../architecture.md#54-join-requests), `src/lib/membership.ts` (`matchMember`), [0003](0003-secret-phrase-request-door.md), [0004](0004-ai-informs-never-decides.md)

## Context

Requesters type members' names however they remember them ("Smith, Sarah",
"Jen S."). Asking the wrong member would show a stranger the requester's name.

## Decision

- Matching against `ACTIVE` members is **deterministic code only**
  (`matchMember`): normalise (lower-case, punctuation to spaces), then score
  each member by the **max of the Levenshtein ratio and an order-insensitive
  token ratio**. The best score **≥ 0.75** (`NAME_MATCH_THRESHOLD`) wins.
- **A tie for best is no match.** Asking the wrong member would show them the
  requester's name, so ambiguity is never resolved by guesswork. There is **no
  Claude tie-break**; the model is not involved in matching.
- Unmatched names are stored with `memberId = null`; the card says "No member
  found for 'Jen S.'". Two names resolving to one member ask once.

## Consequences

- Positive: free, testable and repeatable; no member list goes to a third
  party; the model cannot invent a member.
- Negative: fuzzy thresholds will occasionally miss (or a tie drops a real
  match); the card shows "No member found" plainly and Yoyo decides anyway.
- Follow-ups: if misses are common, tune the threshold or add a nickname table
  in code, with tests.

## Alternatives considered

- **Model does all matching:** sends the member list to a third party and can hallucinate.
- **Model breaks ties among code-chosen candidates:** still sends member names
  out, adds cost and non-determinism for a rare case.
- **Exact match only:** too many "no member found" for real typing.
