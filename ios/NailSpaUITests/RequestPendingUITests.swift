import XCTest

/// Door 2 in the app (epics S7.6, ux-design §4.2): a requester sees one
/// neutral "Request sent" whatever the server matched (ADR 0037), and keeps
/// seeing it while the request is pending.
///
/// Nina's test spends her one request ever (`JoinRequest.requesterId` is
/// unique), so it needs the fresh seed `scripts/ios-test.sh ui` makes. It
/// runs after OnboardingUITests (XCTest runs classes in name order), which
/// takes Nina through the terms on the real screen; run alone, it drives
/// that screen itself.
final class RequestPendingUITests: XCTestCase {
    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    /// Smoke: the seeded requester relaunches onto her pending screen, with
    /// nothing about who was asked or how it is going.
    func testRequesterSeesPending() {
        let app = UITestApp.launch(as: "persona_requester")
        XCTAssertTrue(app.staticTexts["Thanks, Priya."].waitForExistence(timeout: UITestApp.timeout))
        XCTAssertTrue(text(containing: "Your request is in.", in: app).exists)
        XCTAssertTrue(app.buttons["signOut"].exists)
        // Her first request, so she may take it back (ADR 0119); not tapped
        // here, since the vouch and push tests need her request.
        XCTAssertTrue(app.buttons["request.withdraw"].exists, "no Withdraw request")
        XCTAssertFalse(app.tabBars.firstMatch.exists)
        XCTAssertFalse(text(containing: "Kara", in: app).exists, "the requester never sees who vouched")
        attachScreenshot("request-pending")
    }

    /// Nina, past the terms, asks with the phrase and two names
    /// that match nobody, and lands on the same "Request sent" as anyone.
    func testNewcomerSendsARequestAndSeesRequestSent() {
        let app = UITestApp.launch(as: "persona_newcomer")
        UITestOnboarding.bringToTheDoor(app, name: "Nina")
        let phrase = app.textFields["join.phrase"]
        XCTAssertTrue(phrase.waitForExistence(timeout: UITestApp.timeout), "no join form")
        XCTAssertTrue(app.staticTexts["Request to join"].exists)
        // The name the server holds (the seed's, as Apple's would be) is
        // already filled in (ux-design §4.2).
        XCTAssertEqual(app.textFields["join.name"].value as? String, "Nina")

        type("babycakes", into: phrase)
        type("Sam Ortiz", into: app.textFields["join.member1"])
        type("Sam Ortiz", into: app.textFields["join.member2"])
        tap(app.buttons["join.send"], in: app)

        // The one check the form makes about the names: not the same twice.
        let problem = app.staticTexts["join.problem"]
        XCTAssertTrue(problem.waitForExistence(timeout: UITestApp.timeout))
        XCTAssertEqual(problem.label, "Name two different people.")

        type(" Jr", into: app.textFields["join.member2"])
        tap(app.buttons["join.send"], in: app)

        XCTAssertTrue(app.staticTexts["Thanks, Nina."].waitForExistence(timeout: UITestApp.timeout), "no request-sent screen")
        XCTAssertTrue(text(containing: "Your request is in.", in: app).exists)
        attachScreenshot("request-sent")

        // Relaunching shows the same screen: the stage is the server's.
        let again = UITestApp.launch(as: "persona_newcomer")
        XCTAssertTrue(again.staticTexts["Thanks, Nina."].waitForExistence(timeout: UITestApp.timeout))
    }

    // MARK: - Helpers

    private func text(containing fragment: String, in app: XCUIApplication) -> XCUIElement {
        app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", fragment)).firstMatch
    }

    private func type(_ text: String, into field: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(field.waitForExistence(timeout: UITestApp.timeout), "no \(field)", file: file, line: line)
        // At the right-hand end, so the caret lands after any text already there.
        field.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)).tap()
        field.typeText(text)
    }

    private func tap(_ button: XCUIElement, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(button.waitForExistence(timeout: UITestApp.timeout), "no \(button)", file: file, line: line)
        button.tap()
    }
}
