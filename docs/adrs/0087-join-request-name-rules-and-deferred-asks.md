# 0087. Join requests: initial, nickname and first-name rules; a 20-a-day IP limit; filtered rows attach no member; member asks go out after the response

- Status: Accepted; member asks are pushes, and the IP limit's phone-cost reasoning no longer holds (the limit stays), amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)
- Date: 2026-12-01
- Deciders: Server engineer (S7.1, #23), pending orchestrator review
- Related: [architecture §5.4](../architecture.md#54-join-requests), [§8.1](../architecture.md#81-rate-limits-postgres-fixed-windows-srclibratelimitts), [0003](0003-secret-phrase-request-door.md), [0037](0037-no-enumeration.md), [0038](0038-rate-limits-in-postgres.md), [0048](0048-name-matching-code-first.md)

## Context

ADR 0048 scores a typed name against each `ACTIVE` member by the max of a
Levenshtein ratio and an order-insensitive token ratio, threshold 0.75, a tie
is no match, and names a nickname table as the follow-up if misses are common.
S7.1's examples need more than that ratio gives: "Kara L." must find Kara Lee
(ratio 0.75 only by luck of length), "Katie Ng" should find Katherine Ng, and a
bare "Kat" must be a **tie** between two Kat-ish members, which only happens if
a first name alone can match at all.

Separately, `POST /join-request` must not let timing tell a right phrase from a
wrong one (ADR 0037). A right phrase with a matched member texts that member;
an SMS round trip is hundreds of milliseconds, far louder than any database
difference.

## Decision

**Matching** (`src/lib/nameMatch.ts`, on `membership.bestMember`, still code
only, still "a tie is no match"). A member's score is the max of
`nameSimilarity` and, when the first typed token is the member's first name or
shares a group with it in `src/lib/nicknames.ts`:

- the typed name with its first token replaced by the member's first name,
  scored by `nameSimilarity` ("Jenny Smith" → Jennifer Smith = 1);
- **0.9** for exactly "first + one-letter last initial" whose initial starts
  the member's last name ("Kara L.");
- **0.75** (the threshold) for a first name alone ("Mia").

Fixed scores sit below an exact or near-exact full name, so a full name wins
over a first-name hit on someone else, and two members fitting one rule tie.
Only `ACTIVE` clients are candidates; never the owner or the App Review
account. A tie is stored exactly like no candidate (`memberId = null`).

**The IP limit is `join-request:ip:<ip>` 20 a day** (owner ruling on PR
#100), not the 5 architecture §8.1 first proposed. With one request per
account, an attempt over the limit burns that account for good, and a shared
home or office IP reaches five honest requests far more easily than twenty.
Guessing the phrase still costs a verified phone number per attempt; the IP
limit only slows someone who holds many numbers.

**Filtered requests** (wrong phrase, blocked identity, over
`join-request:ip` 20/day) are stored `FILTERED` with **every** confirmation's
`memberId = null`, so no member-scoped query can ever surface them. Every
needs_door submission makes the same queries in the same order (settings,
existing request, rate-limit hit, members, accounts, block list, one nested
create); the phrase compare is constant-time and names are matched on every
path.

**The requester's name must be a plain person name** (`src/lib/personName.ts`):
letters of any script, combining marks, spaces, apostrophes, hyphens and
periods, whitespace collapsed, 2–60 characters, and no period between two
words (that reads as a domain). Letters from every script stay allowed, but
the invisible fillers Unicode counts as letters or marks are refused: U+3164,
U+115F, U+1160, U+FFA0 (Hangul fillers) and U+034F (combining grapheme
joiner). It is quoted in the member's text in the
studio's voice, so a newline, link, digit, colon or slash would let a stranger
write a message from the studio. Anything else is `400 missing_fields`, the
same as any malformed body. The phone step's name (S3.3) should share this
rule.

**Member asks are sent after the response** with Next's `after()`. The route
schedules the same callback on every path (an empty list for filtered or
unmatched). Each ask is `notify(member, 'member_confirmation_ask', {key:
'vouch-ask:<confirmationId>'})`; a failure stays in the Notice ledger (ADR
0075).

## Consequences

- Positive: requesters can type names the way people remember them; the
  response's bytes and its database work do not depend on the phrase, the
  block list, the rate limit or the names.
- Negative: a first name alone now asks the one member with that first name,
  who may not be the person meant; they can answer No, and Yoyo sees it.
- Negative (residual timing): when both names resolve to one member the create
  inserts one confirmation row instead of two; Postgres work per row is
  sub-millisecond and indistinguishable from network jitter. `after()` work
  runs in the same function invocation, so a platform that held the response
  until it finished would undo the deferral; Vercel and `next start` flush
  first.
- Negative (residual risk, accepted by the owner): an honest requester behind
  an IP that already sent twenty requests today is still filtered for good,
  since an account gets one request ever and nothing tells them (ADR 0037).
  Twenty a day makes that rare for a home or office; it is not impossible
  (carrier-grade NAT, a busy venue's Wi-Fi). The higher limit also lets
  someone holding many verified numbers make 20 phrase guesses a day per IP
  instead of 5; each still costs a phone number and never reaches a member.
- Follow-ups: grow `nicknames.ts` only from real misses Yoyo reports. A future
  owner action, **"allow to request again"**, would let Yoyo clear a
  requester's FILTERED or DECLINED request (e.g. after they tell her in person
  they got no reply) so they can submit once more; it needs its own story, an
  owner-only route and a decision on whether it also resets `phraseOk` history.
  Revisit the limit if Yoyo sees filtered requests she wanted.

## Alternatives considered

- **Await the sends before answering**: simplest, but leaks phrase
  correctness through latency.
- **Pad every response to a fixed delay**: wastes function time on every call
  and still leaks when a send runs long.
- **Keep matched `memberId`s on filtered rows**: harmless only while every
  member-facing query also filters on status; one forgotten `where` would ask a
  member about a filtered request.
- **Let a first name match only with a last initial**: then "Kat" can never
  tie, contradicting the S7.1 example, and requesters who know only a first
  name match nobody.
