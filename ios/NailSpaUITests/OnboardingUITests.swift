import XCTest

/// The phone and terms steps (epics S4.4, ADR 0033, 0034): Nina enters her
/// name and number, gets a wrong code wrong, the right one right, agrees to
/// the terms and reaches the join form. The stage decides each screen.
///
/// Spends Nina's phone step, so it needs the fresh seed
/// `scripts/ios-test.sh ui` makes, and it runs before RequestPendingUITests
/// (XCTest runs classes in name order), which then finds her at the door.
final class OnboardingUITests: XCTestCase {
    private let raesNumber = "5555550105"
    private let ninasNumber = "5555550104"

    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    func testNinaVerifiesHerPhoneAcceptsTheTermsAndReachesTheJoinForm() {
        let app = UITestApp.launch(as: "persona_newcomer")
        XCTAssertTrue(app.staticTexts["Verify your phone"].waitForExistence(timeout: UITestApp.timeout))

        // Rae's number (removed and on the block list) gets the same "We sent
        // a code" as anyone's: the app has nothing to tell them apart by
        // (ADR 0037, 0069). Nothing is checked, so nothing happens to Nina.
        UITestOnboarding.sendCode(app, name: "Nina Park", number: raesNumber)
        let raes = codeScreen(app, showing: "555 555 0105")
        attachScreenshot("code-sent-raes-number")

        app.buttons["phone.changeNumber"].tap()
        UITestOnboarding.sendCode(app, name: "Nina Park", number: ninasNumber)
        let ninas = codeScreen(app, showing: "555 555 0104")
        XCTAssertEqual(raes, ninas, "the code screen differs by number")
        attachScreenshot("code-sent")

        // A wrong code: ux-design §6.3's copy, and the field is clear for another go.
        UITestOnboarding.enter("111111", in: app)
        let problem = app.staticTexts["phone.problem"]
        XCTAssertTrue(problem.waitForExistence(timeout: UITestApp.timeout), "no bad-code copy")
        XCTAssertEqual(problem.label, "That code didn't work. Check the text and try again.")
        attachScreenshot("bad-code")

        // The field keeps the keyboard after a refusal: the next code is typed
        // straight in, without tapping the field again (review of #133).
        typeIntoFocusedCodeField("222222", in: app)
        XCTAssertTrue(problem.waitForExistence(timeout: UITestApp.timeout), "no bad-code copy for the second code")
        XCTAssertEqual(problem.label, "That code didn't work. Check the text and try again.")

        // ...and after "Send a new one" (open 30 s after the send).
        let resend = app.buttons["phone.resend"]
        let open = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isEnabled == true"), object: resend)
        XCTAssertEqual(XCTWaiter.wait(for: [open], timeout: 45), .completed, "Send a new one never opened")
        resend.tap()
        XCTAssertTrue(app.staticTexts["phone.notice"].waitForExistence(timeout: UITestApp.timeout), "no new-code notice")
        XCTAssertEqual(app.staticTexts["phone.notice"].label, "We sent a new code.")

        typeIntoFocusedCodeField(UITestOnboarding.code, in: app)

        // Terms: the studio's current text, the two links, one "I agree".
        let agree = app.buttons["terms.agree"]
        XCTAssertTrue(agree.waitForExistence(timeout: UITestApp.timeout), "no terms screen")
        XCTAssertTrue(app.staticTexts["Studio terms"].exists)
        let text = app.staticTexts["terms.text"]
        XCTAssertTrue(text.waitForExistence(timeout: UITestApp.timeout))
        XCTAssertTrue(text.label.contains("studio terms"), "terms text: \(text.label)")
        XCTAssertTrue(app.links["terms.platformLink"].exists || app.buttons["terms.platformLink"].exists, "no Terms link")
        XCTAssertTrue(app.links["terms.privacyLink"].exists || app.buttons["terms.privacyLink"].exists, "no Privacy link")
        attachScreenshot("terms")
        UITestOnboarding.waitUntilEnabled(agree)
        agree.tap()

        // needs_door: the join form, with the name she gave at the phone step.
        let phrase = app.textFields["join.phrase"]
        XCTAssertTrue(phrase.waitForExistence(timeout: UITestApp.timeout), "no join form")
        XCTAssertTrue(app.staticTexts["Request to join"].exists)
        XCTAssertEqual(app.textFields["join.name"].value as? String, "Nina Park")
        attachScreenshot("join-form")
    }

    // MARK: - Helpers

    /// Types with no tap first: fails if the code field does not have the
    /// keyboard, which is the point.
    private func typeIntoFocusedCodeField(_ code: String, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        let field = app.textFields["phone.code"]
        let focused = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "isEnabled == true AND hasKeyboardFocus == true"), object: field
        )
        XCTAssertEqual(XCTWaiter.wait(for: [focused], timeout: UITestApp.timeout), .completed, "the code field lost the keyboard", file: file, line: line)
        app.typeText(code)
    }

    /// Everything the code screen says, with the number shown in it replaced,
    /// so two screens can be compared for anything but the typed number.
    private func codeScreen(_ app: XCUIApplication, showing number: String, file: StaticString = #filePath, line: UInt = #line) -> [String] {
        XCTAssertTrue(app.staticTexts["We sent a code"].waitForExistence(timeout: UITestApp.timeout), "no code screen", file: file, line: line)
        XCTAssertTrue(app.textFields["phone.code"].exists, file: file, line: line)
        XCTAssertTrue(app.buttons["phone.resend"].exists, file: file, line: line)
        XCTAssertTrue(app.buttons["phone.changeNumber"].exists, file: file, line: line)
        XCTAssertFalse(app.staticTexts["phone.problem"].exists, "a send showed a problem", file: file, line: line)
        return app.staticTexts.allElementsBoundByIndex
            .map { $0.label.replacingOccurrences(of: number, with: "<number>") }
            .sorted()
    }
}
