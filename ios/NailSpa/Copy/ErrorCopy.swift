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
}
