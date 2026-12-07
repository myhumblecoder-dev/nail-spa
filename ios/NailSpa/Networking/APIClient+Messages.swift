import Foundation

/// Messages (architecture §4, ADR 0093). The client's own thread is under
/// `/api/v1/messages`; Yoyo's inbox and replies are owner routes, which
/// refuse a client session.
extension APIClient {
    // MARK: - Client

    /// The caller's thread with Yoyo. Opening it marks Yoyo's messages read.
    func myThread(before: String? = nil) async throws -> MessagePage {
        try await send("/api/v1/messages\(Self.beforeQuery(before))")
    }

    /// `400 invalid_body` outside 1–2000 characters (MessageDraft checks first).
    func sendMessage(_ body: String) async throws -> Message {
        let reply: MessageReply = try await send("/api/v1/messages", method: "POST", body: NewMessage(body: body))
        return reply.message
    }

    // MARK: - Owner

    /// Unread threads first, then the latest: the server's order.
    func ownerThreads() async throws -> [OwnerThreadSummary] {
        let reply: OwnerThreadsReply = try await send("/api/v1/owner/threads")
        return reply.threads
    }

    /// One client's thread; marks their messages read. `404 not_found` when
    /// the id isn't a client.
    func ownerThread(_ clientId: String, before: String? = nil) async throws -> OwnerThreadPage {
        try await send("/api/v1/owner/threads/\(Self.encoded(clientId))\(Self.beforeQuery(before))")
    }

    /// `409 client_inactive` once the client is removed or deleted.
    func reply(to clientId: String, _ body: String) async throws -> Message {
        let reply: MessageReply = try await send(
            "/api/v1/owner/threads/\(Self.encoded(clientId))", method: "POST", body: NewMessage(body: body)
        )
        return reply.message
    }

    // MARK: - Both

    /// Reports the other side's message (ADR 0113). One route for clients
    /// and Yoyo; it answers only `{ok:true}`, also for a repeat. Every
    /// message the caller may not report is the same `404 not_found`.
    func report(_ messageId: String, reason: ReportReason?) async throws {
        let _: ReportReply = try await send(
            "/api/v1/reports", method: "POST", body: NewReport(messageId: messageId, reason: reason)
        )
    }

    /// `{ok:true}`. Nothing in it is read: a 2xx is the answer.
    private struct ReportReply: Decodable {}

    private static func beforeQuery(_ before: String?) -> String {
        guard let before else { return "" }
        return "?before=\(encoded(before))"
    }
}
