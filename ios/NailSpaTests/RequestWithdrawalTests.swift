import XCTest
@testable import NailSpa

/// Taking a pending request back to send a corrected one (ADR 0119,
/// ux-design §4.2 step 5): when the app offers it, the call it makes, the
/// words it shows, and what follows. Nothing here can tell a filtered
/// request from a real one: the offer is `/me`'s, and every answer is about
/// the caller's own row.
@MainActor
final class RequestWithdrawalTests: XCTestCase {
    private var client: APIClient!

    override func setUp() {
        super.setUp()
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubURLProtocol.self]
        client = APIClient(
            baseURL: URL(string: "http://localhost:3000")!,
            session: URLSession(configuration: config),
            tokenStore: InMemoryTokenStore(token: "session-abc")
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

    private func me(_ json: String) throws -> Me {
        try JSONDecoder.api.decode(Me.self, from: Data(json.utf8))
    }

    private func pending(canWithdraw: String?) -> String {
        let field = canWithdraw.map { #","canWithdrawRequest":\#($0)"# } ?? ""
        return """
        {"id":"u_priya","name":"Priya Shah","role":"CLIENT","stage":"request_pending","canInvite":false,
         "termsVersionRequired":1,"isDemo":false\(field)}
        """
    }

    // MARK: - The offer is the server's

    func testTheOfferFollowsMe() throws {
        XCTAssertTrue(RequestWithdrawal.isOffered(to: try me(pending(canWithdraw: "true"))))
        XCTAssertFalse(RequestWithdrawal.isOffered(to: try me(pending(canWithdraw: "false"))))
    }

    /// The server in production before ADR 0119 sends no flag: no button,
    /// since a DELETE there would only 404.
    func testNoFlagMeansNoOffer() throws {
        let old = try me(pending(canWithdraw: nil))
        XCTAssertNil(old.canWithdrawRequest)
        XCTAssertFalse(RequestWithdrawal.isOffered(to: old))
    }

    /// Only "Request sent" offers it, whatever a stale flag says.
    func testOnlyAPendingRequestIsOffered() throws {
        let json = pending(canWithdraw: "true").replacingOccurrences(of: "request_pending", with: "needs_door")
        XCTAssertFalse(RequestWithdrawal.isOffered(to: try me(json)))
        XCTAssertFalse(RequestWithdrawal.isOffered(to: nil))
    }

    // MARK: - The call

    func testWithdrawingDeletesTheRequestWithNoBody() async throws {
        respond(200, #"{"stage":"needs_door"}"#)
        let stage = try await client.withdrawJoinRequest()
        let request = try XCTUnwrap(StubURLProtocol.recorded.last)
        XCTAssertEqual(request.url?.absoluteString, "http://localhost:3000/api/v1/join-request")
        XCTAssertEqual(request.httpMethod, "DELETE")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer session-abc")
        XCTAssertNil(request.httpBody)
        XCTAssertNil(request.httpBodyStream)
        XCTAssertEqual(stage, .needsDoor)
    }

    // MARK: - What a refusal says (ADR 0107: only allowlisted server words)

    func testTheLimitShowsTheServersWords() {
        let error = APIError.server(
            status: 409, code: "request_limit",
            message: "You've sent as many requests as you can. This one stays with the studio."
        )
        XCTAssertEqual(
            RequestWithdrawal.message(for: error),
            "You've sent as many requests as you can. This one stays with the studio."
        )
    }

    func testNotPendingShowsTheServersWords() {
        let error = APIError.server(status: 409, code: "not_pending", message: "There's no request to take back.")
        XCTAssertEqual(RequestWithdrawal.message(for: error), "There's no request to take back.")
    }

    /// An allowlisted code with no message still says something true.
    func testAnAllowedCodeWithNoMessageHasTheAppsOwnWords() {
        XCTAssertEqual(
            RequestWithdrawal.message(for: APIError.server(status: 409, code: "request_limit", message: nil)),
            RequestWithdrawal.limitFallback
        )
        XCTAssertEqual(
            RequestWithdrawal.message(for: APIError.server(status: 409, code: "not_pending", message: "")),
            RequestWithdrawal.notPendingFallback
        )
    }

    func testAnyOtherRefusalIsTheGenericLine() {
        XCTAssertEqual(
            RequestWithdrawal.message(for: APIError.server(status: 400, code: "something_new", message: "Visit evil.example")),
            ErrorCopy.generic
        )
        XCTAssertEqual(RequestWithdrawal.message(for: URLError(.notConnectedToInternet)), ErrorCopy.generic)
    }

    // MARK: - What follows

    /// Withdrawn: `/me` is reloaded, which says needs_door, so RootView
    /// shows the join form again.
    func testAWithdrawalReloadsMe() async {
        var reloads = 0
        let model = RequestWithdrawal(withdraw: { .needsDoor }, reload: { reloads += 1 })
        await model.withdraw()
        XCTAssertEqual(reloads, 1)
        XCTAssertEqual(model.state, .idle)
    }

    /// A refusal is shown first; `/me` is reloaded once it is read, so a
    /// capped person loses the button and a decided one sees their outcome.
    func testARefusalIsShownThenMeIsReloaded() async {
        var reloads = 0
        let model = RequestWithdrawal(
            withdraw: { throw APIError.server(status: 409, code: "request_limit", message: "Server words.") },
            reload: { reloads += 1 }
        )
        await model.withdraw()
        XCTAssertEqual(model.state, .refused("Server words."))
        XCTAssertEqual(reloads, 0)

        await model.dismiss()
        XCTAssertEqual(model.state, .idle)
        XCTAssertEqual(reloads, 1)
    }

    /// A second tap while the first is out sends nothing.
    func testADoubleTapSendsOnce() async {
        var calls = 0
        var model: RequestWithdrawal!
        model = RequestWithdrawal(
            withdraw: {
                calls += 1
                XCTAssertEqual(model.state, .withdrawing)
                await model.withdraw()
                return .needsDoor
            },
            reload: {}
        )
        await model.withdraw()
        XCTAssertEqual(calls, 1)
    }
}
