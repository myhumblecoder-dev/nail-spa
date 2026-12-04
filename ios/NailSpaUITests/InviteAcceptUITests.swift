import XCTest

/// Accepting an invite on the phone (epics S6.3, ux-design §4.1, ADR 0109,
/// 0110): the link holds its code through onboarding, the landing names the
/// inviter, and the redeem admits whoever uses the link first, landing on
/// Visit. Any link that can't be used, including one someone else used
/// first, says the one generic line.
///
/// Each test signs brand-new people in (`UITestNewcomer`), so these tests
/// neither need nor disturb Nina, whom OnboardingUITests and
/// RequestPendingUITests take through her own steps. Until S3 removes the
/// phone step, onboarding still asks each person for a number.
final class InviteAcceptUITests: XCTestCase {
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

    /// The story's smoke scenario: Kara's link → "Kara invited you to book
    /// with Yoyo." → onboarding → "Welcome! You can book now." on Visit.
    func testANewcomerFollowsTheLinkThroughOnboardingToVisit() throws {
        let friend = try newcomer()
        let invite = try UITestInvites.create(from: "persona_l1", name: "Sam Rivera")

        let app = try UITestApp.launch(as: friend)
        assertAtOnboarding(app)

        UITestApp.open(invite.appLink, in: app)
        XCTAssertTrue(app.staticTexts["Kara invited you to book with Yoyo."].waitForExistence(timeout: UITestApp.timeout), "no landing")
        attachScreenshot("invite-landing")
        app.buttons["invite.continue"].tap()

        onboard(app, as: friend, name: "Sam Rivera")

        assertWelcomed(app)
        // A level-2 client: no Invite tab (ADR 0066).
        XCTAssertFalse(app.tabBars.buttons["Invite"].exists)
        attachScreenshot("invite-welcome-visit")
    }

    /// ADR 0110: a link admits whoever redeems it first, whoever Kara meant
    /// it for. Someone other than "Lee Wong" opens it and is admitted; the
    /// next person to open it gets the one generic line.
    func testALinkAdmitsWhoeverUsesItFirstAndNobodyAfter() throws {
        let invite = try UITestInvites.create(from: "persona_l1", name: "Lee Wong")

        let first = try newcomer()
        let app = try UITestApp.launch(as: first)
        assertAtOnboarding(app)
        UITestApp.open(invite.appLink, in: app)
        XCTAssertTrue(app.staticTexts["Kara invited you to book with Yoyo."].waitForExistence(timeout: UITestApp.timeout), "no landing")
        app.buttons["invite.continue"].tap()
        onboard(app, as: first, name: "Pat Lane")
        assertWelcomed(app)
        attachScreenshot("invite-first-redeemer-admitted")

        // The second person: the preview already says the link is used.
        let second = try newcomer()
        let again = try UITestApp.launch(as: second)
        assertAtOnboarding(again)
        UITestApp.open(invite.appLink, in: again)
        assertNotWorking(again)
        attachScreenshot("invite-second-redeemer-not-working")
        again.buttons["invite.continue"].tap()
        XCTAssertFalse(again.tabBars.firstMatch.exists, "a used link admitted a second person")
    }

    /// An expired link says so on the landing, before anything is asked; a
    /// used one, opened after onboarding, says the same at the redeem.
    func testExpiredAndUsedLinksAreNotWorking() throws {
        // A link someone has already used.
        let first = try newcomer()
        let used = try UITestInvites.create(from: "persona_l1", name: "Jo Park")
        try first.acceptThroughTheAPI(code: used.code, name: "Jo Park")

        let second = try newcomer()
        let app = try UITestApp.launch(as: second)
        assertAtOnboarding(app)

        // The seed's expired invite (architecture §14.4): the preview's
        // {valid:false}, so the landing says it at once.
        UITestApp.open("nailspa://i/DEVEXPIRED000000000000", in: app)
        assertNotWorking(app)
        attachScreenshot("invite-expired-landing")
        app.buttons["invite.continue"].tap()

        // Nothing is held any more: onboarding leads to the join form.
        UITestOnboarding.bringToTheDoor(app, name: "Robin Hale", number: second.number)

        // Past onboarding, a link is redeemed at once: a used one is refused.
        UITestApp.open(used.appLink, in: app)
        assertNotWorking(app)
        attachScreenshot("invite-used-after-onboarding")
        app.buttons["invite.continue"].tap()
        XCTAssertTrue(app.textFields["join.phrase"].waitForExistence(timeout: UITestApp.timeout), "no join form")
    }

    // MARK: - Helpers

    private func newcomer() throws -> UITestNewcomer {
        let person = try UITestNewcomer.signUp()
        people.append(person)
        return person
    }

    /// Signed in and not yet through onboarding: the phone step while the
    /// server still has it (until S3), the terms after.
    private func assertAtOnboarding(_ app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        let phone = app.staticTexts["Verify your phone"]
        let terms = app.buttons["terms.agree"]
        let deadline = Date().addingTimeInterval(UITestApp.timeout)
        while Date() < deadline, !phone.exists, !terms.exists {
            RunLoop.current.run(until: Date().addingTimeInterval(0.25))
        }
        XCTAssertTrue(phone.exists || terms.exists, "not at onboarding", file: file, line: line)
    }

    /// Whatever onboarding the server asks for, then I agree.
    private func onboard(_ app: XCUIApplication, as person: UITestNewcomer, name: String, file: StaticString = #filePath, line: UInt = #line) {
        if app.textFields["phone.name"].waitForExistence(timeout: 3) {
            UITestOnboarding.sendCode(app, name: name, number: person.number, file: file, line: line)
            UITestOnboarding.enter(UITestOnboarding.code, in: app, file: file, line: line)
        }
        let agree = app.buttons["terms.agree"]
        XCTAssertTrue(agree.waitForExistence(timeout: UITestApp.timeout), "no terms", file: file, line: line)
        XCTAssertTrue(app.staticTexts["terms.text"].waitForExistence(timeout: UITestApp.timeout), "no terms text", file: file, line: line)
        UITestOnboarding.waitUntilEnabled(agree)
        agree.tap()
    }

    private func assertWelcomed(_ app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(app.staticTexts["Welcome! You can book now."].waitForExistence(timeout: UITestApp.timeout), "no welcome", file: file, line: line)
        assertTabSelected(app, "Visit", file: file, line: line)
        XCTAssertTrue(app.navigationBars["My appointment"].exists, file: file, line: line)
    }

    private func assertNotWorking(_ app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        let copy = app.staticTexts["invite.notValid"]
        XCTAssertTrue(copy.waitForExistence(timeout: UITestApp.timeout), "no 'isn't working' copy", file: file, line: line)
        XCTAssertEqual(copy.label, "This invite link isn't working. Ask your friend to send you a new one.", file: file, line: line)
        XCTAssertFalse(app.staticTexts["Kara invited you to book with Yoyo."].exists, "an unusable link named the inviter", file: file, line: line)
    }
}

/// Invites made through the API, as a persona, for the tests to open.
enum UITestInvites {
    struct Created {
        let id: String
        let code: String
        /// `nailspa://i/<code>`, whatever `LINK_BASE` the server has.
        var appLink: String { "nailspa://i/\(code)" }
    }

    /// `{name}` only: an invite is a link with a label (ADR 0110).
    static func create(from persona: String, name: String) throws -> Created {
        let api = try UITestAPI.signIn(persona)
        let reply = try api.call("POST", "/api/v1/invites", body: ["name": name])
        XCTAssertEqual(reply.status, 201, "POST /api/v1/invites: \(reply.json)")
        let link = try XCTUnwrap(reply.json["link"] as? String, "no link in \(reply.json)")
        let invite = try XCTUnwrap(reply.json["invite"] as? [String: Any])
        let code = try XCTUnwrap(link.split(separator: "/").last.map(String.init), "no code in \(link)")
        return Created(id: try XCTUnwrap(invite["id"] as? String), code: code)
    }
}
