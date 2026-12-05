import XCTest

/// Links and push taps land on their screen, per role (epics S4.3, ux-design
/// §4.10). The push test needs pushes only the Mac can send:
/// `scripts/ios-test.sh ui` resets and grants notification permission
/// (testAllowNotifications), then runs testTappingAPushOpensItsRoute with the
/// route in `NAILSPA_PUSHED_ROUTE` while `scripts/sim-push.sh` sends it every
/// few seconds. Without that (run from Xcode, say) the test skips.
final class PushRouteUITests: XCTestCase {
    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    // MARK: - Links

    func testOwnerLinkOpensTheRequestCard() {
        let app = UITestApp.launch(as: "persona_owner")
        assertTabSelected(app, "Today")

        UITestApp.open("nailspa://owner/requests/req_priya", in: app)

        assertTabSelected(app, "People")
        assertShows(app, identifier: "route.request.req_priya")
        attachScreenshot("owner-request")
    }

    func testOwnerLinksToCalendarAndThread() {
        let app = UITestApp.launch(as: "persona_owner")
        assertTabSelected(app, "Today")

        UITestApp.open("nailspa://owner/calendar/2026-12-04", in: app)
        assertTabSelected(app, "Calendar")
        assertShows(app, identifier: "route.day.2026-12-04")

        UITestApp.open("nailspa://owner/threads/persona_l1", in: app)
        assertTabSelected(app, "Messages")
        assertShows(app, identifier: "route.thread.persona_l1")
    }

    func testUnknownRouteOpensHome() {
        let app = UITestApp.launch(as: "persona_owner")
        UITestApp.open("nailspa://messages", in: app)
        assertTabSelected(app, "Messages")

        UITestApp.open("nailspa://nope", in: app)

        assertTabSelected(app, "Today")
    }

    func testClientMessagesLink() {
        let app = UITestApp.launch(as: "persona_l1")
        assertTabSelected(app, "Visit")

        UITestApp.open("nailspa://messages", in: app)

        assertTabSelected(app, "Messages")
    }

    /// Held while signed out, applied once sign-in reaches stage active.
    func testALinkWhileSignedOutOpensAfterSignIn() {
        let app = UITestApp.launch(as: nil)
        XCTAssertTrue(app.staticTexts["Developer: sign in as…"].waitForExistence(timeout: UITestApp.timeout))

        UITestApp.open("nailspa://messages", in: app)
        // Still signed out: the route waits.
        let kara = app.buttons["persona.persona_l1"]
        XCTAssertTrue(kara.waitForExistence(timeout: UITestApp.timeout))
        kara.tap()

        assertTabSelected(app, "Messages")
    }

    // MARK: - Push taps

    /// The app asks an admitted person for notification permission, with
    /// iOS's own prompt, not the stand-in (ADR 0110 Q8), and this taps Allow
    /// so the harness's push shows a banner.
    ///
    /// The prompt must show, or the test fails: `scripts/ios-test.sh ui`
    /// runs it after the other UI tests (a brand-new simulator shows no
    /// prompt on the app's first launch) and uninstalls the app just before
    /// it, which puts iOS's permission back to "not asked", and says so with
    /// `NAILSPA_FRESH_PERMISSION`. Run any other
    /// way, permission may already be answered and no prompt would prove
    /// nothing, so the test skips (#161).
    func testAllowNotifications() throws {
        guard ProcessInfo.processInfo.environment["NAILSPA_FRESH_PERMISSION"] == "1" else {
            throw XCTSkip("Permission may already be answered: run through scripts/ios-test.sh ui, which resets it.")
        }
        let app = UITestApp.launch(as: "persona_owner", notifications: nil)
        let allow = UITestApp.springboard.buttons["Allow"]
        XCTAssertTrue(allow.waitForExistence(timeout: UITestApp.timeout), "an admitted person was never asked for notifications")
        allow.tap()
        assertTabSelected(app, "Today")
        XCTAssertFalse(app.descendants(matching: .any)["notifications.off"].exists, "allowed, yet the banner shows")
    }

    func testTappingAPushOpensItsRoute() throws {
        guard let route = ProcessInfo.processInfo.environment["NAILSPA_PUSHED_ROUTE"], !route.isEmpty else {
            throw XCTSkip("Nothing is sending pushes: run through scripts/ios-test.sh ui.")
        }
        XCTAssertEqual(route, "/owner/requests/req_priya", "the harness and this test disagree on the route")

        let app = UITestApp.launch(as: "persona_owner")
        assertTabSelected(app, "Today")

        // The harness keeps sending the push while this test runs, so one
        // arrives while the app is open: NotificationDelegate.willPresent
        // shows it as a banner, and a tap goes through didReceive like any
        // other. (Notification Center's cells on the iOS 26 cover sheet take
        // a synthesized tap as a swipe, so they are not used.)
        let banner = UITestApp.springboard.descendants(matching: .any)
            .matching(NSPredicate(format: "label CONTAINS %@", "Priya Shah — 1 of 2 confirmed"))
            .firstMatch
        XCTAssertTrue(banner.waitForExistence(timeout: 45), "no banner for the pushed notification")
        // A banner exists while it is still sliding in from above the screen.
        let onScreen = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isHittable == true"), object: banner)
        XCTAssertEqual(XCTWaiter.wait(for: [onScreen], timeout: 10), .completed, "the banner never came on screen")
        attachScreenshot("push-banner")
        banner.tap()

        assertTabSelected(app, "People")
        assertShows(app, identifier: "route.request.req_priya")
        attachScreenshot("push-tap-opened-request")
    }
}
