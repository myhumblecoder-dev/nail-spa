import Foundation

// Owner-only responses (architecture §4, routes under api/v1/owner). Only an
// owner session can fetch these; the client name and payment state never
// reach a client build's screens.

/// `ownerBookingDto`: one visit as Yoyo's calendar, Today and booking actions
/// show it.
struct OwnerBooking: Decodable, Equatable, Identifiable {
    let id: String
    let clientId: String
    /// "Former client" for a deleted account (ADR 0083).
    let clientName: String
    let date: String
    let startMinute: Int
    let serviceName: String
    let durationMinutes: Int
    let priceCents: Int
    let status: BookingStatus
    /// When she marked it paid (ISO instant), or nil.
    let paidAt: String?

    var isPaid: Bool { paidAt != nil }
}

/// One date of `GET /api/v1/owner/calendar`: closed or not, and the visit
/// that day shows (its holding visit, else its latest no-show).
struct OwnerDay: Decodable, Equatable, Identifiable {
    let date: String
    let closed: Bool
    var closedNote: String? = nil
    var booking: OwnerBooking? = nil

    var id: String { date }
}

struct OwnerCalendarReply: Decodable {
    let days: [OwnerDay]
}

/// A visit that has happened and isn't paid ("Needs you").
struct UnpaidItem: Decodable, Equatable, Identifiable {
    let bookingId: String
    let clientName: String
    let priceCents: Int
    let date: String

    var id: String { bookingId }
}

struct NeedsYou: Decodable, Equatable {
    let requests: Int
    let unpaid: [UnpaidItem]
    let unreadThreads: Int
}

/// `GET /api/v1/owner/today`. `date` is the studio's today by the server's
/// clock (the dev clock included), which every owner screen uses as "today".
struct OwnerToday: Decodable, Equatable {
    let date: String
    let closed: Bool
    var closedNote: String? = nil
    var booking: OwnerBooking? = nil
    let notesCount: Int
    let needsYou: NeedsYou

    var day: OwnerDay { OwnerDay(date: date, closed: closed, closedNote: closedNote, booking: booking) }
}

/// `PATCH /api/v1/owner/bookings/<id>` (ADR 0083).
enum OwnerAction: String, Encodable, Equatable, CaseIterable {
    case cancel
    case complete
    case noShow = "no_show"
    case paid
    case unpaid
}

struct OwnerBookingReply: Decodable {
    let booking: OwnerBooking
}
