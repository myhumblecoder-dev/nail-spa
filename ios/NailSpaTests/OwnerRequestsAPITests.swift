import XCTest
@testable import NailSpa

/// The owner request endpoints S7.7 calls (architecture §4, ADR 0097): paths,
/// bodies, and what each refusal means on screen.
final class OwnerRequestsAPITests: XCTestCase {
    private var client: APIClient!

    private let cardJSON = """
    {"id":"req_jamie","name":"Jamie Ortiz","phoneMasked":"(•••) •••-0123","createdAt":"2026-11-30T18:00:00.000Z",
     "deadlineAt":"2026-12-02T18:00:00.000Z","decidedAt":null,"status":"WITH_OWNER",
     "confirmedCount":1,"namedCount":2,"warningsCount":1}
    """

    override func setUp() {
        super.setUp()
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubURLProtocol.self]
        client = APIClient(
            baseURL: URL(string: "http://localhost:3000")!,
            session: URLSession(configuration: config),
            tokenStore: InMemoryTokenStore(token: "owner-token")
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

    private func bodyJSON(_ request: URLRequest?) -> [String: String]? {
        guard let data = request?.httpBody ?? request?.httpBodyStream.map(Self.read) else { return nil }
        return try? JSONSerialization.jsonObject(with: data) as? [String: String]
    }

    private static func read(_ stream: InputStream) -> Data {
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 1024)
        while stream.hasBytesAvailable {
            let n = stream.read(&buffer, maxLength: buffer.count)
            if n <= 0 { break }
            data.append(buffer, count: n)
        }
        return data
    }

    // MARK: - Calls

    func testEachListAsksForItsStatus() async throws {
        for (filter, wire) in [(RequestFilter.ready, "with_owner"), (.confirming, "confirming"), (.decided, "decided")] {
            respond(200, #"{"requests":[\#(cardJSON)]}"#)
            let list = try await client.ownerRequests(filter)
            XCTAssertEqual(lastRequest?.url?.absoluteString, "http://localhost:3000/api/v1/owner/requests?status=\(wire)")
            XCTAssertEqual(lastRequest?.httpMethod, "GET")
            XCTAssertEqual(list.map(\.id), ["req_jamie"])
        }
    }

    func testOneCardEncodesItsId() async throws {
        respond(200, #"{"request":\#(cardJSON)}"#)
        let card = try await client.ownerRequest("req jamie/1")
        XCTAssertEqual(lastRequest?.url?.absoluteString, "http://localhost:3000/api/v1/owner/requests/req%20jamie%2F1")
        XCTAssertEqual(card.name, "Jamie Ortiz")
    }

    func testADecisionPostsExactlyTheDecision() async throws {
        respond(200, #"{"request":\#(cardJSON.replacingOccurrences(of: "\"WITH_OWNER\"", with: "\"APPROVED\""))}"#)
        let approved = try await client.decideRequest("req_jamie", .approve)
        XCTAssertEqual(lastRequest?.url?.absoluteString, "http://localhost:3000/api/v1/owner/requests/req_jamie/decision")
        XCTAssertEqual(lastRequest?.httpMethod, "POST")
        // Strict on the server: no other keys, no `block` (ux §4.6).
        XCTAssertEqual(bodyJSON(lastRequest), ["decision": "approve"])
        XCTAssertEqual(approved.status, .approved)

        respond(200, #"{"request":\#(cardJSON.replacingOccurrences(of: "\"WITH_OWNER\"", with: "\"DECLINED\""))}"#)
        _ = try await client.decideRequest("req_jamie", .decline)
        XCTAssertEqual(bodyJSON(lastRequest), ["decision": "decline"])
    }

    // MARK: - Refusals (ADR 0097)

    private func failure(_ status: Int, _ body: String) async -> DecisionFailure? {
        respond(status, body)
        do {
            _ = try await client.decideRequest("req_jamie", .approve)
            XCTFail("expected a refusal")
            return nil
        } catch {
            return DecisionFailure(error)
        }
    }

    /// Decided elsewhere (another device, a double tap): back to Requests
    /// with the one-line banner (ux §4.10).
    func testAlreadyDecidedGoesBackToTheList() async {
        let result = await failure(409, #"{"error":"already_decided","message":"That request has already been decided."}"#)
        XCTAssertEqual(result, .gone)
    }

    /// Not there any more: most often the requester withdrew it (ADR 0119).
    /// Back to Requests with a line that doesn't claim it was decided.
    func testNotFoundGoesBackToTheListAsMissing() async {
        let result = await failure(404, #"{"error":"not_found","message":"We couldn't find that request."}"#)
        XCTAssertEqual(result, .missing)
    }

    /// The server no longer sends `not_ready` (ADR 0119). Should an older
    /// one, the card stays with the server's own words.
    func testNotReadyIsNoLongerSpecial() async {
        let result = await failure(409, #"{"error":"not_ready","message":"server words"}"#)
        XCTAssertEqual(result, .stays("server words"))
    }

    /// The requester joined another way; nobody decided the request. Neutral
    /// copy, never "already decided" (ADR 0097).
    func testRequesterUnavailableIsNeutral() async {
        let result = await failure(409, #"{"error":"requester_unavailable","message":"server words"}"#)
        XCTAssertEqual(result, .stays("This person can't join through this request any more."))
    }

    func testAnythingElseShowsTheServersMessageOrTheGenericLine() async {
        let result = await failure(400, #"{"error":"invalid_body","message":"Choose approve or decline."}"#)
        XCTAssertEqual(result, .stays("Choose approve or decline."))
        XCTAssertEqual(DecisionFailure(URLError(.timedOut)), .stays("Something went wrong on our side. Please try again."))
    }
}
