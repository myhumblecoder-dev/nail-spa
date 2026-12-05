import Foundation

/// The Invite tab's form (ux-design §4.1a, ADR 0110): one field, the label
/// "Who's this for?". The label is for the inviter's own list and Yoyo's,
/// never the friend's name. No phone number: an invite is a link the inviter
/// shares, and the studio sends nothing.
///
/// Checked the way `parseInviteBody` (src/lib/invites.ts) checks the body,
/// so a form the server would refuse never makes a request.
struct InviteForm: Equatable {
    var name: String

    init(name: String = "") {
        self.name = name
    }

    enum Problem: Error, Equatable {
        case badName

        var message: String {
            switch self {
            case .badName: ErrorCopy.inviteBadName
            }
        }
    }

    func validated() -> Result<NewInvite, Problem> {
        // The label may be quoted in Yoyo's "New member: Lee, via Kara" push:
        // the shared text-safe rule (ADR 0087) at the server's default of 2
        // characters (`personName` in src/lib/personName.ts).
        guard let name = PersonName.clean(name) else { return .failure(.badName) }
        return .success(NewInvite(name: name))
    }
}

/// The Invite tab's words, exactly as ux-design §4.1a has them.
enum InviteCopy {
    static let intro = "Invite a friend to book with Yoyo."
    static let nameLabel = "Who's this for?"
    static let create = "Create link"
    static let revoke = "Revoke"

    /// ux-design §4.1: under "This invite link isn't working…" on the landing.
    static let secretPhraseHint = "Have the secret phrase? Request to join"

    /// The safety line under Create link, there before anything is shared
    /// (ux-design §4.1a). `{inviteTtlDays}` is the setting as the server
    /// sends it, never hard-coded and never worked out on the phone. Without
    /// it (a server from before the field), the line keeps its warning and
    /// drops only the day count, rather than show a wrong number.
    static func footnote(days: Int?) -> String {
        guard let days else { return "The link works once. Only share it with the friend you mean." }
        return "The link works once and expires in \(days) days. Only share it with the friend you mean."
    }
}

extension InviteState {
    /// ux-design §4.1a: Sent · Joined · Expired · Revoked.
    var label: String {
        switch self {
        case .sent: "Sent"
        case .joined: "Joined"
        case .expired: "Expired"
        case .revoked: "Revoked"
        case .unknown: ""
        }
    }

    /// The server revokes only an unused, unrevoked invite; anything else
    /// is its 404, so the swipe is offered only where it can work.
    var canRevoke: Bool { self == .sent }
}
