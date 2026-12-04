import XCTest

/// Kara's Invite tab (epics S6.3, ux-design §3.3, §5): she sends an invite
/// and gets "Invite sent" with Share, the friend gets a text, and her list
/// shows each invite's state with a swipe to cancel one still waiting.
final class InviteCreateUITests: XCTestCase {
    private var people: [UITestNewcomer] = []

    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    override func tearDown() {
        people.forEach { $0.delete() }
        people = []
        super.tearDown()
    }

    /// The story's smoke scenario, and the text it sends (`/dev/outbox`).
    func testKaraSendsAnInviteAndCanShareTheLink() throws {
        let app = UITestApp.launch(as: "persona_l1")
        openInviteTab(app)
        attachScreenshot("invite-tab")

        UITestOnboarding.replaceText(in: app.textFields["invite.name"], with: "Lee Wong")
        UITestOnboarding.replaceText(in: app.textFields["invite.number"], with: "555 555 0107")
        XCTAssertEqual(app.textFields["invite.number"].value as? String, "555 555 0107")
        app.buttons["invite.send"].tap()

        XCTAssertTrue(app.staticTexts["Invite sent"].waitForExistence(timeout: UITestApp.timeout), "no 'Invite sent'")
        let share = app.buttons["invite.share"]
        XCTAssertTrue(share.exists, "no Share button")
        XCTAssertTrue(share.label.contains("Share"))
        XCTAssertFalse(app.staticTexts["invite.problem"].exists)
        // At the top of her list, waiting.
        XCTAssertTrue(row(containing: "Lee Wong, Sent", in: app).waitForExistence(timeout: UITestApp.timeout), "no Sent row for Lee Wong")
        attachScreenshot("invite-sent")

        // The friend's text carries the link (ux-design §6.1).
        let text = try XCTUnwrap(UITestInvites.waitForText(to: "+15555550107"), "no invite text in the outbox")
        XCTAssertTrue(text.contains("Kara invited you to book nails with Yoyo."), text)
        XCTAssertNotNil(UITestInvites.appLink(inText: text), "no link in \(text)")

        // The share sheet opens with the link.
        share.tap()
        XCTAssertTrue(app.otherElements["ActivityListView"].waitForExistence(timeout: UITestApp.timeout)
            || app.navigationBars["UIActivityContentView"].waitForExistence(timeout: 2), "no share sheet")
        attachScreenshot("invite-share-sheet")
    }

    /// Joined, waiting and expired invites each say so; a waiting one can be
    /// cancelled with a swipe, the others offer nothing to cancel.
    func testTheListShowsEachStateAndASwipeCancelsAWaitingInvite() throws {
        // One Kara's friend has used, and one still waiting. The seed gives
        // her a waiting one (Nina) and an expired one (Lee Wong).
        let friend = try UITestNewcomer.signUp()
        people.append(friend)
        let joined = try UITestInvites.create(from: "persona_l1", name: "Jo Park", phone: friend.e164)
        try friend.acceptThroughTheAPI(code: joined.code, name: "Jo Park")
        let waiting = try UITestInvites.create(from: "persona_l1", name: "Pat Lane", phone: "+1" + UITestNewcomer.randomNumber())
        let expiredID = try seededExpiredInvite()

        let app = UITestApp.launch(as: "persona_l1")
        openInviteTab(app)

        let joinedRow = element("invite.row.\(joined.id)", in: app)
        let waitingRow = element("invite.row.\(waiting.id)", in: app)
        let expiredRow = element("invite.row.\(expiredID)", in: app)
        XCTAssertTrue(waitingRow.waitForExistence(timeout: UITestApp.timeout), "no row for Pat")
        XCTAssertTrue(waitingRow.label.contains("Pat Lane, Sent"), waitingRow.label)
        reveal(joinedRow, in: app)
        XCTAssertTrue(joinedRow.label.contains("Jo Park, Joined"), joinedRow.label)
        reveal(expiredRow, in: app)
        XCTAssertTrue(expiredRow.label.contains("Lee Wong, Expired"), expiredRow.label)
        attachScreenshot("invite-list-states")

        // An expired invite has nothing to cancel.
        expiredRow.swipeLeft()
        XCTAssertFalse(app.buttons["Cancel invite"].waitForExistence(timeout: 2), "an expired invite offered Cancel")
        expiredRow.swipeRight()

        reveal(waitingRow, in: app)
        waitingRow.swipeLeft()
        let cancel = app.buttons["Cancel invite"]
        XCTAssertTrue(cancel.waitForExistence(timeout: UITestApp.timeout), "no swipe action")
        attachScreenshot("invite-swipe")
        cancel.tap()

        let cancelled = NSPredicate(format: "label CONTAINS %@", "Pat Lane, Cancelled")
        XCTAssertEqual(
            XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: cancelled, object: waitingRow)], timeout: UITestApp.timeout),
            .completed, "the row never said Cancelled: \(waitingRow.label)"
        )
        attachScreenshot("invite-cancelled")

        // The server agrees.
        let kara = try UITestAPI.signIn("persona_l1")
        let list = try kara.call("GET", "/api/v1/invites").json["invites"] as? [[String: Any]] ?? []
        XCTAssertEqual(list.first { $0["id"] as? String == waiting.id }?["state"] as? String, "revoked")
    }

    // MARK: - Helpers

    private func openInviteTab(_ app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        let tab = app.tabBars.buttons["Invite"]
        XCTAssertTrue(tab.waitForExistence(timeout: UITestApp.timeout), "Kara has no Invite tab", file: file, line: line)
        tab.tap()
        XCTAssertTrue(app.textFields["invite.name"].waitForExistence(timeout: UITestApp.timeout), "no invite form", file: file, line: line)
    }

    private func element(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any)[identifier]
    }

    private func row(containing label: String, in app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'invite.row.' AND label CONTAINS %@", label)).firstMatch
    }

    /// Lists are lazy: scroll until the row exists and is on screen.
    private func reveal(_ element: XCUIElement, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        for _ in 0..<6 where !(element.exists && element.isHittable) {
            app.swipeUp()
        }
        XCTAssertTrue(element.exists && element.isHittable, "row \(element) never showed", file: file, line: line)
    }

    /// The seed's expired invite to Lee Wong, by its id in Kara's list.
    private func seededExpiredInvite() throws -> String {
        let kara = try UITestAPI.signIn("persona_l1")
        let list = try kara.call("GET", "/api/v1/invites").json["invites"] as? [[String: Any]] ?? []
        let expired = list.first { $0["state"] as? String == "expired" && $0["name"] as? String == "Lee Wong" }
        return try XCTUnwrap(expired?["id"] as? String, "no seeded expired invite in \(list)")
    }
}
