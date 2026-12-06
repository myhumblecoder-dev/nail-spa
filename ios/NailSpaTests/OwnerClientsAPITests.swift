import XCTest
@testable import NailSpa

/// The owner client routes S8.2 calls (architecture §4): paths, bodies, and
/// the real JSON `src/lib/clients.ts` and `src/lib/removal.ts` return.
final class OwnerClientsAPITests: XCTestCase {
    private var client: APIClient!

    private let miaJSON = """
    {"id":"persona_l2","name":"Mia Chen","status":"ACTIVE","levelLabel":"Friend of Kara Lee","depth":2,"joinedVia":"INVITE",
     "memberSince":"2026-09-05T15:00:00.000Z","removedAt":null,"lastVisit":"2026-11-27","nextVisit":null,
     "noShowCount":2,"bookingPaused":true}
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

    func testTheListAsksForTheSortAndSearchAndKeepsTheServersOrder() async throws {
        respond(200, """
        {"clients":[\(miaJSON),
          {"id":"persona_l1","name":"Kara Lee","status":"ACTIVE","levelLabel":"Friend","depth":1,"joinedVia":"INVITE",
           "memberSince":null,"removedAt":null,"lastVisit":null,
           "nextVisit":{"id":"bk","date":"2026-12-06","startMinute":600,"serviceName":"Gel manicure"},"noShowCount":0,"bookingPaused":false}],
         "removed":[{"id":"persona_removed","name":"Rae","status":"REMOVED","levelLabel":"Friend of Kara Lee","depth":2,
           "joinedVia":"INVITE","memberSince":null,"removedAt":"2026-11-15T10:00:00.000Z","lastVisit":null,"nextVisit":null,
           "noShowCount":0,"bookingPaused":false}]}
        """)
        let list = try await client.ownerClients(query: "mi a", sort: .lastVisit)

        XCTAssertEqual(lastRequest?.url?.absoluteString, "http://localhost:3000/api/v1/owner/clients?sort=last_visit&q=mi%20a")
        // Mia before Kara, as the server sent them (its tie-break, #151).
        XCTAssertEqual(list.clients.map(\.id), ["persona_l2", "persona_l1"])
        XCTAssertEqual(list.clients[0].bookingPaused, true)
        XCTAssertEqual(list.clients[1].nextVisit?.date, "2026-12-06")
        XCTAssertEqual(list.removed.map(\.status), [.removed])
    }

    func testNoSearchSendsNoQuery() async throws {
        respond(200, #"{"clients":[],"removed":[]}"#)
        _ = try await client.ownerClients(query: "  ", sort: .name)
        XCTAssertEqual(lastRequest?.url?.absoluteString, "http://localhost:3000/api/v1/owner/clients?sort=name")
    }

    func testTheDetailDecodesEverySection() async throws {
        respond(200, """
        {"client":{"id":"persona_l2","name":"Mia Chen","status":"ACTIVE","levelLabel":"Friend of Kara Lee","depth":2,
          "joinedVia":"INVITE","memberSince":"2026-09-05T15:00:00.000Z","removedAt":null,"lastVisit":"2026-11-27",
          "nextVisit":null,"noShowCount":2,"bookingPaused":true,"pauseClearedAt":null,
          "invitedBy":{"id":"persona_l1","name":"Kara Lee"},
          "invitees":[{"id":"x","name":"Ana Ruiz","status":"ACTIVE","depth":3,"joinedVia":"INVITE"}],
          "notes":[{"id":"note_mia","body":"Prefers short almond shape.","createdAt":"2026-11-27T10:00:00.000Z","updatedAt":"2026-11-27T10:00:00.000Z"}],
          "history":[{"id":"bk_mia_last_week","clientId":"persona_l2","clientName":"Mia Chen","date":"2026-11-27","startMinute":630,
            "serviceName":"Spa pedicure","durationMinutes":60,"priceCents":5500,"status":"COMPLETED","paidAt":null}],
          "vouchers":null}}
        """)
        let detail = try await client.ownerClient("persona_l2")

        XCTAssertEqual(lastRequest?.url?.absoluteString, "http://localhost:3000/api/v1/owner/clients/persona_l2")
        XCTAssertEqual(detail.summary.name, "Mia Chen")
        XCTAssertEqual(detail.summary.bookingPaused, true)
        XCTAssertEqual(detail.invitedBy, ClientRef(id: "persona_l1", name: "Kara Lee"))
        XCTAssertEqual(detail.invitees.map(\.name), ["Ana Ruiz"])
        XCTAssertEqual(detail.notes.map(\.id), ["note_mia"])
        XCTAssertEqual(detail.history.map(\.status), [.completed])
    }

    /// A status this build has never seen decodes, rather than failing the screen.
    func testAnUnknownStatusOrJoinDecodes() throws {
        let json = miaJSON.replacingOccurrences(of: "\"ACTIVE\"", with: "\"SOMETHING\"")
            .replacingOccurrences(of: "\"INVITE\"", with: "\"PORTAL\"")
        let row = try JSONDecoder.api.decode(OwnerClient.self, from: Data(json.utf8))
        XCTAssertEqual(row.status, .unknown)
        XCTAssertEqual(row.joinedVia, .unknown)
    }

    func testClearPausePosts() async throws {
        respond(200, #"{"client":{"id":"persona_l2","noShowCount":0,"bookingPaused":false,"pauseClearedAt":"2026-12-05T10:00:00.000Z"}}"#)
        try await client.clearPause("persona_l2")
        XCTAssertEqual(lastRequest?.httpMethod, "POST")
        XCTAssertEqual(lastRequest?.url?.path, "/api/v1/owner/clients/persona_l2/clear-pause")
    }

    func testRemovePostsAndReturnsWhatWasCancelled() async throws {
        respond(200, #"{"client":{"id":"c1","status":"REMOVED","removedAt":"2026-12-05T10:00:00.000Z"},"cancelled":[{"id":"bk1","date":"2026-12-07"}]}"#)
        let removed = try await client.removeClient("c1")
        XCTAssertEqual(lastRequest?.httpMethod, "POST")
        XCTAssertEqual(lastRequest?.url?.path, "/api/v1/owner/clients/c1/remove")
        XCTAssertEqual(removed.cancelled.map(\.date), ["2026-12-07"])
    }

    func testNotesAddEditAndDelete() async throws {
        let note = #"{"note":{"id":"n1","body":"Allergic to acetone","createdAt":"2026-12-05T10:00:00.000Z","updatedAt":"2026-12-05T10:00:00.000Z"}}"#
        respond(201, note)
        let added = try await client.addNote(to: "persona_l1", body: "Allergic to acetone")
        XCTAssertEqual(lastRequest?.httpMethod, "POST")
        XCTAssertEqual(lastRequest?.url?.path, "/api/v1/owner/clients/persona_l1/notes")
        XCTAssertEqual(bodyJSON(lastRequest), ["body": "Allergic to acetone"])
        XCTAssertEqual(added.body, "Allergic to acetone")

        respond(200, note)
        _ = try await client.updateNote("n1", body: "Allergic to acetone, use the gentle remover")
        XCTAssertEqual(lastRequest?.httpMethod, "PATCH")
        XCTAssertEqual(lastRequest?.url?.path, "/api/v1/owner/notes/n1")
        XCTAssertEqual(bodyJSON(lastRequest), ["body": "Allergic to acetone, use the gentle remover"])

        // 204 with no body.
        respond(204, "")
        try await client.deleteNote("n1")
        XCTAssertEqual(lastRequest?.httpMethod, "DELETE")
        XCTAssertEqual(lastRequest?.url?.path, "/api/v1/owner/notes/n1")
    }
}
