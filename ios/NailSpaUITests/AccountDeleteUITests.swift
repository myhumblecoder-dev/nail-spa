import XCTest

/// Deleting the account in the app (S12.3, #52; ADR 0040, 0041, 0105; App
/// Review guideline 5.1.1(v)), against the seeded local stack. Each test
/// deletes a newcomer of its own, never a seeded persona: the seed is not
/// reset between runs (ADR 0076).
final class AccountDeleteUITests: XCTestCase {
    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    private func revokeCount() throws -> Int {
        try UITestAPI.outbox().filter { $0["kind"] as? String == "revoke" }.count
    }

    /// The smoke scenario: Account › Delete account › Keep my account (nothing
    /// changes), then Delete account › Delete account. Apple's sheet (the
    /// Debug stand-in a testkit launch gets) gives a fresh code, and the app
    /// lands signed out with "Your account has been deleted." Signing in
    /// again with the same Apple ID starts a new person, at the terms.
    ///
    /// Invited by Yoyo, not Kara: creating invites is limited to 10 a day per
    /// inviter, and the invite tests already spend Kara's.
    func testANewcomerDeletesTheirAccountAndComesBackAsSomeoneNew() throws {
        let invite = try UITestInvites.create(from: "persona_owner", name: "Dee Marsh")
        let person = try UITestNewcomer.signUp(name: "Dee Marsh")
        try person.acceptThroughTheAPI(code: invite.code)
        let oldId = try XCTUnwrap(person.api.call("GET", "/api/v1/me").json["id"] as? String)
        // Whatever happens below, the person this test made doesn't stay.
        addTeardownBlock { UITestAppleNewcomer(sub: person.sub).delete() }
        let revokesBefore = try revokeCount()

        var app = try UITestApp.launch(as: person)
        let tab = app.tabBars.buttons["Account"]
        XCTAssertTrue(tab.waitForExistence(timeout: UITestApp.timeout), "not an admitted client")
        tab.tap()

        let delete = app.buttons["account.delete"]
        XCTAssertTrue(delete.waitForExistence(timeout: UITestApp.timeout))
        delete.tap()

        // Keep my account first: nothing changes.
        let keep = app.buttons["delete.keep"]
        XCTAssertTrue(keep.waitForExistence(timeout: UITestApp.timeout), "no way to keep the account")
        keep.tap()
        XCTAssertTrue(delete.waitForExistence(timeout: UITestApp.timeout), "not back on Account")
        XCTAssertEqual(try person.api.call("GET", "/api/v1/me").status, 200)

        delete.tap()
        let message = app.staticTexts["delete.message"]
        XCTAssertTrue(message.waitForExistence(timeout: UITestApp.timeout))
        XCTAssertTrue(message.label.contains("removes your details and messages, and signs you out"), message.label)
        // Admitted through Yoyo's invite: level 1, so told their invitees stay.
        XCTAssertTrue(message.label.hasSuffix("People you invited keep their accounts."), message.label)
        attachScreenshot("delete-question")
        app.buttons["delete.confirm"].tap()

        let notice = app.staticTexts["signIn.notice"]
        XCTAssertTrue(notice.waitForExistence(timeout: UITestApp.timeout), "not signed out with the deleted banner")
        XCTAssertEqual(notice.label, "Your account has been deleted.")
        XCTAssertTrue(app.buttons["signIn.apple"].exists)
        attachScreenshot("deleted-signed-out")

        // The old session is dead on the server.
        XCTAssertEqual(try person.api.call("GET", "/api/v1/me").status, 401)
        // The app sent a code, so the fake revoke ran (after() runs once the
        // answer is sent: give it a moment).
        let revoked = expectation(for: NSPredicate { _, _ in ((try? self.revokeCount()) ?? 0) > revokesBefore }, evaluatedWith: nil)
        wait(for: [revoked], timeout: UITestApp.timeout)

        // Same Apple ID again: a new person, back at the terms.
        app = try UITestApp.launch(as: person)
        XCTAssertTrue(app.buttons["terms.agree"].waitForExistence(timeout: UITestApp.timeout), "not a new person at the terms")
        XCTAssertFalse(app.tabBars.buttons["Account"].exists)
        let again = try XCTUnwrap(
            UITestAPI.anonymous("POST", "/api/v1/auth/apple", body: ["identityToken": try person.appleIdentityToken()])
                .json["me"] as? [String: Any]
        )
        XCTAssertNotEqual(again["id"] as? String, oldId, "the deleted account came back")
        XCTAssertEqual(again["stage"] as? String, "needs_terms")
        attachScreenshot("signed-in-again-new")
    }

    /// A removed person's whole app is the closed screen (ADR 0069); they
    /// can still delete (ADR 0105). The seeded removed persona is only
    /// shown the question, never deleted.
    func testTheClosedScreenOffersDelete() {
        let app = UITestApp.launch(as: "persona_removed")
        let delete = app.buttons["deleteAccount"]
        XCTAssertTrue(delete.waitForExistence(timeout: UITestApp.timeout), "no Delete account on the closed screen")
        delete.tap()

        let message = app.staticTexts["delete.message"]
        XCTAssertTrue(message.waitForExistence(timeout: UITestApp.timeout))
        XCTAssertTrue(message.label.hasPrefix("This cancels any upcoming visit"), message.label)
        attachScreenshot("removed-delete-question")
        app.buttons["delete.keep"].tap()
        XCTAssertTrue(app.buttons["signOut"].waitForExistence(timeout: UITestApp.timeout))
    }
}
