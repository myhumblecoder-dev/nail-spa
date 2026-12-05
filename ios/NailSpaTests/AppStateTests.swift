import XCTest
@testable import NailSpa

@MainActor
final class AppStateTests: XCTestCase {
    private var store: InMemoryTokenStore!
    private var state: AppState!

    private let meJSON = """
    {"id":"persona_l1","name":"Kara Lee","role":"CLIENT","stage":"active","canInvite":true,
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
            session: URLSession(configuration: config)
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

    private var paths: [String] { StubURLProtocol.recorded.compactMap { $0.url?.path } }

    func testItStartsLaunching() {
        XCTAssertEqual(state.phase, .launching)
        XCTAssertNil(state.me)
    }

    func testStartWithoutASessionIsSignedOutWithoutCallingTheServer() async {
        await state.start()
        XCTAssertEqual(state.phase, .signedOut)
        XCTAssertTrue(paths.isEmpty)
    }

    func testStartWithASessionLoadsMe() async {
        store.write("tok")
        respond(["/api/v1/me": (200, meJSON)])
        await state.start()

        XCTAssertEqual(state.me?.id, "persona_l1")
        XCTAssertEqual(state.screen, .client(tabs: [.visit, .messages, .invite, .account]))
    }

    func testADeadSessionAtLaunchSignsOut() async {
        store.write("tok")
        respond(["/api/v1/me": (401, #"{"error":"unauthorized"}"#)])
        await state.start()

        XCTAssertEqual(state.phase, .signedOut)
        XCTAssertNil(store.read())
        XCTAssertEqual(state.screen, .signIn)
    }

    /// Offline or a server error is not a sign-out: the session may be fine,
    /// so it is kept and the app offers to try again.
    func testAnUnreachableServerKeepsTheSession() async {
        store.write("tok")
        respond(["/api/v1/me": (502, "<html>bad gateway</html>")])
        await state.start()

        XCTAssertEqual(state.phase, .unreachable)
        XCTAssertEqual(store.read(), "tok")
    }

    func testSignInStoresTheTokenAndLoadsMe() async {
        respond(["/api/v1/me": (200, meJSON)])
        await state.signIn(token: "fresh")

        XCTAssertEqual(store.read(), "fresh")
        XCTAssertEqual(state.me?.name, "Kara Lee")
        XCTAssertEqual(
            StubURLProtocol.recorded.last?.value(forHTTPHeaderField: "Authorization"), "Bearer fresh"
        )
    }

    /// A 401 on any later call (here a refresh) drops `me` through the
    /// client's onUnauthorized hook.
    func testA401WhileSignedInSignsOut() async {
        store.write("tok")
        respond(["/api/v1/me": (200, meJSON)])
        await state.start()
        XCTAssertNotNil(state.me)

        respond(["/api/v1/me": (401, "")])
        await state.refresh()

        XCTAssertEqual(state.phase, .signedOut)
        XCTAssertNil(store.read())
    }

    /// A 401 for a session that was already replaced (the user signed in
    /// again while `/me` was in flight) says nothing about the new session:
    /// the app reloads `/me` with it instead of signing out (S4.2 review).
    func testAStale401AfterANewerSignInKeepsTheUserSignedIn() async {
        store.write("old")
        let me = Data(meJSON.utf8)
        StubURLProtocol.handler = { [store] request in
            switch request.value(forHTTPHeaderField: "Authorization") {
            case "Bearer old":
                // The newer sign-in lands while the old request is in flight.
                store?.write("new")
                return (401, Data())
            case "Bearer new":
                return (200, me)
            default:
                return (404, Data())
            }
        }
        await state.refresh()

        XCTAssertEqual(store.read(), "new")
        XCTAssertEqual(state.me?.id, "persona_l1")
    }

    func testSignOutRevokesTheSessionAndClearsIt() async {
        store.write("tok")
        respond(["/api/v1/me": (200, meJSON), "/api/v1/auth/signout": (200, #"{"ok":true}"#)])
        await state.start()
        await state.signOut()

        let signout = StubURLProtocol.recorded.last
        XCTAssertEqual(signout?.url?.path, "/api/v1/auth/signout")
        XCTAssertEqual(signout?.httpMethod, "POST")
        XCTAssertEqual(signout?.value(forHTTPHeaderField: "Authorization"), "Bearer tok")
        XCTAssertNil(store.read())
        XCTAssertEqual(state.phase, .signedOut)
    }

    // MARK: - The address, memory only (ADR 0110, ux-design §4.11)

    private let addressJSON = #"{"address":"123 Example Lane, Springfield","addressNote":"Side door, ring the bell."}"#

    func testSigningOutForgetsAShownAddress() async {
        store.write("tok")
        respond([
            "/api/v1/me": (200, meJSON),
            "/api/v1/bookings/bk_1/address": (200, addressJSON),
            "/api/v1/auth/signout": (200, #"{"ok":true}"#),
        ])
        await state.start()
        await state.addresses.show("bk_1")
        XCTAssertNotNil(state.addresses.state(for: "bk_1"))

        await state.signOut()
        XCTAssertNil(state.addresses.state(for: "bk_1"))
    }

    /// A 401 ends the session the same way as signing out.
    func testASessionEndingForgetsAShownAddress() async {
        store.write("tok")
        respond(["/api/v1/me": (200, meJSON), "/api/v1/bookings/bk_1/address": (200, addressJSON)])
        await state.start()
        await state.addresses.show("bk_1")

        respond(["/api/v1/me": (401, #"{"error":"unauthorized"}"#)])
        await state.refresh()
        XCTAssertEqual(state.phase, .signedOut)
        XCTAssertNil(state.addresses.state(for: "bk_1"))
    }

    func testGoingToTheBackgroundForgetsAShownAddress() async {
        store.write("tok")
        respond(["/api/v1/me": (200, meJSON), "/api/v1/bookings/bk_1/address": (200, addressJSON)])
        await state.start()
        await state.addresses.show("bk_1")
        XCTAssertEqual(
            state.addresses.state(for: "bk_1"),
            .shown(StudioAddress(address: "123 Example Lane, Springfield", addressNote: "Side door, ring the bell."))
        )

        state.wentToBackground()
        XCTAssertNil(state.addresses.state(for: "bk_1"))
        XCTAssertNotNil(state.me, "the background forgets the address, not the session")
    }

    /// Signing out must work offline: the phone forgets the session even if
    /// the server never hears about it.
    func testSignOutClearsTheSessionEvenIfTheServerFails() async {
        store.write("tok")
        respond(["/api/v1/me": (200, meJSON), "/api/v1/auth/signout": (500, "")])
        await state.start()
        await state.signOut()

        XCTAssertNil(store.read())
        XCTAssertEqual(state.phase, .signedOut)
    }
}
