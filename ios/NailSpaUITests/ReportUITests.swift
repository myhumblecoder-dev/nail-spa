import XCTest

/// Reporting a message (ADR 0113, architecture §8.6): Report sits in the
/// context menu of the other side's messages only, and a report ends in a
/// quiet in-app line. Against the seeded local stack (`scripts/ios-test.sh ui`).
///
/// Only the in-app confirmation is asserted, not the owner's outbox push: a
/// re-seed currently leaves `message-report:*` Notice rows behind, so on a
/// rerun the push is (correctly) skipped as already sent.
final class ReportUITests: XCTestCase {
    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    /// Kara reports a message from Yoyo, with a reason.
    func testKaraReportsYoyosMessage() throws {
        let text = try post("Running a little behind", as: "persona_owner")
        let app = UITestApp.launch(as: "persona_l1")
        openMessages(app)

        let bubble = waitForBubble(text, in: app)
        bubble.press(forDuration: 1.2)
        let report = reportItem(in: app)
        XCTAssertTrue(report.waitForExistence(timeout: UITestApp.timeout), "no Report in the menu")
        attachScreenshot("kara-menu")
        report.tap()

        let spam = sheetButton("report.reason.spam", in: app)
        XCTAssertTrue(spam.waitForExistence(timeout: UITestApp.timeout), "the reason sheet didn't open")
        XCTAssertEqual(spam.label, "Spam")
        XCTAssertEqual(sheetButton("report.noReason", in: app).label, "Report without a reason", "no way to send without a reason")
        attachScreenshot("kara-reasons")
        spam.tap()

        assertConfirmed(in: app)
        attachScreenshot("kara-reported")
        // Nothing in the thread changes: the message is still there.
        XCTAssertTrue(bubble.exists)
    }

    /// Yoyo reports a client's message, in one tap without a reason.
    func testYoyoReportsAClientsMessage() throws {
        let text = try post("Can you do glitter?", as: "persona_l1")
        let app = UITestApp.launch(as: "persona_owner")
        assertTabSelected(app, "Today")
        UITestApp.open("nailspa://owner/threads/persona_l1", in: app)
        assertShows(app, identifier: "route.thread.persona_l1")

        let bubble = waitForBubble(text, in: app)
        bubble.press(forDuration: 1.2)
        let report = reportItem(in: app)
        XCTAssertTrue(report.waitForExistence(timeout: UITestApp.timeout), "no Report in the menu")
        report.tap()

        let plain = sheetButton("report.noReason", in: app)
        XCTAssertTrue(plain.waitForExistence(timeout: UITestApp.timeout), "the reason sheet didn't open")
        plain.tap()

        assertConfirmed(in: app)
        attachScreenshot("yoyo-reported")
        XCTAssertTrue(bubble.exists, "Yoyo's report hides nothing (ADR 0113)")
    }

    /// Nobody reports their own words or the studio's record of a notice.
    func testNoReportOnYourOwnMessageOrASystemLine() throws {
        let mine = try post("See you soon", as: "persona_l1")
        let line = "Welcome! You can book your first visit now."
        let sent = try UITestAPI.anonymous("POST", "/api/dev/notify", body: [
            "to": "persona_l1", "event": "request_approved", "key": "uitest-report-\(UUID().uuidString)", "data": [String: Any](),
        ])
        XCTAssertEqual(sent.status, 200, "dev notify: \(sent.json)")

        let app = UITestApp.launch(as: "persona_l1")
        openMessages(app)

        // Her own message: the long press is text selection's, with no Report.
        let own = waitForBubble(mine, in: app)
        own.press(forDuration: 1.2)
        XCTAssertFalse(reportItem(in: app).waitForExistence(timeout: 3), "Report on her own message")
        attachScreenshot("own-message-press")
        dismissMenus(app)

        let notice = app.descendants(matching: .any)
            .matching(identifier: "message.system")
            .matching(NSPredicate(format: "label CONTAINS %@", line))
            .firstMatch
        XCTAssertTrue(notice.waitForExistence(timeout: UITestApp.timeout), "no system line \"\(line)\"")
        XCTAssertTrue(notice.isHittable, "the system line is off screen, so the press would prove nothing")
        notice.press(forDuration: 1.2)
        XCTAssertFalse(reportItem(in: app).waitForExistence(timeout: 3), "Report on a system line")
        attachScreenshot("system-line-press")
    }

    // MARK: -

    /// A fresh message, tagged per run, so the bubble under test is the
    /// newest one at the bottom of the thread. A seeded one may sit under
    /// the navigation bar once earlier tests have added messages, and a
    /// press there proves nothing.
    private func post(_ text: String, as persona: String) throws -> String {
        let body = "\(text) \(UUID().uuidString.prefix(6))"
        let api = try UITestAPI.signIn(persona)
        let path = persona == "persona_owner" ? "/api/v1/owner/threads/persona_l1" : "/api/v1/messages"
        let reply = try api.call("POST", path, body: ["body": body])
        XCTAssertTrue((200..<300).contains(reply.status), "POST \(path): \(reply.status) \(reply.json)")
        return body
    }

    private func reportItem(in app: XCUIApplication) -> XCUIElement {
        app.buttons.matching(NSPredicate(format: "identifier == 'message.report' OR label == 'Report'")).firstMatch
    }

    /// iOS draws each dialog button as a button inside a button with the
    /// same identifier; either one sends.
    private func sheetButton(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        app.buttons.matching(identifier: identifier).firstMatch
    }

    private func assertConfirmed(in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        let done = app.descendants(matching: .any)["report.done"]
        XCTAssertTrue(done.waitForExistence(timeout: UITestApp.timeout), "no confirmation", file: file, line: line)
        XCTAssertEqual(done.label, "Reported. Thanks for telling us.", file: file, line: line)
    }

    /// Text selection's edit menu, if one opened, goes with a tap elsewhere.
    private func dismissMenus(_ app: XCUIApplication) {
        app.navigationBars.firstMatch.tap()
    }

    private func openMessages(_ app: XCUIApplication) {
        let tab = app.tabBars.buttons["Messages"]
        XCTAssertTrue(tab.waitForExistence(timeout: UITestApp.timeout))
        tab.tap()
        assertTabSelected(app, "Messages")
    }

    @discardableResult
    private func waitForBubble(_ text: String, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) -> XCUIElement {
        let bubble = app.descendants(matching: .any)
            .matching(NSPredicate(format: "identifier == 'message.bubble' AND label CONTAINS %@", text))
            .firstMatch
        XCTAssertTrue(bubble.waitForExistence(timeout: UITestApp.timeout), "no bubble \"\(text)\"", file: file, line: line)
        XCTAssertTrue(bubble.isHittable, "\"\(text)\" is off screen, so a press would land elsewhere", file: file, line: line)
        return bubble
    }
}
