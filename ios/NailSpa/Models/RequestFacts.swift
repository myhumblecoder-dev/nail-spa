import Foundation

// Yoyo's join request cards (architecture §4 owner rows, ux-design §4.6,
// ADRs 0003, 0053, 0095, 0097): `ownerRequestCardDto` in a list,
// `ownerRequestDto` for one card. Owner-only: only an owner session can fetch
// them, and only owner screens show them.
//
// Every field but `id` decodes leniently. The server ships at once and the
// app takes days, so a field a newer server adds is ignored, one it stops
// sending falls back to empty, and a new enum value is `.unknown` rather than
// a card that won't open.

/// Where a request is. `FILTERED` never reaches Yoyo (ADR 0003); if any other
/// value ever did, it reads as `.unknown` and the card is read-only.
enum RequestStatus: String, Decodable, Equatable {
    case confirming = "CONFIRMING"
    case withOwner = "WITH_OWNER"
    case approved = "APPROVED"
    case declined = "DECLINED"
    case unknown

    init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = RequestStatus(rawValue: raw) ?? .unknown
    }

    var isDecided: Bool { self == .approved || self == .declined }

    /// Always words, never only a colour (ux §7).
    var label: String {
        switch self {
        case .confirming: "Waiting on confirmations"
        case .withOwner: "Ready for you"
        case .approved: "Approved"
        case .declined: "Declined"
        case .unknown: "Request"
        }
    }
}

/// How one named person answered (`PersonOutcome` in requestCard.ts).
enum PersonOutcome: String, Decodable, Equatable {
    case yes
    case no
    case noAnswer = "no_answer"
    case noMember = "no_member"
    case unknown

    init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = PersonOutcome(rawValue: raw) ?? .unknown
    }
}

/// `RequestWarning` in membership.ts.
enum RequestWarning: String, Decodable, Equatable {
    case saidNo = "said_no"
    case noAnswer = "no_answer"
    case unmatchedName = "unmatched_name"
    case unknown

    init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = RequestWarning(rawValue: raw) ?? .unknown
    }
}

/// A member on the card: id and name only. The member may since have been
/// removed or deleted, so the app shows the name and never links to them.
struct CardMember: Decodable, Equatable {
    var id: String?
    var name: String

    init(id: String?, name: String) {
        self.id = id
        self.name = name
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decodeIfPresent(String.self, forKey: .id)
        name = try c.decodeIfPresent(String.self, forKey: .name) ?? ""
    }

    private enum CodingKeys: String, CodingKey { case id, name }
}

/// One person the requester named.
struct PersonFact: Decodable, Equatable {
    var namedAs: String
    var member: CardMember?
    var outcome: PersonOutcome
    /// The member's own note to Yoyo.
    var note: String?

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        namedAs = try c.decodeIfPresent(String.self, forKey: .namedAs) ?? ""
        member = try? c.decodeIfPresent(CardMember.self, forKey: .member)
        outcome = (try? c.decodeIfPresent(PersonOutcome.self, forKey: .outcome)) ?? .unknown
        note = try c.decodeIfPresent(String.self, forKey: .note)
    }

    private enum CodingKeys: String, CodingKey { case namedAs, member, outcome, note }
}

/// The facts code computed for the card (ADR 0053). The app shows them as
/// they are and adds none of its own.
struct RequestFacts: Decodable, Equatable {
    var people: [PersonFact] = []
    var confirmedCount = 0
    var namedCount = 0
    /// The earliest YES (ADR 0070, 0095): who the approve dialog names.
    var confirmedBy: CardMember?
    var warnings: [RequestWarning] = []
    /// Removed or blocked people with a similar name.
    var similarNames: [String] = []

    init() {}

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        people = try c.decodeIfPresent([PersonFact].self, forKey: .people) ?? []
        confirmedCount = try c.decodeIfPresent(Int.self, forKey: .confirmedCount) ?? 0
        namedCount = try c.decodeIfPresent(Int.self, forKey: .namedCount) ?? 0
        confirmedBy = try? c.decodeIfPresent(CardMember.self, forKey: .confirmedBy)
        warnings = try c.decodeIfPresent([RequestWarning].self, forKey: .warnings) ?? []
        similarNames = try c.decodeIfPresent([String].self, forKey: .similarNames) ?? []
    }

    private enum CodingKeys: String, CodingKey {
        case people, confirmedCount, namedCount, confirmedBy, warnings, similarNames
    }
}

/// One row of a Requests list (`ownerRequestCardDto`). Instants are ISO
/// strings, shown in the studio's zone (MessageTime).
struct OwnerRequestSummary: Decodable, Equatable, Identifiable {
    let id: String
    var name: String
    var phoneMasked: String?
    var createdAt: String?
    var deadlineAt: String?
    var decidedAt: String?
    var status: RequestStatus
    var confirmedCount: Int
    var namedCount: Int
    var warningsCount: Int

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decodeIfPresent(String.self, forKey: .name) ?? ""
        phoneMasked = try c.decodeIfPresent(String.self, forKey: .phoneMasked)
        createdAt = try c.decodeIfPresent(String.self, forKey: .createdAt)
        deadlineAt = try c.decodeIfPresent(String.self, forKey: .deadlineAt)
        decidedAt = try c.decodeIfPresent(String.self, forKey: .decidedAt)
        status = try c.decodeIfPresent(RequestStatus.self, forKey: .status) ?? .unknown
        confirmedCount = try c.decodeIfPresent(Int.self, forKey: .confirmedCount) ?? 0
        namedCount = try c.decodeIfPresent(Int.self, forKey: .namedCount) ?? 0
        warningsCount = try c.decodeIfPresent(Int.self, forKey: .warningsCount) ?? 0
    }

    private enum CodingKeys: String, CodingKey {
        case id, name, phoneMasked, createdAt, deadlineAt, decidedAt, status, confirmedCount, namedCount, warningsCount
    }
}

/// One card (`ownerRequestDto`): the list row's fields plus what the card shows.
@dynamicMemberLookup
struct OwnerRequest: Decodable, Equatable, Identifiable {
    var card: OwnerRequestSummary
    /// E.164, in full: Yoyo may want to call.
    var phone: String?
    var facts: RequestFacts
    var summary: String?
    /// The server's stored answer to "did the model write this" (ADR 0095);
    /// the app never guesses from the wording.
    var summaryIsAi: Bool

    var id: String { card.id }

    subscript<T>(dynamicMember keyPath: KeyPath<OwnerRequestSummary, T>) -> T { card[keyPath: keyPath] }

    init(from decoder: Decoder) throws {
        card = try OwnerRequestSummary(from: decoder)
        let c = try decoder.container(keyedBy: CodingKeys.self)
        phone = try c.decodeIfPresent(String.self, forKey: .phone)
        facts = (try? c.decodeIfPresent(RequestFacts.self, forKey: .facts)) ?? RequestFacts()
        summary = try c.decodeIfPresent(String.self, forKey: .summary)
        summaryIsAi = (try? c.decodeIfPresent(Bool.self, forKey: .summaryIsAi)) ?? false
    }

    private enum CodingKeys: String, CodingKey { case phone, facts, summary, summaryIsAi }
}

struct OwnerRequestList: Decodable {
    let requests: [OwnerRequestSummary]
}

struct OwnerRequestReply: Decodable {
    let request: OwnerRequest
}

/// The three Requests lists (`?status=`).
enum RequestFilter: String, CaseIterable, Hashable {
    case ready = "with_owner"
    case confirming
    case decided

    var title: String {
        switch self {
        case .ready: "Ready"
        case .confirming: "Confirming"
        case .decided: "Decided"
        }
    }

    /// ux §5: "No requests waiting." for the cards that need her.
    var emptyText: String {
        switch self {
        case .ready: "No requests waiting."
        case .confirming: "No one is waiting on confirmations."
        case .decided: "Nothing decided in the last 30 days."
        }
    }
}

/// `POST owner/requests/<id>/decision`. No block option (ux §4.6).
enum RequestDecision: String, Encodable {
    case approve
    case decline
}
