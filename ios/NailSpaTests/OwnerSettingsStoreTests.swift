import XCTest
@testable import NailSpa

/// Yoyo's loaded settings hold the studio address and the phrase, so they
/// live in memory only and go with the app's background and the session's
/// end, as a client's shown address does (ADR 0110).
@MainActor
final class OwnerSettingsStoreTests: XCTestCase {
    private var store: InMemoryTokenStore!
    private var state: AppState!

    private let ownerJSON = """
    {"id":"persona_owner","name":"Yoyo","role":"OWNER","stage":"active","canInvite":true,
     "termsVersionRequired":1,"isDemo":false}
    """

    override func setUp() async throws {
        try await super.setUp()
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubURLProtocol.self]
        store = InMemoryTokenStore()
        state = AppState(
            baseURL: URL(string: "http://localhost:3000")!,
            tokenStore: store,
            session: URLSession(configuration: config),
            push: FakePushSystem(), deviceTokens: InMemoryDeviceTokenStore()
        )
    }

    override func tearDown() async throws {
        StubURLProtocol.handler = nil
        StubURLProtocol.recorded = []
        try await super.tearDown()
    }

    private func respond(_ routes: [String: (Int, String)]) {
        StubURLProtocol.handler = { request in
            let (status, body) = routes[request.url?.path ?? ""] ?? (404, "")
            return (status, Data(body.utf8))
        }
    }

    private func signedInWithSettings() async {
        store.write("tok")
        respond([
            "/api/v1/me": (200, ownerJSON),
            "/api/v1/owner/settings": (200, #"{"settings":\#(OwnerSettingsAPITests.settingsJSON)}"#),
        ])
        await state.start()
        await state.ownerSettings.load()
    }

    func testItLoadsTheSettings() async {
        await signedInWithSettings()
        XCTAssertEqual(state.ownerSettings.settings?.address, "123 Example Lane, Springfield")
        XCTAssertNil(state.ownerSettings.problem)
    }

    func testGoingToTheBackgroundForgetsTheAddress() async {
        await signedInWithSettings()
        state.wentToBackground()
        XCTAssertNil(state.ownerSettings.settings)
        XCTAssertNotNil(state.me, "the background forgets the settings, not the session")
    }

    func testSigningOutForgetsTheSettings() async {
        await signedInWithSettings()
        respond(["/api/v1/auth/signout": (200, #"{"ok":true}"#)])
        await state.signOut()
        XCTAssertNil(state.ownerSettings.settings)
    }

    /// A 401 ends the session the same way.
    func testASessionEndingForgetsTheSettings() async {
        await signedInWithSettings()
        respond(["/api/v1/me": (401, #"{"error":"unauthorized"}"#)])
        await state.refresh()
        XCTAssertNil(state.ownerSettings.settings)
    }

    /// A load still in flight when the background cleared the store must not
    /// bring the address back when it lands.
    func testALateLoadAfterClearingIsDropped() async {
        store.write("tok")
        respond(["/api/v1/me": (200, ownerJSON)])
        await state.start()
        let gate = DispatchSemaphore(value: 0)
        StubURLProtocol.handler = { _ in
            gate.wait()
            return (200, Data(#"{"settings":\#(OwnerSettingsAPITests.settingsJSON)}"#.utf8))
        }
        let loading = Task { await state.ownerSettings.load() }
        try? await Task.sleep(nanoseconds: 100_000_000)
        state.wentToBackground()
        gate.signal()
        await loading.value
        XCTAssertNil(state.ownerSettings.settings)
    }

    func testSavingReplacesTheSettingsWithTheServersAnswer() async throws {
        await signedInWithSettings()
        let saved = OwnerSettingsAPITests.settingsJSON.replacingOccurrences(of: "\"inviteTtlDays\":7", with: "\"inviteTtlDays\":14")
        respond(["/api/v1/owner/settings": (200, #"{"settings":\#(saved)}"#)])
        var draft = SettingsDraft(try XCTUnwrap(state.ownerSettings.settings))
        draft.inviteTtlDays = 14
        try await state.ownerSettings.save(draft)
        XCTAssertEqual(state.ownerSettings.settings?.inviteTtlDays, 14)
    }

    /// Nothing changed: nothing is sent (the server would answer "Nothing to save.").
    func testSavingAnUntouchedDraftSendsNothing() async throws {
        await signedInWithSettings()
        let before = StubURLProtocol.recorded.count
        try await state.ownerSettings.save(SettingsDraft(try XCTUnwrap(state.ownerSettings.settings)))
        XCTAssertEqual(StubURLProtocol.recorded.count, before)
    }
}
