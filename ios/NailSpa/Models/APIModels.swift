import Foundation

/// The admission stage `GET /api/v1/me` returns (architecture §2.5). The app
/// renders the screen for this stage and never works it out itself.
///
/// `unknown` exists because the server ships at once and the app takes days
/// through review: a stage added server-side must decode to something the app
/// can route (S4.2 sends it to sign-in) rather than failing all of `/me`.
enum Stage: String, Decodable, Equatable {
    case needsPhone = "needs_phone"
    case needsTerms = "needs_terms"
    case needsDoor = "needs_door"
    case requestPending = "request_pending"
    case requestDeclined = "request_declined"
    case active
    case removed
    case unknown

    init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = Stage(rawValue: raw) ?? .unknown
    }
}

/// Decides owner tabs vs client tabs for an `active` member (ADR 0014).
/// `unknown` for the same reason as `Stage.unknown`.
enum Role: String, Decodable, Equatable {
    case owner = "OWNER"
    case client = "CLIENT"
    case unknown

    init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = Role(rawValue: raw) ?? .unknown
    }
}

/// `meDto` (epics S2.4). Fields the server adds later are ignored by the
/// decoder; `name` and `phoneMasked` are null until the user has given them.
struct Me: Decodable, Equatable {
    let id: String
    let name: String?
    let role: Role
    let stage: Stage
    let canInvite: Bool
    let termsVersionRequired: Int
    let phoneMasked: String?
    let isDemo: Bool
    /// The caller's own no-show pause. Optional: a server from before S9.7
    /// doesn't send it, and then the app learns it from a refused booking.
    var bookingPaused: Bool? = nil
}

/// `GET /api/health`.
struct Health: Decodable, Equatable {
    let ok: Bool
}

/// `{ok: true}`, the body of a call that answers nothing else.
struct Ack: Decodable, Equatable {
    let ok: Bool
}

/// What a failed call means to the app.
///
/// Every v1 refusal is `{error: <code>, message?: <user-facing text>}`
/// (architecture §4): screens branch on `code` and show `message`.
enum APIError: Error, Equatable {
    /// The session is gone (expired, revoked, signed out elsewhere). The
    /// client has already cleared the token and told the app to sign out.
    case unauthorized
    /// An authenticated call was attempted with no session; nothing was sent.
    case notSignedIn
    /// The server refused with its `{error, message}` body.
    case server(status: Int, code: String, message: String?)
    /// A failure with no readable body (a proxy's HTML 502, say).
    case badStatus(Int)
}

extension JSONDecoder {
    /// The decoder every API response is read with. Shared so a test can
    /// decode a model without a request, and cannot drift from the client.
    ///
    /// No date strategy yet: studio dates are "YYYY-MM-DD" strings and times
    /// are minutes, both decoded as plain values (AGENTS.md, studio time).
    static let api = JSONDecoder()
}

// MARK: - Booking (architecture §4, S9.1/S9.2)

/// `studioDto`. Never the address (ADR 0068): there is no field for it.
struct Studio: Decodable, Equatable {
    let studioName: String
    let ownerName: String
    /// The zone `StudioCalendar` is pinned to.
    let timezone: String
    let dayStartMinute: Int
    let dayEndMinute: Int
    let slotStepMinutes: Int
    let bookingWindowDays: Int
    let venmoHandle: String?
}

/// `serviceDto`: one item on the active menu, in Yoyo's order.
struct Service: Decodable, Equatable, Identifiable, Hashable {
    let id: String
    let name: String
    let priceCents: Int
    let durationMinutes: Int
}

struct ServiceList: Decodable {
    let services: [Service]
}

/// A day's state in the booking window. `unknown` for a state the server
/// adds later: shown as not bookable rather than failing the whole grid.
enum DayState: String, Decodable, Equatable {
    case bookable
    case closed
    case taken
    case unknown

    init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = DayState(rawValue: raw) ?? .unknown
    }
}

struct DayAvailability: Decodable, Equatable {
    let date: String
    let state: DayState
}

struct AvailabilityDates: Decodable {
    let dates: [DayAvailability]
}

/// One start time and the services that end by close if started then
/// (ADR 0067). The app enables a service only if its id is listed here.
struct StartTime: Decodable, Equatable, Hashable {
    let minute: Int
    let serviceIds: [String]
}

struct DayStarts: Decodable {
    let date: String
    let starts: [StartTime]
}

enum BookingStatus: String, Decodable, Equatable {
    case booked = "BOOKED"
    case completed = "COMPLETED"
    case cancelled = "CANCELLED"
    case noShow = "NO_SHOW"
    case unknown

    init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = BookingStatus(rawValue: raw) ?? .unknown
    }
}

/// `bookingDto`: one of the caller's own visits, with the service as it was
/// when booked (ADR 0046). No address, ever (ADR 0068).
struct Booking: Decodable, Equatable, Identifiable {
    let id: String
    let date: String
    let startMinute: Int
    let serviceName: String
    let durationMinutes: Int
    let priceCents: Int
    let status: BookingStatus
    let paid: Bool
    let canPay: Bool
    let canChange: Bool
}

struct BookingList: Decodable, Equatable {
    let upcoming: [Booking]
    let past: [Booking]
}

struct BookingReply: Decodable {
    let booking: Booking
}

/// `PATCH /api/v1/bookings/<id>`. `serviceId` is nil when the service is
/// unchanged, so a move keeps the price it was booked at (ADR 0046).
struct ChangeBooking: Encodable, Equatable {
    let serviceId: String?
    let date: String
    let startMinute: Int

    // A nil service is left out of the body, not sent as null.
    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(serviceId, forKey: .serviceId)
        try c.encode(date, forKey: .date)
        try c.encode(startMinute, forKey: .startMinute)
    }

    private enum CodingKeys: String, CodingKey { case serviceId, date, startMinute }
}

/// `POST /api/v1/bookings`.
struct NewBooking: Encodable, Equatable {
    let serviceId: String
    let date: String
    let startMinute: Int
}
