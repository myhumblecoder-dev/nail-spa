import XCTest

/// A member answers "Does Priya know you?" (epics S7.6, ux-design §4.3,
/// ADR 0094): the card on Visit, the confirmation screen, one answer only.
///
/// Kara has exactly one ask in the seed (`conf_priya_kara`) and an answer is
/// final, so the whole story is one test, run on the fresh seed
/// `scripts/ios-test.sh ui` makes. Her answer hands Priya's request to Yoyo;
/// the owner tests that look at it as confirming run earlier (name order).
final class VouchUITests: XCTestCase {
    private let ask = "conf_priya_kara"

    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    func testKaraAnswersPriyaOnceAndTheLinkSaysSo() throws {
        let app = UITestApp.launch(as: "persona_l1")
        assertTabSelected(app, "Visit")

        // The card at the top of Visit names only the requester.
        let card = app.descendants(matching: .any)["vouch.card.\(ask)"]
        XCTAssertTrue(card.waitForExistence(timeout: UITestApp.timeout), "no vouch card on Visit")
        XCTAssertTrue(app.staticTexts["Quick question"].exists)
        XCTAssertTrue(app.staticTexts["Priya Shah says you know each other. Is that right?"].exists)
        attachScreenshot("vouch-card")

        tap(app.buttons["vouch.open.\(ask)"])
        assertShows(app, identifier: "route.confirmation.\(ask)")
        let send = app.buttons["vouch.send"]
        XCTAssertTrue(send.waitForExistence(timeout: UITestApp.timeout))
        XCTAssertFalse(send.isEnabled, "nothing chosen yet")

        tap(app.buttons["vouch.yes"])
        // A multi-line TextField, which XCUITest may report as a text view.
        let note = app.descendants(matching: .any).matching(identifier: "vouch.note").firstMatch
        tap(note)
        note.typeText("Known her for years.")
        XCTAssertTrue(send.isEnabled)
        tap(send)

        XCTAssertTrue(app.staticTexts["Thanks — that helps Yoyo a lot."].waitForExistence(timeout: UITestApp.timeout))
        XCTAssertFalse(app.staticTexts["Known her for years."].exists, "only Yoyo reads the note")
        attachScreenshot("vouch-thanks")

        // Back on Visit, the card is gone.
        tap(app.navigationBars.buttons.element(boundBy: 0))
        let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: card)
        XCTAssertEqual(XCTWaiter.wait(for: [gone], timeout: UITestApp.timeout), .completed, "the answered card is still on Visit")

        // The route again: the first answer stands, and no form is offered.
        UITestApp.open("nailspa://confirmations/\(ask)", in: app)
        assertShows(app, identifier: "route.confirmation.\(ask)")
        XCTAssertTrue(app.staticTexts["You've already answered this one."].waitForExistence(timeout: UITestApp.timeout))
        XCTAssertFalse(app.buttons["vouch.send"].exists)
        attachScreenshot("vouch-already-answered")

        // A second answer by any route is refused, and the first stands.
        let second = try UITestAPI.signIn("persona_l1").call("POST", "/api/v1/confirmations/\(ask)", body: ["answer": "NO"])
        XCTAssertEqual(second.status, 409)
        XCTAssertEqual(second.json["error"] as? String, "already_answered")
    }

    private func tap(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(element.waitForExistence(timeout: UITestApp.timeout), "no \(element)", file: file, line: line)
        element.tap()
    }
}
