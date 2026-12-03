import XCTest

/// Messages between a client and Yoyo (epics S10.3, ADR 0012, ADR 0093),
/// against the seeded local stack (`scripts/ios-test.sh ui`).
final class MessagesUITests: XCTestCase {
    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    /// The smoke scenario: Kara writes, Yoyo sees her thread first and
    /// unread, opens it and replies, and Kara sees the reply.
    func testKaraAndYoyoMessageEachOther() {
        // Unique per run, so a rerun on the same data can't pass on an old message.
        let tag = String(UUID().uuidString.prefix(6))
        let question = "Can I do almond shape? \(tag)"
        let answer = "Of course! \(tag)"

        // Kara sends.
        var app = UITestApp.launch(as: "persona_l1")
        openMessages(app)
        send(question, in: app)
        waitForBubble(question, in: app)
        attachScreenshot("kara-sent")

        // Yoyo: Kara's thread is first, with the unread dot, and the tab has a badge.
        app = UITestApp.launch(as: "persona_owner")
        openMessages(app)
        let first = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'threads.row.'")).firstMatch
        XCTAssertTrue(first.waitForExistence(timeout: UITestApp.timeout))
        XCTAssertEqual(first.identifier, "threads.row.persona_l1", "Kara's thread should be first")
        XCTAssertEqual(first.value as? String, "Unread")
        XCTAssertTrue(first.label.contains(question), "the row previews her message: \(first.label)")
        attachScreenshot("owner-inbox-unread")

        first.tap()
        assertShows(app, identifier: "route.thread.persona_l1")
        waitForBubble(question, in: app)
        XCTAssertTrue(app.buttons["thread.viewClient"].exists, "the thread links to the client")
        send(answer, in: app)
        waitForBubble(answer, in: app)
        attachScreenshot("owner-replied")

        // Back in the inbox the thread is read.
        app.navigationBars.buttons.element(boundBy: 0).tap()
        let row = app.buttons["threads.row.persona_l1"]
        XCTAssertTrue(row.waitForExistence(timeout: UITestApp.timeout))
        let read = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value != 'Unread'"), object: row)
        XCTAssertEqual(XCTWaiter.wait(for: [read], timeout: UITestApp.timeout), .completed, "still unread after opening")

        // Kara sees the reply.
        app = UITestApp.launch(as: "persona_l1")
        openMessages(app)
        waitForBubble(answer, in: app)
        attachScreenshot("kara-sees-reply")
    }

    /// A removed client's thread opens (Yoyo keeps the history) but can't
    /// be replied to (ADR 0093: canReply false).
    func testARemovedClientsThreadIsReadOnly() {
        let app = UITestApp.launch(as: "persona_owner")
        assertTabSelected(app, "Today")

        UITestApp.open("nailspa://owner/threads/persona_removed", in: app)

        assertTabSelected(app, "Messages")
        assertShows(app, identifier: "thread.readOnly")
        XCTAssertFalse(app.descendants(matching: .any)["composer.field"].exists)
        attachScreenshot("removed-read-only")
    }

    /// Send stays off until there is something the server will take.
    func testSendIsOffForABlankDraft() {
        let app = UITestApp.launch(as: "persona_l1")
        openMessages(app)
        let field = app.descendants(matching: .any)["composer.field"]
        XCTAssertTrue(field.waitForExistence(timeout: UITestApp.timeout))
        XCTAssertFalse(app.buttons["composer.send"].isEnabled)
        field.tap()
        field.typeText("   ")
        XCTAssertFalse(app.buttons["composer.send"].isEnabled, "blank is not a message")
    }

    // MARK: -

    private func openMessages(_ app: XCUIApplication) {
        let tab = app.tabBars.buttons["Messages"]
        XCTAssertTrue(tab.waitForExistence(timeout: UITestApp.timeout))
        tab.tap()
        assertTabSelected(app, "Messages")
    }

    private func send(_ text: String, in app: XCUIApplication) {
        let field = app.descendants(matching: .any)["composer.field"]
        XCTAssertTrue(field.waitForExistence(timeout: UITestApp.timeout))
        let enabled = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isEnabled == true"), object: field)
        XCTAssertEqual(XCTWaiter.wait(for: [enabled], timeout: UITestApp.timeout), .completed, "the composer never enabled")
        field.tap()
        field.typeText(text)
        app.buttons["composer.send"].tap()
    }

    /// A delivered bubble (the server's copy, with its time), not the
    /// "Sending…" one.
    private func waitForBubble(_ text: String, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        let bubble = app.descendants(matching: .any)
            .matching(NSPredicate(format: "identifier == 'message.bubble' AND label CONTAINS %@", text))
            .firstMatch
        XCTAssertTrue(bubble.waitForExistence(timeout: UITestApp.timeout), "no bubble \"\(text)\"", file: file, line: line)
        let delivered = XCTNSPredicateExpectation(predicate: NSPredicate(format: "NOT (label CONTAINS 'Sending')"), object: bubble)
        XCTAssertEqual(XCTWaiter.wait(for: [delivered], timeout: UITestApp.timeout), .completed, "\"\(text)\" never sent", file: file, line: line)
    }
}
