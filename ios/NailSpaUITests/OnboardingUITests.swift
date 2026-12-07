import XCTest

/// Onboarding without a phone (ADR 0110, ux-design §4.2a): sign in → terms
/// → the next stage the server reports. The terms screen asks for a name
/// only when the server holds none, and saves it before accepting.
///
/// The Nina test spends her terms, so it needs the seed `scripts/ios-test.sh
/// ui` makes, and it runs before RequestPendingUITests (XCTest runs classes
/// in name order), which then finds her at the door. The nameless tests use
/// brand-new people with their own Apple IDs and delete them at the end.
final class OnboardingUITests: XCTestCase {
    private var people: [UITestAppleNewcomer] = []

    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    override func tearDown() {
        people.forEach { $0.delete() }
        people = []
        super.tearDown()
    }

    /// Nina has a name (Apple's, in the seed): the terms ask for nothing
    /// more, and "I agree" leads straight to the join form with her name.
    func testNinaAcceptsTheTermsAndReachesTheJoinForm() {
        let app = UITestApp.launch(as: "persona_newcomer")

        // Terms: the studio's current text, the two links, one "I agree".
        let agree = app.buttons["terms.agree"]
        XCTAssertTrue(agree.waitForExistence(timeout: UITestApp.timeout), "no terms screen")
        XCTAssertTrue(app.staticTexts["Studio terms"].exists)
        let text = app.staticTexts["terms.text"]
        XCTAssertTrue(text.waitForExistence(timeout: UITestApp.timeout))
        XCTAssertTrue(text.label.contains("studio terms"), "terms text: \(text.label)")
        XCTAssertTrue(app.links["terms.platformLink"].exists || app.buttons["terms.platformLink"].exists, "no Terms link")
        XCTAssertTrue(app.links["terms.privacyLink"].exists || app.buttons["terms.privacyLink"].exists, "no Privacy link")
        XCTAssertFalse(app.textFields["terms.name"].exists, "a name field for someone the server has a name for")
        XCTAssertFalse(app.staticTexts["Verify your phone"].exists)
        attachScreenshot("terms")
        UITestOnboarding.waitUntilEnabled(agree)
        agree.tap()

        // needs_door: the join form, with the name the server holds.
        let phrase = app.textFields["join.phrase"]
        XCTAssertTrue(phrase.waitForExistence(timeout: UITestApp.timeout), "no join form")
        XCTAssertTrue(app.staticTexts["Request to join"].exists)
        XCTAssertEqual(app.textFields["join.name"].value as? String, "Nina")
        attachScreenshot("join-form")
    }

    /// Apple gave no name: right after sign-in the terms show a required,
    /// empty name field. Empty and rule-breaking names are refused under the
    /// field; a good one is saved, the terms are accepted and the next
    /// stage (the door) has that name.
    func testWithNoNameFromAppleTheTermsAskForOne() throws {
        let person = try UITestAppleNewcomer.make()
        people.append(person)
        let app = try UITestApp.launch(as: person, appleFullName: nil)
        try requireAName(app, then: "Lee Park")
    }

    /// Apple's name broke the person-name rule (digits here), so the server
    /// kept none (S3 ruling): the person is asked, as if Apple gave nothing.
    func testANameFromAppleTheServerRefusedIsAskedForAgain() throws {
        let person = try UITestAppleNewcomer.make()
        people.append(person)
        let app = try UITestApp.launch(as: person, appleFullName: "Lee 2")
        try requireAName(app, then: "Lee Park")
    }

    // MARK: - Helpers

    private func requireAName(_ app: XCUIApplication, then good: String, file: StaticString = #filePath, line: UInt = #line) throws {
        let agree = app.buttons["terms.agree"]
        XCTAssertTrue(agree.waitForExistence(timeout: UITestApp.timeout), "no terms screen after sign-in", file: file, line: line)
        let name = app.textFields["terms.name"]
        XCTAssertTrue(name.waitForExistence(timeout: UITestApp.timeout), "no name field", file: file, line: line)
        XCTAssertTrue(["", name.placeholderValue].contains(name.value as? String), "the field was not empty: \(String(describing: name.value))", file: file, line: line)
        XCTAssertTrue(app.staticTexts["terms.text"].waitForExistence(timeout: UITestApp.timeout), file: file, line: line)
        attachScreenshot("terms-name-required")

        // Required: nothing is accepted without one.
        UITestOnboarding.waitUntilEnabled(agree)
        agree.tap()
        assertNameProblem(app, "Enter your name to continue.", file: file, line: line)
        XCTAssertFalse(app.textFields["join.phrase"].exists, file: file, line: line)

        // The person-name rule: no link-like text.
        UITestOnboarding.replaceText(in: name, with: "Visit evil.example")
        agree.tap()
        assertNameProblem(app, "Enter your name in letters, up to 60 characters.", file: file, line: line)
        attachScreenshot("terms-bad-name")

        UITestOnboarding.replaceText(in: name, with: good)
        agree.tap()

        // needs_door: the join form, prefilled with the name just saved.
        let phrase = app.textFields["join.phrase"]
        XCTAssertTrue(phrase.waitForExistence(timeout: UITestApp.timeout), "no join form after the terms", file: file, line: line)
        XCTAssertEqual(app.textFields["join.name"].value as? String, good, file: file, line: line)
    }

    private func assertNameProblem(_ app: XCUIApplication, _ expected: String, file: StaticString, line: UInt) {
        let problem = app.staticTexts["terms.nameProblem"]
        XCTAssertTrue(problem.waitForExistence(timeout: UITestApp.timeout), "no line under the name field", file: file, line: line)
        let says = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == %@", expected), object: problem)
        XCTAssertEqual(XCTWaiter.wait(for: [says], timeout: UITestApp.timeout), .completed, "said \(problem.label)", file: file, line: line)
    }
}
