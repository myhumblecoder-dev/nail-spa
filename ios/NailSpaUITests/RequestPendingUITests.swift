import XCTest

/// Door 2 on the phone (epics S7.6, ux-design §4.2): a requester sees one
/// neutral "Request sent" whatever the server matched (ADR 0037), and keeps
/// seeing it while the request is pending.
///
/// Nina's test spends her one request ever (`JoinRequest.requesterId` is
/// unique), so it needs the fresh seed `scripts/ios-test.sh ui` makes. It
/// runs after PersonaLaunchUITests (XCTest runs classes in name order), which
/// needs Nina still at her phone step.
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
        XCTAssertFalse(app.tabBars.firstMatch.exists)
        XCTAssertFalse(text(containing: "Kara", in: app).exists, "the requester never sees who vouched")
        attachScreenshot("request-pending")
    }

    /// Nina, past her phone and terms, asks with the phrase and two names
    /// that match nobody, and lands on the same "Request sent" as anyone.
    func testNewcomerSendsARequestAndSeesRequestSent() throws {
        try bringNinaToTheDoor()

        let app = UITestApp.launch(as: "persona_newcomer")
        let phrase = app.textFields["join.phrase"]
        XCTAssertTrue(phrase.waitForExistence(timeout: UITestApp.timeout), "no join form")
        XCTAssertTrue(app.staticTexts["Request to join"].exists)
        // Her name from the phone step is already filled in.
        XCTAssertEqual(app.textFields["join.name"].value as? String, "Nina Park")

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

    /// The phone and terms steps have no screens yet (S3.x builds them), so
    /// Nina goes through them on the API, as those screens will: the dev
    /// verify fake takes 000000.
    private func bringNinaToTheDoor() throws {
        let nina = try UITestAPI.signIn("persona_newcomer")
        let start = try nina.call("POST", "/api/v1/phone/start", body: ["phone": "+15555550104"])
        XCTAssertEqual(start.status, 200, "phone/start: \(start.json)")
        let check = try nina.call("POST", "/api/v1/phone/check", body: ["phone": "+15555550104", "code": "000000", "name": "Nina Park"])
        XCTAssertEqual(check.status, 200, "phone/check: \(check.json)")
        let me = try nina.call("GET", "/api/v1/me")
        let version = try XCTUnwrap(me.json["termsVersionRequired"] as? Int)
        let terms = try nina.call("POST", "/api/v1/terms/accept", body: ["version": version])
        XCTAssertEqual(terms.status, 200, "terms/accept: \(terms.json)")
        XCTAssertEqual(try nina.call("GET", "/api/v1/me").json["stage"] as? String, "needs_door")
    }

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
