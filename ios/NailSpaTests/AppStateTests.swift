import XCTest
@testable import NailSpa

@MainActor
final class AppStateTests: XCTestCase {
    private var store: InMemoryTokenStore!
    private var state: AppState!
    private var pushSystem: FakePushSystem!
    private var deviceTokens: InMemoryDeviceTokenStore!

    private let meJSON = """
    {"id":"persona_l1","name":"Kara Lee","role":"CLIENT","stage":"active","canInvite":true,
     "termsVersionRequired":1,"isDemo":false}
    """

    override func setUp() async throws {
        try await super.setUp()
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubURLProtocol.self]
        store = InMemoryTokenStore()
        pushSystem = FakePushSystem()
        deviceTokens = InMemoryDeviceTokenStore()
        state = AppState(
            baseURL: URL(string: "http://localhost:3000")!,
            tokenStore: store,
            session: URLSession(configuration: config),
            push: pushSystem, deviceTokens: deviceTokens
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

    // MARK: - A new session forgets the last one's address (I4 review)

    func testSigningInWithANewTokenForgetsAShownAddress() async {
        store.write("tok")
        respond(["/api/v1/me": (200, meJSON), "/api/v1/bookings/bk_1/address": (200, addressJSON)])
        await state.start()
        await state.addresses.show("bk_1")
        XCTAssertNotNil(state.addresses.state(for: "bk_1"))

        await state.signIn(token: "someone-else")
        XCTAssertNil(state.addresses.state(for: "bk_1"))
    }

    func testAdoptingASignInForgetsAShownAddress() async throws {
        store.write("tok")
        respond(["/api/v1/me": (200, meJSON), "/api/v1/bookings/bk_1/address": (200, addressJSON)])
        await state.start()
        await state.addresses.show("bk_1")

        let reply = try JSONDecoder.api.decode(SignInReply.self, from: Data(#"{"token":"other","me":\#(meJSON)}"#.utf8))
        await state.adoptSignIn(reply, appleAuthorizationCode: nil)
        XCTAssertNil(state.addresses.state(for: "bk_1"))
    }

    // MARK: - This phone's pushes (ADR 0112, #48)

    private let tokenBytes = Data(repeating: 0xab, count: 32)
    private var tokenHex: String { String(repeating: "ab", count: 32) }

    /// URLProtocol hands the body over as a stream, not `httpBody`.
    private func sentJSON(_ request: URLRequest?) -> [String: String]? {
        guard let request else { return nil }
        var data = request.httpBody ?? Data()
        if data.isEmpty, let stream = request.httpBodyStream {
            stream.open()
            defer { stream.close() }
            var buffer = [UInt8](repeating: 0, count: 1024)
            while stream.hasBytesAvailable {
                let n = stream.read(&buffer, maxLength: buffer.count)
                if n <= 0 { break }
                data.append(buffer, count: n)
            }
        }
        return try? JSONSerialization.jsonObject(with: data) as? [String: String]
    }

    private func lastDeviceCall() -> URLRequest? {
        StubURLProtocol.recorded.last { $0.url?.path == "/api/v1/devices" }
    }

    func testASignedInPhoneThatAllowsNotificationsRegistersItsToken() async {
        pushSystem.status = .authorized
        pushSystem.token = tokenBytes
        store.write("tok")
        respond(["/api/v1/me": (200, meJSON), "/api/v1/devices": (200, #"{"ok":true}"#)])
        await state.start()
        await state.push.settled()

        let device = lastDeviceCall()
        XCTAssertEqual(device?.httpMethod, "POST")
        XCTAssertEqual(device?.value(forHTTPHeaderField: "Authorization"), "Bearer tok")
        XCTAssertEqual(sentJSON(device), ["token": tokenHex, "apnsEnv": "sandbox"])
    }

    /// Admitted with the permission not yet asked: the app asks (ADR 0110 Q8).
    func testAnActiveMemberIsAskedForPermission() async {
        pushSystem.status = .notDetermined
        store.write("tok")
        respond(["/api/v1/me": (200, meJSON)])
        await state.start()
        await state.push.settled()
        XCTAssertEqual(pushSystem.asked, 1)
    }

    /// Notifications turned off: the server is told to stop.
    func testADeniedPhoneUnregistersItsToken() async {
        pushSystem.status = .denied
        pushSystem.token = tokenBytes
        store.write("tok")
        respond(["/api/v1/me": (200, meJSON), "/api/v1/devices": (200, #"{"ok":true}"#)])
        await state.start()
        await state.push.settled()

        let device = lastDeviceCall()
        XCTAssertEqual(device?.httpMethod, "DELETE")
        XCTAssertEqual(sentJSON(device), ["token": tokenHex])
    }

    /// Sign-out takes this phone off the account, so the next person on it
    /// is not sent the last one's pushes.
    func testSignOutSendsThisPhonesDeviceToken() async {
        pushSystem.status = .authorized
        pushSystem.token = tokenBytes
        store.write("tok")
        respond([
            "/api/v1/me": (200, meJSON),
            "/api/v1/devices": (200, #"{"ok":true}"#),
            "/api/v1/auth/signout": (200, #"{"ok":true}"#),
        ])
        await state.start()
        await state.push.settled()
        await state.signOut()

        let signout = StubURLProtocol.recorded.last
        XCTAssertEqual(signout?.url?.path, "/api/v1/auth/signout")
        XCTAssertEqual(sentJSON(signout), ["deviceToken": tokenHex])
    }

    /// #161: signed out before APNs answered in this launch. The token kept
    /// from an earlier launch goes with the sign-out, so the phone still
    /// leaves the account.
    func testSignOutBeforeAPNsAnswersSendsTheKeptToken() async {
        pushSystem.status = .authorized
        deviceTokens.token = tokenHex
        store.write("tok")
        respond([
            "/api/v1/me": (200, meJSON),
            "/api/v1/auth/signout": (200, #"{"ok":true}"#),
        ])
        await state.start()
        await state.push.settled()
        await state.signOut()

        let signout = StubURLProtocol.recorded.last
        XCTAssertEqual(signout?.url?.path, "/api/v1/auth/signout")
        XCTAssertEqual(sentJSON(signout), ["deviceToken": tokenHex])
        XCTAssertNil(deviceTokens.token, "confirmed: the token is on no account now")
    }

    /// Unconfirmed (offline), the server may still hold the token on this
    /// account: it is kept for the next sign-out to send.
    func testAnUnconfirmedSignOutKeepsTheToken() async {
        pushSystem.status = .authorized
        deviceTokens.token = tokenHex
        store.write("tok")
        respond(["/api/v1/me": (200, meJSON), "/api/v1/auth/signout": (503, "")])
        await state.start()
        await state.push.settled()
        await state.signOut()

        XCTAssertEqual(state.phase, .signedOut)
        XCTAssertEqual(deviceTokens.token, tokenHex)
    }

    /// The next account signed in on this phone gets the token (#48).
    func testSigningInAgainRegistersTheTokenForTheNewSession() async {
        pushSystem.status = .authorized
        pushSystem.token = tokenBytes
        store.write("tok")
        respond([
            "/api/v1/me": (200, meJSON),
            "/api/v1/devices": (200, #"{"ok":true}"#),
            "/api/v1/auth/signout": (200, #"{"ok":true}"#),
        ])
        await state.start()
        await state.push.settled()
        await state.signOut()
        await state.signIn(token: "next")
        await state.push.settled()

        let registrations = StubURLProtocol.recorded.filter { $0.url?.path == "/api/v1/devices" }
        XCTAssertEqual(registrations.count, 2)
        XCTAssertEqual(registrations.last?.value(forHTTPHeaderField: "Authorization"), "Bearer next")
    }
}
