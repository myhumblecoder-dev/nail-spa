import XCTest

/// The signed-out screen (S4.5, ADR 0110): Sign in with Apple is the only
/// way in, and in Debug the persona picker sits below it. Apple's sheet
/// itself needs an Apple ID, so a UI test never taps through it
/// (architecture §14.8); the code after the sheet is covered by
/// AppleSignInTests.
final class SignInUITests: XCTestCase {
    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    func testSignedOutShowsSignInWithAppleOnly() {
        let app = UITestApp.launch(as: nil)

        let apple = app.buttons["signIn.apple"]
        XCTAssertTrue(apple.waitForExistence(timeout: UITestApp.timeout), "no Sign in with Apple button")
        XCTAssertTrue(apple.isEnabled)
        // The public name since 2026-12-05 (PR #183); "Nail Spa" was the working name.
        XCTAssertTrue(app.staticTexts["Yo Candy Nails"].exists, "the sign-in title is not the studio's name")

        let google = NSPredicate(format: "label CONTAINS[c] 'Google'")
        XCTAssertEqual(app.descendants(matching: .any).matching(google).count, 0, "a Google control is still there")

        XCTAssertTrue(app.staticTexts["Developer: sign in as…"].exists, "no persona picker in Debug")
        XCTAssertFalse(app.descendants(matching: .any)["signIn.problem"].exists, "a banner before anything was tried")
        attachScreenshot("sign-in")
    }
}
