import XCTest
@testable import NailSpa

/// The Invite tab's store against a stubbed transport: a send shows "Invite
/// sent" with the link and puts the invite at the top of the list; a form
/// the server would refuse makes no request; a revoke updates its row.
@MainActor
final class InviteStoreTests: XCTestCase {
    private let routes = StubRoutes()
    private var store: InviteStore!
    private var api: APIClient!
    private var meReloads = 0

    private let nina = #"{"id":"inv_nina","name":"Nina","state":"sent","expiresAt":"2026-12-10T05:00:00.000Z"}"#
    private let lee = #"{"id":"inv_lee","name":"Lee Wong","state":"sent","expiresAt":"2026-12-11T05:00:00.000Z"}"#

    override func setUp() async throws {
        try await super.setUp()
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubURLProtocol.self]
        api = APIClient(
            baseURL: URL(string: "http://localhost:3000")!,
            session: URLSession(configuration: config),
            tokenStore: InMemoryTokenStore(token: "tok")
        )
        meReloads = 0
        store = InviteStore(api: api) { [weak self] in self?.meReloads += 1 }
        let routes = routes
        StubURLProtocol.handler = { request in
            let (status, body) = routes[StubRoutes.key(request)] ?? (404, #"{"error":"not_found"}"#)
            return (status, Data(body.utf8))
        }
        routes["GET /api/v1/invites"] = (200, #"{"invites":[\#(nina)],"inviteTtlDays":7}"#)
    }

    /// The safety line is there before any link is made (ux-design §4.1a):
    /// the setting's days come with the list on first load, never from an
    /// invite's expiry against this phone's clock (review of #140).
    func testTheSettingsDaysComeWithTheFirstLoad() async {
        XCTAssertNil(store.ttlDays)
        await store.refresh()
        XCTAssertEqual(store.ttlDays, 7)

        // A server without the field: no days, and no guess from an expiry
        // (Nina's invite expires in a week, but that is not the setting).
        routes["GET /api/v1/invites"] = (200, #"{"invites":[\#(nina)]}"#)
        let fresh = InviteStore(api: api)
        await fresh.refresh()
        XCTAssertNil(fresh.ttlDays)
    }

    /// Yoyo changes the setting: the next load says so.
    func testANewSettingReplacesTheOld() async {
        await store.refresh()
        routes["GET /api/v1/invites"] = (200, #"{"invites":[\#(nina)],"inviteTtlDays":14}"#)
        await store.refresh()
        XCTAssertEqual(store.ttlDays, 14)
    }

    override func tearDown() async throws {
        StubURLProtocol.handler = nil
        StubURLProtocol.recorded = []
        try await super.tearDown()
    }

    private var calls: [String] { StubURLProtocol.recorded.map(StubRoutes.key) }

    /// "Create link": the share sheet opens with the returned link at once
    /// (ux-design §4.1a), and "Invite sent" stays with Share.
    func testCreatingALinkOpensTheShareSheetWithItAndListsItFirst() async {
        await store.refresh()
        routes["POST /api/v1/invites"] = (201, #"{"invite":\#(lee),"link":"nailspa://i/ABCDEFGHIJKLMNOPQRSTUV"}"#)
        store.form.name = "Lee Wong"
        await store.send()

        XCTAssertEqual(store.sharing?.link, "nailspa://i/ABCDEFGHIJKLMNOPQRSTUV", "the share sheet did not open")
        XCTAssertEqual(store.sent?.link, "nailspa://i/ABCDEFGHIJKLMNOPQRSTUV")
        XCTAssertEqual(store.sent?.invite.name, "Lee Wong")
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
