import Foundation

/// The messages of one open thread, oldest first, plus what is being sent
/// (S10.3). Pure, so the paging rules are unit-tested without a view
/// (ThreadOrderingTests).
///
/// The thread refreshes on open and on push (ADR 0012), so the newest page
/// arrives again and again; it merges by id with what is held. Older pages
/// load on demand, `?before=` the oldest message held.
struct ThreadState: Equatable {
    private(set) var messages: [Message] = []
    /// Whether there is anything older than `messages.first` on the server.
    private(set) var hasMore = false
    /// Sends shown at once, before the server answers; a failed one stays
    /// as "Not sent · Tap to retry" (ux-design §5).
    private(set) var outgoing: [Outgoing] = []

    struct Outgoing: Equatable, Identifiable {
        let id: String
        let body: String
        var failed = false
    }

    /// The id to page back from, or nil when there is nothing older.
    var olderCursor: String? { hasMore ? messages.first?.id : nil }

    /// The newest page, on open or on refresh.
    mutating func mergeLatest(_ page: MessagePage) {
        let held = Set(messages.map(\.id))
        let reachesHeld = page.messages.contains { held.contains($0.id) }
        if !messages.isEmpty, !reachesHeld, page.hasMore {
            // More than a page arrived since the last look: what is held is
            // older than the page with unseen messages between. Start over
            // rather than show a thread with a hole in it.
            messages = Self.ordered(page.messages)
            hasMore = true
            return
        }
        let merged = Self.ordered(Self.union(messages, page.messages))
        // The page's `hasMore` describes what lies behind it. It speaks for
        // the oldest message held only when the page reaches back that far.
        if merged.first?.id == Self.ordered(page.messages).first?.id || messages.isEmpty {
            hasMore = page.hasMore
        }
        messages = merged
    }

    /// An older page, asked for with `olderCursor`.
    mutating func mergeOlder(_ page: MessagePage) {
        messages = Self.ordered(Self.union(messages, page.messages))
        hasMore = page.hasMore
    }

    // MARK: - Sending

    /// Shows `body` at once; returns the id to report the outcome with.
    mutating func queue(_ body: String) -> String {
        let id = UUID().uuidString
        outgoing.append(Outgoing(id: id, body: body))
        return id
    }

    mutating func sent(_ localId: String, as message: Message) {
        outgoing.removeAll { $0.id == localId }
        messages = Self.ordered(Self.union(messages, [message]))
    }

    mutating func failed(_ localId: String) {
        guard let i = outgoing.firstIndex(where: { $0.id == localId }) else { return }
        outgoing[i].failed = true
    }

    /// The body to send again, with the bubble back to "sending".
    mutating func retry(_ localId: String) -> String? {
        guard let i = outgoing.firstIndex(where: { $0.id == localId }) else { return nil }
        outgoing[i].failed = false
        return outgoing[i].body
    }

    /// A send the server refused for good (a read-only thread): no retry.
    mutating func drop(_ localId: String) {
        outgoing.removeAll { $0.id == localId }
    }

    // MARK: -

    private static func union(_ a: [Message], _ b: [Message]) -> [Message] {
        // The fresher copy wins (a `readAt` may have been set since).
        var byId = Dictionary(a.map { ($0.id, $0) }, uniquingKeysWith: { _, new in new })
        for message in b { byId[message.id] = message }
        return Array(byId.values)
    }

    /// The server's own order: time, then id (src/lib/messages.ts `page`).
    /// The instants are all the server's ISO strings, so they sort as text.
    private static func ordered(_ messages: [Message]) -> [Message] {
        messages.sorted { ($0.createdAt, $0.id) < ($1.createdAt, $1.id) }
    }
}

/// Which thread a screen shows, to tell whether a push is about it.
enum ThreadRef: Hashable {
    /// The client's own thread with Yoyo (`/messages`).
    case mine
    /// Yoyo's thread with one client (`/owner/threads/<id>`).
    case client(id: String)

    func isAbout(_ route: AppRoute) -> Bool {
        switch (self, route) {
        case (.mine, .messages): true
        case (.client(let id), .ownerThread(let clientId)): id == clientId
        default: false
        }
    }
}

/// Yoyo's inbox as the server last sent it (S10.3, ADR 0093).
struct Inbox: Equatable {
    private(set) var threads: [OwnerThreadSummary] = []
    /// Counts `markRead` calls, so a fetch can tell which reads it predates.
    private var readEpoch = 0
    /// The epoch at which each thread was last marked read here.
    private var readAt: [String: Int] = [:]

    /// The Messages tab badge: threads with something unread, not messages
    /// (ux-design §3.4).
    var unreadThreads: Int { threads.filter { $0.unread > 0 }.count }

    /// In the server's order (unread first, then latest); the app never
    /// re-sorts, so the rule lives in one place.
    mutating func replace(_ threads: [OwnerThreadSummary]) {
        self.threads = threads
    }

    /// Call as an inbox fetch starts; hand the result to
    /// `replace(_:fetchedFrom:)`.
    func beginFetch() -> Int { readEpoch }

    /// A fetch's answer. A push starts the inbox refresh and the open
    /// thread's GET together; if the GET marked a thread read after this
    /// fetch began, the server may have counted its unread before that, so
    /// the read stands.
    mutating func replace(_ threads: [OwnerThreadSummary], fetchedFrom ticket: Int) {
        self.threads = threads.map { thread in
            guard let read = readAt[thread.clientId], read > ticket else { return thread }
            var thread = thread
            thread.unread = 0
            return thread
        }
    }

    /// Opening a thread marks it read on the server; this clears the dot and
    /// the badge now rather than at the next refresh.
    mutating func markRead(_ clientId: String) {
        readEpoch += 1
        readAt[clientId] = readEpoch
        guard let i = threads.firstIndex(where: { $0.clientId == clientId }) else { return }
        threads[i].unread = 0
    }
}

/// What the composer may send: the server's rule (`MessageBody` in
/// src/lib/messages.ts), checked first so a bad draft never makes a request.
enum MessageDraft {
    static let limit = 2000
    /// The counter appears this close to the limit.
    static let warnWithin = 100

    /// The trimmed body, or nil when it can't be sent.
    static func body(from text: String) -> String? {
        let trimmed = trim(text)
        let length = trimmed.utf16.count // zod counts JavaScript string length
        return (1...limit).contains(length) ? trimmed : nil
    }

    /// JavaScript's `String.prototype.trim`, which zod's `.trim()` is:
    /// WhiteSpace (TAB, VT, FF, SP, NBSP, ZWNBSP/BOM and every Zs) and
    /// LineTerminator (LF, CR, LS, PS). Foundation's `.whitespacesAndNewlines`
    /// differs at the edges: it keeps U+FEFF and drops U+0085 and U+200B.
    static func trim(_ text: String) -> String {
        let scalars = text.unicodeScalars
        guard let first = scalars.firstIndex(where: { !isJSWhitespace($0) }),
              let last = scalars.lastIndex(where: { !isJSWhitespace($0) }) else { return "" }
        return String(scalars[first...last])
    }

    private static func isJSWhitespace(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.value {
        case 0x09, 0x0A, 0x0B, 0x0C, 0x0D, 0x20, 0xA0, 0xFEFF, 0x2028, 0x2029: return true
        default: return scalar.properties.generalCategory == .spaceSeparator
        }
    }

    /// "100 left", "3 too many", or nil while far from the limit.
    static func counter(for text: String) -> String? {
        let left = limit - trim(text).utf16.count
        if left < 0 { return "\(-left) too many" }
        return left <= warnWithin ? "\(left) left" : nil
    }
}

/// Message instants in studio time (AGENTS.md › Studio time): the zone from
/// `/studio`, never the phone's.
enum MessageTime {
    /// "Mon 1 Dec, 7:00am", under a bubble.
    static func label(_ iso: String, in calendar: StudioCalendar) -> String {
        guard let (date, minute) = studio(iso, in: calendar) else { return "" }
        return "\(SlotFormatter.date(date, in: calendar)), \(SlotFormatter.time(minute))"
    }

    /// "Mon 1 Dec", on an inbox row.
    static func day(_ iso: String, in calendar: StudioCalendar) -> String {
        guard let (date, _) = studio(iso, in: calendar) else { return "" }
        return SlotFormatter.date(date, in: calendar)
    }

    /// The studio date ("YYYY-MM-DD") an instant falls on.
    static func studioDate(_ iso: String, in calendar: StudioCalendar) -> String? {
        studio(iso, in: calendar)?.0
    }

    private static func studio(_ iso: String, in calendar: StudioCalendar) -> (String, Int)? {
        guard let instant = parse(iso) else { return nil }
        let c = calendar.calendar.dateComponents([.hour, .minute], from: instant)
        return (calendar.string(from: instant), (c.hour ?? 0) * 60 + (c.minute ?? 0))
    }

    private static func parse(_ iso: String) -> Date? {
        // `toISOString()` always has milliseconds; accept a plain one too.
        let precise = ISO8601DateFormatter()
        precise.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return precise.date(from: iso) ?? ISO8601DateFormatter().date(from: iso)
    }
}
