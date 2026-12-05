import XCTest

/// Kara's Invite tab (epics S6.3, ux-design §4.1a, ADR 0110): she labels a
/// link "Who's this for?", taps Create link, and the share sheet opens with
/// it; the studio sends nothing. "Invite sent" stays with Share, and her list
/// shows each invite's state with a swipe to revoke one still unused.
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

    /// The story's smoke scenario, and that creating a link sends nothing.
    func testKaraCreatesALinkAndTheShareSheetOpensWithIt() throws {
        let app = UITestApp.launch(as: "persona_l1")
        openInviteTab(app)
        XCTAssertTrue(app.staticTexts["Invite a friend to book with Yoyo."].exists)
        XCTAssertTrue(app.staticTexts["Who's this for?"].exists)
        XCTAssertFalse(app.textFields["invite.number"].exists, "a phone field is still there")
        // The safety line is under Create link before anything is shared,
        // with the setting's days (the seed's inviteTtlDays is 7).
        assertFootnote(app)
        attachScreenshot("invite-tab")

        let sentBefore = try UITestAPI.outbox().count
        UITestOnboarding.replaceText(in: app.textFields["invite.name"], with: "Lee Wong")
        app.buttons["Create link"].tap()

        // The share sheet opens by itself, with the link.
        let sheet = app.otherElements["ActivityListView"]
        XCTAssertTrue(sheet.waitForExistence(timeout: UITestApp.timeout), "no share sheet after Create link")
        // The sheet's preview header captions what is being shared.
        let caption = sheet.descendants(matching: .any)["LP.CaptionBar.BottomCaption"]
        XCTAssertTrue(caption.waitForExistence(timeout: UITestApp.timeout), "the share sheet shows no link")
        XCTAssertTrue(caption.label.hasPrefix("nailspa://i/"), "the share sheet shares \(caption.label)")
        attachScreenshot("invite-share-sheet")

        // The studio sent nothing: the link travels only through the sheet.
        XCTAssertEqual(try UITestAPI.outbox().count, sentBefore, "creating a link sent something")

        closeShareSheet(app)
        XCTAssertTrue(app.staticTexts["Invite sent"].waitForExistence(timeout: UITestApp.timeout), "no 'Invite sent'")
        let share = app.buttons["invite.share"]
        XCTAssertTrue(share.exists, "no Share button")
        XCTAssertTrue(share.label.contains("Share"))
        XCTAssertFalse(app.staticTexts["invite.problem"].exists)
        assertFootnote(app)
        // At the top of her list, unused.
        XCTAssertTrue(row(containing: "Lee Wong, Sent", in: app).waitForExistence(timeout: UITestApp.timeout), "no Sent row for Lee Wong")
        attachScreenshot("invite-sent")

        // Share opens the sheet again.
        share.tap()
        XCTAssertTrue(sheet.waitForExistence(timeout: UITestApp.timeout), "Share did not open the sheet")
        closeShareSheet(app)
    }

    /// Joined, unused and expired invites each say so; an unused one can be
    /// revoked with a swipe, the others offer nothing to revoke.
    func testTheListShowsEachStateAndASwipeRevokesAnUnusedInvite() throws {
        // One a friend has used, and one still unused. The seed gives her an
        // unused one (Nina) and an expired one (Lee Wong).
        let friend = try UITestNewcomer.signUp(name: "Jo Park")
        people.append(friend)
        let joined = try UITestInvites.create(from: "persona_l1", name: "Jo Park")
        try friend.acceptThroughTheAPI(code: joined.code)
        let unused = try UITestInvites.create(from: "persona_l1", name: "Pat Lane")
        let expiredID = try seededExpiredInvite()

        let app = UITestApp.launch(as: "persona_l1")
        openInviteTab(app)

        let joinedRow = element("invite.row.\(joined.id)", in: app)
        let unusedRow = element("invite.row.\(unused.id)", in: app)
        let expiredRow = element("invite.row.\(expiredID)", in: app)
        XCTAssertTrue(unusedRow.waitForExistence(timeout: UITestApp.timeout), "no row for Pat")
        XCTAssertTrue(unusedRow.label.contains("Pat Lane, Sent"), unusedRow.label)
        reveal(joinedRow, in: app)
        XCTAssertTrue(joinedRow.label.contains("Jo Park, Joined"), joinedRow.label)
        reveal(expiredRow, in: app)
        XCTAssertTrue(expiredRow.label.contains("Lee Wong, Expired"), expiredRow.label)
        attachScreenshot("invite-list-states")

        // An expired invite has nothing to revoke.
        expiredRow.swipeLeft()
        XCTAssertFalse(app.buttons["Revoke"].waitForExistence(timeout: 2), "an expired invite offered Revoke")

        reveal(unusedRow, in: app)
        unusedRow.swipeLeft()
        let revoke = app.buttons["Revoke"]
        XCTAssertTrue(revoke.waitForExistence(timeout: UITestApp.timeout), "no swipe action")
        attachScreenshot("invite-swipe")
        revoke.tap()

        let revoked = NSPredicate(format: "label CONTAINS %@", "Pat Lane, Revoked")
        XCTAssertEqual(
            XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: revoked, object: unusedRow)], timeout: UITestApp.timeout),
            .completed, "the row never said Revoked: \(unusedRow.label)"
        )
        attachScreenshot("invite-revoked")

        // The server agrees.
        let kara = try UITestAPI.signIn("persona_l1")
        let list = try kara.call("GET", "/api/v1/invites").json["invites"] as? [[String: Any]] ?? []
        XCTAssertEqual(list.first { $0["id"] as? String == unused.id }?["state"] as? String, "revoked")
    }

    // MARK: - Helpers

    /// ux-design §4.1a's footnote, with the days the server's setting says.
    private func assertFootnote(_ app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        let footnote = app.staticTexts["invite.footnote"]
        XCTAssertTrue(footnote.waitForExistence(timeout: UITestApp.timeout), "no footnote", file: file, line: line)
        let sevenDays = "The link works once and expires in 7 days. Only share it with the friend you mean."
        let met = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == %@", sevenDays), object: footnote)
        XCTAssertEqual(XCTWaiter.wait(for: [met], timeout: UITestApp.timeout), .completed, "footnote: \(footnote.label)", file: file, line: line)
    }

    private func openInviteTab(_ app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        let tab = app.tabBars.buttons["Invite"]
        XCTAssertTrue(tab.waitForExistence(timeout: UITestApp.timeout), "Kara has no Invite tab", file: file, line: line)
        tab.tap()
        XCTAssertTrue(app.textFields["invite.name"].waitForExistence(timeout: UITestApp.timeout), "no invite form", file: file, line: line)
    }

    /// The activity sheet has no Close button: a tap outside it closes it,
    /// as a person would.
    private func closeShareSheet(_ app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        let sheet = app.otherElements["ActivityListView"]
        let outside = app.otherElements["PopoverDismissRegion"]
        if outside.waitForExistence(timeout: 2) {
            outside.tap()
        } else {
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12)).tap()
        }
        let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: sheet)
        XCTAssertEqual(XCTWaiter.wait(for: [gone], timeout: UITestApp.timeout), .completed, "the share sheet never closed", file: file, line: line)
    }

    private func element(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any)[identifier]
    }

    private func row(containing label: String, in app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'invite.row.' AND label CONTAINS %@", label)).firstMatch
    }

    /// Lists are lazy: scroll until the row exists and sits clear of the
    /// floating tab bar, down first, then back up (an earlier row may have
    /// scrolled off the top). "Hittable" is not enough: a row half under the
    /// iOS 26 tab bar is hittable, and a swipe on it lands on the tab bar,
    /// which switches tabs (seen in the UI run).
    private func reveal(_ element: XCUIElement, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        let list = app.collectionViews.firstMatch
        let tabBar = app.tabBars.firstMatch
        func clear() -> Bool {
            guard element.exists, element.isHittable else { return false }
            let bottom = tabBar.exists ? tabBar.frame.minY : app.frame.maxY
            return element.frame.maxY < bottom - 8 && element.frame.minY > app.navigationBars.firstMatch.frame.maxY
        }
        for _ in 0..<4 where !clear() { list.swipeUp(velocity: .slow) }
        for _ in 0..<8 where !clear() { list.swipeDown(velocity: .slow) }
        XCTAssertTrue(clear(), "row \(element) never showed clear of the tab bar", file: file, line: line)
    }

    /// The seed's expired invite to Lee Wong, by its id in Kara's list.
    private func seededExpiredInvite() throws -> String {
        let kara = try UITestAPI.signIn("persona_l1")
        let list = try kara.call("GET", "/api/v1/invites").json["invites"] as? [[String: Any]] ?? []
        let expired = list.first { $0["state"] as? String == "expired" && $0["name"] as? String == "Lee Wong" }
        return try XCTUnwrap(expired?["id"] as? String, "no seeded expired invite in \(list)")
    }
}
