import Foundation

/// Owner endpoints (architecture §4). Each refuses with 403 for a client
/// session, so calling one from client mode is harmless, only useless.
extension APIClient {
    func ownerToday() async throws -> OwnerToday {
        try await send("/api/v1/owner/today")
    }

    /// Every date from `from` through `to` (at most 92 days, server rule).
    func ownerCalendar(from: String, to: String) async throws -> [OwnerDay] {
        try await ownerCalendarReply(from: from, to: to).days
    }

    /// The days and `menuIssue`, for the Calendar tab's prompt (#197).
    func ownerCalendarReply(from: String, to: String) async throws -> OwnerCalendarReply {
        try await send("/api/v1/owner/calendar?from=\(from)&to=\(to)")
    }

    /// Repeating what a visit already is answers 200 and changes nothing
    /// (ADR 0083), so a double tap is harmless.
    func ownerBooking(_ id: String, _ action: OwnerAction) async throws -> OwnerBooking {
        let reply: OwnerBookingReply = try await send(
            "/api/v1/owner/bookings/\(id)", method: "PATCH", body: ActionBody(action: action)
        )
        return reply.booking
    }

    /// `409 day_has_booking` while a client's visit holds the day.
    func closeDay(_ date: String) async throws {
        let _: ClosedDayReply = try await send("/api/v1/owner/closed-days/\(date)", method: "PUT")
    }

    func reopenDay(_ date: String) async throws {
        let _: ClosedDayReply = try await send("/api/v1/owner/closed-days/\(date)", method: "DELETE")
    }

    // MARK: - Join requests (S7.4, ADR 0097)

    /// Ready (`with_owner`, oldest first), confirming, or decided in the
    /// last 30 days (latest first): the server's order, kept as it is.
    func ownerRequests(_ filter: RequestFilter) async throws -> [OwnerRequestSummary] {
        let reply: OwnerRequestList = try await send("/api/v1/owner/requests?status=\(filter.rawValue)")
        return reply.requests
    }

    /// `404 not_found` when it doesn't exist or isn't hers to see.
    func ownerRequest(_ id: String) async throws -> OwnerRequest {
        let reply: OwnerRequestReply = try await send("/api/v1/owner/requests/\(Self.encoded(id))")
        return reply.request
    }

    /// From `WITH_OWNER`, or early from `CONFIRMING` (ADR 0119); a double
    /// tap gets `409 already_decided` and sends no second push, and a
    /// withdrawn request `404 not_found`. Refusals: `DecisionFailure`.
    func decideRequest(_ id: String, _ decision: RequestDecision) async throws -> OwnerRequest {
        let reply: OwnerRequestReply = try await send(
            "/api/v1/owner/requests/\(Self.encoded(id))/decision", method: "POST", body: DecisionBody(decision: decision)
        )
        return reply.request
    }

    private struct DecisionBody: Encodable {
        let decision: RequestDecision
    }

    private struct ActionBody: Encodable {
        let action: OwnerAction
    }

    private struct ClosedDayReply: Decodable {
        let date: String
        let closed: Bool
    }
}

// MARK: - Clients (S8.2, architecture §4 "Owner")

extension APIClient {
    /// Sorted and searched by the server (by name only, ADR 0110). Its
    /// order is kept as it is, ties included (#151).
    func ownerClients(query: String, sort: ClientSort) async throws -> OwnerClientList {
        var path = "/api/v1/owner/clients?sort=\(sort.rawValue)"
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        if !q.isEmpty {
            path += "&q=\(q.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "")"
        }
        return try await send(path)
    }

    /// `404 not_found` when they aren't a client (deleted, never admitted).
    func ownerClient(_ id: String) async throws -> ClientDetail {
        let reply: ClientDetailReply = try await send("/api/v1/owner/clients/\(Self.encoded(id))")
        return reply.client
    }

    /// Count and pause both back to zero (ADR 0006, 0088). The detail is
    /// reloaded after, so the reply's fields aren't read.
    func clearPause(_ id: String) async throws {
        let _: IgnoredReply = try await send("/api/v1/owner/clients/\(Self.encoded(id))/clear-pause", method: "POST")
    }

    /// Remove and block (architecture §5.5, ADR 0110). A repeat answers 200
    /// and changes nothing; the owner herself is `400 cannot_remove_owner`.
    func removeClient(_ id: String) async throws -> RemovedClient {
        try await send("/api/v1/owner/clients/\(Self.encoded(id))/remove", method: "POST")
    }

    func addNote(to clientId: String, body: String) async throws -> OwnerNote {
        let reply: OwnerNoteReply = try await send(
            "/api/v1/owner/clients/\(Self.encoded(clientId))/notes", method: "POST", body: NoteBody(body: body)
        )
        return reply.note
    }

    func updateNote(_ id: String, body: String) async throws -> OwnerNote {
        let reply: OwnerNoteReply = try await send(
            "/api/v1/owner/notes/\(Self.encoded(id))", method: "PATCH", body: NoteBody(body: body)
        )
        return reply.note
    }

    /// `204` with no body.
    func deleteNote(_ id: String) async throws {
        let _: NoContent = try await send("/api/v1/owner/notes/\(Self.encoded(id))", method: "DELETE")
    }

    private struct NoteBody: Encodable {
        let body: String
    }

    /// A reply whose body the app does not need: decodes from any JSON object.
    private struct IgnoredReply: Decodable {
        init(from decoder: Decoder) throws {}
    }
}
