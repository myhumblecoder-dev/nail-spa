import XCTest
@testable import NailSpa

/// What a send's refusal leaves on screen (ux-design §5, ADR 0093). "Not
/// sent · Tap to retry" only for a failure a retry could fix; a refusal of
/// the message itself drops the bubble and says why.
@MainActor
final class ThreadStoreTests: XCTestCase {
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

    /// The server's rule and the app's can't agree forever (a newer server,
    /// a counting edge): a retry of the same body would fail the same way.
    /// A system line is the studio's record of a notification (ADR 0110,
    /// ux-design §6.1): a centred notice in both roles' threads, never a
    /// bubble from Yoyo, though the server marks it `fromOwner`.
    func testASystemLineIsANoticeInEitherThread() {
        let line = Message(id: "m1", body: "Welcome! You can book your first visit now.", fromOwner: true,
                           createdAt: "2026-12-01T12:00:00.000Z", system: true)
        let fromYoyo = Message(id: "m2", body: "See you!", fromOwner: true, createdAt: "2026-12-01T13:00:00.000Z")
        let fromKara = Message(id: "m3", body: "Hi!", fromOwner: false, createdAt: "2026-12-01T14:00:00.000Z")

        let client = ThreadStore(ref: .mine, api: api)
        XCTAssertEqual(client.row(line), .notice)
        XCTAssertEqual(client.row(fromYoyo), .theirs)
        XCTAssertEqual(client.row(fromKara), .mine)

        let owner = ThreadStore(ref: .client(id: "persona_l1"), api: api)
        XCTAssertEqual(owner.row(line), .notice)
        XCTAssertEqual(owner.row(fromYoyo), .mine)
        XCTAssertEqual(owner.row(fromKara), .theirs)
    }

    func testAnInvalidBodyIsDroppedWithTheServersMessage() async {
        let store = ThreadStore(ref: .mine, api: api)
        respond(400, #"{"error":"invalid_body","message":"Write a message of up to 2000 characters."}"#)

        await store.send("hello")

        XCTAssertTrue(store.state.outgoing.isEmpty, "no retry that can never succeed")
        XCTAssertEqual(store.notice, "Write a message of up to 2000 characters.")
        XCTAssertTrue(store.canReply)
    }

    func testAClientInactiveReplyMakesTheThreadReadOnly() async {
        let store = ThreadStore(ref: .client(id: "persona_removed"), api: api)
        respond(409, #"{"error":"client_inactive","message":"This client is no longer active, so you can't reply here."}"#)

        await store.send("hello")

        XCTAssertTrue(store.state.outgoing.isEmpty)
        XCTAssertFalse(store.canReply)
        XCTAssertEqual(store.notice, "This client is no longer active, so you can't reply here.")
    }

    /// A dropped connection or a 500 may well work next time.
    func testAServerErrorKeepsTheBubbleForARetry() async {
        let store = ThreadStore(ref: .mine, api: api)
        respond(500, "<html>oops</html>")

        await store.send("hello")

        XCTAssertEqual(store.state.outgoing.map(\.failed), [true])
        XCTAssertNil(store.notice)

        respond(201, #"{"message":{"id":"m1","body":"hello","fromOwner":false,"createdAt":"2026-12-01T15:00:00.000Z"}}"#)
        await store.retry(store.state.outgoing[0].id)
        XCTAssertTrue(store.state.outgoing.isEmpty)
        XCTAssertEqual(store.state.messages.map(\.id), ["m1"])
    }

    /// A notice from a refused send goes once the next one is delivered.
    func testTheNoticeClearsOnTheNextSend() async {
        let store = ThreadStore(ref: .mine, api: api)
        respond(400, #"{"error":"invalid_body","message":"Write a message of up to 2000 characters."}"#)
        await store.send("x")
        respond(201, #"{"message":{"id":"m2","body":"ok","fromOwner":false,"createdAt":"2026-12-01T15:00:00.000Z"}}"#)
        await store.send("ok")
        XCTAssertNil(store.notice)
    }
}
