import XCTest
@testable import NailSpa

/// The Invite tab's store against a stubbed transport: a send shows "Invite
/// sent" with the link and puts the invite at the top of the list; a form
/// the server would refuse makes no request; a revoke updates its row.
@MainActor
final class InviteStoreTests: XCTestCase {
    private let routes = StubRoutes()
    private var store: InviteStore!
    private var meReloads = 0

    private let nina = #"{"id":"inv_nina","name":"Nina","state":"sent","expiresAt":"2026-12-10T05:00:00.000Z"}"#
    private let lee = #"{"id":"inv_lee","name":"Lee Wong","state":"sent","expiresAt":"2026-12-11T05:00:00.000Z"}"#

    override func setUp() async throws {
        try await super.setUp()
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubURLProtocol.self]
        let api = APIClient(
            baseURL: URL(string: "http://localhost:3000")!,
            session: URLSession(configuration: config),
            tokenStore: InMemoryTokenStore(token: "tok")
        )
        meReloads = 0
        // Seven days before Lee's invite expires: the footnote's days.
        let now = ISO8601DateFormatter().date(from: "2026-12-04T05:00:00Z")!
        store = InviteStore(api: api, now: { now }) { [weak self] in self?.meReloads += 1 }
        let routes = routes
        StubURLProtocol.handler = { request in
            let (status, body) = routes[StubRoutes.key(request)] ?? (404, #"{"error":"not_found"}"#)
            return (status, Data(body.utf8))
        }
        routes["GET /api/v1/invites"] = (200, #"{"invites":[\#(nina)]}"#)
    }

    override func tearDown() async throws {
        StubURLProtocol.handler = nil
        StubURLProtocol.recorded = []
        try await super.tearDown()
    }

    private var calls: [String] { StubURLProtocol.recorded.map(StubRoutes.key) }

    /// "Create link": the share sheet opens with the returned link at once
    /// (ux-design §4.1a), "Invite sent" stays with Share, and the days in the
    /// footnote are read off the new invite's expiry.
    func testCreatingALinkOpensTheShareSheetWithItAndListsItFirst() async {
        await store.refresh()
        routes["POST /api/v1/invites"] = (201, #"{"invite":\#(lee),"link":"nailspa://i/ABCDEFGHIJKLMNOPQRSTUV"}"#)
        store.form.name = "Lee Wong"
        XCTAssertNil(store.ttlDays, "no days known before a link exists")
        await store.send()

        XCTAssertEqual(store.sharing?.link, "nailspa://i/ABCDEFGHIJKLMNOPQRSTUV", "the share sheet did not open")
        XCTAssertEqual(store.sent?.link, "nailspa://i/ABCDEFGHIJKLMNOPQRSTUV")
        XCTAssertEqual(store.sent?.invite.name, "Lee Wong")
        XCTAssertEqual(store.ttlDays, 7)
        XCTAssertEqual(store.invites.map(\.id), ["inv_lee", "inv_nina"])
        XCTAssertNil(store.problem)
        XCTAssertEqual(store.form, InviteForm(), "the form is cleared for the next one")
        let post = StubURLProtocol.recorded.last { StubRoutes.key($0) == "POST /api/v1/invites" }
        XCTAssertNotNil(post)

        store.shareDismissed()
        XCTAssertNil(store.sharing)
        XCTAssertNotNil(store.sent, "Invite sent stays, with Share, after the sheet closes")
        store.inviteAnother()
        XCTAssertNil(store.sent)
        XCTAssertEqual(store.ttlDays, 7, "the days stay known for the next footnote")
    }

    func testAFormTheServerWouldRefuseMakesNoRequest() async {
        store.form.name = "J"
        await store.send()
        XCTAssertEqual(store.problem, "Enter your friend's name in letters, up to 60 characters.")
        XCTAssertFalse(calls.contains("POST /api/v1/invites"))
        XCTAssertNil(store.sharing)
    }

    func testARefusalShowsItsCopyAndKeepsTheForm() async {
        routes["POST /api/v1/invites"] = (429, #"{"error":"too_many_invites","message":"x"}"#)
        store.form.name = "Lee Wong"
        await store.send()
        XCTAssertNil(store.sharing)
        XCTAssertEqual(store.problem, "That's a lot of invites for one day. Try again tomorrow.")
        XCTAssertNil(store.sent)
        XCTAssertEqual(store.form.name, "Lee Wong")
    }

    /// `/me` was stale: reloading it takes the tab away (ADR 0066).
    func testCannotInviteReloadsMe() async {
        routes["POST /api/v1/invites"] = (403, #"{"error":"cannot_invite"}"#)
        store.form.name = "Lee Wong"
        await store.send()
        XCTAssertEqual(meReloads, 1)
        XCTAssertEqual(store.problem, ErrorCopy.generic)
    }

    func testARevokeUpdatesItsRow() async {
        await store.refresh()
        routes["DELETE /api/v1/invites/inv_nina"] = (200, #"{"invite":{"id":"inv_nina","name":"Nina","state":"revoked","expiresAt":"2026-12-10T05:00:00.000Z"}}"#)
        await store.revoke(store.invites[0])
        XCTAssertEqual(store.invites.map(\.state), [.revoked])
    }

    /// Used meanwhile (the one 404): the list is reloaded to say what it is now.
    func testARevokeOfAnInviteAlreadyGoneReloadsTheList() async {
        await store.refresh()
        routes["GET /api/v1/invites"] = (200, #"{"invites":[{"id":"inv_nina","name":"Nina","state":"joined","expiresAt":"2026-12-10T05:00:00.000Z"}]}"#)
        await store.revoke(store.invites[0])
        XCTAssertEqual(store.invites.map(\.state), [.joined])
        XCTAssertNil(store.listProblem)
    }
}
