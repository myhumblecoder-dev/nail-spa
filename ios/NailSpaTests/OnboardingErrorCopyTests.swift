import XCTest
@testable import NailSpa

/// What the phone and terms steps say when the server refuses, keyed by the
/// `error` code (architecture §4) and worded as ux-design §6.3. One place
/// (`ErrorCopy`), so no screen words a refusal its own way.
final class OnboardingErrorCopyTests: XCTestCase {
    private func phone(_ code: String, status: Int = 400, message: String? = nil) -> OnboardingProblem {
        ErrorCopy.phone(APIError.server(status: status, code: code, message: message))
    }

    func testWrongCode() {
        XCTAssertEqual(phone("bad_code"), OnboardingProblem(message: "That code didn't work. Check the text and try again.", next: .retypeCode))
    }

    /// ux §6.3: "That code has expired. **Send a new one**": the link is the
    /// resend action, which the screen draws from `next`.
    func testExpiredCodeOffersANewOne() {
        XCTAssertEqual(phone("code_expired"), OnboardingProblem(message: "That code has expired.", next: .resend))
    }

    /// One "slow down" for every limit, sends and guesses alike (ADR 0086),
    /// and nothing about whose number it is (ADR 0037).
    func testEveryLimitReadsTheSame() {
        let expected = OnboardingProblem(message: "That's a lot of tries. Please wait a while and try again.", next: .wait)
        XCTAssertEqual(phone("too_many_codes", status: 429), expected)
        XCTAssertEqual(phone("too_many_codes", status: 429, message: "That's a lot of codes. Please wait a while and try again."), expected)
    }

    func testNumberAlreadyLinked() {
        XCTAssertEqual(
            phone("phone_in_use", status: 409),
            OnboardingProblem(message: "That number's already linked to another account. Message us if that's wrong.", next: .editNumber)
        )
    }

    func testNumberThatCannotBeUsed() {
        XCTAssertEqual(
            phone("phone_unavailable", status: 403),
            OnboardingProblem(message: "That number can't be used. Message us if that's wrong.", next: .editNumber)
        )
    }

    func testMalformedNumberOrName() {
        XCTAssertEqual(phone("bad_phone"), OnboardingProblem(message: "Enter a US mobile number, like 555 555 0123.", next: .editNumber))
        XCTAssertEqual(phone("bad_name"), OnboardingProblem(message: "Enter your name in letters, up to 60 characters.", next: .editNumber))
    }

    /// The app's copy wins over the server's for the codes it knows, so the
    /// wording cannot drift with a server deploy.
    func testKnownCodesIgnoreTheServerMessage() {
        XCTAssertEqual(phone("bad_code", message: "Nope").message, "That code didn't work. Check the text and try again.")
    }

    /// A code this build does not know (the server ships first): the
    /// server's own message, else the generic line. Never a crash or a code.
    func testUnknownCodeShowsTheServerMessageOrTheGenericLine() {
        XCTAssertEqual(phone("brand_new", message: "Please update the app."), OnboardingProblem(message: "Please update the app.", next: .retry))
        XCTAssertEqual(phone("brand_new"), OnboardingProblem(message: "Something went wrong on our side. Please try again.", next: .retry))
    }

    func testConnectionFailuresAreTheGenericLine() {
        for error: Error in [URLError(.notConnectedToInternet), APIError.badStatus(502), APIError.notSignedIn] {
            XCTAssertEqual(ErrorCopy.phone(error), OnboardingProblem(message: "Something went wrong on our side. Please try again.", next: .retry))
        }
    }

    /// Client-facing copy avoids these words (ux-design §6.3, ADR 0069).
    func testNoWordsTheStudioAvoids() {
        let codes = ["bad_code", "code_expired", "too_many_codes", "phone_in_use", "phone_unavailable", "bad_phone", "bad_name", "x"]
        let lines = codes.map { phone($0).message } + [ErrorCopy.termsChanged, ErrorCopy.generic]
        for line in lines {
            for word in ["error", "denied", "invalid", "rejected", "unauthorised", "blocked"] {
                XCTAssertFalse(line.lowercased().contains(word), "\"\(line)\" says \(word)")
            }
        }
    }

    // MARK: - Terms

    func testTermsChangedSaysToReadThemAgain() {
        XCTAssertEqual(
            ErrorCopy.terms(APIError.server(status: 409, code: "terms_changed", message: nil)),
            "The terms were just updated. Please read them again."
        )
        XCTAssertEqual(ErrorCopy.terms(URLError(.timedOut)), "Something went wrong on our side. Please try again.")
    }
}
