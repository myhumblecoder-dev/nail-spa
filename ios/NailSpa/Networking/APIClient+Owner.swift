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

    private struct ActionBody: Encodable {
        let action: OwnerAction
    }

    private struct ClosedDayReply: Decodable {
        let date: String
        let closed: Bool
    }
}
