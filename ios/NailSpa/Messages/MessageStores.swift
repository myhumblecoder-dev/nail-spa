import Foundation
import Observation
import OSLog

/// One open thread: the client's own, or Yoyo's with one client. The paging
/// and send rules are `ThreadState`; this only calls the API and keeps the
/// screen's load state.
@MainActor
@Observable
final class ThreadStore {
    enum Load: Equatable {
        case loading
        case loaded
        case failed
    }

    let ref: ThreadRef
    private(set) var state = ThreadState()
    private(set) var load: Load = .loading
    /// The other side's name: the client's for Yoyo, Yoyo's for a client.
    private(set) var otherName: String?
    /// False for a removed or deleted client's thread (ADR 0093).
    private(set) var canReply = true
    /// Why the composer is gone, or what the server said about a send.
    private(set) var notice: String?
    private(set) var isLoadingOlder = false
    /// The last fetch failure, for a routed thread's 404 (Router.detailFetchFailed).
    private(set) var fetchError: Error?
    private(set) var studio: Studio?

    @ObservationIgnored private let api: APIClient
    /// Told when the owner's GET has marked the client's messages read.
    @ObservationIgnored var onRead: ((String) -> Void)?
    @ObservationIgnored private static let log = Logger(subsystem: "dev.myhumblecoder.nailspa", category: "messages")

    static let readOnlyNotice = "This client is no longer active, so you can't reply here."

    init(ref: ThreadRef, api: APIClient) {
        self.ref = ref
        self.api = api
    }

    var calendar: StudioCalendar { StudioCalendar(timeZone: studio?.timezone ?? StudioCalendar.defaultZone) }

    /// How a message sits in the thread.
    enum Row: Equatable {
        /// A bubble on the right.
        case mine
        /// A bubble on the left.
        case theirs
        /// A system line: centred, in both roles' threads (ux-design §6.1).
        case notice
    }

    func row(_ message: Message) -> Row {
        // Checked first: the server marks system lines fromOwner, and Yoyo
        // must not see them as her own bubbles, nor a client as hers.
        if message.system { return .notice }
        return isMine(message) ? .mine : .theirs
    }

    /// Whose bubbles sit on the right: the signed-in side's.
    func isMine(_ message: Message) -> Bool {
        switch ref {
        case .mine: !message.fromOwner
        case .client: message.fromOwner
        }
    }

    /// The newest page, on appear, pull and push.
    func refresh() async {
        if studio == nil { studio = try? await api.studio() }
        do {
            switch ref {
            case .mine:
                state.mergeLatest(try await api.myThread())
                if otherName == nil { otherName = studio?.ownerName ?? "Yoyo" }
            case .client(let id):
                let thread = try await api.ownerThread(id)
                state.mergeLatest(thread.page)
                otherName = thread.client.name
                setCanReply(thread.client.canReply)
                onRead?(id)
            }
            fetchError = nil
            load = .loaded
        } catch {
            Self.log.error("thread fetch failed: \(String(describing: error), privacy: .public)")
            fetchError = error
            // A failed refresh keeps what is on screen.
            if load != .loaded { load = .failed }
        }
    }

    func loadOlder() async {
        guard let cursor = state.olderCursor, !isLoadingOlder else { return }
        isLoadingOlder = true
        defer { isLoadingOlder = false }
        do {
            switch ref {
            case .mine: state.mergeOlder(try await api.myThread(before: cursor))
            case .client(let id): state.mergeOlder(try await api.ownerThread(id, before: cursor).page)
            }
        } catch {
            Self.log.error("older messages failed: \(String(describing: error), privacy: .public)")
        }
    }

    /// Sends a draft the composer has already checked with `MessageDraft`.
    func send(_ body: String) async {
        let local = state.queue(body)
        await deliver(local, body)
    }

    /// "Not sent · Tap to retry".
    func retry(_ localId: String) async {
        guard let body = state.retry(localId) else { return }
        await deliver(localId, body)
    }

    private func deliver(_ localId: String, _ body: String) async {
        notice = nil
        do {
            let message: Message
            switch ref {
            case .mine: message = try await api.sendMessage(body)
            case .client(let id): message = try await api.reply(to: id, body)
            }
            state.sent(localId, as: message)
        } catch let error as APIError where error.isClientInactive {
            // Removed since the thread opened: no retry will ever succeed.
            state.drop(localId)
            setCanReply(false)
            if case .server(_, _, let message?) = error { notice = message }
        } catch let error as APIError where error.isInvalidBody {
            // The server won't take this body however often it is sent (its
            // rule moved, or a counting edge the composer missed): no retry
            // bubble that can never succeed, just the server's reason.
            state.drop(localId)
            if case .server(_, _, let message) = error {
                notice = message ?? "Write a message of up to \(MessageDraft.limit) characters."
            }
        } catch {
            Self.log.error("send failed: \(String(describing: error), privacy: .public)")
            state.failed(localId)
        }
    }

    /// The last report's outcome, for the thread's quiet confirmation line.
    private(set) var reportResult: ReportResult?

    /// Reports the other side's message (ADR 0113). Nothing in the thread
    /// changes: Yoyo keeps every message in view, and a client's report
    /// reaches Yoyo as a push, not as an edit to the thread.
    func report(_ message: Message, reason: ReportReason?) async {
        // The menu only offers Report where this holds; a stray call stays home.
        guard MessageReport.canReport(message, in: ref) else { return }
        do {
            try await api.report(message.id, reason: reason)
            reportResult = .reported
        } catch {
            Self.log.error("report failed: \(String(describing: error), privacy: .public)")
            reportResult = ReportResult.failure(error)
        }
    }

    func clearReportResult() {
        reportResult = nil
    }

    private func setCanReply(_ value: Bool) {
        canReply = value
        notice = value ? nil : (notice ?? Self.readOnlyNotice)
    }
}

/// Yoyo's inbox, shared by the Messages tab badge and its list, so opening a
/// thread clears both at once.
@MainActor
@Observable
final class InboxStore {
    enum Load: Equatable {
        case loading
        case loaded
        case failed
    }

    private(set) var inbox = Inbox()
    private(set) var load: Load = .loading
    private(set) var studio: Studio?

    @ObservationIgnored private let api: APIClient
    @ObservationIgnored private static let log = Logger(subsystem: "dev.myhumblecoder.nailspa", category: "messages")

    init(api: APIClient) {
        self.api = api
    }

    var calendar: StudioCalendar { StudioCalendar(timeZone: studio?.timezone ?? StudioCalendar.defaultZone) }

    func refresh() async {
        if studio == nil { studio = try? await api.studio() }
        // Taken before the request, so a thread marked read while it is in
        // flight stays read (Inbox.replace(_:fetchedFrom:)).
        let ticket = inbox.beginFetch()
        do {
            inbox.replace(try await api.ownerThreads(), fetchedFrom: ticket)
            load = .loaded
        } catch {
            Self.log.error("GET owner/threads failed: \(String(describing: error), privacy: .public)")
            if load != .loaded { load = .failed }
        }
    }

    func markRead(_ clientId: String) {
        inbox.markRead(clientId)
    }
}
