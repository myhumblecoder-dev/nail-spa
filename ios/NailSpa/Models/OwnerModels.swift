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
    var menuIssue: MenuIssue? = nil
}

/// Why no client can book anything, whatever the calendar shows (ADR 0120,
/// #197): on `owner/today` and `owner/calendar`, nil when clients can book.
/// A reason this build doesn't know decodes as `.unknown` and still gets a
/// prompt, so a newer server never fails the screen.
enum MenuIssue: String, Decodable, Equatable {
    case noServices = "no_services"
    case noneFitHours = "none_fit_hours"
    case unknown

    init(from decoder: Decoder) throws {
        self = MenuIssue(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .unknown
    }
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
    var menuIssue: MenuIssue? = nil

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

// MARK: - Clients (S8.2; `src/lib/clients.ts`, `src/lib/removal.ts`)

/// How a member joined (ADR 0070). A value this build doesn't know decodes
/// as `.unknown`, so a newer server never fails the screen.
enum JoinedVia: String, Decodable, Equatable {
    case ownerBootstrap = "OWNER_BOOTSTRAP"
    case invite = "INVITE"
    case request = "REQUEST"
    case unknown

    init(from decoder: Decoder) throws {
        self = JoinedVia(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .unknown
    }
}

/// A member's status as Yoyo's client routes send it. The list and detail
/// carry ACTIVE and REMOVED; invitees may also be DELETED.
enum MemberStatus: String, Decodable, Equatable {
    case active = "ACTIVE"
    case removed = "REMOVED"
    case deleted = "DELETED"
    case pending = "PENDING"
    case unknown

    init(from decoder: Decoder) throws {
        self = MemberStatus(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .unknown
    }
}

/// `ownerClientDto`: one row of the client list, and the head of the detail.
/// No phone (ADR 0110).
struct OwnerClient: Decodable, Equatable, Identifiable {
    struct NextVisit: Decodable, Equatable {
        let id: String
        let date: String
        let startMinute: Int
        let serviceName: String
    }

    let id: String
    /// "Former client" for a deleted account.
    let name: String
    let status: MemberStatus
    /// The server's words for where they came from. Client detail composes
    /// its own from `invitedBy` (ClientLevelLabel, issue #139).
    var levelLabel: String? = nil
    var depth: Int? = nil
    var joinedVia: JoinedVia? = nil
    /// ISO instant they were admitted.
    var memberSince: String? = nil
    var removedAt: String? = nil
    /// Studio date of the latest completed visit.
    var lastVisit: String? = nil
    var nextVisit: NextVisit? = nil
    var noShowCount: Int = 0
    var bookingPaused: Bool = false
}

/// `GET /api/v1/owner/clients`: active clients and removed ones apart, each
/// in the server's order (by name or last visit, ties by id, #151).
struct OwnerClientList: Decodable, Equatable {
    let clients: [OwnerClient]
    let removed: [OwnerClient]
}

enum ClientSort: String, CaseIterable, Hashable {
    case name
    case lastVisit = "last_visit"

    var title: String {
        switch self {
        case .name: "Name"
        case .lastVisit: "Last visit"
        }
    }
}

struct ClientRef: Decodable, Equatable, Hashable {
    let id: String
    let name: String
}

/// Someone a client invited or confirmed in: any status, deleted ones
/// included as "Former client".
struct Invitee: Decodable, Equatable, Identifiable {
    let id: String
    let name: String
    let status: MemberStatus
    var depth: Int? = nil
    var joinedVia: JoinedVia? = nil
}

/// One of Yoyo's private notes (ADR 0010: never to the model).
struct OwnerNote: Decodable, Equatable, Identifiable {
    let id: String
    let body: String
    let createdAt: String
    let updatedAt: String
}

/// `GET /api/v1/owner/clients/<id>`'s `client`: the list row's fields at the
/// top level, plus the sections of Client detail (ux-design §3.4). The
/// vouchers are not read: the request card already shows them.
struct ClientDetail: Decodable, Equatable {
    let summary: OwnerClient
    let pauseClearedAt: String?
    let invitedBy: ClientRef?
    let invitees: [Invitee]
    /// Newest first.
    let notes: [OwnerNote]
    /// Every visit, latest first.
    let history: [OwnerBooking]

    private enum CodingKeys: String, CodingKey {
        case pauseClearedAt, invitedBy, invitees, notes, history
    }

    init(from decoder: Decoder) throws {
        // The row's fields sit beside the detail's, not under a key.
        summary = try OwnerClient(from: decoder)
        let c = try decoder.container(keyedBy: CodingKeys.self)
        pauseClearedAt = try c.decodeIfPresent(String.self, forKey: .pauseClearedAt)
        invitedBy = try c.decodeIfPresent(ClientRef.self, forKey: .invitedBy)
        invitees = try c.decodeIfPresent([Invitee].self, forKey: .invitees) ?? []
        notes = try c.decodeIfPresent([OwnerNote].self, forKey: .notes) ?? []
        history = try c.decodeIfPresent([OwnerBooking].self, forKey: .history) ?? []
    }
}

struct ClientDetailReply: Decodable {
    let client: ClientDetail
}

/// `POST …/remove`: what was cancelled. Read only by tests and logs; the
/// list reload shows the result.
struct RemovedClient: Decodable, Equatable {
    struct Cancelled: Decodable, Equatable {
        let id: String
        let date: String
    }

    let cancelled: [Cancelled]
}

struct OwnerNoteReply: Decodable {
    let note: OwnerNote
}

/// The name a deleted account goes by (`FORMER_CLIENT`, src/lib/dto.ts).
enum FormerClient {
    static let name = "Former client"
}
