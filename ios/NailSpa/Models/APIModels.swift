import Foundation

/// The admission stage `GET /api/v1/me` returns (architecture §2.5). The app
/// renders the screen for this stage and never works it out itself.
///
/// `unknown` exists because the server ships at once and the app takes days
/// through review: a stage added server-side must decode to something the app
/// can route (S4.2 sends it to sign-in) rather than failing all of `/me`.
enum Stage: String, Decodable, Equatable {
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
/// decoder. `name` is null until Apple or the terms screen gave one (ADR
/// 0110); there is no phone.
struct Me: Decodable, Equatable {
    let id: String
    let name: String?
    let role: Role
    let stage: Stage
    let canInvite: Bool
    let termsVersionRequired: Int
    let isDemo: Bool
    /// The caller's own no-show pause. Optional: a server from before S9.7
    /// doesn't send it, and then the app learns it from a refused booking.
    var bookingPaused: Bool? = nil
    /// At `request_pending`, whether "Request sent" may offer to take the
    /// request back (ADR 0119). The server's own count decides it; nil from
    /// a server before 0119, which had no withdraw.
    var canWithdrawRequest: Bool? = nil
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

/// `studioDto`. Never the address: that comes only from the booking's own
/// address route, inside its window (ADR 0110).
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

/// `GET /api/v1/availability`. `menuFits` is false when no active service
/// fits the studio day, which is why every date is then closed: "isn't taking
/// bookings yet", not "fully booked" (ADR 0120, #197).
struct AvailabilityDates: Decodable, Equatable {
    let dates: [DayAvailability]
    let menuFits: Bool

    init(dates: [DayAvailability], menuFits: Bool = true) {
        self.dates = dates
        self.menuFits = menuFits
    }

    private enum CodingKeys: String, CodingKey { case dates, menuFits }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        dates = try c.decode([DayAvailability].self, forKey: .dates)
        // The production server before ADR 0120 doesn't send it; closed days
        // then mean what they always did.
        menuFits = try c.decodeIfPresent(Bool.self, forKey: .menuFits) ?? true
    }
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
/// when booked (ADR 0046). Never the address itself, only whether the
/// server would hand it over now (ADR 0110).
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
    /// Show address on this visit (ux-design §4.11). The server decides the
    /// window, the status and the demo account; the app only follows it.
    var canShowAddress: Bool = false
}

extension Booking {
    private enum CodingKeys: String, CodingKey {
        case id, date, startMinute, serviceName, durationMinutes, priceCents, status, paid, canPay, canChange, canShowAddress
    }

    // Written out (in an extension, so the memberwise init stays) only so a
    // missing `canShowAddress` reads as no: the button must never appear
    // because a field was absent.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        date = try c.decode(String.self, forKey: .date)
        startMinute = try c.decode(Int.self, forKey: .startMinute)
        serviceName = try c.decode(String.self, forKey: .serviceName)
        durationMinutes = try c.decode(Int.self, forKey: .durationMinutes)
        priceCents = try c.decode(Int.self, forKey: .priceCents)
        status = try c.decode(BookingStatus.self, forKey: .status)
        paid = try c.decode(Bool.self, forKey: .paid)
        canPay = try c.decode(Bool.self, forKey: .canPay)
        canChange = try c.decode(Bool.self, forKey: .canChange)
        canShowAddress = try c.decodeIfPresent(Bool.self, forKey: .canShowAddress) ?? false
    }
}

/// `GET /api/v1/bookings/<id>/address` (`addressDto`). Held in memory only
/// (AddressReveal), never written anywhere: not to disk, a log, the
/// calendar or a notification (ADR 0110).
struct StudioAddress: Decodable, Equatable {
    let address: String
    /// Yoyo's arrival notes, if she wrote any.
    let addressNote: String?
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

// MARK: - Request to join and vouching (architecture §4, S7.1/S7.2)

/// `POST /api/v1/join-request`. Built only by `JoinForm.validated()`, which
/// checks what the server checks of the body alone.
struct JoinRequestBody: Encodable, Equatable {
    let phrase: String
    let name: String
    let knownMembers: [String]
}

/// The `202` reply. Always `request_pending` from needs_door, whatever
/// matched (ADR 0037); the app reloads `/me` rather than relying on it.
struct JoinRequestReply: Decodable {
    let stage: Stage

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        stage = try c.decodeIfPresent(Stage.self, forKey: .stage) ?? .unknown
    }

    private enum CodingKeys: String, CodingKey { case stage }
}

/// One of my unanswered vouch asks (`confirmationAskDto`). Only the name the
/// requester typed: never the other named member, the phrase or a match score.
struct ConfirmationAsk: Decodable, Equatable, Identifiable {
    let id: String
    let requesterName: String
    /// An ISO instant. Not shown; the server already sends the oldest first.
    let askedAt: String

    init(id: String, requesterName: String, askedAt: String) {
        self.id = id
        self.requesterName = requesterName
        self.askedAt = askedAt
    }

    private enum CodingKeys: String, CodingKey { case id, requesterName, askedAt }

    // Without an id there is nothing to answer, and without a name there is
    // no question to ask: such a row is skipped (`Lossy`), not the list.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        requesterName = try c.decode(String.self, forKey: .requesterName)
        askedAt = try c.decodeIfPresent(String.self, forKey: .askedAt) ?? ""
    }
}

struct ConfirmationAskList: Decodable {
    let confirmations: [ConfirmationAsk]

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        confirmations = try c.decodeIfPresent(Lossy<ConfirmationAsk>.self, forKey: .confirmations)?.items ?? []
    }

    private enum CodingKeys: String, CodingKey { case confirmations }
}

/// `answered` outranks `closed` outranks `open` on the server (ADR 0094).
/// `unknown` for a state added later: shown as sorted, never as a form.
enum ConfirmationState: String, Decodable, Equatable {
    case open
    case answered
    case closed
    case unknown

    init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = ConfirmationState(rawValue: raw) ?? .unknown
    }
}

/// `confirmationDto`. Deliberately no note: the member's own note is for
/// Yoyo only and never comes back (ADR 0094).
struct Confirmation: Decodable, Equatable {
    let id: String
    let requesterName: String
    let state: ConfirmationState

    init(id: String, requesterName: String, state: ConfirmationState) {
        self.id = id
        self.requesterName = requesterName
        self.state = state
    }

    private enum CodingKeys: String, CodingKey { case id, requesterName, state }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        requesterName = try c.decodeIfPresent(String.self, forKey: .requesterName) ?? ""
        // No state: treated as sorted (VouchPhase), so no form is offered.
        state = try c.decodeIfPresent(ConfirmationState.self, forKey: .state) ?? .unknown
    }
}

/// `POST /api/v1/confirmations/<id>`: `{answer, note?}`.
struct ConfirmationAnswer: Encodable, Equatable {
    enum Choice: String, Encodable, Equatable {
        case yes = "YES"
        case no = "NO"
    }

    let answer: Choice
    /// Already trimmed and checked by `VouchNote`; nil is left out of the body.
    let note: String?

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(answer, forKey: .answer)
        try c.encodeIfPresent(note, forKey: .note)
    }

    private enum CodingKeys: String, CodingKey { case answer, note }
}

// MARK: - Invites (architecture §4, §5.3, S6.3)

/// `POST /api/v1/invites/preview`: whether the link can be used and, when it
/// can, the inviter's first name. Nothing else, so every unusable code looks
/// the same (ADR 0037).
struct InvitePreview: Decodable, Equatable {
    let valid: Bool
    let inviterFirstName: String?

    init(valid: Bool, inviterFirstName: String?) {
        self.valid = valid
        self.inviterFirstName = inviterFirstName
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        // No `valid`: treated as unusable, never as an invitation.
        valid = try c.decodeIfPresent(Bool.self, forKey: .valid) ?? false
        inviterFirstName = valid ? try c.decodeIfPresent(String.self, forKey: .inviterFirstName) : nil
    }

    private enum CodingKeys: String, CodingKey { case valid, inviterFirstName }
}

/// An invite as its inviter sees it. `unknown` for a state the server adds
/// later: listed with no label rather than failing the list.
enum InviteState: String, Decodable, Equatable {
    case sent, joined, expired, revoked, unknown

    init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = InviteState(rawValue: raw) ?? .unknown
    }
}

/// `inviteDto`. Never the friend's number.
struct Invite: Decodable, Equatable, Identifiable {
    let id: String
    let name: String
    let state: InviteState
    /// An ISO instant. Not shown: the list says only the state.
    let expiresAt: String

    init(id: String, name: String, state: InviteState, expiresAt: String) {
        self.id = id
        self.name = name
        self.state = state
        self.expiresAt = expiresAt
    }

    private enum CodingKeys: String, CodingKey { case id, name, state, expiresAt }

    // Without an id there is nothing to revoke: such a row is skipped
    // (`Lossy`), not the list.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decodeIfPresent(String.self, forKey: .name) ?? ""
        state = try c.decodeIfPresent(InviteState.self, forKey: .state) ?? .unknown
        expiresAt = try c.decodeIfPresent(String.self, forKey: .expiresAt) ?? ""
    }
}

struct InviteList: Decodable {
    let invites: [Invite]
    /// The setting's `inviteTtlDays`, for the footnote under Create link
    /// (ux-design §4.1a). Additive on the server, so optional: nil from a
    /// server that doesn't send it, or sends something that isn't a
    /// positive whole number, and the footnote then names no day count.
    let inviteTtlDays: Int?

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        invites = try c.decodeIfPresent(Lossy<Invite>.self, forKey: .invites)?.items ?? []
        let days = try? c.decodeIfPresent(Int.self, forKey: .inviteTtlDays)
        inviteTtlDays = days.flatMap { $0 > 0 ? $0 : nil }
    }

    private enum CodingKeys: String, CodingKey { case invites, inviteTtlDays }
}

/// `POST /api/v1/invites`. Built only by `InviteForm.validated()`.
struct NewInvite: Encodable, Equatable {
    /// The inviter's label for the link ("Who's this for?"). No phone: the
    /// server takes `{name}` only (ADR 0110).
    let name: String
}

/// The `201`: the invite, and the link, returned this once for the share
/// sheet (only its hash is stored, ADR 0047).
struct CreatedInvite: Decodable, Equatable {
    let invite: Invite
    let link: String
}

/// `DELETE /api/v1/invites/<id>`.
struct InviteReply: Decodable {
    let invite: Invite
}
