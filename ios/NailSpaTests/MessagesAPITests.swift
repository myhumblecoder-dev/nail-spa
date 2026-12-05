import XCTest
@testable import NailSpa

/// The messages endpoints (architecture §4, ADR 0093): request shape and
/// the JSON `messageDto`, `ownerMessageDto` and `ownerThreadDto` produce.
/// Decoding is lenient: a field the server adds is ignored, and one row the
/// app can't read is skipped rather than failing the whole thread.
final class MessagesAPITests: XCTestCase {
    private var client: APIClient!

    override func setUp() {
        super.setUp()
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubURLProtocol.self]
        client = APIClient(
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

    private func sentBody(_ request: URLRequest?) -> [String: String]? {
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

    // MARK: - Client

    func testMyThreadDecodesAPage() async throws {
        respond(200, """
        {"messages":[{"id":"msg_kara_1","body":"Hi Yoyo!","fromOwner":false,"createdAt":"2026-12-01T12:00:00.000Z"},
                     {"id":"msg_kara_2","body":"Of course","fromOwner":true,"createdAt":"2026-12-01T13:00:00.000Z"}],
         "hasMore":false}
        """)
        let page = try await client.myThread()

        XCTAssertEqual(lastRequest?.url?.absoluteString, "http://localhost:3000/api/v1/messages")
        XCTAssertEqual(lastRequest?.httpMethod, "GET")
        XCTAssertEqual(page.messages.map(\.id), ["msg_kara_1", "msg_kara_2"])
        XCTAssertEqual(page.messages[1].fromOwner, true)
        XCTAssertNil(page.messages[0].readAt, "clients get no read receipts")
        XCTAssertFalse(page.hasMore)
    }

    /// The in-app record (ADR 0110 Q7): a system line says so. A build that
    /// predates the field, or a server that leaves it out, reads it as a
    /// person's message.
    func testSystemLinesDecodeAndAMissingFlagIsAPersonsMessage() async throws {
        respond(200, """
        {"messages":[{"id":"m1","body":"Welcome! You can book your first visit now.","fromOwner":true,"system":true,"createdAt":"2026-12-01T12:00:00.000Z"},
                     {"id":"m2","body":"Hi Yoyo!","fromOwner":false,"system":false,"createdAt":"2026-12-01T13:00:00.000Z"},
                     {"id":"m3","body":"See you!","fromOwner":true,"createdAt":"2026-12-01T14:00:00.000Z"}],
         "hasMore":false}
        """)
        let page = try await client.myThread()
        XCTAssertEqual(page.messages.map(\.system), [true, false, false])
    }

    func testOlderPagesAskBeforeTheOldestId() async throws {
        respond(200, #"{"messages":[],"hasMore":false}"#)
        _ = try await client.myThread(before: "msg_kara_1")
        XCTAssertEqual(lastRequest?.url?.absoluteString, "http://localhost:3000/api/v1/messages?before=msg_kara_1")
    }

    func testSendPostsTheBodyAndReturnsTheMessage() async throws {
        respond(201, #"{"message":{"id":"m9","body":"Can I do almond shape?","fromOwner":false,"createdAt":"2026-12-01T15:00:00.000Z"}}"#)
        let message = try await client.sendMessage("Can I do almond shape?")

        XCTAssertEqual(lastRequest?.httpMethod, "POST")
        XCTAssertEqual(lastRequest?.url?.absoluteString, "http://localhost:3000/api/v1/messages")
        XCTAssertEqual(sentBody(lastRequest), ["body": "Can I do almond shape?"])
        XCTAssertEqual(message.id, "m9")
    }

    /// A newer server may add fields, and a row the app can't read must not
    /// cost the rest of the thread.
    func testDecodingIsLenient() async throws {
        respond(200, """
        {"messages":[{"id":"a","body":"kept","fromOwner":false,"createdAt":"2026-12-01T12:00:00.000Z","reactions":["💅"]},
                     {"id":"b","fromOwner":true},
                     {"id":"c","body":"also kept","fromOwner":true,"createdAt":"2026-12-01T13:00:00.000Z"}],
         "cursor":"x"}
        """)
        let page = try await client.myThread()
        XCTAssertEqual(page.messages.map(\.id), ["a", "c"])
        XCTAssertFalse(page.hasMore, "missing hasMore means nothing more to ask for")
    }

    // MARK: - Owner

    func testTheInboxDecodes() async throws {
        respond(200, """
        {"threads":[{"clientId":"persona_l1","clientName":"Kara Lee","lastMessage":"Can I do almond shape?",
                     "lastFromOwner":false,"lastAt":"2026-12-01T15:00:00.000Z","unread":2,"canReply":true},
                    {"clientId":"persona_removed","clientName":"Rae","lastMessage":"Bye",
                     "lastFromOwner":true,"lastAt":"2026-11-01T15:00:00.000Z","unread":0,"canReply":false,"pinned":true},
                    {"clientName":"No id, no thread to open"}]}
        """)
        let threads = try await client.ownerThreads()

        XCTAssertEqual(lastRequest?.url?.absoluteString, "http://localhost:3000/api/v1/owner/threads")
        XCTAssertEqual(threads.map(\.clientId), ["persona_l1", "persona_removed"])
        XCTAssertEqual(threads[0].unread, 2)
        XCTAssertEqual(threads[0].clientName, "Kara Lee")
        XCTAssertFalse(threads[1].canReply)
        XCTAssertTrue(threads[1].lastFromOwner)
    }

    func testAnOwnerThreadDecodesTheClientAndReadReceipts() async throws {
        respond(200, """
        {"client":{"id":"persona_l1","name":"Kara Lee","canReply":true},
         "messages":[{"id":"m1","body":"See you at 10","fromOwner":true,"createdAt":"2026-12-01T15:00:00.000Z","readAt":"2026-12-01T16:00:00.000Z"}],
         "hasMore":true}
        """)
        let thread = try await client.ownerThread("persona_l1", before: "m9")

        XCTAssertEqual(lastRequest?.url?.absoluteString, "http://localhost:3000/api/v1/owner/threads/persona_l1?before=m9")
        XCTAssertEqual(thread.client, ThreadClient(id: "persona_l1", name: "Kara Lee", canReply: true))
        XCTAssertEqual(thread.page.messages.first?.readAt, "2026-12-01T16:00:00.000Z")
        XCTAssertTrue(thread.page.hasMore)
    }

    /// Routed ids are checked by the Router, and still encoded (ADR 0082).
    func testTheClientIdIsEncodedInThePath() async throws {
        respond(200, #"{"client":{"id":"a b","name":"X","canReply":true},"messages":[],"hasMore":false}"#)
        _ = try await client.ownerThread("a b/c")
        XCTAssertEqual(lastRequest?.url?.absoluteString, "http://localhost:3000/api/v1/owner/threads/a%20b%2Fc")
    }

    func testAReplyPostsToTheThread() async throws {
        respond(201, #"{"message":{"id":"r1","body":"Of course!","fromOwner":true,"createdAt":"2026-12-01T15:00:00.000Z","readAt":null}}"#)
        let message = try await client.reply(to: "persona_l1", "Of course!")

        XCTAssertEqual(lastRequest?.httpMethod, "POST")
        XCTAssertEqual(lastRequest?.url?.absoluteString, "http://localhost:3000/api/v1/owner/threads/persona_l1")
        XCTAssertEqual(sentBody(lastRequest), ["body": "Of course!"])
        XCTAssertEqual(message.fromOwner, true)
    }

    func testAReplyToARemovedClientIsClientInactive() async throws {
        respond(409, #"{"error":"client_inactive","message":"This client is no longer active, so you can't reply here."}"#)
        do {
            _ = try await client.reply(to: "persona_removed", "hello")
            XCTFail("expected a refusal")
        } catch let error as APIError {
            XCTAssertTrue(error.isClientInactive)
            XCTAssertEqual(error, .server(status: 409, code: "client_inactive",
                                          message: "This client is no longer active, so you can't reply here."))
        }
    }
}
