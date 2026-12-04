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

    /// `{inviteTtlDays}` is the setting (default 7), never hard-coded.
    static func footnote(days: Int) -> String {
        "The link works once and expires in \(days) days. Only share it with the friend you mean."
    }

    /// The setting's days, read off an invite just created: the client API
    /// does not send `inviteTtlDays`, and a new invite expires exactly that
    /// many days after it is made. Rounded, so the second or two between the
    /// server's clock and this one don't matter. Nil when there is no answer.
    static func ttlDays(expiresAt: String, now: Date) -> Int? {
        guard let expires = parse(expiresAt) else { return nil }
        let days = Int((expires.timeIntervalSince(now) / 86_400).rounded())
        return days > 0 ? days : nil
    }

    private static func parse(_ iso: String) -> Date? {
        let withFraction = ISO8601DateFormatter()
        withFraction.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return withFraction.date(from: iso) ?? ISO8601DateFormatter().date(from: iso)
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
