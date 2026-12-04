import Foundation

/// A refusal on the phone step: what to say, and what the screen offers next.
struct OnboardingProblem: Equatable {
    enum Next: Equatable {
        /// Wrong code: type it again.
        case retypeCode
        /// Expired: "Send a new one" (ux-design §6.3).
        case resend
        /// A rate limit: nothing to do but wait (ADR 0038).
        case wait
        /// Something about the number or name: back to those fields.
        case editNumber
        /// The connection or a code this build does not know.
        case retry
    }

    let message: String
    let next: Next
}

/// What onboarding says when the server refuses, keyed by its `error` code
/// (architecture §4) and worded as ux-design §6.3. The one place for this
/// copy, so a screen cannot word a refusal its own way, and the wording does
/// not change with a server deploy.
///
/// Nothing here may depend on whose number it is (ADR 0037, 0069): the server
/// answers the same for every number until the code is approved, and these
/// lines say only what the person can do about it.
enum ErrorCopy {
    static let generic = "Something went wrong on our side. Please try again."

    static let badCode = "That code didn't work. Check the text and try again."
    static let codeExpired = "That code has expired."
    /// No ux line for a limit. One for sends and guesses alike (ADR 0086:
    /// both are `429 too_many_codes`), saying neither which limit nor whose.
    static let tooMany = "That's a lot of tries. Please wait a while and try again."
    /// ux-design §6.3 has "Message us at {support}"; the app has no support
    /// address to name yet, so it reads as the server's own message does.
    static let phoneInUse = "That number's already linked to another account. Message us if that's wrong."
    static let phoneUnavailable = "That number can't be used. Message us if that's wrong."
    static let badPhone = "Enter a US mobile number, like 555 555 0123."
    /// The same words as the join form's name rule (JoinForm.Problem.badName).
    static let badName = "Enter your name in letters, up to 60 characters."

    static let termsChanged = "The terms were just updated. Please read them again."

    /// `phone/start` and `phone/check` refusals.
    static func phone(_ error: Error) -> OnboardingProblem {
        guard case .server(_, let code, let message)? = error as? APIError else {
            return OnboardingProblem(message: generic, next: .retry)
        }
        switch code {
        case "bad_code": return OnboardingProblem(message: badCode, next: .retypeCode)
        case "code_expired": return OnboardingProblem(message: codeExpired, next: .resend)
        case "too_many_codes": return OnboardingProblem(message: tooMany, next: .wait)
        case "phone_in_use": return OnboardingProblem(message: phoneInUse, next: .editNumber)
        case "phone_unavailable": return OnboardingProblem(message: phoneUnavailable, next: .editNumber)
        case "bad_phone": return OnboardingProblem(message: badPhone, next: .editNumber)
        case "bad_name": return OnboardingProblem(message: badName, next: .editNumber)
        // A code added after this build: the server's words are better than
        // none (architecture §4 says to show `message`).
        default: return OnboardingProblem(message: message ?? generic, next: .retry)
        }
    }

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
