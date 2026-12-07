# 0093. Messages API: a reply text for clients with no device, read on open, read-only threads for former clients

- Status: Accepted; no reply text (push and the thread only), amended by [0110](0110-iphone-only-apple-sign-in-no-phone-no-sms.md)
- Date: 2026-12-02
- Deciders: Owner (BotGuild AI LLC), orchestrator; written by server-engineer (S10.1)
- Related: [0012](0012-one-message-thread-per-client-polling.md), [0049](0049-twilio-verify-and-messaging-a2p-10dlc.md), [0051](0051-push-payloads-carry-route.md), [0055](0055-idempotent-sends-via-notice.md), [0075](0075-notify-channels-retries-and-partial-delivery.md), [architecture §4](../architecture.md#4-api-surface), [architecture §9](../architecture.md#9-notifications), [ux-design §6.1](../ux-design.md#61-sms-twilio--keep-under-160-chars-where-possible-always-start-with-the-studio-name-so-its-recognisable)

## Context

ADR 0012 gives each client one thread with Yoyo. S10.1 builds its API. Yoyo's
reply was push-only (`message_from_owner` in `notify.ts`), so a client with no
device registered (push never allowed, or the app removed) would never learn
she had answered. The texts the studio sends are a fixed list in ux-design
§6.1 and are the sample set for the A2P 10DLC campaign (ADR 0049, S1.2), so a
new text is a decision, not a copy edit. The API also needs answers on what
"read" means, what happens to a removed client's thread, and whether the App
Review account's messages reach Yoyo.

## Decision

- **Reply text.** `message_from_owner` texts the client only when they have no
  device to push to (`sms: 'fallback'`), with the new copy `messageReplyText`:
  "{studio}: {owner} replied to your message. {link}", link `/messages`. The
  text never carries the reply itself: it is a nudge to open the thread, and
  it keeps message bodies out of SMS. Opted-out numbers and the demo account
  are not texted, as for every send. Yoyo's own alert for a client's message
  stays push-only.
- **Keys.** Both directions use `message:<messageId>` (`noticeKey.message`);
  message ids are unique, so the two events never share a key.
- **Read on open.** A client's `GET /api/v1/messages` marks every unread
  message from Yoyo in their thread read; Yoyo's `GET owner/threads/[clientId]`
  marks every unread message from that client read. The whole thread, not
  just the page returned, because opening a thread shows the newest page.
- **Read receipts are Yoyo's only.** The owner DTO has `readAt`; the client
  DTO (`messageDto`) does not. Adding it later is additive; removing it from a
  shipped build would not be.
- **Former clients.** A removed client's thread stays in the inbox and readable
  (`canReply: false`); `POST owner/threads/[clientId]` answers `409
  client_inactive` for any client who is not `ACTIVE`. A deleted account's
  messages are already gone ([architecture §5.1](../architecture.md#51-membership)). A removed member can no longer read or
  write through the client route (`requireMember`).
- **Only clients have a client thread.** The owner calling `GET/POST
  /api/v1/messages` gets `403 forbidden`; a `clientId` that is not a client is
  `404 not_found`.
- **The demo account's thread stays out of Yoyo's inbox and the Today count**,
  as its bookings stay off her calendar (ADR 0023); its messages send her no
  alert. The thread is still reachable by id.
- **Paging.** 50 a page, newest last, `?before=<messageId>` for older ones,
  with `hasMore`. A `before` id not in the caller's thread is one `400
  invalid_before`, whether it exists elsewhere or not.
- **Inbox row.** `{clientId, clientName, lastMessage (100-character preview),
  lastFromOwner, lastAt, unread (count), canReply}`, unread threads first, then
  the most recent.

## Consequences

- Positive: a client without push still hears that Yoyo answered; the text
  reveals nothing a stranger holding the phone couldn't already see; one rule
  for read state on both sides.
- Negative: a text per reply costs money and is a new A2P sample. Reading only
  the first page still marks older messages read (harmless: they are older).
- Follow-ups: S1.2 adds "{studio}: {owner} replied to your message. {link}" to
  the campaign's sample messages. `/messages` has no web page (ADR 0091), like
  the other app links in texts; it needs a universal-link path when the AASA
  file is written. No rate limit on client messages in v1 (invite-only, a few
  a day); add one under ADR 0038 if a thread is ever flooded.

## Alternatives considered

- **Push only (as before):** a client with no device never hears back.
- **Text the reply itself:** puts message bodies in SMS, costs more segments
  for long replies, and makes every reply an A2P sample.
- **Mark only the returned page read:** older unread messages would stay
  unread forever unless the reader scrolled to them.
- **Hide removed clients' threads:** Yoyo loses the history of a conversation
  she may need.
