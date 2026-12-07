import XCTest
@testable import NailSpa

/// How a thread's pages fit together and what the inbox shows as unread
/// (S10.3, ADR 0012, ADR 0093). The server pages newest-last, 50 at a time,
/// `?before=<id>` for older ones; the app refreshes on open and on push, so
/// the newest page arrives again and again and must merge, not duplicate.
final class ThreadOrderingTests: XCTestCase {
    private func msg(_ n: Int, fromOwner: Bool = false) -> Message {
        // Minutes keep the ISO strings in order for n < 60.
        Message(id: "m\(String(format: "%02d", n))", body: "message \(n)", fromOwner: fromOwner,
                createdAt: String(format: "2026-12-01T15:%02d:00.000Z", n))
    }

    private func page(_ range: ClosedRange<Int>, hasMore: Bool) -> MessagePage {
        MessagePage(messages: range.map { msg($0) }, hasMore: hasMore)
    }

    private func ids(_ state: ThreadState) -> [String] { state.messages.map(\.id) }

    // MARK: - Pages

    func testTheFirstPageIsShownAsGivenOldestFirst() {
        var state = ThreadState()
        state.mergeLatest(page(1...3, hasMore: false))
        XCTAssertEqual(ids(state), ["m01", "m02", "m03"])
        XCTAssertFalse(state.hasMore)
        XCTAssertNil(state.olderCursor, "nothing older to ask for")
    }

    func testOlderPagesGoOnTopAndAskFromTheOldestHeld() {
        var state = ThreadState()
        state.mergeLatest(page(4...6, hasMore: true))
        XCTAssertEqual(state.olderCursor, "m04")

        state.mergeOlder(page(1...3, hasMore: false))
        XCTAssertEqual(ids(state), ["m01", "m02", "m03", "m04", "m05", "m06"])
        XCTAssertFalse(state.hasMore)
        XCTAssertNil(state.olderCursor)
    }

    func testARefreshAddsNewMessagesWithoutDuplicates() {
        var state = ThreadState()
        state.mergeLatest(page(1...3, hasMore: false))
        state.mergeLatest(page(2...5, hasMore: false))
        XCTAssertEqual(ids(state), ["m01", "m02", "m03", "m04", "m05"])
    }

    /// The newest page's `hasMore` is about what lies behind *it*; once older
    /// pages are loaded, it says nothing about the oldest one held.
    func testARefreshKeepsOlderPagesAndTheirHasMore() {
        var state = ThreadState()
        state.mergeLatest(page(7...9, hasMore: true))
        state.mergeOlder(page(4...6, hasMore: true))
        state.mergeLatest(page(8...10, hasMore: true))

        XCTAssertEqual(ids(state), ["m04", "m05", "m06", "m07", "m08", "m09", "m10"])
        XCTAssertTrue(state.hasMore)
        XCTAssertEqual(state.olderCursor, "m04")

        var all = ThreadState()
        all.mergeLatest(page(7...9, hasMore: true))
        all.mergeOlder(page(1...6, hasMore: false))
        all.mergeLatest(page(8...10, hasMore: true))
        XCTAssertFalse(all.hasMore, "the whole thread is held; a newest page can't undo that")
    }

    /// More than a page arrived since the last look: the new page doesn't
    /// reach what is held, so keeping both would hide a gap. Start over from
    /// the newest page; older ones load again on demand.
    func testARefreshThatLeavesAGapStartsOver() {
        var state = ThreadState()
        state.mergeLatest(page(1...3, hasMore: false))
        state.mergeLatest(page(10...12, hasMore: true))
        XCTAssertEqual(ids(state), ["m10", "m11", "m12"])
        XCTAssertTrue(state.hasMore)
        XCTAssertEqual(state.olderCursor, "m10")
    }

    func testAnEmptyThread() {
        var state = ThreadState()
        state.mergeLatest(MessagePage(messages: [], hasMore: false))
        XCTAssertTrue(state.messages.isEmpty)
        XCTAssertNil(state.olderCursor)
    }

    /// A page that somehow arrives out of order still reads oldest first, by
    /// the server's own order: time, then id.
    func testMessagesReadOldestFirstWithTheIdBreakingTies() {
        var state = ThreadState()
        let tie = "2026-12-01T15:00:00.000Z"
        state.mergeLatest(MessagePage(messages: [
            Message(id: "b", body: "b", fromOwner: false, createdAt: tie),
            msg(5),
            Message(id: "a", body: "a", fromOwner: true, createdAt: tie),
        ], hasMore: false))
        XCTAssertEqual(ids(state), ["a", "b", "m05"])
    }

    // MARK: - Sending

    func testASendShowsAtOnceThenBecomesTheServersMessage() {
        var state = ThreadState()
        state.mergeLatest(page(1...2, hasMore: false))

        let local = state.queue("Can I do almond shape?")
        XCTAssertEqual(state.outgoing.map(\.body), ["Can I do almond shape?"])
        XCTAssertEqual(state.outgoing.first?.failed, false)

        state.sent(local, as: msg(3))
        XCTAssertTrue(state.outgoing.isEmpty)
        XCTAssertEqual(ids(state), ["m01", "m02", "m03"])

        // The refresh that follows brings the same message back.
        state.mergeLatest(page(1...3, hasMore: false))
        XCTAssertEqual(ids(state), ["m01", "m02", "m03"])
    }

    func testAFailedSendStaysForARetry() {
        var state = ThreadState()
        let local = state.queue("hello")
        state.failed(local)
        XCTAssertEqual(state.outgoing.first?.failed, true)

        XCTAssertEqual(state.retry(local), "hello")
        XCTAssertEqual(state.outgoing.first?.failed, false)
        XCTAssertEqual(state.outgoing.count, 1, "a retry is the same bubble, not a second one")
        XCTAssertNil(state.retry("nope"))
    }

    func testARefusedSendIsDropped() {
        var state = ThreadState()
        let local = state.queue("hello")
        state.drop(local)
        XCTAssertTrue(state.outgoing.isEmpty)
    }

    // MARK: - Which thread a push is about

    func testAPushRefreshesOnlyItsOwnThread() {
        XCTAssertTrue(ThreadRef.mine.isAbout(.messages))
        XCTAssertFalse(ThreadRef.mine.isAbout(.ownerThread(clientId: "persona_l1")))
        XCTAssertTrue(ThreadRef.client(id: "persona_l1").isAbout(.ownerThread(clientId: "persona_l1")))
        XCTAssertFalse(ThreadRef.client(id: "persona_l1").isAbout(.ownerThread(clientId: "persona_l2")))
        XCTAssertFalse(ThreadRef.client(id: "persona_l1").isAbout(.messages))
        XCTAssertFalse(ThreadRef.mine.isAbout(.booking(id: "b1")))
    }

    // MARK: - The inbox

    private func row(_ id: String, unread: Int, canReply: Bool = true) -> OwnerThreadSummary {
        OwnerThreadSummary(clientId: id, clientName: id, lastMessage: "hi", lastFromOwner: false,
                           lastAt: "2026-12-01T15:00:00.000Z", unread: unread, canReply: canReply)
    }

    /// The server sorts (unread first, then latest); the app shows its order.
    func testTheInboxKeepsTheServersOrder() {
        var inbox = Inbox()
        inbox.replace([row("b", unread: 0), row("a", unread: 2), row("c", unread: 1)])
        XCTAssertEqual(inbox.threads.map(\.clientId), ["b", "a", "c"])
    }

    /// `unread` is a count of messages; the tab badge counts threads.
    func testTheBadgeCountsUnreadThreadsNotMessages() {
        var inbox = Inbox()
        XCTAssertEqual(inbox.unreadThreads, 0)
        inbox.replace([row("a", unread: 3), row("b", unread: 0), row("c", unread: 1)])
        XCTAssertEqual(inbox.unreadThreads, 2)
    }

    /// Opening a thread marks it read on the server (ADR 0093); the dot and
    /// the badge go at once rather than at the next refresh.
    func testOpeningAThreadClearsItsDotAndTheBadge() {
        var inbox = Inbox()
        inbox.replace([row("a", unread: 3), row("c", unread: 1)])
        inbox.markRead("a")
        XCTAssertEqual(inbox.threads.map(\.unread), [0, 1])
        XCTAssertEqual(inbox.threads.map(\.clientId), ["a", "c"], "no re-sort until the server says")
        XCTAssertEqual(inbox.unreadThreads, 1)
        inbox.markRead("unknown")
        XCTAssertEqual(inbox.unreadThreads, 1)
    }

    /// One push starts the inbox refresh and the open thread's GET together.
    /// An inbox reply taken before the thread's GET marked it read must not
    /// bring the dot and badge back (PR #115 review).
    func testAnInboxReplyFromBeforeAThreadWasReadKeepsItRead() {
        var inbox = Inbox()
        inbox.replace([row("a", unread: 0), row("c", unread: 1)])

        let fetch = inbox.beginFetch()          // inbox refresh starts
        inbox.markRead("a")                     // the open thread's GET answers first
        inbox.replace([row("a", unread: 1), row("c", unread: 1)], fetchedFrom: fetch)

        XCTAssertEqual(inbox.threads.map(\.unread), [0, 1])
        XCTAssertEqual(inbox.unreadThreads, 1)
    }

    /// A refresh that started after she read it is the newer word: a
    /// message that arrived since shows as unread again.
    func testAnInboxReplyFromAfterAThreadWasReadIsBelieved() {
        var inbox = Inbox()
        inbox.replace([row("a", unread: 2)])
        inbox.markRead("a")

        let fetch = inbox.beginFetch()
        inbox.replace([row("a", unread: 1)], fetchedFrom: fetch)

        XCTAssertEqual(inbox.threads.map(\.unread), [1])
    }
}
