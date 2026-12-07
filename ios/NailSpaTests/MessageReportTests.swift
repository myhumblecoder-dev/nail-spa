import XCTest
@testable import NailSpa

/// Reporting a message (ADR 0113, architecture §8.6): who sees Report on
/// which message, what goes to `POST /api/v1/reports`, and what the thread
/// says afterwards in the app's own words (ADR 0107).
@MainActor
final class MessageReportTests: XCTestCase {
    private var api: APIClient!

    override func setUp() {
        super.setUp()
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubURLProtocol.self]
        api = APIClient(
            baseURL: URL(string: "http://localhost:3000")!,
            session: URLSession(configuration: config),
            tokenStore: InMemoryTokenStore(token: "t")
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

    private func sentJSON(_ request: URLRequest?) -> [String: Any]? {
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

    private let systemLine = Message(id: "m1", body: "Welcome! You can book your first visit now.", fromOwner: true,
                                     createdAt: "2026-12-01T12:00:00.000Z", system: true)
    private let fromYoyo = Message(id: "m2", body: "See you!", fromOwner: true, createdAt: "2026-12-01T13:00:00.000Z")
    private let fromKara = Message(id: "m3", body: "Hi!", fromOwner: false, createdAt: "2026-12-01T14:00:00.000Z")

    // MARK: - Who may report what

    /// The server's `canReport` (src/lib/reports.ts): a client reports
    /// Yoyo's messages, Yoyo reports a client's, nobody their own or a
    /// system line. Offering Report on any other message would only ever
    /// earn a 404.
    func testAClientCanReportOnlyYoyosOwnWords() {
        XCTAssertTrue(MessageReport.canReport(fromYoyo, in: .mine))
        XCTAssertFalse(MessageReport.canReport(fromKara, in: .mine), "her own message")
        XCTAssertFalse(MessageReport.canReport(systemLine, in: .mine), "a system line, though marked fromOwner")
    }

    func testYoyoCanReportOnlyTheClientsWords() {
        let thread = ThreadRef.client(id: "persona_l1")
        XCTAssertTrue(MessageReport.canReport(fromKara, in: thread))
        XCTAssertFalse(MessageReport.canReport(fromYoyo, in: thread), "her own message")
        XCTAssertFalse(MessageReport.canReport(systemLine, in: thread), "a system line")
    }

    // MARK: - The request

    func testAReportWithAReasonPostsTheIdAndTheReason() async throws {
        respond(200, #"{"ok":true}"#)
        try await api.report("msg_kara_2", reason: .harassment)

        XCTAssertEqual(lastRequest?.url?.absoluteString, "http://localhost:3000/api/v1/reports")
        XCTAssertEqual(lastRequest?.httpMethod, "POST")
        XCTAssertEqual(lastRequest?.value(forHTTPHeaderField: "Authorization"), "Bearer t")
        let body = try XCTUnwrap(sentJSON(lastRequest))
        XCTAssertEqual(body["messageId"] as? String, "msg_kara_2")
        XCTAssertEqual(body["reason"] as? String, "harassment")
    }

    /// One tap with no reason sends no `reason` key at all: the server's
    /// schema takes it absent, not null.
    func testAReportWithoutAReasonLeavesTheKeyOut() async throws {
        respond(200, #"{"ok":true}"#)
        try await api.report("msg_kara_2", reason: nil)

        let body = try XCTUnwrap(sentJSON(lastRequest))
        XCTAssertEqual(body["messageId"] as? String, "msg_kara_2")
        XCTAssertFalse(body.keys.contains("reason"), "sent \(body)")
    }

    /// The server's fixed list, value for value.
    func testTheReasonsAreTheServersList() {
        XCTAssertEqual(ReportReason.allCases.map(\.rawValue), ["offensive", "harassment", "spam", "other"])
        XCTAssertEqual(ReportReason.allCases.map(\.label), ["Offensive", "Harassment", "Spam", "Something else"])
    }

    // MARK: - What the thread says afterwards

    func testASentReportThanksThePerson() async {
        let store = ThreadStore(ref: .mine, api: api)
        respond(200, #"{"ok":true}"#)

        await store.report(fromYoyo, reason: nil)

        XCTAssertEqual(store.reportResult, .reported)
        XCTAssertEqual(store.reportResult?.text, "Reported. Thanks for telling us.")
    }

    /// A repeat is a 200 too (ADR 0113), so it reads the same.
    func testARepeatReportReadsTheSame() async {
        let store = ThreadStore(ref: .client(id: "persona_l1"), api: api)
        respond(200, #"{"ok":true}"#)
        await store.report(fromKara, reason: .spam)
        await store.report(fromKara, reason: .spam)
        XCTAssertEqual(store.reportResult, .reported)
    }

    /// Every refusal of the message itself is one 404 (ADR 0037); a retry
    /// won't change it, so the line doesn't ask for one.
    func testANotFoundSaysItCouldntBeReported() async {
        let store = ThreadStore(ref: .mine, api: api)
        respond(404, #"{"error":"not_found"}"#)
        await store.report(fromYoyo, reason: nil)
        XCTAssertEqual(store.reportResult, .failed("We couldn't report that message."))
    }

    /// The server's `message` is never shown (ADR 0107): the app's words for
    /// a code it knows.
    func testTheServersWordsAreNeverShown() async {
        let store = ThreadStore(ref: .mine, api: api)

        respond(429, #"{"error":"too_many_reports","message":"SERVER TEXT"}"#)
        await store.report(fromYoyo, reason: nil)
        XCTAssertEqual(store.reportResult, .failed("That's a lot of reports for one day. Try again tomorrow."))

        respond(400, #"{"error":"invalid_report","message":"SERVER TEXT"}"#)
        await store.report(fromYoyo, reason: nil)
        XCTAssertEqual(store.reportResult, .failed("We couldn't report that message."))
    }

    func testAnythingElseIsTheGenericLine() async {
        let store = ThreadStore(ref: .mine, api: api)
        respond(500, "")
        await store.report(fromYoyo, reason: nil)
        XCTAssertEqual(store.reportResult, .failed(ErrorCopy.generic))

        respond(403, #"{"error":"forbidden","message":"SERVER TEXT"}"#)
        await store.report(fromYoyo, reason: nil)
        XCTAssertEqual(store.reportResult, .failed(ErrorCopy.generic))
    }

    /// The app never asks the server about a message it wouldn't offer
    /// Report on, so a stray call can't reach the route.
    func testAMessageThatCantBeReportedIsNeverSent() async {
        let store = ThreadStore(ref: .mine, api: api)
        respond(200, #"{"ok":true}"#)
        await store.report(fromKara, reason: nil)
        await store.report(systemLine, reason: nil)
        XCTAssertTrue(StubURLProtocol.recorded.isEmpty, "sent \(StubURLProtocol.recorded.map { $0.url?.path ?? "" })")
        XCTAssertNil(store.reportResult)
    }
}
