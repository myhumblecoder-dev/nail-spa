import XCTest
@testable import NailSpa

/// The endpoints S7.6 calls (architecture §4): `POST /join-request` and the
/// member's confirmations. Paths, bodies, and lenient decoding: the server
/// ships at once and this build lives for weeks.
final class JoinAPITests: XCTestCase {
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

    private var lastRequest: URLRequest? { StubURLProtocol.recorded.last }

    private func bodyJSON(_ request: URLRequest?) -> [String: Any]? {
        guard let data = request?.httpBody ?? request?.httpBodyStream.map(Self.read) else { return nil }
        return try? JSONSerialization.jsonObject(with: data) as? [String: Any]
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

    // MARK: - Request to join

    func testAJoinRequestPostsTheForm() async throws {
        respond(202, #"{"stage":"request_pending"}"#)
        let stage = try await client.submitJoinRequest(
            JoinRequestBody(phrase: "babycakes", name: "Nina Park", knownMembers: ["Kara Lee", "Mia Chen"])
        )
        XCTAssertEqual(lastRequest?.url?.absoluteString, "http://localhost:3000/api/v1/join-request")
        XCTAssertEqual(lastRequest?.httpMethod, "POST")
        XCTAssertEqual(lastRequest?.value(forHTTPHeaderField: "Authorization"), "Bearer session-abc")
        let body = try XCTUnwrap(bodyJSON(lastRequest))
        XCTAssertEqual(body["phrase"] as? String, "babycakes")
        XCTAssertEqual(body["name"] as? String, "Nina Park")
        XCTAssertEqual(body["knownMembers"] as? [String], ["Kara Lee", "Mia Chen"])
        XCTAssertEqual(stage, .requestPending)
    }

    /// The app reloads `/me` after a 202 whatever it says, so a reply with no
    /// stage (or one this build does not know) is still a success.
    func testAnyAcceptedReplyIsASuccess() async throws {
        respond(202, #"{}"#)
        let stage = try await client.submitJoinRequest(JoinRequestBody(phrase: "p", name: "Nina", knownMembers: ["a", "b"]))
        XCTAssertEqual(stage, .unknown)
    }

    /// Only a malformed body is ever refused, and the form checks for that
    /// first; neither error depends on the studio's data (ADR 0037).
    func testARefusedRequestSaysWhatToFix() {
        XCTAssertEqual(JoinForm.sendError(APIError.server(status: 400, code: "same_names", message: nil)), "Name two different people.")
        XCTAssertEqual(JoinForm.sendError(APIError.server(status: 400, code: "missing_fields", message: nil)), "Check your answers and try again.")
        XCTAssertEqual(JoinForm.sendError(URLError(.notConnectedToInternet)), "Couldn't send your request. Check your connection and try again.")
        XCTAssertEqual(JoinForm.sendError(APIError.badStatus(502)), "Couldn't send your request. Check your connection and try again.")
    }

    /// `409 needs_name` is about the caller's own row, not the request
    /// (ADR 0110): the app takes them to the name field rather than showing
    /// a line on the form. Nothing else does that.
    func testOnlyNeedsNameAsksForAName() {
        XCTAssertTrue(JoinForm.needsName(APIError.server(status: 409, code: "needs_name", message: nil)))
        XCTAssertFalse(JoinForm.needsName(APIError.server(status: 400, code: "missing_fields", message: nil)))
        XCTAssertFalse(JoinForm.needsName(APIError.server(status: 409, code: "terms_changed", message: nil)))
        XCTAssertFalse(JoinForm.needsName(URLError(.notConnectedToInternet)))
    }

    // MARK: - Confirmations

    func testTheAsksListDecodesAndSkipsRowsItCannotRead() async throws {
        respond(200, """
        {"confirmations":[
          {"id":"conf_priya_kara","requesterName":"Priya Shah","askedAt":"2026-12-02T17:00:00.000Z","new":1},
          {"requesterName":"No id"},
          {"id":"conf_x","askedAt":"2026-12-02T17:00:00.000Z"},
          {"id":"conf_y","requesterName":"Sam Ortiz"}
        ]}
        """)
        let asks = try await client.confirmations()
        XCTAssertEqual(lastRequest?.url?.absoluteString, "http://localhost:3000/api/v1/confirmations")
        XCTAssertEqual(lastRequest?.httpMethod, "GET")
        XCTAssertEqual(asks.map(\.id), ["conf_priya_kara", "conf_y"])
        XCTAssertEqual(asks.first?.requesterName, "Priya Shah")
        XCTAssertEqual(asks.last?.askedAt, "")
    }

    func testAMissingListIsEmpty() async throws {
        respond(200, #"{}"#)
        let asks = try await client.confirmations()
        XCTAssertEqual(asks, [])
    }

    func testOneConfirmationEncodesItsId() async throws {
        respond(200, #"{"id":"conf 1/2","requesterName":"Priya Shah","state":"open"}"#)
        let confirmation = try await client.confirmation("conf 1/2")
        XCTAssertEqual(lastRequest?.url?.absoluteString, "http://localhost:3000/api/v1/confirmations/conf%201%2F2")
        XCTAssertEqual(confirmation, Confirmation(id: "conf 1/2", requesterName: "Priya Shah", state: .open))
    }

    func testStatesDecodeAndANewOneIsUnknown() throws {
        for (wire, state) in [("open", ConfirmationState.open), ("answered", .answered), ("closed", .closed), ("withdrawn", .unknown)] {
            let json = #"{"id":"c","requesterName":"P","state":"\#(wire)"}"#
            XCTAssertEqual(try JSONDecoder.api.decode(Confirmation.self, from: Data(json.utf8)).state, state, wire)
        }
        let noState = try JSONDecoder.api.decode(Confirmation.self, from: Data(#"{"id":"c","requesterName":"P"}"#.utf8))
        XCTAssertEqual(noState.state, .unknown)
    }

    /// The member's own note never comes back (ADR 0094); a server that sent
    /// one anyway would find nowhere in this model to put it.
    func testTheConfirmationModelHasNoNote() {
        let labels = Mirror(reflecting: Confirmation(id: "c", requesterName: "P", state: .open)).children.compactMap(\.label)
        XCTAssertEqual(Set(labels), ["id", "requesterName", "state"])
    }

    func testAnAnswerPostsTheChoiceAndNote() async throws {
        respond(200, #"{"id":"conf_priya_kara","requesterName":"Priya Shah","state":"answered"}"#)
        let reply = try await client.answer("conf_priya_kara", ConfirmationAnswer(answer: .yes, note: "Known her for years"))
        XCTAssertEqual(lastRequest?.url?.absoluteString, "http://localhost:3000/api/v1/confirmations/conf_priya_kara")
        XCTAssertEqual(lastRequest?.httpMethod, "POST")
        XCTAssertEqual(bodyJSON(lastRequest) as? [String: String], ["answer": "YES", "note": "Known her for years"])
        XCTAssertEqual(reply.state, .answered)
    }

    func testASecondAnswerIsRefusedWithItsCode() async {
        respond(409, #"{"error":"already_answered"}"#)
        do {
            _ = try await client.answer("conf_priya_kara", ConfirmationAnswer(answer: .no, note: nil))
            XCTFail("expected a refusal")
        } catch {
            XCTAssertEqual(VouchPhase.refused(error), .alreadyAnswered)
        }
    }
}
