import XCTest
@testable import NailSpa

/// The Invite tab's form, its refusals and its list (S6.3, ux-design §5).
/// The form checks what `parseInviteBody` checks of the body, in the same
/// order (phone first), so a form the server would refuse never makes a
/// request; nothing here can depend on whose number it is (ADR 0037).
final class InviteFormTests: XCTestCase {
    func testAGoodFormBecomesTheBody() {
        let form = InviteForm(name: "  Lee Wong ", number: "555 555 0107")
        XCTAssertEqual(try form.validated().get(), NewInvite(name: "Lee Wong", phone: "+15555550107"))
    }

    func testThePhoneIsRequiredFirst() {
        XCTAssertEqual(InviteForm(name: "", number: " ").validated(), .failure(.phoneRequired))
        XCTAssertEqual(InviteForm.Problem.phoneRequired.message, "Enter your friend's mobile number.")
    }

    func testANumberThatIsNotAUSMobileIsRefusedInline() {
        XCTAssertEqual(InviteForm(name: "Lee Wong", number: "555 555").validated(), .failure(.badPhone))
        XCTAssertEqual(InviteForm(name: "Lee Wong", number: "+44 20 7946 0000").validated(), .failure(.badPhone))
        XCTAssertEqual(InviteForm.Problem.badPhone.message, "That doesn't look like a mobile number.")
    }

    /// The name may be quoted in texts (personName rule, ADR 0087).
    /// The server's `personName` default is two characters (review of #140).
    func testAOneLetterNameIsRefused() {
        XCTAssertEqual(InviteForm(name: "J", number: "555 555 0107").validated(), .failure(.badName))
        XCTAssertEqual(try InviteForm(name: "Jo", number: "555 555 0107").validated().get().name, "Jo")
    }

    func testTheNameMustBeAPlainName() {
        XCTAssertEqual(InviteForm(name: "", number: "555 555 0107").validated(), .failure(.badName))
        XCTAssertEqual(InviteForm(name: "Lee 2", number: "555 555 0107").validated(), .failure(.badName))
        XCTAssertEqual(InviteForm(name: "lee.example", number: "555 555 0107").validated(), .failure(.badName))
        XCTAssertEqual(InviteForm.Problem.badName.message, "Enter your friend's name in letters, up to 60 characters.")
    }

    // MARK: - Refusals, keyed by code (architecture §4)

    func testRefusalsUseTheAppsOwnCopy() {
        XCTAssertEqual(ErrorCopy.invite(APIError.server(status: 400, code: "phone_required", message: nil)), "Enter your friend's mobile number.")
        XCTAssertEqual(ErrorCopy.invite(APIError.server(status: 400, code: "bad_phone", message: nil)), "That doesn't look like a mobile number.")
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

    func testAnUnknownRefusalShowsTheServersWordsAndAnythingElseIsGeneric() {
        XCTAssertEqual(ErrorCopy.invite(APIError.server(status: 400, code: "new_rule", message: "Something new.")), "Something new.")
        XCTAssertEqual(ErrorCopy.invite(APIError.badStatus(502)), ErrorCopy.generic)
        XCTAssertEqual(ErrorCopy.invite(URLError(.notConnectedToInternet)), ErrorCopy.generic)
    }

    // MARK: - The list

    func testEachStateHasItsLabel() {
        XCTAssertEqual(InviteState.sent.label, "Sent")
        XCTAssertEqual(InviteState.joined.label, "Joined")
        XCTAssertEqual(InviteState.expired.label, "Expired")
        XCTAssertEqual(InviteState.revoked.label, "Cancelled")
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
        let invites = try await client.invites()
        XCTAssertEqual(last?.url?.absoluteString, "http://localhost:3000/api/v1/invites")
        XCTAssertEqual(invites.map(\.id), ["i1", "i2", "i3"])
        XCTAssertEqual(invites.map(\.state), [.sent, .joined, .unknown])
        XCTAssertEqual(invites.first?.name, "Lee Wong")
    }

    func testCreatingPostsNameAndPhoneAndReturnsTheLink() async throws {
        respond(201, #"{"invite":{"id":"i9","name":"Lee Wong","state":"sent","expiresAt":"2026-12-11T05:00:00.000Z"},"link":"nailspa://i/ABCDEFGHIJKLMNOPQRSTUV"}"#)
        let created = try await client.createInvite(NewInvite(name: "Lee Wong", phone: "+15555550107"))
        XCTAssertEqual(last?.url?.absoluteString, "http://localhost:3000/api/v1/invites")
        XCTAssertEqual(last?.httpMethod, "POST")
        XCTAssertEqual(body(last)?["name"] as? String, "Lee Wong")
        XCTAssertEqual(body(last)?["phone"] as? String, "+15555550107")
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
