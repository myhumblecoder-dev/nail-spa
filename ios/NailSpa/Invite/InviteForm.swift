import Foundation

/// The Invite tab's form (ux-design §5): the friend's name and mobile number,
/// both required (ADR 0009: no email invites).
///
/// Checked the way `parseInviteBody` (src/lib/invites.ts) checks the body,
/// in the same order, so a form the server would refuse never makes a
/// request. Nothing here can depend on whose number it is: inviting an
/// existing client answers "Invite sent" like anyone (ADR 0037).
struct InviteForm: Equatable {
    var name: String
    /// What the number field shows; formatted as it is typed.
    var number: String {
        didSet {
            let formatted = PhoneFormatter.display(number)
            if formatted != number { number = formatted }
        }
    }

    init(name: String = "", number: String = "") {
        self.name = name
        self.number = PhoneFormatter.display(number)
    }

    enum Problem: Error, Equatable {
        case phoneRequired
        case badPhone
        case badName

        /// The server's words for the same codes (src/app/api/v1/invites),
        /// with ux-design §5's line for a bad number.
        var message: String {
            switch self {
            case .phoneRequired: "Enter your friend's mobile number."
            case .badPhone: "That doesn't look like a mobile number."
            case .badName: "Enter your friend's name in letters, up to 60 characters."
            }
        }
    }

    func validated() -> Result<NewInvite, Problem> {
        if number.trimmingCharacters(in: .whitespaces).isEmpty { return .failure(.phoneRequired) }
        guard let phone = PhoneFormatter.e164(number) else { return .failure(.badPhone) }
        // The name is stored, listed and may be quoted in texts: the shared
        // text-safe rule (ADR 0087) at the server's default of 2 characters
        // (`personName` in src/lib/personName.ts, as parseInviteBody calls it).
        guard let name = PersonName.clean(name) else { return .failure(.badName) }
        return .success(NewInvite(name: name, phone: phone))
    }
}

extension InviteState {
    /// The row's state. ux-design avoids "revoked" in client copy (§6.3).
    var label: String {
        switch self {
        case .sent: "Sent"
        case .joined: "Joined"
        case .expired: "Expired"
        case .revoked: "Cancelled"
        case .unknown: ""
        }
    }

    /// The server revokes only an unused, unrevoked invite; anything else
    /// is its 404, so the swipe is offered only where it can work.
    var canRevoke: Bool { self == .sent }
}
