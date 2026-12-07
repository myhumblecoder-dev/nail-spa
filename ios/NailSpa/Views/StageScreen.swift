import Foundation

/// The root screen the app shows. Decided only by `StageScreen`, from what
/// `/api/v1/me` says: the phone never works out a stage itself (ADR 0032).
enum Screen: Equatable {
    case signIn
    case terms
    case join
    case requestSent
    /// Declined, removed and blocked: one neutral screen (ADR 0069).
    case closed
    case owner(tabs: [OwnerTab])
    case client(tabs: [ClientTab])
}

/// Client mode tabs, in order (ux-design §3.3, ADR 0064).
enum ClientTab: String, CaseIterable, Hashable {
    case visit, messages, invite, account

    var title: String {
        switch self {
        case .visit: "Visit"
        case .messages: "Messages"
        case .invite: "Invite"
        case .account: "Account"
        }
    }

    var systemImage: String {
        switch self {
        case .visit: "calendar"
        case .messages: "bubble.left"
        case .invite: "person.badge.plus"
        case .account: "person.crop.circle"
        }
    }
}

/// Owner mode tabs, in order (ux-design §3.4, ADR 0065).
enum OwnerTab: String, CaseIterable, Hashable {
    case today, calendar, people, messages, settings

    var title: String {
        switch self {
        case .today: "Today"
        case .calendar: "Calendar"
        case .people: "People"
        case .messages: "Messages"
        case .settings: "Settings"
        }
    }

    var systemImage: String {
        switch self {
        case .today: "sun.max"
        case .calendar: "calendar"
        case .people: "person.2"
        case .messages: "bubble.left.and.bubble.right"
        case .settings: "gearshape"
        }
    }
}

enum StageScreen {
    /// - Parameter askingName: the server answered a join request or an
    ///   invite redeem with `409 needs_name` (ADR 0110). The terms screen
    ///   holds the name field, so it stands in front of the stage's screen
    ///   until the name is saved, at the stages where that answer can come.
    static func screen(for me: Me?, askingName: Bool = false) -> Screen {
        guard let me else { return .signIn }
        if askingName, [.needsDoor, .requestPending, .requestDeclined].contains(me.stage) { return .terms }
        return screen(stage: me.stage, role: me.role, canInvite: me.canInvite)
    }

    /// Stage first, then role for `active` (architecture §10.3).
    static func screen(stage: Stage, role: Role, canInvite: Bool) -> Screen {
        switch stage {
        case .needsTerms: return .terms
        case .needsDoor: return .join
        case .requestPending: return .requestSent
        case .requestDeclined, .removed: return .closed
        // A stage this build does not know: sign-in is the one screen that is
        // safe for anyone, and the next build will know where it goes.
        case .unknown: return .signIn
        case .active:
            switch role {
            case .owner: return .owner(tabs: OwnerTab.allCases)
            // Hidden, not disabled, when the server says no (ADR 0066). The
            // server decides; the phone never looks at depth.
            case .client: return .client(tabs: ClientTab.allCases.filter { $0 != .invite || canInvite })
            case .unknown: return .signIn
            }
        }
    }

    /// Under "Thanks, Priya." (ux-design §4.2). The answer comes as a push
    /// and a line in the app; there are no texts (ADR 0110).
    static let requestSentMessage = "Your request is in. If it can go ahead, you'll hear from Yoyo in the app within a few days."

    /// "Thanks, Priya." on the request-sent screen (ux-design §4.2).
    static func thanks(name: String?) -> String {
        let first = name?.split(whereSeparator: \.isWhitespace).first.map(String.init)
        guard let first else { return "Thanks." }
        return "Thanks, \(first)."
    }
}
