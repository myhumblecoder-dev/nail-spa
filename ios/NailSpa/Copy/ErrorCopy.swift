import Foundation

/// What onboarding says when the server refuses, keyed by its `error` code
/// (architecture §4) and worded as ux-design §6.3. The one place for this
/// copy, so a screen cannot word a refusal its own way, and the wording does
/// not change with a server deploy.
///
/// Nothing here may depend on who the person is (ADR 0037, 0069): these lines
/// say only what the person can do about it.
enum ErrorCopy {
    static let generic = "Something went wrong on our side. Please try again."

    /// No ux line for a limit; it says neither which limit nor whose.
    static let tooMany = "That's a lot of tries. Please wait a while and try again."
    /// The terms screen's name field (ux-design §4.2a): the person-name rule
    /// in the join form's words (JoinForm.Problem.badName), and the line for
    /// an empty field or the server's `409 needs_name`.
    static let badName = "Enter your name in letters, up to 60 characters."
    static let needsName = "Enter your name to continue."

    static let termsChanged = "The terms were just updated. Please read them again."

    /// One line for every way Sign in with Apple can fail but a limit: a bad
    /// or expired Apple token, the server not set up, the connection. Nothing
    /// in it says which, so it reveals nothing about the account (ADR 0037)
    /// and asks only what the person can do. Cancelling the sheet shows nothing.
    static let signInFailed = "Sign-in didn't go through. Please try again."

    /// `POST /api/v1/auth/apple` and Apple's own failures (S4.5).
    static func signIn(_ error: Error) -> String {
        if case .server(429, _, _)? = error as? APIError { return tooMany }
        return signInFailed
    }

    /// `terms/accept` and `GET /terms` failures.
    static func terms(_ error: Error) -> String {
        if case .server(_, "terms_changed", _)? = error as? APIError { return termsChanged }
        return generic
    }

    // MARK: - Show address (ux-design §4.11, §6.3)

    /// Every `404` from the address route: the window closed meanwhile, the
    /// visit was cancelled, the address was removed. One line for all of
    /// them, so it never says why (ADR 0110).
    static func addressUnavailable(ownerName: String) -> String {
        "The address isn't available right now. Message \(ownerName) if you need it."
    }

    // MARK: - Invites (S6.3)

    /// Every unusable link, on the landing (`{valid:false}`) and at the redeem
    /// (`403 invite_not_valid`: expired, revoked, unknown, or used by someone
    /// else first): one line, so none can be told apart (ux-design §4.1,
    /// §6.3; ADR 0037, 0110).
    static let inviteNotValid = "This invite link isn't working. Ask your friend to send you a new one."

    static let tooManyInvites = "That's a lot of invites for one day. Try again tomorrow."

    /// "Who's this for?" refused (`400 bad_name`, the person-name rule):
    /// the server's own words, shown inline under the field (ux-design §5).
    static let inviteBadName = "Enter your friend's name in letters, up to 60 characters."

    /// `POST /invites` refusals: `bad_name`, `cannot_invite`,
    /// `too_many_invites` (ADR 0110; there is no phone to refuse).
    /// `cannot_invite` never shows in practice (the tab is absent for anyone
    /// who can't invite, ADR 0066); if `/me` was stale it reads as generic,
    /// and the tab goes on the next reload.
    static func invite(_ error: Error) -> String {
        guard case .server(let status, let code, _)? = error as? APIError else { return generic }
        switch code {
        case "bad_name": return inviteBadName
        case "too_many_invites", "too_many_attempts": return tooManyInvites
        case "cannot_invite": return generic
        default:
            if status == 429 { return tooManyInvites }
            // A code this build doesn't know: the app's own words, never
            // the server's (ADR 0107).
            return generic
        }
    }
}
