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
    private var signedOut = 0

    private let meJSON = """
    {"id":"u_kara","name":"Kara Lee","role":"CLIENT","stage":"active","canInvite":true,
     "termsVersionRequired":1,"phoneMasked":"•••• 0142","isDemo":false}
    """

    override func setUp() {
        super.setUp()
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubURLProtocol.self]
        store = InMemoryTokenStore(token: "session-abc")
        signedOut = 0
        client = APIClient(
            baseURL: URL(string: "http://localhost:3000")!,
            session: URLSession(configuration: config),
            tokenStore: store,
            onUnauthorized: { [unowned self] in self.signedOut += 1 }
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
        XCTAssertEqual(signedOut, 1)
    }

    /// A 401 on a call that sent no session (a sign-in attempt with a bad
    /// provider token, say) says nothing about the stored session.
    func test401OnAnUnauthenticatedCallLeavesTheSessionAlone() async {
        respond(401, #"{"error":"unauthorized"}"#)
        _ = try? await client.health()
        XCTAssertEqual(store.read(), "session-abc")
        XCTAssertEqual(signedOut, 0)
    }
}
