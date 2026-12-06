import XCTest

/// Notifications on this phone (#48; ADR 0110 Q7–Q8, ADR 0112; ux-design
/// §3.3, §5, §6.1): the permission ask after admission, the "Notifications
/// are off" banner and its Turn on, the phone's token reaching the server
/// and leaving it again, and the in-app record's system lines.
///
/// The permission is the Debug stand-in's (`-UITestNotifications`,
/// DevPushSystem): a real prompt can be answered only once per simulator,
/// and a Simulator may never get an APNs token. So the token is a fixed one
/// (`-DevDeviceToken`), and whether the server has it is read from the fake
/// push provider's outbox: a push sent to Yoyo shows up there under this
/// phone's token only while it is registered.
final class NotificationsUITests: XCTestCase {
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

    // MARK: - The banner

    func testWhenDeniedVisitShowsTheBannerAndTurnOnOpensSettings() {
        let app = UITestApp.launch(as: "persona_l2", notifications: "denied")
        assertTabSelected(app, "Visit")

        let banner = app.staticTexts["notifications.off"]
        XCTAssertTrue(banner.waitForExistence(timeout: UITestApp.timeout), "no banner while notifications are off")
        XCTAssertEqual(banner.label, "Notifications are off. Turn them on to hear about your visits.")
        attachScreenshot("notifications-off-visit")

        app.buttons["notifications.turnOn"].tap()
        let settings = XCUIApplication(bundleIdentifier: "com.apple.Preferences")
        XCTAssertTrue(settings.wait(for: .runningForeground, timeout: UITestApp.timeout), "Turn on didn't open Settings")
        attachScreenshot("notifications-turn-on-settings")
        settings.terminate()
    }

    func testWhenDeniedYoyosTodayShowsTheBanner() {
        let app = UITestApp.launch(as: "persona_owner", notifications: "denied")
        assertTabSelected(app, "Today")
        XCTAssertTrue(app.staticTexts["notifications.off"].waitForExistence(timeout: UITestApp.timeout), "no banner on Today")
        XCTAssertTrue(app.buttons["notifications.turnOn"].exists)
    }

    func testWhenAllowedThereIsNoBanner() {
        let app = UITestApp.launch(as: "persona_l2", notifications: "authorized")
        assertTabSelected(app, "Visit")
        XCTAssertTrue(app.navigationBars["My appointment"].waitForExistence(timeout: UITestApp.timeout))
        XCTAssertFalse(app.staticTexts["notifications.off"].exists)
    }

    // MARK: - When the app asks

    /// Not asked during onboarding; asked once the invite admits them. The
    /// stand-in answers "Don't Allow", so the ask shows as the banner on
    /// Visit, which nothing but that answer could put there.
    func testANewcomerIsAskedOnceAdmittedThroughAnInvite() throws {
        let friend = try UITestNewcomer.signUp(name: "Ari Moss")
        people.append(friend)
        let invite = try UITestInvites.create(from: "persona_l1", name: "Ari Moss")

        let app = try UITestApp.launch(
            as: friend,
            notifications: ["-UITestNotifications", "notDetermined", "-UITestNotificationsAnswer", "denied"]
        )
        let agree = app.buttons["terms.agree"]
        XCTAssertTrue(agree.waitForExistence(timeout: UITestApp.timeout), "not at the terms")
        UITestApp.open(invite.appLink, in: app)
        let proceed = app.buttons["invite.continue"]
        XCTAssertTrue(proceed.waitForExistence(timeout: UITestApp.timeout), "no landing")
        proceed.tap()
        XCTAssertTrue(app.staticTexts["terms.text"].waitForExistence(timeout: UITestApp.timeout), "no terms text")
        UITestOnboarding.waitUntilEnabled(agree)
        agree.tap()

        XCTAssertTrue(app.staticTexts["Welcome! You can book now."].waitForExistence(timeout: UITestApp.timeout), "no welcome")
        XCTAssertTrue(app.staticTexts["notifications.off"].waitForExistence(timeout: UITestApp.timeout), "not asked after admission")
        attachScreenshot("asked-after-admission")
    }

    // MARK: - This phone on the server

    /// Allowed: the token is registered, so Yoyo's push reaches it. Signed
    /// out: the token leaves with the session, so the next one doesn't.
    func testThisPhoneIsRegisteredAndSignOutTakesItOff() throws {
        let token = Self.randomToken()
        let app = UITestApp.launch(as: "persona_owner", extraArguments: ["-DevDeviceToken", token])
        assertTabSelected(app, "Today")
        try waitUntilRegistered(token)

        app.tabBars.buttons["Settings"].tap()
        let signOut = app.buttons["developer.signOut"]
        XCTAssertTrue(app.scrollTo(signOut), "no Developer sign-out in Settings")
        signOut.tap()
        XCTAssertTrue(app.staticTexts["Developer: sign in as…"].waitForExistence(timeout: UITestApp.timeout))

        let before = try pushes(to: token).count
        try nudgeYoyo()
        XCTAssertEqual(try pushes(to: token).count, before, "a push reached a phone that signed out")
    }

    /// #161: registered in one launch, signed out in the next before APNs has
    /// answered (no `-DevDeviceToken`, so it never does). The token kept from
    /// the first launch goes with the sign-out, so the phone still leaves.
    func testSigningOutBeforeAPNsAnswersStillTakesThePhoneOff() throws {
        let token = Self.randomToken()
        let first = UITestApp.launch(as: "persona_owner", extraArguments: ["-DevDeviceToken", token])
        assertTabSelected(first, "Today")
        try waitUntilRegistered(token)
        first.terminate()

        let app = UITestApp.launch(as: "persona_owner")
        assertTabSelected(app, "Today")
        app.tabBars.buttons["Settings"].tap()
        let signOut = app.buttons["developer.signOut"]
        XCTAssertTrue(app.scrollTo(signOut), "no Developer sign-out in Settings")
        signOut.tap()
        XCTAssertTrue(app.staticTexts["Developer: sign in as…"].waitForExistence(timeout: UITestApp.timeout))

        let before = try pushes(to: token).count
        try nudgeYoyo()
        XCTAssertEqual(try pushes(to: token).count, before, "a push reached a phone that signed out")
    }

    /// Turned off in Settings: at the next launch the app tells the server,
    /// which stops sending to this phone, and the banner shows.
    func testTurningNotificationsOffTakesThePhoneOff() throws {
        let token = Self.randomToken()
        let first = UITestApp.launch(as: "persona_owner", extraArguments: ["-DevDeviceToken", token])
        assertTabSelected(first, "Today")
        try waitUntilRegistered(token)
        first.terminate()

        let app = UITestApp.launch(as: "persona_owner", extraArguments: ["-DevDeviceToken", token], notifications: "denied")
        assertTabSelected(app, "Today")
        XCTAssertTrue(app.staticTexts["notifications.off"].waitForExistence(timeout: UITestApp.timeout))

        // The DELETE runs after /me; give it the same time a registration gets.
        let deadline = Date().addingTimeInterval(UITestApp.timeout)
        var reached = true
        while Date() < deadline {
            let before = try pushes(to: token).count
            try nudgeYoyo()
            reached = try pushes(to: token).count > before
            if !reached { break }
            RunLoop.current.run(until: Date().addingTimeInterval(1))
        }
        XCTAssertFalse(reached, "pushes still reach a phone with notifications off")
    }

    // MARK: - The in-app record (ux-design §6.1)

    /// A notification's system line sits centred in the client's thread, not
    /// as a bubble from Yoyo, and Yoyo sees the same line in that thread.
    func testASystemLineIsACentredNoticeForTheClientAndForYoyo() throws {
        let line = "Welcome! You can book your first visit now."
        let sent = try UITestAPI.anonymous("POST", "/api/dev/notify", body: [
            "to": "persona_l2", "event": "request_approved", "key": "uitest-record-\(UUID().uuidString)", "data": [String: Any](),
        ])
        XCTAssertEqual(sent.status, 200, "dev notify: \(sent.json)")

        let mia = UITestApp.launch(as: "persona_l2")
        assertTabSelected(mia, "Visit")
        mia.tabBars.buttons["Messages"].tap()
        assertNotice(line, in: mia)
        attachScreenshot("system-line-client")
        mia.terminate()

        let yoyo = UITestApp.launch(as: "persona_owner")
        assertTabSelected(yoyo, "Today")
        UITestApp.open("nailspa://owner/threads/persona_l2", in: yoyo)
        assertShows(yoyo, identifier: "route.thread.persona_l2")
        assertNotice(line, in: yoyo)
        attachScreenshot("system-line-owner")
    }

    // MARK: - Helpers

    private func assertNotice(_ text: String, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        let notice = app.descendants(matching: .any)
            .matching(identifier: "message.system")
            .matching(NSPredicate(format: "label CONTAINS %@", text))
            .firstMatch
        XCTAssertTrue(notice.waitForExistence(timeout: UITestApp.timeout), "no system line \"\(text)\"", file: file, line: line)
        let bubble = app.descendants(matching: .any)
            .matching(identifier: "message.bubble")
            .matching(NSPredicate(format: "label CONTAINS %@", text))
            .firstMatch
        XCTAssertFalse(bubble.exists, "the system line is drawn as a bubble", file: file, line: line)
        // Centred: its middle is the screen's middle, which no bubble's is.
        let screen = app.windows.firstMatch.frame
        XCTAssertEqual(notice.frame.midX, screen.midX, accuracy: 2, "the system line isn't centred", file: file, line: line)
    }

    /// 64 hex characters, as APNs tokens are; fresh per test, so "phone
    /// wins" moving it between accounts never crosses tests.
    private static func randomToken() -> String {
        (UUID().uuidString + UUID().uuidString).replacingOccurrences(of: "-", with: "").lowercased()
    }

    /// An owner alert with no in-app record (ADR 0110): it goes to Yoyo's
    /// devices only, so it says which tokens are registered to her.
    private func nudgeYoyo() throws {
        let reply = try UITestAPI.anonymous("POST", "/api/dev/notify", body: [
            "to": "persona_owner", "event": "owner_unpaid_nudge", "key": "uitest-nudge-\(UUID().uuidString)",
            "data": ["clientId": "persona_l1", "clientName": "Kara", "count": 1],
        ])
        XCTAssertEqual(reply.status, 200, "dev notify: \(reply.json)")
    }

    private func pushes(to token: String) throws -> [[String: Any]] {
        try UITestAPI.anonymous("GET", "/api/dev/outbox?to=\(token)").json["entries"] as? [[String: Any]] ?? []
    }

    /// Registration runs after `/me`, without anything on screen to wait
    /// for: nudge until a push reaches the token.
    private func waitUntilRegistered(_ token: String, file: StaticString = #filePath, line: UInt = #line) throws {
        let deadline = Date().addingTimeInterval(UITestApp.timeout)
        while Date() < deadline {
            try nudgeYoyo()
            if try !pushes(to: token).isEmpty { return }
            RunLoop.current.run(until: Date().addingTimeInterval(1))
        }
        XCTFail("this phone's token never reached the server", file: file, line: line)
    }
}
