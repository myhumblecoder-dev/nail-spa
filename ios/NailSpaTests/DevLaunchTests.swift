#if DEBUG
import XCTest
@testable import NailSpa

/// A failed persona sign-in keeps the session that was there (S4.2 review):
/// a typo in a persona id, or the dev server being down, should not cost
/// the developer the session they had.
@MainActor
final class DevSignInTests: XCTestCase {
    private let meJSON = """
    {"id":"persona_l1","name":"Kara Lee","role":"CLIENT","stage":"active","canInvite":true,
     "termsVersionRequired":1,"isDemo":false}
    """

    override func tearDown() async throws {
        StubURLProtocol.handler = nil
        StubURLProtocol.recorded = []
        try await super.tearDown()
    }

    func testAFailedPersonaSignInKeepsTheExistingSession() async {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubURLProtocol.self]
        let store = InMemoryTokenStore(token: "tok")
        let state = AppState(
            baseURL: URL(string: "http://localhost:3000")!, tokenStore: store, session: URLSession(configuration: config),
            push: FakePushSystem(), deviceTokens: InMemoryDeviceTokenStore()
        )
        let me = Data(meJSON.utf8)
        StubURLProtocol.handler = { request in
            switch request.url?.path {
            case "/api/v1/me": (200, me)
            case "/api/v1/auth/signout": (200, Data(#"{"ok":true}"#.utf8))
            default: (404, Data(#"{"error":"not_found"}"#.utf8))
            }
        }
        await state.start()

        let ok = await state.signIn(asPersona: "persona_typo")

        XCTAssertFalse(ok)
        XCTAssertEqual(store.read(), "tok")
        XCTAssertEqual(state.me?.id, "persona_l1")
        XCTAssertFalse(StubURLProtocol.recorded.contains { $0.url?.path == "/api/v1/auth/signout" })
    }
}

/// `-UITestPersona <id>` signs in at launch (Debug only; architecture §14.8).
final class DevLaunchTests: XCTestCase {
    func testReadsThePersonaAfterTheFlag() {
        XCTAssertEqual(DevLaunch.persona(in: ["NailSpa", "-UITestPersona", "persona_l1"]), "persona_l1")
        XCTAssertEqual(
            DevLaunch.persona(in: ["NailSpa", "-APIBaseURL", "http://localhost:3001", "-UITestPersona", "persona_owner"]),
            "persona_owner"
        )
    }

    /// `-UITestResetSession`: a UI test that does not sign in as a persona
    /// must not inherit the last test's session from the Keychain.
    func testReadsTheResetFlag() {
        XCTAssertTrue(DevLaunch.resetSession(in: ["NailSpa", "-UITestResetSession"]))
        XCTAssertFalse(DevLaunch.resetSession(in: ["NailSpa", "-UITestPersona", "persona_l1"]))
    }

    func testNoFlagOrNoValueIsNoPersona() {
        XCTAssertNil(DevLaunch.persona(in: ["NailSpa"]))
        XCTAssertNil(DevLaunch.persona(in: ["NailSpa", "-UITestPersona"]))
        XCTAssertNil(DevLaunch.persona(in: ["NailSpa", "-UITestPersona", ""]))
    }

    /// `-DevAppleIdentityToken <testkit jwt>` stands in for the Apple sheet,
    /// which needs an Apple ID, so the rest of Sign in with Apple runs
    /// against the local server (ADR 0080).
    func testReadsATestkitAppleTokenAsACredential() throws {
        let credential = try XCTUnwrap(DevLaunch.appleCredential(in: ["NailSpa", "-DevAppleIdentityToken", "a.b.c"]))
        XCTAssertEqual(credential.identityToken, Data("a.b.c".utf8))
        XCTAssertNil(credential.fullName)
        XCTAssertNotNil(credential.authorizationCode)
    }

    /// `-DevAppleFullName "Nina Park"` plays a first authorization.
    func testTheDevFullNameIsGivenThenFamilyName() throws {
        let credential = try XCTUnwrap(DevLaunch.appleCredential(
            in: ["NailSpa", "-DevAppleIdentityToken", "a.b.c", "-DevAppleFullName", "Nina Park"]
        ))
        XCTAssertEqual(credential.fullName?.givenName, "Nina")
        XCTAssertEqual(credential.fullName?.familyName, "Park")
    }

    /// Deleting asks Apple again for a fresh code (ADR 0041). A launch that
    /// stood in for Apple's sheet at sign-in stands in for it there too, so
    /// the delete UI test sends a code without an Apple ID.
    @MainActor
    func testATestkitLaunchStandsInForTheReauthorizationSheet() async throws {
        let reauth = try XCTUnwrap(DevLaunch.appleReauthorizer(in: ["NailSpa", "-DevAppleIdentityToken", "a.b.c"]))
        let code = try await reauth.authorizationCode()
        XCTAssertEqual(code, "dev-authorization-code")
        XCTAssertNil(DevLaunch.appleReauthorizer(in: ["NailSpa", "-UITestPersona", "persona_l1"]))
    }

    func testNoDevAppleTokenIsNoCredential() {
        XCTAssertNil(DevLaunch.appleCredential(in: ["NailSpa"]))
        XCTAssertNil(DevLaunch.appleCredential(in: ["NailSpa", "-DevAppleIdentityToken"]))
        XCTAssertNil(DevLaunch.appleCredential(in: ["NailSpa", "-DevAppleIdentityToken", ""]))
    }
}
#endif
