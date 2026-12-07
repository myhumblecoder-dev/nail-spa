import XCTest
@testable import NailSpa

/// The Invite tab's form, its refusals and its list (S6.3, ux-design §4.1a,
/// §5; ADR 0110). An invite is a link with a label: the form checks what
/// `parseInviteBody` checks (the name, `personName`), so a form the server
/// would refuse never makes a request. No phone number, anywhere.
final class InviteFormTests: XCTestCase {
    /// `POST /invites` takes `{name}` only (ADR 0110).
    func testAGoodFormBecomesANameOnlyBody() throws {
        let body = try InviteForm(name: "  Lee Wong ").validated().get()
        XCTAssertEqual(body, NewInvite(name: "Lee Wong"))
        let json = try JSONSerialization.jsonObject(with: JSONEncoder().encode(body)) as? [String: Any]
        XCTAssertEqual(json?.keys.sorted(), ["name"], "the body carries something besides the name")
    }

    /// The label may be quoted in Yoyo's push (personName rule, ADR 0087),
    /// at the server's default of two characters (review of #140).
    func testAOneLetterNameIsRefused() {
        XCTAssertEqual(InviteForm(name: "J").validated(), .failure(.badName))
        XCTAssertEqual(try InviteForm(name: "Jo").validated().get().name, "Jo")
    }

    func testTheNameMustBeAPlainName() {
        XCTAssertEqual(InviteForm(name: "").validated(), .failure(.badName))
        XCTAssertEqual(InviteForm(name: "Lee 2").validated(), .failure(.badName))
        XCTAssertEqual(InviteForm(name: "lee.example").validated(), .failure(.badName))
        XCTAssertEqual(InviteForm.Problem.badName.message, ErrorCopy.inviteBadName)
        XCTAssertEqual(ErrorCopy.inviteBadName, "Enter your friend's name in letters, up to 60 characters.")
    }

    // MARK: - The tab's words (ux-design §4.1a, exactly)

    func testTheTabSaysWhatUXDesignSays() {
        XCTAssertEqual(InviteCopy.intro, "Invite a friend to book with Yoyo.")
        XCTAssertEqual(InviteCopy.nameLabel, "Who's this for?")
        XCTAssertEqual(InviteCopy.create, "Create link")
        XCTAssertEqual(InviteCopy.revoke, "Revoke")
    }

    /// `{inviteTtlDays}` is the setting, never a hard-coded 7.
    func testTheFootnoteNamesTheSettingsDays() {
        XCTAssertEqual(
            InviteCopy.footnote(days: 7),
            "The link works once and expires in 7 days. Only share it with the friend you mean."
        )
        XCTAssertEqual(
            InviteCopy.footnote(days: 14),
            "The link works once and expires in 14 days. Only share it with the friend you mean."
        )
    }

    /// A server without `inviteTtlDays` yet: the safety line still shows,
    /// with no day count rather than a guessed or computed one (review of
    /// #140: `expiresAt` against the phone's clock read 5 or 37 days).
    func testWithoutTheSettingTheFootnoteDropsOnlyTheDayCount() {
        XCTAssertEqual(
            InviteCopy.footnote(days: nil),
            "The link works once. Only share it with the friend you mean."
        )
        XCTAssertEqual(
            InviteCopy.footnote(days: 7),
            "The link works once and expires in 7 days. Only share it with the friend you mean."
        )
    }

    /// ux-design §4.1: the landing's hint under an unusable link.
    func testTheLandingHintIsUXDesignsWords() {
        XCTAssertEqual(InviteCopy.secretPhraseHint, "Have the secret phrase? Request to join")
    }

    // MARK: - Refusals, keyed by code (architecture §4)

    func testRefusalsUseTheAppsOwnCopy() {
        XCTAssertEqual(ErrorCopy.invite(APIError.server(status: 400, code: "bad_name", message: nil)), "Enter your friend's name in letters, up to 60 characters.")
        XCTAssertEqual(
            ErrorCopy.invite(APIError.server(status: 429, code: "too_many_invites", message: nil)),
            "That's a lot of invites for one day. Try again tomorrow."
        )
        // The story's name for the same limit; any 429 reads the same.
        XCTAssertEqual(
            ErrorCopy.invite(APIError.server(status: 429, code: "too_many_attempts", message: nil)),
            "That's a lot of invites for one day. Try again tomorrow."
        )
    }

    /// ADR 0107: the app owns refusal copy. A code this build doesn't know
    /// reads as generic, never as the server's own words.
    func testAnUnknownRefusalAndAnythingElseIsGeneric() {
        XCTAssertEqual(ErrorCopy.invite(APIError.server(status: 400, code: "new_rule", message: "Something new.")), ErrorCopy.generic)
        XCTAssertEqual(ErrorCopy.invite(APIError.badStatus(502)), ErrorCopy.generic)
        XCTAssertEqual(ErrorCopy.invite(URLError(.notConnectedToInternet)), ErrorCopy.generic)
    }

    // MARK: - The list

    func testEachStateHasItsLabel() {
        XCTAssertEqual(InviteState.sent.label, "Sent")
        XCTAssertEqual(InviteState.joined.label, "Joined")
        XCTAssertEqual(InviteState.expired.label, "Expired")
        // ux-design §4.1a: Sent · Joined · Expired · Revoked.
        XCTAssertEqual(InviteState.revoked.label, "Revoked")
        XCTAssertEqual(InviteState.unknown.label, "")
    }

    /// Only an invite still waiting can be revoked; the server answers the
    /// rest with 404 anyway.
    func testOnlyASentInviteCanBeRevoked() {
        XCTAssertTrue(InviteState.sent.canRevoke)
        for state in [InviteState.joined, .expired, .revoked, .unknown] {
            XCTAssertFalse(state.canRevoke, "\(state)")
        }
    }
}

/// `POST /invites/preview`, `/invites/redeem`, and the inviter's
/// `GET`/`POST /invites` and `DELETE /invites/<id>` (architecture §4).
final class InviteAPITests: XCTestCase {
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

    private var last: URLRequest? { StubURLProtocol.recorded.last }

    private func body(_ request: URLRequest?) -> [String: Any]? {
        guard let request, let data = request.httpBody ?? request.httpBodyStream.map(Self.read) else { return nil }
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

    func testThePreviewPostsTheCodeWithoutASession() async throws {
        respond(200, #"{"valid":true,"inviterFirstName":"Kara"}"#)
        let preview = try await client.previewInvite(code: "ABC_def-123")
        XCTAssertEqual(preview, InvitePreview(valid: true, inviterFirstName: "Kara"))
        XCTAssertEqual(last?.url?.absoluteString, "http://localhost:3000/api/v1/invites/preview")
        XCTAssertEqual(last?.httpMethod, "POST")
        XCTAssertNil(last?.value(forHTTPHeaderField: "Authorization"))
        XCTAssertEqual(body(last)?["code"] as? String, "ABC_def-123")
    }

    func testAnUnusablePreviewHasNoName() async throws {
        respond(200, #"{"valid":false}"#)
        let preview = try await client.previewInvite(code: "x")
        XCTAssertEqual(preview, InvitePreview(valid: false, inviterFirstName: nil))
    }

    func testTheRedeemPostsTheCodeWithTheSession() async throws {
        respond(200, #"{"stage":"active","me":{}}"#)
        try await client.redeemInvite(code: "ABC")
        XCTAssertEqual(last?.url?.absoluteString, "http://localhost:3000/api/v1/invites/redeem")
        XCTAssertEqual(last?.httpMethod, "POST")
        XCTAssertEqual(last?.value(forHTTPHeaderField: "Authorization"), "Bearer session-abc")
        XCTAssertEqual(body(last)?["code"] as? String, "ABC")
    }

    func testARefusedRedeemIsTheServersCode() async {
        respond(403, #"{"error":"invite_not_valid","message":"This invite link isn't working."}"#)
        do {
            try await client.redeemInvite(code: "ABC")
            XCTFail("expected a refusal")
        } catch {
            XCTAssertEqual(error as? APIError, .server(status: 403, code: "invite_not_valid", message: "This invite link isn't working."))
        }
    }

    /// A row with a state this build doesn't know still shows; a row without
    /// an id is skipped, not the whole list.
    func testTheListDecodesLeniently() async throws {
        respond(200, """
        {"invites":[
          {"id":"i1","name":"Lee Wong","state":"sent","expiresAt":"2026-12-11T05:00:00.000Z"},
          {"id":"i2","name":"Nina","state":"joined","expiresAt":"2026-12-10T05:00:00.000Z"},
          {"id":"i3","name":"Sam","state":"paused","expiresAt":"2026-12-10T05:00:00.000Z"},
          {"name":"No id","state":"sent"}
        ]}
        """)
        let invites = try await client.invites().invites
        XCTAssertEqual(last?.url?.absoluteString, "http://localhost:3000/api/v1/invites")
        XCTAssertEqual(invites.map(\.id), ["i1", "i2", "i3"])
        XCTAssertEqual(invites.map(\.state), [.sent, .joined, .unknown])
        XCTAssertEqual(invites.first?.name, "Lee Wong")
    }

    /// Server PR #150's response, as it ships: the list, and the setting
    /// beside it at the top level.
    func testTheListDecodesTheShippedShape() async throws {
        respond(200, #"{"invites":[{"id":"cm1","name":"Lee Wong","state":"sent","expiresAt":"2026-12-08T15:00:00.000Z"}],"inviteTtlDays":7}"#)
        let list = try await client.invites()
        XCTAssertEqual(list.invites.map(\.name), ["Lee Wong"])
        XCTAssertEqual(list.invites.first?.state, .sent)
        XCTAssertEqual(list.inviteTtlDays, 7)
        XCTAssertEqual(InviteCopy.footnote(days: list.inviteTtlDays), "The link works once and expires in 7 days. Only share it with the friend you mean.")
    }

    /// The setting rides on the list (additive, review of #140): read when
    /// sent, nil from a server that doesn't send it yet.
    func testTheListCarriesTheSettingsDaysWhenTheServerSendsThem() async throws {
        respond(200, #"{"invites":[],"inviteTtlDays":7}"#)
        let withDays = try await client.invites()
        XCTAssertEqual(withDays.inviteTtlDays, 7)
        XCTAssertEqual(withDays.invites, [])

        respond(200, #"{"invites":[]}"#)
        let without = try await client.invites()
        XCTAssertNil(without.inviteTtlDays, "a server without the field")

        // Not a usable number of days: as if it were missing, and the list
        // still loads.
        respond(200, #"{"invites":[],"inviteTtlDays":0}"#)
        let zero = try await client.invites()
        XCTAssertNil(zero.inviteTtlDays)
        respond(200, #"{"invites":[],"inviteTtlDays":"7"}"#)
        let text = try await client.invites()
        XCTAssertNil(text.inviteTtlDays)
    }

    func testCreatingPostsOnlyTheNameAndReturnsTheLink() async throws {
        respond(201, #"{"invite":{"id":"i9","name":"Lee Wong","state":"sent","expiresAt":"2026-12-11T05:00:00.000Z"},"link":"nailspa://i/ABCDEFGHIJKLMNOPQRSTUV"}"#)
        let created = try await client.createInvite(NewInvite(name: "Lee Wong"))
        XCTAssertEqual(last?.url?.absoluteString, "http://localhost:3000/api/v1/invites")
        XCTAssertEqual(last?.httpMethod, "POST")
        XCTAssertEqual(body(last)?["name"] as? String, "Lee Wong")
        XCTAssertEqual(body(last)?.keys.sorted(), ["name"])
        XCTAssertEqual(created.invite.id, "i9")
        XCTAssertEqual(created.link, "nailspa://i/ABCDEFGHIJKLMNOPQRSTUV")
    }

    func testRevokingDeletesThatInviteWithItsIdEncoded() async throws {
        respond(200, #"{"invite":{"id":"i 1","name":"Lee Wong","state":"revoked","expiresAt":"2026-12-11T05:00:00.000Z"}}"#)
        let invite = try await client.revokeInvite(id: "i 1")
        XCTAssertEqual(last?.url?.absoluteString, "http://localhost:3000/api/v1/invites/i%201")
        XCTAssertEqual(last?.httpMethod, "DELETE")
        XCTAssertEqual(invite.state, .revoked)
    }
}
