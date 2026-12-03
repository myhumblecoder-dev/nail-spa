import Foundation

/// Owner endpoints (architecture §4). Each refuses with 403 for a client
/// session, so calling one from client mode is harmless, only useless.
extension APIClient {
    func ownerToday() async throws -> OwnerToday {
        try await send("/api/v1/owner/today")
    }

    /// Every date from `from` through `to` (at most 92 days, server rule).
    func ownerCalendar(from: String, to: String) async throws -> [OwnerDay] {
        let reply: OwnerCalendarReply = try await send("/api/v1/owner/calendar?from=\(from)&to=\(to)")
        return reply.days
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

    /// Only from `WITH_OWNER`; a double tap gets `409 already_decided`
    /// and sends no second text. Refusals: `DecisionFailure`.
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
