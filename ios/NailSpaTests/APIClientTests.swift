import XCTest
@testable import NailSpa

/// Stubs the transport so these exercise real request construction and real
/// JSON decoding without touching the network.
final class StubURLProtocol: URLProtocol {
    nonisolated(unsafe) static var handler: ((URLRequest) -> (Int, Data))?
    nonisolated(unsafe) static var recorded: [URLRequest] = []

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        Self.recorded.append(request)
        let (status, data) = Self.handler?(request) ?? (200, Data())
        let response = HTTPURLResponse(
            url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil
        )!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: data)
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}

final class APIClientTests: XCTestCase {
    private var store: InMemoryTokenStore!
    private var client: APIClient!
    private var signOuts: SignOutRecorder!

    private let meJSON = """
    {"id":"u_kara","name":"Kara Lee","role":"CLIENT","stage":"active","canInvite":true,
     "termsVersionRequired":1,"phoneMasked":"•••• 0142","isDemo":false}
    """

    override func setUp() {
        super.setUp()
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubURLProtocol.self]
        store = InMemoryTokenStore(token: "session-abc")
        let recorder = SignOutRecorder()
        signOuts = recorder
        client = APIClient(
            baseURL: URL(string: "http://localhost:3000")!,
            session: URLSession(configuration: config),
            tokenStore: store,
            onUnauthorized: { recorder.record(onMain: Thread.isMainThread) }
        )
    }

    override func tearDown() {
        StubURLProtocol.handler = nil
        StubURLProtocol.recorded = []
        super.tearDown()
    }

    private func respond(_ status: Int, _ body: String) {
        StubURLProtocol.handler = { _ in (status, Data(body.utf8)) }
    }

    private var lastRequest: URLRequest? { StubURLProtocol.recorded.last }

    // MARK: - Decoding and request shape

    func testMeSendsTheBearerTokenAndDecodes() async throws {
        respond(200, meJSON)
        let me = try await client.me()

        XCTAssertEqual(me.id, "u_kara")
        XCTAssertEqual(me.stage, .active)
        XCTAssertEqual(lastRequest?.url?.absoluteString, "http://localhost:3000/api/v1/me")
        XCTAssertEqual(lastRequest?.httpMethod, "GET")
        XCTAssertEqual(lastRequest?.value(forHTTPHeaderField: "Authorization"), "Bearer session-abc")
        XCTAssertEqual(lastRequest?.value(forHTTPHeaderField: "Accept"), "application/json")
    }

    /// Bearer only: no cookies, so the app never picks up the web session.
    func testRequestsCarryNoCookies() async throws {
        respond(200, meJSON)
        _ = try await client.me()
        XCTAssertEqual(lastRequest?.httpShouldHandleCookies, false)
    }

    func testHealthIsUnauthenticated() async throws {
        respond(200, #"{"ok":true}"#)
        let health = try await client.health()

        XCTAssertTrue(health.ok)
        XCTAssertEqual(lastRequest?.url?.absoluteString, "http://localhost:3000/api/health")
        XCTAssertNil(lastRequest?.value(forHTTPHeaderField: "Authorization"))
    }

    func testAnAuthenticatedCallWithoutATokenNeverReachesTheNetwork() async {
        store.clear()
        do {
            _ = try await client.me()
            XCTFail("expected notSignedIn")
        } catch {
            XCTAssertEqual(error as? APIError, .notSignedIn)
        }
        XCTAssertTrue(StubURLProtocol.recorded.isEmpty)
    }

    // MARK: - Error bodies

    func testAnErrorBodyDecodesIntoAPIError() async {
        respond(403, #"{"error":"invite_not_valid","message":"That invite link isn't working."}"#)
        do {
            _ = try await client.me()
            XCTFail("expected an error")
        } catch {
            XCTAssertEqual(
                error as? APIError,
                .server(status: 403, code: "invite_not_valid", message: "That invite link isn't working.")
            )
        }
    }

    func testAnErrorBodyWithoutAMessageStillCarriesTheCode() async {
        respond(429, #"{"error":"rate_limited"}"#)
        do {
            _ = try await client.me()
            XCTFail("expected an error")
        } catch {
            XCTAssertEqual(error as? APIError, .server(status: 429, code: "rate_limited", message: nil))
        }
    }

    /// A proxy's HTML 502 has no `{error}`; the status is all there is.
    func testANonJSONErrorFallsBackToTheStatus() async {
        respond(502, "<html>Bad Gateway</html>")
        do {
            _ = try await client.me()
            XCTFail("expected an error")
        } catch {
            XCTAssertEqual(error as? APIError, .badStatus(502))
        }
    }

    // MARK: - 401

    func test401ClearsTheTokenAndSignsOut() async {
        respond(401, #"{"error":"unauthorized"}"#)
        do {
            _ = try await client.me()
            XCTFail("expected unauthorized")
        } catch {
            XCTAssertEqual(error as? APIError, .unauthorized)
        }
        XCTAssertNil(store.read())
        XCTAssertEqual(signOuts.count, 1)
    }

    /// A 401 on a call that sent no session (a sign-in attempt with a bad
    /// provider token, say) says nothing about the stored session.
    func test401OnAnUnauthenticatedCallLeavesTheSessionAlone() async {
        respond(401, #"{"error":"unauthorized"}"#)
        _ = try? await client.health()
        XCTAssertEqual(store.read(), "session-abc")
        XCTAssertEqual(signOuts.count, 0)
    }

    /// AppState is main-actor UI state; signing out from URLSession's queue
    /// would mutate it off the main thread.
    func testSignOutRunsOnTheMainActor() async {
        respond(401, #"{"error":"unauthorized"}"#)
        _ = try? await client.me()
        XCTAssertEqual(signOuts.onMain, [true])
    }

    /// A request sent with an old session can come back 401 after the user
    /// has signed in again. That 401 is about the old token: it must not clear
    /// the new one or sign the new session out.
    func testAStale401DoesNotClearANewerSession() async {
        StubURLProtocol.handler = { [store] _ in
            store!.write("session-new")
            return (401, Data(#"{"error":"unauthorized"}"#.utf8))
        }
        do {
            _ = try await client.me()
            XCTFail("expected unauthorized")
        } catch {
            XCTAssertEqual(error as? APIError, .unauthorized)
        }
        XCTAssertEqual(store.read(), "session-new")
        XCTAssertEqual(signOuts.count, 0)
    }

    // MARK: - Default session

    /// Responses carry personal data (names, appointments): nothing is written
    /// to a disk cache or served from one, and no cookie jar is kept.
    func testTheDefaultSessionKeepsNothingOnDisk() {
        let config = APIClient.defaultSession.configuration
        XCTAssertEqual(config.urlCache?.diskCapacity ?? 0, 0)
        XCTAssertEqual(config.requestCachePolicy, .reloadIgnoringLocalCacheData)
        XCTAssertFalse(config.httpShouldSetCookies)
    }
}

/// Records sign-out calls from the client's main-actor callback.
final class SignOutRecorder: @unchecked Sendable {
    private(set) var onMain: [Bool] = []
    var count: Int { onMain.count }
    func record(onMain isMain: Bool) { onMain.append(isMain) }
}
