import XCTest

/// The Account tab (S12.3, #52), against the seeded local stack
/// (`scripts/ios-test.sh ui`). Every test that changes an account does it
/// to a newcomer of its own (`UITestNewcomer`), so the seeded personas other
/// tests rely on keep their names and their accounts.
final class AccountUITests: XCTestCase {
    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    /// A newcomer admitted through Yoyo's invite: an active client. Yoyo's,
    /// not Kara's: creating invites is limited to 10 a day per inviter, and
    /// the invite tests already spend Kara's.
    private func admittedNewcomer(_ name: String) throws -> UITestNewcomer {
        let invite = try UITestInvites.create(from: "persona_owner", name: name)
        let person = try UITestNewcomer.signUp(name: name)
        try person.acceptThroughTheAPI(code: invite.code)
        return person
    }

    private func openAccount(_ app: XCUIApplication) {
        let tab = app.tabBars.buttons["Account"]
        XCTAssertTrue(tab.waitForExistence(timeout: UITestApp.timeout), "no Account tab")
        tab.tap()
    }

    func testEditingTheNameSavesItOnTheServer() throws {
        let person = try admittedNewcomer("Robin Hale")
        addTeardownBlock { person.delete() }
        let app = try UITestApp.launch(as: person)
        openAccount(app)

        let field = app.textFields["account.name"]
        XCTAssertTrue(field.waitForExistence(timeout: UITestApp.timeout))
        XCTAssertEqual(field.value as? String, "Robin Hale")
        XCTAssertFalse(app.buttons["account.saveName"].exists, "Save shows only once the name changes")

        // A name the person-name rule refuses is never sent; the line shows
        // under the field.
        UITestOnboarding.replaceText(in: field, with: "visit evil.example")
        app.buttons["account.saveName"].tap()
        let problem = app.staticTexts["account.nameProblem"]
        XCTAssertTrue(problem.waitForExistence(timeout: UITestApp.timeout))
        XCTAssertEqual(problem.label, "Enter your name in letters, up to 60 characters.")
        XCTAssertEqual(try person.api.call("GET", "/api/v1/me").json["name"] as? String, "Robin Hale")

        UITestOnboarding.replaceText(in: field, with: "Robin Ashby")
        let save = app.buttons["account.saveName"]
        XCTAssertTrue(save.waitForExistence(timeout: UITestApp.timeout))
        save.tap()

        // Saved: the button goes, and the server holds the new name.
        let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: save)
        XCTAssertEqual(XCTWaiter.wait(for: [gone], timeout: UITestApp.timeout), .completed, "still offering Save")
        XCTAssertEqual(try person.api.call("GET", "/api/v1/me").json["name"] as? String, "Robin Ashby")
        attachScreenshot("account-name-saved")
    }

    func testSignOutLandsOnSignIn() {
        let app = UITestApp.launch(as: "persona_l2")
        openAccount(app)
        let signOut = app.buttons["account.signOut"]
        XCTAssertTrue(signOut.waitForExistence(timeout: UITestApp.timeout))
        signOut.tap()

        XCTAssertTrue(app.buttons["signIn.apple"].waitForExistence(timeout: UITestApp.timeout), "not signed out")
        XCTAssertFalse(app.staticTexts["signIn.notice"].exists, "a sign-out is not a deletion")
    }

    func testTheLegalLinksAreThere() {
        let app = UITestApp.launch(as: "persona_l2")
        openAccount(app)
        for link in ["account.privacy", "account.terms", "account.support"] {
            // A SwiftUI Link is a link to XCUITest, not a button.
            let element = app.descendants(matching: .any)[link]
            XCTAssertTrue(element.waitForExistence(timeout: UITestApp.timeout), "no \(link)")
        }
    }

    /// Yoyo can't delete in the app (ADR 0105): Settings says why, and has
    /// no Delete button.
    func testTheOwnerIsToldWhyThereIsNoDelete() {
        let app = UITestApp.launch(as: "persona_owner")
        let tab = app.tabBars.buttons["Settings"]
        XCTAssertTrue(tab.waitForExistence(timeout: UITestApp.timeout))
        tab.tap()
        let line = app.staticTexts["settings.ownerCannotDelete"]
        XCTAssertTrue(line.waitForExistence(timeout: UITestApp.timeout))
        XCTAssertTrue(line.label.contains("can't be deleted in the app"), line.label)
        XCTAssertFalse(app.buttons["account.delete"].exists)
    }
}
