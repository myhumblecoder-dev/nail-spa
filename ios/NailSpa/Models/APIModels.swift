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
