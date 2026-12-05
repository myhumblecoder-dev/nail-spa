import XCTest
@testable import NailSpa

/// What sign-in and the terms step say when the server refuses, keyed by the
/// `error` code (architecture §4) and worded as ux-design §6.3. One place
/// (`ErrorCopy`), so no screen words a refusal its own way.
final class OnboardingErrorCopyTests: XCTestCase {
    func testTermsChangedSaysToReadThemAgain() {
        XCTAssertEqual(
            ErrorCopy.terms(APIError.server(status: 409, code: "terms_changed", message: nil)),
            "The terms were just updated. Please read them again."
        )
        XCTAssertEqual(ErrorCopy.terms(URLError(.timedOut)), "Something went wrong on our side. Please try again.")
    }

    /// The terms screen's name field (ux-design §4.2a): the person-name rule
    /// in the join form's words, and a plain ask when it is empty or the
    /// server says `needs_name`.
    func testTheNameLines() {
        XCTAssertEqual(ErrorCopy.badName, "Enter your name in letters, up to 60 characters.")
        XCTAssertEqual(ErrorCopy.badName, JoinForm.Problem.badName.message)
        XCTAssertEqual(ErrorCopy.needsName, "Enter your name to continue.")
    }

    /// Client-facing copy avoids these words (ux-design §6.3, ADR 0069).
    func testNoWordsTheStudioAvoids() {
        let lines = [
            ErrorCopy.termsChanged, ErrorCopy.generic, ErrorCopy.badName, ErrorCopy.needsName,
            ErrorCopy.signInFailed, ErrorCopy.tooMany,
        ]
        for line in lines {
            for word in ["error", "denied", "invalid", "rejected", "unauthorised", "blocked"] {
                XCTAssertFalse(line.lowercased().contains(word), "\"\(line)\" says \(word)")
            }
        }
    }
}
