import XCTest

/// Accepting an invite on the phone (epics S6.3, ux-design §4.1, ADR 0109):
/// the link holds its code through phone and terms, the landing names the
/// inviter, and the redeem admits the person to the Visit tab; any link that
/// can't be used says the one generic line, before or after the phone step.
///
/// Each test signs a brand-new person in (`UITestNewcomer`), because an
/// invite works only for the number it was sent to and every persona's
/// number is spoken for. So these tests neither need nor disturb Nina, whom
/// OnboardingUITests and RequestPendingUITests take through her own steps.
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

    /// The story's smoke scenario: Kara's invite → "Kara invited you to book
    /// with Yoyo." → phone with `000000` → I agree → "Welcome! You can book
    /// now." on Visit.
    func testANewcomerFollowsTheLinkThroughPhoneAndTermsToVisit() throws {
        let friend = try newcomer()
        let invite = try UITestInvites.create(from: "persona_l1", name: "Sam Rivera", phone: friend.e164)

        let app = UITestApp.launch(session: friend.token)
        XCTAssertTrue(app.staticTexts["Verify your phone"].waitForExistence(timeout: UITestApp.timeout), "not at the phone step")

        UITestApp.open(invite.appLink, in: app)
        XCTAssertTrue(app.staticTexts["Kara invited you to book with Yoyo."].waitForExistence(timeout: UITestApp.timeout), "no landing")
        attachScreenshot("invite-landing")
        app.buttons["invite.continue"].tap()

        UITestOnboarding.sendCode(app, name: "Sam Rivera", number: friend.number)
        UITestOnboarding.enter(UITestOnboarding.code, in: app)
        agreeToTerms(app)

        XCTAssertTrue(app.staticTexts["Welcome! You can book now."].waitForExistence(timeout: UITestApp.timeout), "no welcome")
        assertTabSelected(app, "Visit")
        XCTAssertTrue(app.navigationBars["My appointment"].exists)
        // A level-2 client: no Invite tab (ADR 0066).
        XCTAssertFalse(app.tabBars.buttons["Invite"].exists)
        attachScreenshot("invite-welcome-visit")
    }

    /// The issue's hand check: Kara's invite text, opened by someone else.
    /// The preview is valid (the link is fine), so the landing names Kara;
    /// only at the redeem, after the phone step, is it known to be for
    /// another number, and then it says the one generic line.
    func testKarasTextedLinkOpenedBySomeoneElseIsNotWorkingAfterTheirPhoneStep() throws {
        let invitee = UITestNewcomer.randomNumber()
        _ = try UITestInvites.create(from: "persona_l1", name: "Lee Wong", phone: "+1" + invitee)
        let text = try XCTUnwrap(
            UITestInvites.waitForText(to: "+1" + invitee), "no invite text to the friend in the outbox"
        )
        let link = try XCTUnwrap(UITestInvites.appLink(inText: text), "no link in \(text)")

        let stranger = try newcomer()
        let app = UITestApp.launch(session: stranger.token)
        XCTAssertTrue(app.staticTexts["Verify your phone"].waitForExistence(timeout: UITestApp.timeout))
        UITestApp.open(link, in: app)
        XCTAssertTrue(app.staticTexts["Kara invited you to book with Yoyo."].waitForExistence(timeout: UITestApp.timeout), "no landing")
        app.buttons["invite.continue"].tap()

        UITestOnboarding.sendCode(app, name: "Pat Lane", number: stranger.number)
        UITestOnboarding.enter(UITestOnboarding.code, in: app)
        agreeToTerms(app)

        assertNotWorking(app)
        attachScreenshot("invite-other-number-not-working")
        app.buttons["invite.continue"].tap()
        XCTAssertTrue(app.textFields["join.phrase"].waitForExistence(timeout: UITestApp.timeout), "no join form after the refusal")
        XCTAssertFalse(app.tabBars.firstMatch.exists, "a refused link admitted someone")
    }

    /// An expired link says so on the landing, before anything is asked; a
    /// used one, opened after the phone step, says the same at the redeem.
    func testExpiredAndUsedLinksAreNotWorking() throws {
        // A link someone has already used.
        let first = try newcomer()
        let used = try UITestInvites.create(from: "persona_l1", name: "Jo Park", phone: first.e164)
        try first.acceptThroughTheAPI(code: used.code, name: "Jo Park")

        let second = try newcomer()
        let app = UITestApp.launch(session: second.token)
        XCTAssertTrue(app.staticTexts["Verify your phone"].waitForExistence(timeout: UITestApp.timeout))

        // The seed's expired invite (architecture §14.4): the preview's
        // {valid:false}, so the landing says it at once.
        UITestApp.open("nailspa://i/DEVEXPIRED000000000000", in: app)
        assertNotWorking(app)
        attachScreenshot("invite-expired-landing")
        app.buttons["invite.continue"].tap()

        // Nothing is held any more: the steps lead to the join form.
        UITestOnboarding.bringToTheDoor(app, name: "Robin Hale", number: second.number)

        // Past the phone step, a link is redeemed at once: a used one is refused.
        UITestApp.open(used.appLink, in: app)
        assertNotWorking(app)
        attachScreenshot("invite-used-after-phone")
        app.buttons["invite.continue"].tap()
        XCTAssertTrue(app.textFields["join.phrase"].waitForExistence(timeout: UITestApp.timeout), "no join form")
    }

    // MARK: - Helpers

    private func newcomer() throws -> UITestNewcomer {
        let person = try UITestNewcomer.signUp()
        people.append(person)
        return person
    }

    private func agreeToTerms(_ app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        let agree = app.buttons["terms.agree"]
        XCTAssertTrue(agree.waitForExistence(timeout: UITestApp.timeout), "no terms", file: file, line: line)
        XCTAssertTrue(app.staticTexts["terms.text"].waitForExistence(timeout: UITestApp.timeout), "no terms text", file: file, line: line)
        UITestOnboarding.waitUntilEnabled(agree)
        agree.tap()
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

    static func create(from persona: String, name: String, phone: String) throws -> Created {
        let api = try UITestAPI.signIn(persona)
        let reply = try api.call("POST", "/api/v1/invites", body: ["name": name, "phone": phone])
        XCTAssertEqual(reply.status, 201, "POST /api/v1/invites: \(reply.json)")
        let link = try XCTUnwrap(reply.json["link"] as? String, "no link in \(reply.json)")
        let invite = try XCTUnwrap(reply.json["invite"] as? [String: Any])
        let code = try XCTUnwrap(link.split(separator: "/").last.map(String.init), "no code in \(link)")
        return Created(id: try XCTUnwrap(invite["id"] as? String), code: code)
    }

    /// The invite text is sent after the response (ADR 0037, 0090): wait for it.
    static func waitForText(to phone: String) throws -> String? {
        let deadline = Date().addingTimeInterval(UITestApp.timeout)
        repeat {
            if let text = try UITestAPI.texts(to: phone).first { return text }
            RunLoop.current.run(until: Date().addingTimeInterval(0.5))
        } while Date() < deadline
        return nil
    }

    /// The `…/i/<code>` link in a text, as the app's own scheme.
    static func appLink(inText text: String) -> String? {
        guard let range = text.range(of: #"/i/[A-Za-z0-9_-]+"#, options: .regularExpression) else { return nil }
        return "nailspa:/" + text[range]
    }
}
